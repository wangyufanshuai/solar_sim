import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { TrajectorySample, Vec3 } from "../app/lib/astro/contract";
import type { ArtemisReplay } from "../app/lib/flight/artemisReplay";
import type { MissionGravitySelection } from "../app/lib/flight/missionEnvironment";
import type { MissionScript } from "../app/lib/flight/missionScript";

const require = createRequire(import.meta.url);
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { decodeMissionOrientation, missionOrientationManifest } =
  require("../app/lib/astro/missionOrientation.ts") as typeof import("../app/lib/astro/missionOrientation");
const { artemisBenchmarkBodies, buildArtemisEngineeringBenchmark } =
  require("../app/lib/flight/artemisEngineering.ts") as typeof import("../app/lib/flight/artemisEngineering");
const { runMissionScript } = require("../app/lib/flight/missionRuntime.ts") as typeof import("../app/lib/flight/missionRuntime");
const { norm, scale, subtract } = require("../app/lib/flight/planetaryConics.ts") as typeof import("../app/lib/flight/planetaryConics");

const mode = process.argv[2] ?? "--check";
assert.ok(mode === "--check" || mode === "--write", "Use --check or --write");
const root = resolve(import.meta.dirname, "..");
const earth = { bodyId: "earth" } as const;
const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const replayBytes = readFileSync(join(process.env.SOLAR_SIM_ARTEMIS_DIR ?? "D:/SolarSimData/missions/artemis-i", "artemis-i-replay.json"));
const replay = JSON.parse(replayBytes.toString("utf8")) as ArtemisReplay;
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const kernelBytes = readFileSync(kernelPath);
const de440Sha256 = sha(kernelBytes);
const ephemeris = new De440Evaluator(parseDe440Kernel(kernelBytes), {
  bodyIds: artemisBenchmarkBodies.map(body => body.id), frame: "ICRF", center: earth,
  start: replay.trajectory.samples[0]!.tdb, end: replay.trajectory.samples.at(-1)!.tdb,
}, de440Sha256);
const { coast } = buildArtemisEngineeringBenchmark(replay, ephemeris);
const epochTdbS = coast.initial.tdb.secondsSinceJ2000;

const orientationBytes = Uint8Array.from(readFileSync(join(root, "public", missionOrientationManifest.url)));
assert.equal(sha(orientationBytes), missionOrientationManifest.sha256);
const orientation = decodeMissionOrientation(orientationBytes);
const orientations = { axesAt: orientation.bodyFixedAxesAt, revision: missionOrientationManifest.sha256 };
const spacecraft = { dryMassKg: 1 };
const gravity = { muM3PerSec2: artemisBenchmarkBodies.find(body => body.id === "earth")!.gmKm3PerSec2 * 1e9, radiusM: 6_378_137 };
const thirdBodies = artemisBenchmarkBodies.filter(body => body.id !== "earth")
  .map(body => ({ id: body.id, muM3PerSec2: body.gmKm3PerSec2 * 1e9 }));
const sampleTimesS = coast.reference.map(state => state.tdb.secondsSinceJ2000 - epochTdbS);
async function harmonicCoast(gravityField: MissionGravitySelection) {
  const script: MissionScript = {
    id: "artemis-coast", revision: 1, frame: "ICRF", epochTdbS, origin: earth, spacecraft,
    initialState: { positionM: scale(coast.initial.posKm, 1000), velocityMPerSec: scale(coast.initial.velKmPerSec, 1000), massKg: 1 },
    forceModel: { central: gravity, thirdBodies, gravityField },
    integrator: { maxStepS: 120, relativeTolerance: 1e-12 },
    segments: [{ kind: "propagate", id: "coast", endS: sampleTimesS.at(-1)!, sampleTimesS }],
  };
  const result = await runMissionScript(script, { ephemeris, orientations });
  return result.segments[0]!;
}
const j2 = await harmonicCoast({ body: "earth", degree: 2, order: 0 });
const high = await harmonicCoast({ body: "earth", degree: 8, order: 8 });
const baseline = coast.trajectory.samples;

