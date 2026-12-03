import assert from "node:assert/strict";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build } from "vite";
import type { MissionProgram } from "../app/lib/flight/missionProgram";
import type { MissionScript } from "../app/lib/flight/missionScript";
import type { MissionSimulationWorkerRequest, MissionSimulationWorkerResponse } from "../app/workers/missionSimulation.worker";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { transformInertialVector } = require("../app/lib/astro/frames.ts") as typeof import("../app/lib/astro/frames");
const { decodeMissionOrientation, missionOrientationManifest } = require("../app/lib/astro/missionOrientation.ts") as typeof import("../app/lib/astro/missionOrientation");
const { sha256Hex } = require("../app/lib/astro/sha256.ts") as typeof import("../app/lib/astro/sha256");
const { parseMissionOem } = require("../app/lib/flight/missionOem.ts") as typeof import("../app/lib/flight/missionOem");
const { matchingMissionExportEvidence } = require("../app/lib/flight/missionDiagnostics.ts") as typeof import("../app/lib/flight/missionDiagnostics");
const { runMissionScript } = require("../app/lib/flight/missionRuntime.ts") as typeof import("../app/lib/flight/missionRuntime");
const { missionEphemerisBodyIds, missionNeedsOrientation } = require("../app/lib/flight/missionScript.ts") as typeof import("../app/lib/flight/missionScript");
const { loadMissionPreset, missionPresetIds } = require("../app/lib/flight/missionPresets.ts") as typeof import("../app/lib/flight/missionPresets");

const project = fileURLToPath(new URL("../", import.meta.url));
const inertialFrame = (frame: string): "ICRF" | "ECLIPJ2000" => {
  if (frame !== "ICRF" && frame !== "ECLIPJ2000") throw new RangeError("F10 worker validation requires an inertial frame");
  return frame;
};
const temporary = join(project, "tmp");
await mkdir(temporary, { recursive: true });
const harness = await mkdtemp(join(temporary, "f10-worker-"));
const worker = relative(harness, join(project, "app/workers/missionSimulation.worker.ts")).replaceAll("\\", "/");
await writeFile(join(harness, "index.html"), '<!doctype html><meta charset="utf-8"><script type="module" src="./entry.mjs"></script>');
await writeFile(join(harness, "entry.mjs"), `
  window.missionWorker = new Worker(new URL(${JSON.stringify(worker)}, import.meta.url), { type: "module" });
`);
await build({ root: harness, configFile: false, publicDir: false, logLevel: "error", worker: { format: "es" } });

const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const bytes = Uint8Array.from(await readFile(kernelPath)).buffer;
const revision = DE440S_METADATA.revision;
assert.equal(await sha256Hex(bytes), DE440S_METADATA.sha256);

const script: MissionScript = {
  id: "f10-edge-reference",
  revision: 1,
  epochTdbS: 600_000_000,
  frame: "ICRF",
  origin: { bodyId: "earth" },
  initialState: { positionM: [7_000_000, 0, 0], velocityMPerSec: [0, 7_500, 0], massKg: 100 },
  spacecraft: { dryMassKg: 50 },
  forceModel: {
    central: { muM3PerSec2: 3.98600435436e14, radiusM: 6_378_137 },
    thirdBodies: [{ id: "sun", muM3PerSec2: 1.32712440041279419e20 }, { id: "moon", muM3PerSec2: 4.902800118e12 }],
  },
  segments: [
    { id: "coast", kind: "propagate", endS: 2_400, sampleStepS: 10 },
    { id: "impulse", kind: "impulsive-burn", endS: 2_400, deltaVMPerSec: [1, 0, 0], ispS: 300 },
    { id: "burn", kind: "finite-burn", endS: 2_600, thrustN: [0, 3, 0], ispS: 300, sampleStepS: 10 },
  ],
};
const presets = await Promise.all(missionPresetIds.map(loadMissionPreset));
const artemis = presets.find(preset => preset.id === "artemis-opf")!;
const editedArtemis: MissionScript = { ...artemis, revision: artemis.revision + 1, segments: artemis.segments.map(segment =>
  segment.kind === "finite-burn" ? { ...segment, thrustN: [segment.thrustN[0] + 1, segment.thrustN[1], segment.thrustN[2]] } : segment) };
