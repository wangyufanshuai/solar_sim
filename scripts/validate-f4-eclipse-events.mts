/** F4: compare the three current playback arcs to CSPICE ANY/FULL intervals. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

import type { TdbTime } from "../app/lib/astro/contract";
import type { EclipseBoundary, EclipseEventSet, EclipseModel } from "../app/lib/flight/eclipseEvents";
import type { MissionReplay, ReplayAncillaryModel } from "../app/lib/flight/missionReplay";

const require = createRequire(import.meta.url);
const { importMission, createMissionReplay } = require("../app/lib/flight/missionReplay.ts") as typeof import("../app/lib/flight/missionReplay");
const { parseTleCatalog, tleEpochAtOffset } = require("../app/lib/flight/tleImport.ts") as typeof import("../app/lib/flight/tleImport");
const { deriveReplayEclipseEvents } = require("../app/lib/flight/eclipseEvents.ts") as typeof import("../app/lib/flight/eclipseEvents");
const { De440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { createDe440EphemerisService } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");

const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const revision = "de440s-2020-12-21";
const model: EclipseModel = {
  shape: "sphere", illumination: "finite-sun-disc", correction: "geometric-NONE", frame: "ICRF",
  sunBodyId: "sun", sunRadiusKm: 695_700, occulterBodyId: "earth", occulterRadiusKm: 6_378.137,
};
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const tdb = (secondsSinceJ2000: number): TdbTime => ({scale: "TDB", secondsSinceJ2000});
const ancillary: ReplayAncillaryModel = {
  status: {mass: "unavailable", thrust: "unavailable", attitude: "unavailable"},
  description: "Only trajectory states are used for geometric eclipse validation",
  sample: () => ({massKg: 1, thrustN: [0, 0, 0], attitude: [0, 0, 0, 1]}),
};

const oemBytes = readFileSync(new URL("./fixtures/iss-oem-excerpt.txt", import.meta.url));
const tleBytes = readFileSync(new URL("./fixtures/mission-catalog.tle", import.meta.url));
const tleText = tleBytes.toString("utf8");
const issOem = importMission({format: "OEM", content: oemBytes.toString("utf8"), sourceReference: "NASA/JSC ISS OEM excerpt (31 states)"});
const { usableStart, usableEnd } = issOem.segments[0]!;
const issEpochs: TdbTime[] = [];
for (let time = usableStart.secondsSinceJ2000; time < usableEnd.secondsSinceJ2000 - 0.06; time += 60) {
  issEpochs.push(tdb(time));
}
issEpochs.push(usableEnd);
const starlinkRecord = parseTleCatalog(tleText).find(record => record.catalogId === "44714");
if (!starlinkRecord) throw new Error("Missing Starlink 44714 in the replay excerpt");

function tleReplay(catalogId: string, epochs: TdbTime[]): MissionReplay {
  const ephemeris = importMission({
    format: "TLE", content: tleText, sourceReference: `CelesTrak GP excerpt, NORAD ${catalogId}`,
    catalogId, epochs,
  });
  return createMissionReplay(ephemeris, {segmentIndex: 0, ancillary});
}

const replays = {
  issOem: createMissionReplay(issOem, {segmentIndex: 0, ancillary}),
  issTle: tleReplay("25544", issEpochs),
  starlinkTle: tleReplay("44714", Array.from({length: 361}, (_, index) => tleEpochAtOffset(starlinkRecord, index * 60))),
};
type ReplayKey = keyof typeof replays;
type ReferenceIntervals = Record<ReplayKey, Record<"ANY" | "FULL", readonly (readonly [number, number])[]>>;

const reference = spawnSync(process.env.CSPICE_PYTHON ?? "python", [
  "scripts/generate-f4-replay-eclipse-reference.py", "--kernel", kernelPath,
], {
  cwd: new URL("..", import.meta.url), encoding: "utf8",
  input: JSON.stringify({
    sunRadiusKm: model.sunRadiusKm,
    earthRadiusKm: model.occulterRadiusKm,
    replays: Object.fromEntries(Object.entries(replays).map(([key, replay]) => [
      key, replay.trajectory.samples.map(({tdb: epoch, pos, vel}) => [epoch.secondsSinceJ2000, ...pos, ...vel]),
    ])),
  }),
});
if (reference.error || reference.status !== 0) throw new Error(reference.error?.message ?? reference.stderr);
const { toolkit, stepS, pck, spherical, earthEllipsoid } = JSON.parse(reference.stdout) as {
  toolkit: string; stepS: number; pck: {file: string; sha256: string};
  spherical: ReferenceIntervals; earthEllipsoid: ReferenceIntervals;
};

function interiorTransitions(intervals: ReferenceIntervals[ReplayKey]["ANY"], result: EclipseEventSet) {
  return intervals.flatMap(([entry, exit]) => [
    ...(entry > result.start.secondsSinceJ2000 ? [{time: entry, kind: "eclipse-in"}] : []),
    ...(exit < result.end.secondsSinceJ2000 ? [{time: exit, kind: "eclipse-out"}] : []),
  ]);
}

const bytes = readFileSync(kernelPath);
const service = createDe440EphemerisService(new De440Kernel(bytes), {revision});
const cases = await Promise.all((Object.keys(replays) as ReplayKey[]).map(async key => {
  const replay = replays[key];
  const samples = replay.trajectory.samples;
  const start = samples[0]!.tdb, end = samples.at(-1)!.tdb;
  const evaluator = await service.prepareWindow({
    start, end, bodyIds: ["sun", "earth"], frame: "ICRF", center: {bodyId: "earth"},
  });
  const result = deriveReplayEclipseEvents(replay, evaluator, {
    start, end, model, scanStepS: 30, timeToleranceS: 0.002, ephemerisRevision: evaluator.window.revision,
  });
  const errors = (["penumbra", "umbra"] as const).map((boundary: EclipseBoundary) => {
    const type = boundary === "penumbra" ? "ANY" : "FULL";
    const expected = interiorTransitions(spherical[key][type], result);
    const ellipsoid = interiorTransitions(earthEllipsoid[key][type], result);
    const derived = result.events.filter(event => event.boundary === boundary);
    const sameSequence = expected.length === derived.length && expected.every((event, index) => event.kind === derived[index]!.kind);
    const maxShapeShiftS = ellipsoid.length === expected.length && ellipsoid.every((event, index) => event.kind === expected[index]!.kind)
      ? Math.max(0, ...expected.map((event, index) => Math.abs(event.time - ellipsoid[index]!.time))) : null;
    const rows = derived.map((event, index) => ({
      kind: event.kind, derivedTdbSeconds: event.tdb.secondsSinceJ2000, cspiceTdbSeconds: expected[index]?.time ?? null,
      signedErrorS: expected[index] ? event.tdb.secondsSinceJ2000 - expected[index]!.time : null,
    }));
    const maximumEndpointErrorS = sameSequence ? Math.max(0, ...rows.map(row => Math.abs(row.signedErrorS!))) : null;
    return {boundary, cspiceType: type, sameSequence, maximumEndpointErrorS, maxShapeShiftS, rows};
  });
  function referencePhase(epoch: TdbTime): "umbra" | "penumbra" | "sunlit" {
    const inside = ([from, to]: readonly [number, number]) => from <= epoch.secondsSinceJ2000 && epoch.secondsSinceJ2000 <= to;
    return spherical[key].FULL.some(inside) ? "umbra" : spherical[key].ANY.some(inside) ? "penumbra" : "sunlit";
  }
  const phasesMatch = result.initialPhase === referencePhase(start) && result.finalPhase === referencePhase(end);
  const passed = phasesMatch && errors.every(error => error.rows.length > 0 && error.sameSequence && error.maximumEndpointErrorS! < 0.1);
  return [key, {passed, stateCount: samples.length, phasesMatch, result, errors}] as const;
}));

const passed = cases.every(([, result]) => result.passed);
const report = {
  passed, model,
  inputs: {kernel: {file: "de440s.bsp", sha256: hash(bytes), revision}, issOemSha256: hash(oemBytes), tleExcerptSha256: hash(tleBytes)},
  reference: {toolkit, algorithm: "gfoclt_c on SPK Type 13 degree-3 ICRF replay states", stepS, pck, spherical, earthEllipsoid},
  missions: Object.fromEntries(cases),
};
for (const [key, {stateCount, result, passed, errors}] of cases) {
  console.log(JSON.stringify({key, stateCount, passed, eventCount: result.events.length, phases: [result.initialPhase, result.finalPhase],
    boundaries: errors.map(({boundary, sameSequence, maximumEndpointErrorS, maxShapeShiftS}) => ({boundary, sameSequence, maximumEndpointErrorS, maxShapeShiftS}))}));
}

if (passed) {
  writeFileSync(new URL("./fixtures/f4-eclipse-events.json", import.meta.url), JSON.stringify(report, null, 2) + "\n");
} else {
  process.exitCode = 1;
}
