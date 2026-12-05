import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const {
  correctNrho92, earthMoonIcrfAxes, EARTH_MOON_CR3BP_PARAMETERS,
} = require("../app/lib/flight/cr3bp.ts") as typeof import("../app/lib/flight/cr3bp");
const { thirdBodyForceFromEphemeris } = require("../app/lib/flight/ephemerisForces.ts") as typeof import("../app/lib/flight/ephemerisForces");
const { integrateSpacecraftTrajectory } = require("../app/lib/flight/spacecraftDynamics.ts") as typeof import("../app/lib/flight/spacecraftDynamics");
const { createFixedMassSpacecraftModel, propagateVariational } = require("../app/lib/flight/stateTransitionMatrix.ts") as typeof import("../app/lib/flight/stateTransitionMatrix");

const root = resolve(import.meta.dirname, "..");
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const reportPath = join(root, "docs/handoff/f7-nrho-sensitivity-report.json");
const kernelBytes = readFileSync(kernelPath);
const kernelSha256 = createHash("sha256").update(kernelBytes).digest("hex");
const kernel = parseDe440Kernel(kernelBytes);
const correction = correctNrho92();
const periodS = correction.periodNormalized * EARTH_MOON_CR3BP_PARAMETERS.timeUnitS;
const epochTdbSeconds = 0;
const evaluator = new De440Evaluator(kernel, {
  start: { scale: "TDB", secondsSinceJ2000: epochTdbSeconds },
  end: { scale: "TDB", secondsSinceJ2000: periodS },
  bodyIds: ["earth", "moon", "sun", "earth-moon-barycenter"],
  frame: "ICRF",
  center: { bodyId: "earth" },
}, "de440s-2020-12-21");
const lunar = evaluator.bodyState("moon", { scale: "TDB", secondsSinceJ2000: 0 }, "ICRF", { bodyId: "earth" });
const axes = earthMoonIcrfAxes(lunar.posKm, lunar.velKmPerSec);
const mu = EARTH_MOON_CR3BP_PARAMETERS.massParameter;
const [axisX, axisY, axisZ] = axes;

function rotatingToIcrf(x: number, y: number, z: number, scale: number): [number, number, number] {
  return [
    scale * (x * axisX[0] + y * axisY[0] + z * axisZ[0]),
    scale * (x * axisX[1] + y * axisY[1] + z * axisZ[1]),
    scale * (x * axisX[2] + y * axisY[2] + z * axisZ[2]),
  ];
}

function earthBarycentreState(timeNormalized: number) {
  const cos = Math.cos(timeNormalized), sin = Math.sin(timeNormalized);
  return {
    positionIcrfKm: rotatingToIcrf(-mu * cos, -mu * sin, 0, EARTH_MOON_CR3BP_PARAMETERS.distanceKm),
    velocityIcrfKmPerSec: rotatingToIcrf(mu * sin, -mu * cos, 0, EARTH_MOON_CR3BP_PARAMETERS.velocityUnitKmPerSec),
  };
}

const cr3bp = require("../app/lib/flight/cr3bp.ts") as typeof import("../app/lib/flight/cr3bp");
const cr3bpSample = (state: import("../app/lib/flight/cr3bp").Cr3bpState) => {
  const craft = cr3bp.sampleCr3bpState(state, 0, axes);
  const earth = earthBarycentreState(0);
  return {
    positionM: craft.positionIcrfKm.map((value, index) => (value - earth.positionIcrfKm[index]!) * 1000) as [number, number, number],
    velocityMPerSec: craft.velocityIcrfKmPerSec.map((value, index) => (value - earth.velocityIcrfKmPerSec[index]!) * 1000) as [number, number, number],
  };
};
const seed = cr3bpSample(correction.initialState);
const nominalState = [...seed.positionM, ...seed.velocityMPerSec];
const model = {
  central: { muM3PerSec2: DE440_GM[399]!, radiusM: 6_378_137 },
  thirdBodies: [
    thirdBodyForceFromEphemeris(evaluator, "moon", "earth", DE440_GM[301]!),
    thirdBodyForceFromEphemeris(evaluator, "sun", "earth", DE440_GM[10]!),
  ],
  dryMassKg: 1,
  thrust: () => ({ thrustN: [0, 0, 0] as [number, number, number], ispS: 300 }),
};
const dynamics = createFixedMassSpacecraftModel(model, 1, false);
const integration = {
  relativeTolerance: 2.5e-12,
  absoluteTolerance: [1e-3, 1e-3, 1e-3, 1e-9, 1e-9, 1e-9],
  phiAbsoluteTolerance: 1e-10,
  maxStepS: 180,
};
const variational = propagateVariational({
  initialState: Float64Array.from(nominalState),
  durationS: periodS,
  dynamics,
  finiteDifference: { relativeStep: 1e-6, absoluteStep: [1e-2, 1e-2, 1e-2, 1e-7, 1e-7, 1e-7], maxStep: [1e4, 1e4, 1e4, 1, 1, 1] },
  integrator: integration,
});

