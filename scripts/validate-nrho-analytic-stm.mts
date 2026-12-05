import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { correctNrho92, earthMoonIcrfAxes, EARTH_MOON_CR3BP_PARAMETERS, sampleCr3bpState } =
  require("../app/lib/flight/cr3bp.ts") as typeof import("../app/lib/flight/cr3bp");
const { thirdBodyForceFromEphemeris } = require("../app/lib/flight/ephemerisForces.ts") as typeof import("../app/lib/flight/ephemerisForces");
const { createFixedMassSpacecraftModel, propagateVariational } =
  require("../app/lib/flight/stateTransitionMatrix.ts") as typeof import("../app/lib/flight/stateTransitionMatrix");

const root = resolve(import.meta.dirname, "..");
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(
  process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris",
  "de440s.bsp",
));
const reportPath = join(root, "docs/handoff/f7-nrho-analytic-stm-report.json");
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
const massParameter = EARTH_MOON_CR3BP_PARAMETERS.massParameter;
const [axisX, axisY, axisZ] = axes;
const rotatingToIcrf = (x: number, y: number, z: number, scale: number): [number, number, number] => [
  scale * (x * axisX[0] + y * axisY[0] + z * axisZ[0]),
  scale * (x * axisX[1] + y * axisY[1] + z * axisZ[1]),
  scale * (x * axisX[2] + y * axisY[2] + z * axisZ[2]),
];
const earthBarycentreState = (timeNormalized: number) => {
  const cos = Math.cos(timeNormalized), sin = Math.sin(timeNormalized);
  return {
    positionIcrfKm: rotatingToIcrf(-massParameter * cos, -massParameter * sin, 0, EARTH_MOON_CR3BP_PARAMETERS.distanceKm),
    velocityIcrfKmPerSec: rotatingToIcrf(massParameter * sin, -massParameter * cos, 0, EARTH_MOON_CR3BP_PARAMETERS.velocityUnitKmPerSec),
  };
};
const craft = sampleCr3bpState(correction.initialState, 0, axes);
const earth = earthBarycentreState(0);
const initialState = {
  positionM: craft.positionIcrfKm.map((value, index) => (value - earth.positionIcrfKm[index]!) * 1000) as [number, number, number],
  velocityMPerSec: craft.velocityIcrfKmPerSec.map((value, index) => (value - earth.velocityIcrfKmPerSec[index]!) * 1000) as [number, number, number],
};
const model = {
  central: { muM3PerSec2: DE440_GM[399]!, radiusM: 6_378_137 },
  thirdBodies: [
    thirdBodyForceFromEphemeris(evaluator, "moon", "earth", DE440_GM[301]!),
    thirdBodyForceFromEphemeris(evaluator, "sun", "earth", DE440_GM[10]!),
  ],
  dryMassKg: 1,
  thrust: () => ({ thrustN: [0, 0, 0] as [number, number, number], ispS: 300 }),
};
const finiteDifferenceOptions = {
  relativeStep: 1e-6,
  absoluteStep: [1e-2, 1e-2, 1e-2, 1e-7, 1e-7, 1e-7],
  maxStep: [1e4, 1e4, 1e4, 1, 1, 1],
};
const integrator = {
  relativeTolerance: 2.5e-12,
  absoluteTolerance: [1e-3, 1e-3, 1e-3, 1e-9, 1e-9, 1e-9],
  phiAbsoluteTolerance: 1e-10,
  maxStepS: 180,
};
const fixedMassDynamics = createFixedMassSpacecraftModel(model, 1, false);

function addPointMassPositionJacobian(
  output: Float64Array,
  state: Readonly<Float64Array>,
  centerM: readonly number[],
  mu: number,
  directSign: "central" | "third",
): void {
  const vector = directSign === "central"
    ? [state[0]!, state[1]!, state[2]!]
    : [centerM[0]! - state[0]!, centerM[1]! - state[1]!, centerM[2]! - state[2]!];
  const radius = Math.hypot(...vector);
  const inverseRadius3 = 1 / radius ** 3;
  const inverseRadius5 = 1 / radius ** 5;
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) {
      const identity = row === column ? 1 : 0;
      const dyadic = vector[row]! * vector[column]!;
      const value = directSign === "central"
        ? mu * (3 * dyadic * inverseRadius5 - identity * inverseRadius3)
        : mu * (3 * dyadic * inverseRadius5 - identity * inverseRadius3);
      output[(row + 3) * 6 + column] += value;
    }
  }
}

const analyticDynamics = {
  derivative: fixedMassDynamics.derivative,
  jacobian: (time: number, state: Readonly<Float64Array>, output: Float64Array) => {
    output.fill(0);
    for (let axis = 0; axis < 3; axis++) output[axis * 6 + axis + 3] = 1;
    addPointMassPositionJacobian(output, state, [0, 0, 0], model.central.muM3PerSec2, "central");
    for (const body of model.thirdBodies ?? []) {
      const bodyState = body.stateAt(time);
      addPointMassPositionJacobian(output, state, bodyState.positionM, body.muM3PerSec2, "third");
    }
  },
};

function propagate(dynamics: typeof analyticDynamics) {
  return propagateVariational({
    initialState: Float64Array.from([...initialState.positionM, ...initialState.velocityMPerSec]),
    durationS: periodS,
    dynamics,
    finiteDifference: finiteDifferenceOptions,
    integrator,
  });
}