const gmatRun = spawnSync(process.execPath, ["--import", "tsx", "scripts/validate-artemis-engineering.mts", "--check"],
  { cwd: root, encoding: "utf8", maxBuffer: 2 * 1024 ** 2, timeout: 120_000, windowsHide: true });
assert.ifError(gmatRun.error);
assert.equal(gmatRun.status, 0, gmatRun.stderr);
const { runDirectory } = JSON.parse(gmatRun.stdout) as { runDirectory: string };
const gmatCsv = readFileSync(join(runDirectory, "coast.csv"));
const gmatRows = gmatCsv.toString("utf8").trim().split(/\r?\n/u).map(line => line.split(",").map(Number));
const { gmat, source } = JSON.parse(readFileSync(join(root, "docs/handoff/f7-artemis-engineering-report.json"), "utf8")) as {
  gmat: { tool: string; executableSha256: string; coast: { worstPosition: { positionErrorM: number } } };
  source: { horizons: string; replaySha256: string; de440sSha256: string };
};
assert.equal(source.replaySha256, sha(replayBytes));
assert.equal(source.de440sSha256, de440Sha256);
assert.equal(baseline.length, 721);
assert.equal(gmatRows.length, baseline.length);
assert.equal(j2.trajectory.samples.length, baseline.length);
assert.equal(high.trajectory.samples.length, baseline.length);

const positionError = (a: Vec3, b: Vec3) => 1000 * norm(subtract(a, b));
const rows = coast.reference.map(({ tdb, posKm }, i) => {
  const gmatRow = gmatRows[i]!;
  const gmPos: Vec3 = [gmatRow[1]!, gmatRow[2]!, gmatRow[3]!];
  assert.ok(gmatRow.length === 8 && gmatRow.every(Number.isFinite));
  assert.ok(Math.abs((gmatRow[0]! - 21_545) * 86_400 - tdb.secondsSinceJ2000) < 0.001);
  const points: TrajectorySample[] = [baseline[i]!, j2.trajectory.samples[i]!, high.trajectory.samples[i]!];
  for (const point of points) assert.deepEqual(point.tdb, tdb);
  return [tdb.secondsSinceJ2000, ...points.map(point => positionError(point.pos, posKm)),
    positionError(gmPos, posKm), positionError(points[0]!.pos, gmPos)];
});
assert.equal(Math.max(...rows.map(row => row[5]!)), gmat.coast.worstPosition.positionErrorM);
const summary = [6, 12, 24].map(hours => {
  const i = hours * 30;
  assert.equal(rows[i]![0]! - epochTdbS, hours * 3600);
  return { hours, rowIndex: i };
});
const path = join(root, "app/lib/flight/fixtures/artemis-coast-comparison.json");
const receipt = {
  id: "artemis-coast-24h", origin: earth, frame: "ICRF", timeScale: "TDB", epochTdbS,
  columns: ["tdbSeconds", "pointMassVsArchiveM", "j2VsArchiveM", "harmonics8x8VsArchiveM", "gmatVsArchiveM", "pointMassVsGmatM"],
  source: {
    archive: source.horizons, archiveSha256: source.replaySha256, de440Sha256,
    gmat: gmat.tool, gmatExecutableSha256: gmat.executableSha256, gmatCsvSha256: sha(gmatCsv),
    j2: j2.gravitySource, harmonics: high.gravitySource,
  },
  summary, rows,
};
const contents = JSON.stringify(receipt).replace(',"rows":[', ',\n"rows":[\n').replaceAll("],[", "],\n[") + "\n";
if (mode === "--write") writeFileSync(path, contents);
else assert.equal(readFileSync(path, "utf8").replaceAll("\r\n", "\n"), contents);
console.log(JSON.stringify({ rows: rows.length, columns: receipt.columns, horizons: summary.map(({ hours, rowIndex }) => ({
  hours, residualsM: rows[rowIndex]!.slice(1),
})), maxPointMassVsGmatM: gmat.coast.worstPosition.positionErrorM }, null, 2));
