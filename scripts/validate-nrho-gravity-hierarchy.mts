import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { iauRotation } = require("../app/lib/astro/iauOrientation.ts") as typeof import("../app/lib/astro/iauOrientation");
const { gravityForMission } = require("../app/lib/flight/missionEnvironment.ts") as typeof import("../app/lib/flight/missionEnvironment");
const { correctNrho92, earthMoonIcrfAxes, EARTH_MOON_CR3BP_PARAMETERS } = require("../app/lib/flight/cr3bp.ts") as typeof import("../app/lib/flight/cr3bp");
const { thirdBodyForceFromEphemeris } = require("../app/lib/flight/ephemerisForces.ts") as typeof import("../app/lib/flight/ephemerisForces");
const { integrateSpacecraftTrajectory } = require("../app/lib/flight/spacecraftDynamics.ts") as typeof import("../app/lib/flight/spacecraftDynamics");

const root = resolve(import.meta.dirname, "..");
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const reportPath = join(root, "docs/handoff/f7-nrho-gravity-hierarchy-report.json");
const kernelBytes = readFileSync(kernelPath);
const kernelSha256 = createHash("sha256").update(kernelBytes).digest("hex");
const kernel = parseDe440Kernel(kernelBytes);
const correction = correctNrho92();
const periodS = correction.periodNormalized * EARTH_MOON_CR3BP_PARAMETERS.timeUnitS;
const evaluator = new De440Evaluator(kernel, {
  start: { scale: "TDB", secondsSinceJ2000: 0 }, end: { scale: "TDB", secondsSinceJ2000: periodS },
  bodyIds: ["earth", "moon", "sun", "earth-moon-barycenter"], frame: "ICRF", center: { bodyId: "earth" },
}, "de440s-2020-12-21");
const lunar = evaluator.bodyState("moon", { scale: "TDB", secondsSinceJ2000: 0 }, "ICRF", { bodyId: "earth" });
const axes = earthMoonIcrfAxes(lunar.posKm, lunar.velKmPerSec);
const mu = EARTH_MOON_CR3BP_PARAMETERS.massParameter;
const [axisX, axisY, axisZ] = axes;
const rotate = (x: number, y: number, z: number, scale: number) => [
  scale * (x * axisX[0] + y * axisY[0] + z * axisZ[0]), scale * (x * axisX[1] + y * axisY[1] + z * axisZ[1]), scale * (x * axisX[2] + y * axisY[2] + z * axisZ[2]),
] as [number, number, number];
const craft = require("../app/lib/flight/cr3bp.ts").sampleCr3bpState(correction.initialState, 0, axes);
const earthBary = rotate(-mu, 0, 0, EARTH_MOON_CR3BP_PARAMETERS.distanceKm);
const earthBaryV = rotate(0, -mu, 0, EARTH_MOON_CR3BP_PARAMETERS.velocityUnitKmPerSec);
const initialState = {
  positionM: craft.positionIcrfKm.map((v: number, i: number) => (v - earthBary[i]!) * 1000) as [number, number, number],
  velocityMPerSec: craft.velocityIcrfKmPerSec.map((v: number, i: number) => (v - earthBaryV[i]!) * 1000) as [number, number, number], massKg: 1,
};
const orientation = { revision: "PCK00011", axesAt: (body: "earth" | "moon", tdbSeconds: number) => {
  const matrix = iauRotation(body, tdbSeconds).matrix;
  return { x: [matrix[0], matrix[3], matrix[6]] as [number, number, number], y: [matrix[1], matrix[4], matrix[7]] as [number, number, number], z: [matrix[2], matrix[5], matrix[8]] as [number, number, number] };
} };
const thirdBodies = [thirdBodyForceFromEphemeris(evaluator, "moon", "earth", DE440_GM[301]!), thirdBodyForceFromEphemeris(evaluator, "sun", "earth", DE440_GM[10]!)];
const fields = [
  { id: "point-mass", central: { muM3PerSec2: DE440_GM[399]!, radiusM: 6_378_137 } },
  { id: "earth-j2", central: { ...gravityForMission({ body: "earth", degree: 2, order: 0 }, { bodyId: "earth" }, "ICRF", orientation).field, radiusM: 6_378_137 } },
  { id: "earth-8x8", central: { ...gravityForMission({ body: "earth", degree: 8, order: 8 }, { bodyId: "earth" }, "ICRF", orientation).field, radiusM: 6_378_137 } },
] as const;
const run = (entry: typeof fields[number]) => {
  const result = integrateSpacecraftTrajectory({
    craftId: "nrho-gravity-hierarchy", epochTdbSeconds: 0, initialState, sampleTimesS: [0, periodS],
    model: { central: entry.central, thirdBodies, dryMassKg: 1, thrust: () => ({ thrustN: [0, 0, 0] as [number, number, number], ispS: 300 }) },
    frame: "ICRF", origin: { bodyId: "earth" }, integrator: { relativeTolerance: 2.5e-12, absoluteTolerance: [1e-3, 1e-3, 1e-3, 1e-9, 1e-9, 1e-9, 1e-12], maxStepS: 180 },
  });
  const sample = result.trajectory.samples.at(-1)!;
  return { id: entry.id, positionM: sample.pos.map(v => v * 1000), velocityMPerSec: sample.vel.map(v => v * 1000), diagnostics: result.diagnostics };
};
const results = fields.map(run);
const baseline = results[0]!;
const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(...a.map((v, i) => v - b[i]!));
const rows = results.map(row => ({
  id: row.id, acceptedSteps: row.diagnostics.acceptedSteps, rejectedSteps: row.diagnostics.rejectedSteps,
  positionDifferenceFromPointMassM: distance(row.positionM, baseline.positionM),
  velocityDifferenceFromPointMassMPerSec: distance(row.velocityMPerSec, baseline.velocityMPerSec),
}));
assert.equal(rows[0]!.positionDifferenceFromPointMassM, 0);
assert.ok(rows.every(row => row.rejectedSteps === 0));
const report = {
  schema: "f7-nrho-gravity-hierarchy-v1",
  source: { kernelPath, kernelBytes: kernelBytes.length, kernelSha256, revision: "de440s-2020-12-21", epochTdbSeconds: 0, frame: "Earth-centred ICRF" },
  model: { durationS: periodS, thirdBodies: ["moon", "sun"], commonInitialState: true, earthFields: ["point-mass DE440 GM", "Earth degree 2/order 0 C20", "Earth fully-normalized 8x8"], omissions: ["Moon harmonics", "SRP", "atmosphere", "thrust"] },
  rows,
};
const output = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--write")) writeFileSync(reportPath, output);
else assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), output);
console.log(JSON.stringify(report, null, 2));