function propagate(state: readonly number[]) {
  const result = integrateSpacecraftTrajectory({
    craftId: "nrho-sensitivity",
    epochTdbSeconds,
    initialState: { positionM: [state[0]!, state[1]!, state[2]!], velocityMPerSec: [state[3]!, state[4]!, state[5]!], massKg: 1 },
    sampleTimesS: [0, periodS],
    model,
    frame: "ICRF",
    origin: { bodyId: "earth" },
    integrator: { relativeTolerance: 2.5e-12, absoluteTolerance: [1e-3, 1e-3, 1e-3, 1e-9, 1e-9, 1e-9, 1e-12], maxStepS: 180 },
  });
  const sample = result.trajectory.samples.at(-1)!;
  return [...sample.pos.map(value => value * 1000), ...sample.vel.map(value => value * 1000)];
}

function matVec(matrix: ArrayLike<number>, vector: readonly number[]): number[] {
  return Array.from({ length: 6 }, (_, row) => {
    let value = 0;
    for (let column = 0; column < 6; column++) value += matrix[row * 6 + column]! * vector[column]!;
    return value;
  });
}

function transposeVec(matrix: ArrayLike<number>, vector: readonly number[]): number[] {
  return Array.from({ length: 6 }, (_, column) => {
    let value = 0;
    for (let row = 0; row < 6; row++) value += matrix[row * 6 + column]! * vector[row]!;
    return value;
  });
}

function norm(vector: readonly number[]): number { return Math.hypot(...vector); }

function largestSingularValue(matrix: ArrayLike<number>): number {
  let vector = Array(6).fill(1 / Math.sqrt(6)) as number[];
  for (let iteration = 0; iteration < 32; iteration++) {
    const next = transposeVec(matrix, matVec(matrix, vector));
    const length = norm(next);
    if (!(length > 0)) return 0;
    vector = next.map(value => value / length);
  }
  return norm(matVec(matrix, vector));
}

function randomNormal(seedValue: number): () => number {
  let state = seedValue >>> 0;
  const uniform = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return (((value ^ (value >>> 14)) >>> 0) + 0.5) / 2 ** 32;
  };
  return () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}

const sigma = [100, 100, 100, 1e-4, 1e-4, 1e-4];
const normal = randomNormal(20261204);
const samples = Array.from({ length: 64 }, () => sigma.map(value => value * normal()));
const nonlinearErrors = samples.map(delta => {
  const perturbed = nominalState.map((value, index) => value + delta[index]!);
  const actual = propagate(perturbed);
  const linear = matVec(variational.phi, delta).map((value, index) => variational.x[index]! + value);
  const error = actual.map((value, index) => value - linear[index]!);
  return {
    nonlinearLinearPositionErrorM: norm(error.slice(0, 3)),
    nonlinearLinearVelocityErrorMPerSec: norm(error.slice(3)),
  };
});
const percentile = (values: readonly number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index), upper = Math.ceil(index);
  return sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (index - lower);
};
const maxPositionNonlinearity = Math.max(...nonlinearErrors.map(row => row.nonlinearLinearPositionErrorM));
const maxVelocityNonlinearity = Math.max(...nonlinearErrors.map(row => row.nonlinearLinearVelocityErrorMPerSec));
const report = {
  schema: "f7-nrho-sensitivity-v1",
  source: { kernelPath, kernelBytes: kernelBytes.length, kernelSha256, revision: "de440s-2020-12-21", epochTdbSeconds, frame: "Earth-centred ICRF" },
  model: { durationS: periodS, centralBody: "earth", thirdBodies: ["moon", "sun"], omissions: ["Earth harmonics", "SRP", "atmosphere", "thrust"] },
  nominal: { seedPeriodDays: periodS / 86_400, initialStateSI: nominalState, variationalFinalStateSI: Array.from(variational.x) },
  variational: {
    jacobianSource: variational.diagnostics.jacobianSource,
    acceptedSteps: variational.diagnostics.acceptedSteps,
    rejectedSteps: variational.diagnostics.rejectedSteps,
    maxSingularValueEstimate: largestSingularValue(variational.phi),
    positionRowNormsMPerM: [0, 1, 2].map(row => norm(Array.from({ length: 6 }, (_, column) => variational.phi[row * 6 + column]!))),
    velocityRowNormsPerSec: [3, 4, 5].map(row => norm(Array.from({ length: 6 }, (_, column) => variational.phi[row * 6 + column]!))),
  },
  injection: { sampleCount: samples.length, seed: 20261204, sigmaPositionM: 100, sigmaVelocityMPerSec: 1e-4,
    maxNonlinearLinearPositionErrorM: maxPositionNonlinearity,
    p95NonlinearLinearPositionErrorM: percentile(nonlinearErrors.map(row => row.nonlinearLinearPositionErrorM), 0.95),
    maxNonlinearLinearVelocityErrorMPerSec: maxVelocityNonlinearity,
    p95NonlinearLinearVelocityErrorMPerSec: percentile(nonlinearErrors.map(row => row.nonlinearLinearVelocityErrorMPerSec), 0.95) },
};
assert.ok(report.variational.maxSingularValueEstimate > 1);
assert.ok(report.injection.maxNonlinearLinearPositionErrorM < 0.1);
assert.ok(report.injection.maxNonlinearLinearVelocityErrorMPerSec < 1e-6);
const output = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--write")) writeFileSync(reportPath, output);
else assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), output);
console.log(JSON.stringify(report, null, 2));