const finiteDifference = propagate({ derivative: fixedMassDynamics.derivative });
const analytic = propagate(analyticDynamics);
const maxAbsoluteDifference = (left: ArrayLike<number>, right: ArrayLike<number>) => {
  let maximum = 0;
  let indexOfMaximum = 0;
  for (let index = 0; index < left.length; index++) {
    const difference = Math.abs(left[index]! - right[index]!);
    if (difference > maximum) {
      maximum = difference;
      indexOfMaximum = index;
    }
  }
  return { maximum, indexOfMaximum };
};
const maxRelativeDifference = (left: ArrayLike<number>, right: ArrayLike<number>) => {
  let maximum = 0;
  let indexOfMaximum = 0;
  for (let index = 0; index < left.length; index++) {
    const denominator = Math.max(Math.abs(left[index]!), Math.abs(right[index]!), Number.MIN_VALUE);
    const difference = Math.abs(left[index]! - right[index]!) / denominator;
    if (difference > maximum) {
      maximum = difference;
      indexOfMaximum = index;
    }
  }
  return { maximum, indexOfMaximum };
};
const diagonalCovariance = Float64Array.from({ length: 36 }, (_, index) => index % 7 === 0
  ? index < 18 ? 100 ** 2 : 1e-4 ** 2
  : 0);
const finiteCovariance = propagateVariational({
  initialState: Float64Array.from([...initialState.positionM, ...initialState.velocityMPerSec]),
  durationS: periodS,
  dynamics: { derivative: fixedMassDynamics.derivative },
  finiteDifference: finiteDifferenceOptions,
  initialCovariance: diagonalCovariance,
  integrator,
});
const analyticCovariance = propagateVariational({
  initialState: Float64Array.from([...initialState.positionM, ...initialState.velocityMPerSec]),
  durationS: periodS,
  dynamics: analyticDynamics,
  initialCovariance: diagonalCovariance,
  integrator,
});
const phiDifference = maxAbsoluteDifference(analytic.phi, finiteDifference.phi);
const phiRelativeDifference = maxRelativeDifference(analytic.phi, finiteDifference.phi);
const covarianceDifference = maxAbsoluteDifference(analyticCovariance.covariance, finiteCovariance.covariance);
const covarianceScale = Math.max(1, ...Array.from(analyticCovariance.covariance).map(Math.abs), ...Array.from(finiteCovariance.covariance).map(Math.abs));
const covarianceRelativeDifference = {
  maximum: covarianceDifference.maximum / covarianceScale,
  indexOfMaximum: covarianceDifference.indexOfMaximum,
};
const stateDifference = maxAbsoluteDifference(analytic.x, finiteDifference.x);
const report = {
  schema: "f7-nrho-analytic-stm-v1",
  source: {
    kernelPath,
    kernelBytes: kernelBytes.length,
    kernelSha256,
    revision: "de440s-2020-12-21",
    epochTdbSeconds,
    frame: "Earth-centred ICRF",
  },
  model: {
    durationS: periodS,
    centralBody: "earth",
    thirdBodies: ["moon", "sun"],
    omissions: ["Earth harmonics", "SRP", "atmosphere", "thrust"],
    analyticJacobian: "point-mass central plus differential third-body position Jacobians",
  },
  comparison: {
    initialStateSI: [...initialState.positionM, ...initialState.velocityMPerSec],
    finiteDifference: {
      jacobianSource: finiteDifference.diagnostics.jacobianSource,
      acceptedSteps: finiteDifference.diagnostics.acceptedSteps,
      rejectedSteps: finiteDifference.diagnostics.rejectedSteps,
      jacobianEvaluations: finiteDifference.diagnostics.jacobianEvaluations,
    },
    analytic: {
      jacobianSource: analytic.diagnostics.jacobianSource,
      acceptedSteps: analytic.diagnostics.acceptedSteps,
      rejectedSteps: analytic.diagnostics.rejectedSteps,
      jacobianEvaluations: analytic.diagnostics.jacobianEvaluations,
    },
    finalStateMaxAbsoluteDifference: stateDifference,
    stmMaxAbsoluteDifference: phiDifference,
    stmMaxRelativeDifference: phiRelativeDifference,
    covarianceMaxAbsoluteDifference: covarianceDifference,
    covarianceMaxRelativeDifference: covarianceRelativeDifference,
    covarianceDiagonalInput: Array.from(diagonalCovariance),
  },
};
assert.equal(finiteDifference.diagnostics.jacobianSource, "finite-difference");
assert.equal(analytic.diagnostics.jacobianSource, "analytic");
assert.equal(finiteDifference.diagnostics.rejectedSteps, 0);
assert.equal(analytic.diagnostics.rejectedSteps, 0);
assert.ok(phiDifference.maximum < 1e-2, `Analytic and finite-difference STM differ by ${phiDifference.maximum}`);
assert.ok(stateDifference.maximum < 1e-3, `Shared state propagation differs by ${stateDifference.maximum}`);
assert.ok(covarianceRelativeDifference.maximum < 1e-4,
  `Analytic and finite-difference covariance relative difference is ${covarianceRelativeDifference.maximum}`);
const output = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--write")) writeFileSync(reportPath, output);
else assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), output);
console.log(output);