const environmentScript: MissionScript = {
  ...script, id: "f10-edge-earth-8x8", epochTdbS: 722_400_000,
  forceModel: {
    ...script.forceModel, gravityField: { body: "earth" },
    radiationPressure: { areaM2: 2, coefficientOfReflectivity: 1.25, shadow: "finite-disc" },
    atmosphere: { areaM2: 2, dragCoefficient: 2.2, rotationRadPerSec: 7.292115e-5,
      referenceAltitudeM: 400_000, referenceDensityKgPerM3: 1e-11, scaleHeightM: 55_000 },
  },
};
const eventsScript: MissionScript = {
  ...script, id: "f10-edge-events",
  segments: [
    { id: "separation-coast", kind: "propagate", endS: 120, sampleStepS: 30, events: [
      { kind: "staging", id: "adapter-separation", timeS: 60, massDropKg: 5 },
    ] },
    { id: "labelled-burn", kind: "finite-burn", endS: 150, thrustN: [0, 3, 0], ispS: 300, events: [
      { kind: "burn-start", id: "engine-ignition" }, { kind: "burn-end", id: "engine-cutoff" },
    ] },
  ],
};
const eclipticScript: MissionScript = { ...script, id: "f10-edge-ecliptic", frame: "ECLIPJ2000" };
const uncoveredCenterScript: MissionScript = {
  ...script, id: "f10-edge-uncovered-origin", origin: { bodyId: "pluto" },
  forceModel: { central: { muM3PerSec2: 8.6996e11, radiusM: 1_188_300 } },
  segments: [{ id: "coast", kind: "propagate", endS: 10, sampleStepS: 10 }],
};
const scripts = [script, ...presets, editedArtemis, environmentScript, { ...environmentScript, revision: 2 },
  eclipticScript, uncoveredCenterScript, eventsScript];
const orientationPath = join(project, "public", missionOrientationManifest.url);
const orientationBytes = Uint8Array.from(await readFile(orientationPath));
assert.equal(await sha256Hex(orientationBytes.buffer), missionOrientationManifest.sha256);
const orientation = decodeMissionOrientation(orientationBytes);
const orientations = { axesAt: orientation.bodyFixedAxesAt, revision: missionOrientationManifest.sha256 };
const kernel = parseDe440Kernel(bytes);
const compute = (script: MissionScript) => {
  const bodyIds = missionEphemerisBodyIds(script);
  const ephemeris = bodyIds.length > 0 ? new De440Evaluator(kernel, {
    start: { scale: "TDB", secondsSinceJ2000: script.epochTdbS },
    end: { scale: "TDB", secondsSinceJ2000: script.epochTdbS + script.segments.at(-1)!.endS },
    frame: script.frame, center: "SSB", bodyIds,
  }, revision) : undefined;
  return runMissionScript(script, { ephemeris, orientations: missionNeedsOrientation(script) ? orientations : undefined });
};
const nodeRuns: Awaited<ReturnType<typeof runMissionScript>>[] = [];
for (const candidate of scripts) nodeRuns.push(await compute(candidate));
assert.notEqual(nodeRuns[2]!.propellant.usedKg, nodeRuns[1 + presets.length]!.propellant.usedKg, "The edited thrust must take effect");
assert.deepEqual(nodeRuns.at(-1)!.events.map(({ kind, label, tdb }) => [kind, label, tdb.secondsSinceJ2000]), [
  ["staging", "adapter-separation", script.epochTdbS + 60],
  ["burn-start", "engine-ignition", script.epochTdbS + 120],
  ["burn-end", "engine-cutoff", script.epochTdbS + 150],
]);

