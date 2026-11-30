import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { TdbTime } from "../app/lib/astro/contract";
import type { ArtemisReplay } from "../app/lib/flight/artemisReplay";
import type { MissionRun } from "../app/lib/flight/missionRuntime";
import type { MissionScript } from "../app/lib/flight/missionScript";
import { writeGmatStartup } from "./gmat-startup.mts";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { GMAT_J2000_TDB_MOD_JULIAN, exportMissionGmatScript, exportMissionOem, parseMissionOem } =
  require("../app/lib/flight/missionOem.ts") as typeof import("../app/lib/flight/missionOem");
const { runMissionScript } = require("../app/lib/flight/missionRuntime.ts") as typeof import("../app/lib/flight/missionRuntime");
const { missionEphemerisBodyIds } = require("../app/lib/flight/missionScript.ts") as typeof import("../app/lib/flight/missionScript");
const { createArtemisPlayback } = require("../app/lib/flight/flightPlayback.ts") as typeof import("../app/lib/flight/flightPlayback");

const { values } = parseArgs({ options: {
  check: { type: "boolean" }, "run-gmat": { type: "boolean" }, "write-curves": { type: "string" },
} });
if (values["write-curves"]) assert.ok(values["run-gmat"], "--write-curves requires --run-gmat");
const gmatConsole = resolve(process.env.GMAT_CONSOLE_PATH ?? "D:/SolarSimData/reference/gmat/R2026a/bin/GmatConsole.exe");
const gmatBin = dirname(gmatConsole);
const startupPath = join(gmatBin, "gmat_startup_file.txt");
const creationDateUtc = "2026-11-29T00:00:00Z";
const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const tdb = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });

const mixedPointMass: MissionScript = {
  id: "f10-e-mixed-point-mass",
  revision: 1,
  epochTdbS: 600_000_000.125,
  frame: "ICRF",
  origin: { bodyId: "earth" },
  spacecraft: { dryMassKg: 80 },
  initialState: { positionM: [7_000_000, 80_000, 500], velocityMPerSec: [-100, 7_550, 120], massKg: 120 },
  forceModel: { central: { muM3PerSec2: 3.986004418e14, radiusM: 6_378_137 } },
  integrator: { relativeTolerance: 1e-13, maxStepS: 10 },
  segments: [
    { id: "coast", kind: "propagate", endS: 300, sampleTimesS: [0, 45.25, 173.125, 300] },
    { id: "impulse", kind: "impulsive-burn", endS: 300, deltaVMPerSec: [0.1, -2, 0.25], ispS: 300 },
    { id: "finite", kind: "finite-burn", endS: 370, thrustN: [2, -3, 9], ispS: 310, sampleStepS: 15 },
    { id: "coast-after", kind: "propagate", endS: 600, sampleStepS: 60 },
  ],
};

function checkOem(run: MissionRun) {
  const options = { run, creationDateUtc };
  const message = exportMissionOem(options);
  assert.equal(exportMissionOem(options), message);
  const decoded = parseMissionOem(message, run.scriptSha256);
  assert.deepEqual(decoded.events, JSON.parse(JSON.stringify(run.events)));
  assert.equal(decoded.provenance.ephemerisRevision, run.ephemerisRevision);
  assert.equal(decoded.segments.length, run.segments.length);
  for (const [index, { id, kind, trajectory }] of run.segments.entries()) {
    const segment = decoded.segments[index]!;
    assert.deepEqual([segment.id, segment.kind, segment.center, segment.frame, segment.timeSystem], [id, kind, trajectory.origin, "ICRF", "TDB"]);
    assert.deepEqual(segment.states, trajectory.samples.map(({ tdb, pos, vel }) => ({
      tdb, posKm: pos.map(value => value === 0 ? 0 : value), velKmPerSec: vel.map(value => value === 0 ? 0 : value),
    })));
  }
  return { status: "passed", segments: decoded.segments.length, samples: decoded.segments.reduce((sum, segment) => sum + segment.states.length, 0),
    events: decoded.events.length, sourceHash: decoded.provenance.sourceHash, oemSha256: sha256(message) };
}

type Limits = { epochS: number; positionM: number; velocityMPerSec: number; massKg: number };
type CurveRow = [number, number, number | null, number | null];
const curves = new Map<string, {
  id: string; scriptSha256: string; gmatScriptSha256: string; gmatCsvSha256: string;
  archiveSha256: string | null; series: { segmentId: string; rows: CurveRow[] }[];
}>();

