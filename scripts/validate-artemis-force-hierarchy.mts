import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { iauRotation } = require("../app/lib/astro/iauOrientation.ts") as typeof import("../app/lib/astro/iauOrientation");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { gravityForMission } = require("../app/lib/flight/missionEnvironment.ts") as typeof import("../app/lib/flight/missionEnvironment");
const { integrateSpacecraftTrajectory } = require("../app/lib/flight/spacecraftDynamics.ts") as typeof import("../app/lib/flight/spacecraftDynamics");

const root = resolve(import.meta.dirname, "..");
const reportPath = join(root, "docs/handoff/f7-artemis-engineering-report.json");
const outputPath = join(root, "docs/handoff/f7-artemis-force-hierarchy-report.json");
const report = JSON.parse(readFileSync(reportPath, "utf8")) as {
  source: { de440sSha256: string };
  coast: { initial: { tdb: { secondsSinceJ2000: number }; posKm: number[]; velKmPerSec: number[] }; horizons: { hours: number }[] };
};
const missionDirectory = process.env.SOLAR_SIM_ARTEMIS_DIR ?? "D:/SolarSimData/missions/artemis-i";
const replay = JSON.parse(readFileSync(join(missionDirectory, "artemis-i-replay.json"), "utf8")) as {
  trajectory: { samples: { tdb: { secondsSinceJ2000: number }; pos: number[]; vel: number[] }[] };
};
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const kernelBytes = readFileSync(kernelPath);
const kernelSha256 = createHash("sha256").update(kernelBytes).digest("hex");
assert.equal(kernelSha256, report.source.de440sSha256);
const kernel = parseDe440Kernel(kernelBytes);
const start = report.coast.initial.tdb.secondsSinceJ2000;
const reference = replay.trajectory.samples
  .filter(sample => sample.tdb.secondsSinceJ2000 >= report.coast.initial.tdb.secondsSinceJ2000)
  .filter(sample => sample.tdb.secondsSinceJ2000 <= report.coast.initial.tdb.secondsSinceJ2000 + 86_400)
  .map(sample => ({ tdb: sample.tdb, posKm: sample.pos, velKmPerSec: sample.vel }));
const end = reference.at(-1)!.tdb.secondsSinceJ2000;
const evaluator = new De440Evaluator(kernel, {
  start: { scale: "TDB", secondsSinceJ2000: start }, end: { scale: "TDB", secondsSinceJ2000: end },
  bodyIds: ["earth", "moon", "sun"], frame: "ICRF", center: { bodyId: "earth" },
}, "de440s-2020-12-21");
const orientation = { revision: "PCK00011", axesAt: (body: "earth" | "moon", tdbSeconds: number) => {
  const matrix = iauRotation(body, tdbSeconds).matrix;
  return { x: [matrix[0], matrix[3], matrix[6]] as [number, number, number], y: [matrix[1], matrix[4], matrix[7]] as [number, number, number], z: [matrix[2], matrix[5], matrix[8]] as [number, number, number] };
} };
const thirdBodies = [
  require("../app/lib/flight/ephemerisForces.ts").thirdBodyForceFromEphemeris(evaluator, "moon", "earth", DE440_GM[301]),
  require("../app/lib/flight/ephemerisForces.ts").thirdBodyForceFromEphemeris(evaluator, "sun", "earth", DE440_GM[10]),
];
const fields = [
  { id: "point-mass", central: { muM3PerSec2: DE440_GM[399], radiusM: 6_378_137 } },
  { id: "earth-j2", central: { ...gravityForMission({ body: "earth", degree: 2, order: 0 }, { bodyId: "earth" }, "ICRF", orientation).field, radiusM: 6_378_137 } },
  { id: "earth-8x8", central: { ...gravityForMission({ body: "earth", degree: 8, order: 8 }, { bodyId: "earth" }, "ICRF", orientation).field, radiusM: 6_378_137 } },
] as const;
const sampleTimesS = [0, 6 * 3600, 12 * 3600, 24 * 3600];
const referenceAtHours = sampleTimesS.map(offset => reference.reduce((best, row) => Math.abs(row.tdb.secondsSinceJ2000 - (start + offset)) < Math.abs(best.tdb.secondsSinceJ2000 - (start + offset)) ? row : best, reference[0]!));
const initialState = { positionM: report.coast.initial.posKm.map(value => value * 1000) as [number, number, number], velocityMPerSec: report.coast.initial.velKmPerSec.map(value => value * 1000) as [number, number, number], massKg: 1 };
const run = (entry: typeof fields[number]) => {
  const result = integrateSpacecraftTrajectory({
    craftId: "artemis-force-hierarchy", epochTdbSeconds: start, initialState, sampleTimesS,
    model: { central: entry.central, thirdBodies, dryMassKg: 1, thrust: () => ({ thrustN: [0, 0, 0] as [number, number, number], ispS: 300 }) },
    frame: "ICRF", origin: { bodyId: "earth" }, integrator: { relativeTolerance: 1e-12, absoluteTolerance: [1e-4, 1e-4, 1e-4, 1e-10, 1e-10, 1e-10, 1e-12], maxStepS: 120 },
  });
  return { id: entry.id, diagnostics: result.diagnostics, samples: result.trajectory.samples };
};
const results = fields.map(run);
const baseline = results[0]!;
const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(...a.map((value, index) => value - b[index]!));
const rows = results.map(result => {
  const errors = result.samples.map((sample, index) => {
    const ref = referenceAtHours[index]!;
    return {
      hours: (ref.tdb.secondsSinceJ2000 - start) / 3600,
      positionErrorM: distance(sample.pos, ref.posKm),
      velocityErrorMPerSec: distance(sample.vel, ref.velKmPerSec),
      positionDifferenceFromPointMassM: distance(sample.pos, baseline.samples[index]!.pos),
      velocityDifferenceFromPointMassMPerSec: distance(sample.vel, baseline.samples[index]!.vel),
    };
  });
  return { id: result.id, diagnostics: result.diagnostics, samples: errors, maxPositionErrorM: Math.max(...errors.map(row => row.positionErrorM)), maxVelocityErrorMPerSec: Math.max(...errors.map(row => row.velocityErrorMPerSec)), maxPositionDifferenceFromPointMassM: Math.max(...errors.map(row => row.positionDifferenceFromPointMassM)), maxVelocityDifferenceFromPointMassMPerSec: Math.max(...errors.map(row => row.velocityDifferenceFromPointMassMPerSec)) };
});
assert.equal(rows[0]!.maxPositionDifferenceFromPointMassM, 0);
assert.ok(rows.every(row => row.diagnostics.rejectedSteps === 0));
const output = JSON.stringify({
  schema: "f7-artemis-force-hierarchy-v1",
  source: { kernelPath, kernelBytes: kernelBytes.length, kernelSha256, sourceReport: reportPath, frame: "Earth-centred ICRF", timeScale: "TDB" },
  model: { arcHours: [6, 12, 24], commonInitialState: true, thirdBodies: ["moon", "sun"], fields: ["point-mass DE440 GM", "Earth degree 2/order 0 C20", "Earth fully-normalized 8x8"], omissions: ["Moon harmonics", "SRP", "atmosphere", "RCS and finite burns"] },
  rows,
}, null, 2) + "\n";
if (process.argv.includes("--write")) writeFileSync(outputPath, output);
else assert.equal(readFileSync(outputPath, "utf8").replaceAll("\r\n", "\n"), output);
console.log(output);