// This target can only converge by querying DE440 outside the seed's final epoch.
const targetSegment = { id: "target-coast", kind: "propagate", endS: 210, sampleStepS: 30 } as const;
const targetReference = await compute({ ...script, segments: [targetSegment] });
const targetPositionM = targetReference.segments[0]!.trajectory.samples.at(-1)!.pos[1] * 1_000;
const program: MissionProgram = { ...script, segments: [
  { ...targetSegment, endS: 150 },
  { id: "target", kind: "target-vary-achieve", endS: 150,
    controls: [{ kind: "leg-duration", segmentId: targetSegment.id, step: 2, lower: 100, upper: 300 }],
    goals: [{ kind: "position", segmentId: targetSegment.id, axis: 1, target: targetPositionM, tolerance: 0.001 }] },
] };
const directive = program.segments[1]!;
assert.equal(directive.kind, "target-vary-achieve");
const constrainedProgram: MissionProgram = { ...program, segments: [program.segments[0]!, {
  ...directive, controls: [{ ...directive.controls[0]!, upper: 180 }],
}] };
const oem = { creationDateUtc: "2026-11-30T00:00:00Z" };
const slowProgram: MissionProgram = { ...program, integrator: { maxStepS: 0.001 } };
let orientationRequests = 0;
const server = createServer((request, response) => {
  const path = request.url ?? "/";
  if (path === "/de440s.bsp") {
    response.setHeader("Content-Type", "application/octet-stream");
    createReadStream(kernelPath).pipe(response);
    return;
  }
  if (path === missionOrientationManifest.url) {
    orientationRequests++;
    response.setHeader("Content-Type", "application/octet-stream");
    createReadStream(orientationPath).pipe(response);
    return;
  }
  const asset = /^\/assets\/[A-Za-z0-9_.-]+\.js$/.test(path);
  if (path !== "/" && !asset) {
    response.writeHead(404).end();
    return;
  }
  response.setHeader("Content-Type", asset ? "text/javascript" : "text/html");
  createReadStream(join(harness, "dist", asset ? path.slice(1) : "index.html")).pipe(response);
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "msedge" });
  const page = await browser.newPage();
  // tsx annotates nested function names in page.evaluate callbacks.
  await page.addInitScript("globalThis.__name ??= (value => value)");
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  await page.waitForFunction(() => "missionWorker" in window);
  const cdp = await browser.newBrowserCDPSession();
  const workerTarget = (await cdp.send("Target.getTargets")).targetInfos.find(target =>
    target.type === "worker" && target.url.includes("/assets/missionSimulation.worker"));
  assert.ok(workerTarget, "Missing browser target for mission Worker");
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: workerTarget.targetId, flatten: false });
  let commandId = 0;
  async function workerCommand(method: string): Promise<{ usedSize?: number }> {
    const id = ++commandId;
    return new Promise((resolve, reject) => {
      const receive = (event: { sessionId: string; message: string }) => {
        if (event.sessionId !== sessionId) return;
        const message = JSON.parse(event.message);
        if (message.id !== id) return;
        cleanup();
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      };
      const cleanup = () => { clearTimeout(timeout); cdp.off("Target.receivedMessageFromTarget", receive); };
      const timeout = setTimeout(() => { cleanup(); reject(new Error("Worker CDP timed out: " + method)); }, 10_000);
      cdp.on("Target.receivedMessageFromTarget", receive);
      cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method }) })
        .catch(error => { cleanup(); reject(error); });
    });
  }
  await page.exposeFunction("missionWorkerHeap", async () => {
    await workerCommand("HeapProfiler.collectGarbage");
    const { usedSize } = await workerCommand("Runtime.getHeapUsage");
    assert.ok(usedSize && usedSize > 0);
    return usedSize;
  });
  const edge = await page.evaluate(async ({ scripts, revision, program, slowProgram, constrainedProgram, oem }) => {
    const worker = (window as unknown as { missionWorker: Worker }).missionWorker;
    const mainThreadLongTasksMs: number[] = [];
    const observer = new PerformanceObserver(list => mainThreadLongTasksMs.push(...list.getEntries().map(entry => entry.duration)));
    observer.observe({ type: "longtask" });
    function request(message: MissionSimulationWorkerRequest, transfer: Transferable[] = [], cancelAfterStart = false) {
      return new Promise<{
        chunks: number[][]; done: MissionSimulationWorkerResponse; progress: number[];
        bodyChunks: { segmentId: string; sampleOffset: number; tracks: { bodyId: string; positionsKm: number[] }[] }[];
      }>((resolve, reject) => {
        const timeout = setTimeout(() => close(new Error("Worker response timed out: " + message.type + " " + message.requestId)), 30_000);
        const chunks: number[][] = [];
        const bodyChunks: { segmentId: string; sampleOffset: number; tracks: { bodyId: string; positionsKm: number[] }[] }[] = [];
        const progress: number[] = [];
        const close = (result: Error | MissionSimulationWorkerResponse) => {
          clearTimeout(timeout);
          worker.removeEventListener("message", receive);
          worker.removeEventListener("error", onError);
          if (result instanceof Error) reject(result);
          else resolve({ chunks, bodyChunks, done: result, progress });
        };
        const onError = (event: ErrorEvent) => close(new Error(event.message));
        const receive = ({ data }: MessageEvent<MissionSimulationWorkerResponse>) => {
          if (data.requestId !== message.requestId) return;
          if (data.type === "progress") {
            progress.push(data.finishedSegments);
            if (cancelAfterStart && data.finishedSegments === 0) {
              setTimeout(() => worker.postMessage({ type: "cancel", requestId: data.requestId }), 30);
            }
          } else if (data.type === "chunk") {
            chunks.push([...data.values]);
            bodyChunks.push({
              segmentId: data.segmentId, sampleOffset: data.sampleOffset,
              tracks: (data.thirdBodyPositions ?? []).map(track => ({ bodyId: track.bodyId, positionsKm: [...track.positionsKm] })),
            });
          }
          else if (data.type === "error") close(new Error(data.message));
          else close(data);
        };
        worker.addEventListener("message", receive);
        worker.addEventListener("error", onError);
        worker.postMessage(message, transfer);
      });
    }
    const kernel = await (await fetch("/de440s.bsp")).arrayBuffer();
    const load = await request({ type: "load", requestId: 1, bytes: kernel, revision }, [kernel]);
    const cancelled = await request({ type: "run", requestId: 3, script: {
      ...scripts[0]!, integrator: { maxStepS: 0.25 },
      segments: [{ id: "slow", kind: "propagate", endS: 50_000, sampleStepS: 60 }],
    } }, [], true);
    const runs = [];
    for (const [index, script] of scripts.entries()) {
      runs.push(await request({ type: "run", requestId: index + 4, script, ...(script.id === "earth-mars-2028" ? { oem } : {}) }));
    }
    const targeted = await request({ type: "run-program", requestId: 20, program, oem });
    const rejected = await request({ type: "run-program", requestId: 22, program: constrainedProgram, oem });
    const cancelledTarget = await request({ type: "run-program", requestId: 21, program: slowProgram }, [], true);
    await new Promise(resolve => setTimeout(resolve, 30));
    observer.disconnect();
    const heap = (window as unknown as { missionWorkerHeap: () => Promise<number> }).missionWorkerHeap;
    const before = await heap();
    const repeat = scripts.find(script => script.id === "earth-mars-2028")!;
    const repeats = 6;
    for (let i = 0; i < repeats; i++) {
      const result = await request({ type: "run", requestId: 100 + i, script: repeat });
      if (result.done.type !== "done") throw new Error("Memory test mission did not finish");
    }
    const after = await heap();
    worker.terminate();
    return { load: load.done.type, runs, cancelled, targeted, cancelledTarget, rejected, mainThreadLongTasksMs, workerHeap: { before, after, repeats } };
  }, { scripts, revision, program, slowProgram, constrainedProgram, oem });
  assert.equal(edge.load, "loaded");
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(edge.cancelled.progress, [0]);
  assert.equal(edge.cancelled.done.type, "cancelled");
  assert.equal(edge.cancelled.chunks.length, 0);
  const targetResult = edge.targeted.done;
  assert.equal(targetResult.type, "done");
  assert.equal(targetResult.program?.status, "feasible");
  const resolvedScript = targetResult.program.resolvedScript;
  const resolvedDurationS = resolvedScript.segments[0]!.endS;
  assert.ok(Math.abs(resolvedDurationS - targetSegment.endS) < 1e-6);
  const resolvedRun = await compute(resolvedScript);
  assert.equal(targetResult.scriptSha256, resolvedRun.scriptSha256);
  assert.equal(targetResult.oem?.status, "ready");
  const parsedOem = parseMissionOem(targetResult.oem.text, resolvedRun.scriptSha256);
  assert.deepEqual(parsedOem.provenance, targetResult.oem.provenance);
  assert.deepEqual(parsedOem.segments.map(segment => segment.states.length),
    resolvedRun.segments.map(segment => segment.trajectory.samples.length));
  const rejected = edge.rejected.done;
  assert.equal(rejected.type, "targeting-failed");
  assert.equal(rejected.status, "constraint-violation");
  assert.deepEqual(rejected.targeting[0]?.solution.boundHits, ["upper"]);
  assert.deepEqual(edge.rejected.chunks, []);
  assert.ok(!("oem" in rejected));
  const gmat = await Promise.all(edge.runs.flatMap(({ done }) =>
    done.type === "done" && (done.id === "artemis-opf" || done.id === "earth-mars-2028")
      ? [(async () => {
          const evidence = await matchingMissionExportEvidence(done, DE440S_METADATA.sha256);
          assert.equal(evidence !== null, done.revision === 1, done.id + " GMAT evidence must match the computed script");
          return { id: done.id, revision: done.revision, maxPositionM: evidence?.gmat.max.positionM ?? null };
        })()]
      : []));
  const targetSamples = resolvedRun.segments[0]!.trajectory.samples.flatMap(sample => [
    sample.tdb.secondsSinceJ2000, ...sample.pos, ...sample.vel, sample.massKg, ...sample.thrustN, ...sample.attitude,
  ]);
  assert.deepEqual(edge.targeted.chunks.flat(), targetSamples);
  assert.equal(edge.cancelledTarget.done.type, "cancelled");
  assert.deepEqual(edge.cancelledTarget.chunks, []);
  const moonCheck = { samples: 0, maxPositionKm: 0 };
  const marsCheck = { samples: 0, maxPositionKm: 0 };
  const verifyBodyChunks = (result: typeof edge.targeted, node: Awaited<ReturnType<typeof runMissionScript>>) => {
    const nextOffsets = new Map<string, number>();
    assert.equal(result.bodyChunks.length, result.chunks.length);
    for (const [i, { segmentId, sampleOffset, tracks }] of result.bodyChunks.entries()) {
      const trajectory = node.segments.find(segment => segment.id === segmentId)!.trajectory;
      const origin = trajectory.origin === "SSB" ? "ssb" : trajectory.origin.bodyId;
      const values = result.chunks[i]!;
      const samples = values.length / 15;
      assert.equal(sampleOffset, nextOffsets.get(segmentId) ?? 0);
      nextOffsets.set(segmentId, sampleOffset + samples);
      const expectedIds = origin === "pluto" ? [] : ["moon", "mars-barycenter"].filter(id => id !== origin);
      assert.deepEqual(tracks.map(track => track.bodyId), expectedIds, node.id + " third bodies for " + segmentId);
      for (const { bodyId, positionsKm } of tracks) {
        assert.equal(positionsKm.length, 3 * samples);
        const stats = bodyId === "moon" ? moonCheck : marsCheck;
        for (let j = 0; j < samples; j++) {
          const state = kernel.evaluateBodyRelative(bodyId, origin, values[j * 15]!);
          const expected = transformInertialVector(state.posKm, "ICRF", inertialFrame(trajectory.frame));
          const actual = positionsKm.slice(j * 3, j * 3 + 3);
          const distanceKm = Math.hypot(...actual.map((value, axis) => value - expected[axis]!));
          stats.maxPositionKm = Math.max(stats.maxPositionKm, distanceKm);
          stats.samples++;
        }
      }
    }
    for (const { id, trajectory } of node.segments) assert.equal(nextOffsets.get(id), trajectory.samples.length);
  };
  verifyBodyChunks(edge.targeted, resolvedRun);
  for (const [i, result] of edge.runs.entries()) verifyBodyChunks(result, nodeRuns[i]!);
  assert.ok(moonCheck.samples > 0 && moonCheck.maxPositionKm < 1);
  assert.ok(marsCheck.samples > 0 && marsCheck.maxPositionKm < 1);

  const marsIndex = nodeRuns.findIndex(run => run.id === "earth-mars-2028");
  const marsRun = nodeRuns[marsIndex]!;
  const marsWorker = edge.runs[marsIndex]!.done;
  assert.equal(marsWorker.type, "done");
  assert.equal(marsWorker.oem?.status, "ready");
  assert.match(marsWorker.oem.text, /^CENTER_NAME = MARS BARYCENTER$/m);
  const parsedMars = parseMissionOem(marsWorker.oem.text, marsRun.scriptSha256);
  const legacyMars = marsWorker.oem.text.replaceAll("CENTER_NAME = MARS BARYCENTER", "CENTER_NAME = MARS-BARYCENTER");
  assert.deepEqual(parseMissionOem(legacyMars, marsRun.scriptSha256), parsedMars);
  assert.deepEqual(parsedMars.segments.map(segment => [segment.center, segment.states]), marsRun.segments.map(({ trajectory }) => [
    trajectory.origin, trajectory.samples.map(({ tdb, pos, vel }) => ({
      tdb, posKm: transformInertialVector(pos, inertialFrame(trajectory.frame), "ICRF"),
      velKmPerSec: transformInertialVector(vel, inertialFrame(trajectory.frame), "ICRF"),
    })),
  ]));
  const comparisons = edge.runs.map(({ done, progress, chunks }, i) => {
    const node = nodeRuns[i]!;
    const name = node.id + " r" + node.revision;
    assert.equal(done.type, "done", name);
    assert.equal(done.scriptSha256, node.scriptSha256, name);
    assert.equal(done.ephemerisRevision, node.ephemerisRevision, name);
    assert.deepEqual(done.propellant, node.propellant, name + " propellant");
    const usesOrientation = missionNeedsOrientation(scripts[i]!);
    assert.deepEqual(done.segments.map(segment => segment.gravitySource), node.segments.map(segment => segment.gravitySource));
    if (usesOrientation) {
      assert.equal(done.segments[0]!.gravitySource?.coefficientSha256, node.segments[0]!.gravitySource?.coefficientSha256);
      assert.deepEqual(done.events.map(event => event.kind), node.events.map(event => event.kind), name + " event types");
      done.events.forEach((event, index) => assert.ok(Math.abs(event.tdb.secondsSinceJ2000 - node.events[index]!.tdb.secondsSinceJ2000) < 1e-6, name + " event time"));
    } else assert.deepEqual(done.events, node.events, name + " events");
    assert.deepEqual(progress, Array.from({ length: node.segments.length + 1 }, (_, index) => index), name);
    const samples = node.segments.flatMap(segment => segment.trajectory.samples);
    const expected = samples.flatMap(sample => [
      sample.tdb.secondsSinceJ2000, ...sample.pos, ...sample.vel, sample.massKg, ...sample.thrustN, ...sample.attitude,
    ]);
    const actual = chunks.flat();
    assert.equal(actual.length, expected.length, name);
    if (usesOrientation) {
      let maxPositionM = 0, maxVelocityMPerSec = 0;
      for (let start = 0; start < expected.length; start += 15) {
        assert.equal(actual[start], expected[start], name + " sample epoch");
        const distance = (offset: number) => Math.hypot(...[0, 1, 2].map(i =>
          actual[start + offset + i]! - expected[start + offset + i]!)) * 1000;
        maxPositionM = Math.max(maxPositionM, distance(1));
        maxVelocityMPerSec = Math.max(maxVelocityMPerSec, distance(4));
      }
      assert.ok(maxPositionM < 1e-3 && maxVelocityMPerSec < 1e-6, JSON.stringify({ name, maxPositionM, maxVelocityMPerSec }));
      return { id: node.id, revision: node.revision, samples: samples.length, events: node.events.length, chunks: chunks.length,
        maxPositionM, maxVelocityMPerSec, gravitySource: done.segments[0]!.gravitySource };
    }
    const mismatch = actual.findIndex((value, index) => !Object.is(value, expected[index]));
    assert.equal(mismatch, -1, name + " sample value " + mismatch + ": Edge=" + actual[mismatch] + ", Node=" + expected[mismatch]);
    return { id: node.id, revision: node.revision, samples: samples.length, float64Values: expected.length,
      events: node.events.length, chunks: chunks.length, differingValues: 0 };
  });
  assert.equal(orientationRequests, 1, "Earth orientation is downloaded once per worker");
  const retainedGrowthBytes = edge.workerHeap.after - edge.workerHeap.before;
  assert.ok(retainedGrowthBytes < 2 * 1024 * 1024, "Worker retained heap growth exceeds 2 MiB: " + retainedGrowthBytes);
  assert.deepEqual(edge.mainThreadLongTasksMs, []);
  console.log(JSON.stringify({
    browser: browser.version(), comparisons, thirdBodies: { moon: moonCheck, marsBarycenter: marsCheck },
    marsOem: { segments: parsedMars.segments.length, samples: parsedMars.segments.reduce((sum, leg) => sum + leg.states.length, 0) },
    targeting: { seedDurationS: 150, resolvedDurationS, residualM: targetResult.program.targeting[0]!.solution.residuals[0],
      float64Values: targetSamples.length, oemSourceHash: parsedOem.provenance.sourceHash,
      rejectedStatus: rejected.status, rejectedChunks: edge.rejected.chunks.length,
      cancelledChunks: edge.cancelledTarget.chunks.length },
    gmat,
    cancelledDuringLeg: true, orientationRequests, workerHeap: { ...edge.workerHeap, retainedGrowthBytes }, mainThreadLongTasksMs: edge.mainThreadLongTasksMs,
  }, null, 2));
} finally {
  await browser?.close();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