function runGmat(script: MissionScript, mission: MissionRun, limits: Limits, ephemerisSpkPath?: string, clock: "native" | "tdb" = "native") {
  const temporaryParent = realpathSync(tmpdir());
  const scratch = mkdtempSync(join(temporaryParent, "orbit-atlas-f10-e-"));
  try {
    const isolatedStartup = writeGmatStartup(gmatBin, scratch, clock === "tdb");
    const scriptPath = join(scratch, "mission.script");
    const reportFile = "samples.csv";
    const contents = exportMissionGmatScript(script, { outputFileName: reportFile, ephemerisSpkPath, clock });
    writeFileSync(scriptPath, contents);
    const execution = spawnSync(gmatConsole, [
      "--startup_file", isolatedStartup, "--logfile", join(scratch, "gmat.log"), "--run", scriptPath,
    ], { cwd: gmatBin, encoding: "utf8", timeout: clock === "tdb" ? 720_000 : 45_000, maxBuffer: 4 * 1024 ** 2, windowsHide: true });
    if (execution.error) throw execution.error;
    const consoleText = execution.stdout + execution.stderr;
    if (execution.status !== 0 || !/Mission run completed/u.test(consoleText)) {
      throw new Error(`GMAT execution failed (exit ${execution.status}): ${consoleText.trim().split(/\r?\n/u).slice(-14).join("\n")}`);
    }
    assert.match(consoleText, /GMAT[^\r\n]*R2026a/iu, "GMAT R2026a banner missing");
    if (ephemerisSpkPath) {
      assert.match(consoleText, /Successfully set Planetary Source to use: SPICE/u);
      assert.ok(consoleText.replaceAll("\\", "/").includes("Kernel " + ephemerisSpkPath.replaceAll("\\", "/") + " has been loaded."));
    }
    const csv = readFileSync(join(scratch, reportFile));
    const rows = csv.toString("utf8").trim().split(/\r?\n/u).map(line => {
      const fields = line.split(",").map(field => field.trim());
      assert.ok(fields.length === 9 && fields.every(field => field && Number.isFinite(Number(field))), "Malformed GMAT CSV row");
      return fields.map(Number);
    });
    const max = { epochS: 0, positionM: 0, velocityMPerSec: 0, massKg: 0, burnEventEpochS: 0 };
    const segmentErrors = [];
    const publishCurve = !!values["write-curves"] && (script.id === "artemis-opf" || script.id === "earth-mars-2028");
    const series: { segmentId: string; rows: CurveRow[] }[] = [];
    const archiveBytes = publishCurve && script.id === "artemis-opf" ? readFileSync(join(
      process.env.SOLAR_SIM_ARTEMIS_DIR ?? "D:/SolarSimData/missions/artemis-i", "artemis-i-replay.json",
    )) : null;
    const archive = archiveBytes ? createArtemisPlayback(JSON.parse(archiveBytes.toString("utf8")) as ArtemisReplay) : null;
    let rowIndex = 0;
    let burnEventsChecked = 0;
    const rowTdb = (row: number[]) => (row[1]! - GMAT_J2000_TDB_MOD_JULIAN) * 86_400;
    for (const [segmentIndex, { id, trajectory }] of mission.segments.entries()) {
      const firstRow = rowIndex;
      let startPositionM = 0, endPositionM = 0, segmentMaxPositionM = 0, segmentMaxVelocityMPerSec = 0;
      const curve: CurveRow[] = [];
      for (const sample of trajectory.samples) {
        const row = rows[rowIndex++];
        assert.equal(row?.[0], segmentIndex + 1, "Unexpected GMAT report segment index");
        const positionM = Math.hypot(...sample.pos.map((value, axis) => (value - row![2 + axis]!) * 1000));
        const velocityMPerSec = Math.hypot(...sample.vel.map((value, axis) => (value - row![5 + axis]!) * 1000));
        if (rowIndex === firstRow + 1) startPositionM = positionM;
        endPositionM = positionM;
        segmentMaxPositionM = Math.max(segmentMaxPositionM, positionM);
        segmentMaxVelocityMPerSec = Math.max(segmentMaxVelocityMPerSec, velocityMPerSec);
        max.epochS = Math.max(max.epochS, Math.abs(rowTdb(row!) - sample.tdb.secondsSinceJ2000));
        max.positionM = Math.max(max.positionM, positionM);
        max.velocityMPerSec = Math.max(max.velocityMPerSec, velocityMPerSec);
        max.massKg = Math.max(max.massKg, Math.abs(sample.massKg - row![8]!));
        if (publishCurve) {
          const timeS = sample.tdb.secondsSinceJ2000;
          const reference = archive?.stateAt(timeS);
          const archivePositionM = reference ? Math.hypot(...sample.pos.map((value, axis) => (value - reference.posKm[axis]!) * 1000)) : null;
          const gmatArchivePositionM = reference ? Math.hypot(...reference.posKm.map((value, axis) => (value - row![2 + axis]!) * 1000)) : null;
          curve.push([timeS, positionM, archivePositionM, gmatArchivePositionM]);
        }
      }
      for (const event of trajectory.events) {
        if (event.kind !== "burn-start" && event.kind !== "burn-end") continue;
        assert.equal(event.label, id, "Expected a scheduled burn boundary");
        const sampleIndex = trajectory.samples.findIndex(sample => sample.tdb.secondsSinceJ2000 === event.tdb.secondsSinceJ2000);
        assert.ok(sampleIndex >= 0, "Benchmark must sample each commanded burn boundary: " + id);
        const row = rows[firstRow + sampleIndex]!;
        max.burnEventEpochS = Math.max(max.burnEventEpochS, Math.abs(rowTdb(row) - event.tdb.secondsSinceJ2000));
        burnEventsChecked++;
      }
      segmentErrors.push({ id, startPositionM, endPositionM, maxPositionM: segmentMaxPositionM, maxVelocityMPerSec: segmentMaxVelocityMPerSec });
      if (publishCurve) series.push({ segmentId: id, rows: curve });
    }
    assert.equal(rows.length, rowIndex, "Unexpected extra GMAT sampling rows");
    const withinLimits = max.epochS <= limits.epochS && max.burnEventEpochS <= limits.epochS &&
      max.positionM <= limits.positionM && max.velocityMPerSec <= limits.velocityMPerSec && max.massKg <= limits.massKg;
    if (publishCurve && withinLimits) curves.set(script.id, {
      id: script.id, scriptSha256: mission.scriptSha256, gmatScriptSha256: sha256(contents),
      gmatCsvSha256: sha256(csv), archiveSha256: archiveBytes ? sha256(archiveBytes) : null, series,
    });
    return { status: withinLimits ? "passed" : "out-of-tolerance", clock, rows: rows.length, burnEventsChecked, max, limits, segmentErrors,
      scriptSha256: sha256(contents), csvSha256: sha256(csv) };
  } finally {
    assert.equal(dirname(realpathSync(scratch)), temporaryParent, "GMAT scratch directory is no longer in the system temp directory");
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function checkPreset(preset: "artemis-opf" | "earth-mars-2028", limits: Limits) {
  const presetFile = new URL("../app/lib/flight/fixtures/f10-" + preset + ".json", import.meta.url);
  if (!existsSync(presetFile)) return { status: "unavailable", reason: "F10 mission preset is missing", preset };
  const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
    join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
  if (!existsSync(kernelPath)) return { status: "unavailable", reason: "Local DE440s SPK is missing", path: kernelPath };
  const kernelBytes = readFileSync(kernelPath);
  const ephemerisSha256 = sha256(kernelBytes);
  assert.equal(ephemerisSha256, DE440S_METADATA.sha256, "F10 reference DE440s SHA-256 mismatch");
  const script = JSON.parse(readFileSync(presetFile, "utf8")) as MissionScript;
  const evaluator = new De440Evaluator(parseDe440Kernel(kernelBytes), {
    bodyIds: missionEphemerisBodyIds(script), frame: script.frame, center: "SSB",
    start: tdb(script.epochTdbS), end: tdb(script.epochTdbS + script.segments.at(-1)!.endS),
  }, DE440S_METADATA.revision);
  const run = await runMissionScript(script, { ephemeris: evaluator });
  assert.equal(run.events.filter(event => event.kind.startsWith("burn-")).length, preset === "artemis-opf" ? 2 : 4);
  const clock = preset === "earth-mars-2028" ? "tdb" : "native";
  return { oem: checkOem(run), ephemerisSha256, ...runGmat(script, run, limits, kernelPath, clock) };
}

const mission = await runMissionScript(mixedPointMass);
const oem = checkOem(mission);
const gmatScript = exportMissionGmatScript(mixedPointMass);
assert.equal(exportMissionGmatScript(mixedPointMass), gmatScript);
const cases: Record<string, { status: string; reason?: string }> = {
  mixedPointMass: { status: "not-run" },
  artemisOpf: { status: "not-run" },
  earthMars2028: { status: "not-run" },
};
const installed = existsSync(gmatConsole) && existsSync(startupPath);
let gmatStatus = installed ? "not-run" : "unavailable";
if (values["run-gmat"]) {
  if (installed) {
    for (const [name, check] of Object.entries({
      mixedPointMass: () => runGmat(mixedPointMass, mission, { epochS: 0.001, positionM: 1, velocityMPerSec: 0.001, massKg: 1e-5 }),
      artemisOpf: () => checkPreset("artemis-opf", { epochS: 0.001, positionM: 1, velocityMPerSec: 0.01, massKg: 0.02 }),
      earthMars2028: () => checkPreset("earth-mars-2028", { epochS: 0.001, positionM: 20, velocityMPerSec: 0.02, massKg: 1e-5 }),
    })) {
      try { cases[name] = await check(); }
      catch (error) { cases[name] = { status: "failed", reason: error instanceof Error ? error.message : String(error) }; }
    }
    gmatStatus = Object.values(cases).every(result => result.status === "passed") ? "passed" : "failed";
  }
  if (gmatStatus !== "passed") process.exitCode = 1;
}
if (values["write-curves"] && gmatStatus === "passed") {
  assert.equal(curves.size, 2);
  const data = {
    frame: "ICRF", timeScale: "TDB", de440Sha256: DE440S_METADATA.sha256, tool: "GMAT R2026a",
    columns: ["tdbSeconds", "positionVsGmatM", "positionVsArchiveM", "gmatVsArchiveM"], comparisons: [...curves.values()],
  };
  writeFileSync(resolve(values["write-curves"]), JSON.stringify(data).replaceAll("],[", "],\n[") + "\n");
}
console.log(JSON.stringify({
  oem, gmatScript: { status: "generated", sha256: sha256(gmatScript) },
  gmat: { status: gmatStatus, console: gmatConsole, cases },
}, null, 2));
