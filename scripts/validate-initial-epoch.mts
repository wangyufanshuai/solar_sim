import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { SOLAR_SYSTEM_BODIES } = require("../app/data/planetsJ2000.ts") as typeof import("../app/data/planetsJ2000");
const { naifIdForBody } = require("../app/lib/astro/bodyCatalog.ts") as typeof import("../app/lib/astro/bodyCatalog");
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseInitialEpoch } = require("../app/lib/astro/initialEpoch.ts") as typeof import("../app/lib/astro/initialEpoch");
const { buildInitialEpochState, initialEpochWindow, INITIAL_EPOCH_TARGETS } =
  require("../app/lib/astro/initialEpochState.ts") as typeof import("../app/lib/astro/initialEpochState");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { SolarSystemPhysics } = require("../app/lib/solarSystemPhysics.ts") as typeof import("../app/lib/solarSystemPhysics");

const output = resolve("docs/handoff/initial-epoch-validation.json");
const dates = ["2000-01-21", "2024-12-15", "2025-03-14T06:58:41Z"] as const;
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", DE440S_METADATA.fileName));
const bytes = readFileSync(kernelPath);
const sha256 = createHash("sha256").update(bytes).digest("hex");
assert.equal(sha256, DE440S_METADATA.sha256);
const kernel = parseDe440Kernel(bytes);

function spiceState(target: string, tdbSeconds: number): number[] {
  const [vector] = JSON.parse(execFileSync(process.env.SOLAR_SIM_PYTHON || "python", [
    "scripts/flight/sample-deep-space-spk.py", "--kernel", kernelPath,
    "--target", String(naifIdForBody(target)), "--center", "10", "--frame", "ECLIPJ2000",
    "--start=" + tdbSeconds, "--step", "1", "--count", "1",
  ], { encoding: "utf8" })) as number[][];
  assert.equal(vector?.length, 6);
  return vector;
}

function validateEpoch(input: string) {
  const epoch = parseInitialEpoch(input);
  assert.ok(epoch, "valid initial epoch: " + input);
  const evaluator = new De440Evaluator(kernel, initialEpochWindow(epoch.tdb), DE440S_METADATA.revision);
  const state = buildInitialEpochState(evaluator, epoch.tdb);
  const physics = new SolarSystemPhysics({ initialState: state });
  const targets = Object.entries(INITIAL_EPOCH_TARGETS).map(([bodyId, sourceId]) => {
    const anchor = SOLAR_SYSTEM_BODIES.findIndex((body) => body.id === bodyId);
    const indices = SOLAR_SYSTEM_BODIES.flatMap((body, index) =>
      index === anchor || (sourceId.endsWith("-barycenter") && body.osculatingCentralBodyIndex === anchor) ? [index] : []);
    const mass = indices.reduce((sum, i) => sum + physics.mass[i]!, 0);
    const toKm = (values: Float64Array) => [0, 1, 2].map((axis) =>
      indices.reduce((sum, i) => sum + values[i * 3 + axis]! * (physics.mass[i]! / mass), 0) / 1000);
    const posKm = toKm(physics.posM);
    const velKmPerSec = toKm(physics.velM);
    const reference = spiceState(sourceId, epoch.tdb.secondsSinceJ2000);
    const positionErrorKm = Math.hypot(...posKm.map((value, axis) => value - reference[axis]!));
    const velocityErrorKmPerSec = Math.hypot(...velKmPerSec.map((value, axis) => value - reference[axis + 3]!));
    return { bodyId, sourceId, members: indices.map((i) => SOLAR_SYSTEM_BODIES[i]!.id), positionErrorKm, velocityErrorKmPerSec };
  });
  return {
    input, utc: epoch.utc, tdbSecondsSinceJ2000: epoch.tdb.secondsSinceJ2000, targets,
    maxPositionErrorKm: Math.max(...targets.map((t) => t.positionErrorKm)),
    maxVelocityErrorKmPerSec: Math.max(...targets.map((t) => t.velocityErrorKmPerSec)),
  };
}

const cases = dates.map(validateEpoch);
const initializedIds = new Set(cases[0]!.targets.flatMap((t) => t.members));
const report = {
  reference: "NAIF CSPICE spkgeo_c, ECLIPJ2000, geometric heliocentric states",
  kernel: { fileName: DE440S_METADATA.fileName, revision: DE440S_METADATA.revision, byteLength: bytes.length, sha256 },
  acceptance: { positionKm: 1e-5, velocityKmPerSec: 1e-12 },
  j2000FixtureBodyIds: SOLAR_SYSTEM_BODIES.filter((body) => !initializedIds.has(body.id)).map((body) => body.id),
  cases,
};
for (const row of report.cases) {
  assert.ok(row.maxPositionErrorKm < report.acceptance.positionKm &&
    row.maxVelocityErrorKmPerSec < report.acceptance.velocityKmPerSec, JSON.stringify(row));
}
if (process.argv.includes("--check")) {
  assert.deepEqual(JSON.parse(readFileSync(output, "utf8")), report);
} else {
  writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
}
console.log(report.cases.map(({ input, maxPositionErrorKm, maxVelocityErrorKmPerSec }) =>
  ({ input, maxPositionErrorKm, maxVelocityErrorKmPerSec })));
