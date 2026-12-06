import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { ApolloFreeReturnFixture } from "../app/lib/flight/apolloFreeReturn";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { buildApolloFreeReturnHighFidelityRequest } = require("../app/lib/flight/apolloFreeReturnHighFidelity.ts") as typeof import("../app/lib/flight/apolloFreeReturnHighFidelity");
const { apsisObservables, applyApolloTliCorrection } = require("../app/lib/flight/apolloFreeReturnClosure.ts") as typeof import("../app/lib/flight/apolloFreeReturnClosure");
const { centralDifference, maxNormalizedComponentDifference } = require("../app/lib/flight/apolloFreeReturnClosureSensitivity.ts") as typeof import("../app/lib/flight/apolloFreeReturnClosureSensitivity");
const { integrateSpacecraftTrajectory } = require("../app/lib/flight/spacecraftDynamics.ts") as typeof import("../app/lib/flight/spacecraftDynamics");

const root = resolve(import.meta.dirname, "..");
const output = join(root, "docs/handoff/f7-apollo-free-return-closure-sensitivity-report.json");
const replay = JSON.parse(readFileSync(join(root, "app/lib/flight/fixtures/apollo-free-return.json"), "utf8")) as ApolloFreeReturnFixture;
const closureReport = "docs/handoff/f7-apollo-free-return-closure-report.json";
const closureText = readFileSync(join(root, closureReport), "utf8").replaceAll("\r\n", "\n");
const closure = JSON.parse(closureText) as {
  kernel: { sha256: string; revision: string };
  model: {
    epochTdbSeconds: number;
    correctedTli: { positionM: [number, number, number]; velocityMPerSec: [number, number, number]; massKg: number };
  };
  replay: { lunarApsisTimeS: number; earthApsisTimeS: number };
};
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const kernelBytes = readFileSync(kernelPath);
const sha256 = createHash("sha256").update(kernelBytes).digest("hex");
assert.equal(sha256, closure.kernel.sha256);
assert.equal(sha256, DE440S_METADATA.sha256);
assert.equal(closure.kernel.revision, DE440S_METADATA.revision);
assert.equal(closure.model.epochTdbSeconds, replay.frame.orientationEpochTdbSeconds);
const evaluator = new De440Evaluator(parseDe440Kernel(kernelBytes), {
  start: { scale: "TDB", secondsSinceJ2000: closure.model.epochTdbSeconds },
  end: { scale: "TDB", secondsSinceJ2000: closure.model.epochTdbSeconds + closure.replay.earthApsisTimeS },
  frame: "ICRF", center: "SSB", bodyIds: ["earth", "moon", "sun"],
}, DE440S_METADATA.revision);
const base = buildApolloFreeReturnHighFidelityRequest(replay, evaluator);
const sampleTimesS = [0, closure.replay.lunarApsisTimeS, closure.replay.earthApsisTimeS];
const integrator = {
  maxStepS: 30,
  relativeTolerance: 2e-14,
  absoluteTolerance: [1e-6, 1e-6, 1e-6, 1e-9, 1e-9, 1e-9, 1e-9],
};
const referenceIntegrator = { ...integrator, maxStepS: 15 };
type ObservableVector = readonly [lunarAltitudeKm: number, lunarRadialSpeedMPerSec: number, earthAltitudeKm: number, earthRadialSpeedMPerSec: number];

function run(deltaVMPerSec: readonly [number, number, number], integration = integrator) {
  return integrateSpacecraftTrajectory({
    ...base,
    craftId: "apollo-free-return-de440-sensitivity",
    initialState: applyApolloTliCorrection(closure.model.correctedTli, deltaVMPerSec),
    sampleTimesS,
    geometricEvents: [],
    integrator: integration,
  });
}

function observables(result: ReturnType<typeof run>): ObservableVector {
  const lunar = result.trajectory.samples[1]!;
  const earth = result.trajectory.samples[2]!;
  const moon = evaluator.bodyState("moon", lunar.tdb, "ICRF", { bodyId: "earth" });
  const [lunarAltitudeKm, lunarRadialSpeedMPerSec] = apsisObservables(lunar.pos, lunar.vel, replay.radiiKm.moon, moon.posKm, moon.velKmPerSec);
  const [earthAltitudeKm, earthRadialSpeedMPerSec] = apsisObservables(earth.pos, earth.vel, replay.radiiKm.earth);
  return [lunarAltitudeKm, lunarRadialSpeedMPerSec, earthAltitudeKm, earthRadialSpeedMPerSec];
}

const zero: [number, number, number] = [0, 0, 0];
const nominal = observables(run(zero));
const nominalReference = observables(run(zero, referenceIntegrator));
const nominalNumericalDifference = nominal.map((value, index) => value - nominalReference[index]!);
const axes = ["Δvx", "Δvy", "Δvz"] as const;
function measurePerturbations(step: number, integration = integrator) {
  return axes.map((axis, column) => {
    const plus: [number, number, number] = [0, 0, 0];
    const minus: [number, number, number] = [0, 0, 0];
    plus[column] = step;
    minus[column] = -step;
    const plusValues = observables(run(plus, integration));
    const minusValues = observables(run(minus, integration));
    return {
      axis,
      positive: plusValues,
      negative: minusValues,
      centeredDerivative: centralDifference(plusValues, minusValues, step),
    };
  });
}
const finiteProbes = [1, 0.1].map(stepMPerSec => ({
  stepMPerSec,
  trials: measurePerturbations(stepMPerSec).map(trial => ({
    axis: trial.axis, positive: trial.positive, negative: trial.negative,
    centeredSecondDifference: trial.positive.map((value, row) => value + trial.negative[row]! - 2 * nominal[row]!),
  })),
}));
const localStepMPerSec = 1e-4;
const localTrials = measurePerturbations(localStepMPerSec);
const halfStepTrials = measurePerturbations(localStepMPerSec / 2);
const referenceTrials = measurePerturbations(localStepMPerSec / 2, referenceIntegrator);
const rows = (trials: ReturnType<typeof measurePerturbations>) =>
  nominal.map((_, row) => trials.map(column => column.centeredDerivative[row]!));
const jacobian = rows(halfStepTrials);
const compareRows = (other: number[][]) => jacobian.map((row, i) =>
  maxNormalizedComponentDifference(row, other[i]!));
const perturbationStepRelativeDifferences = compareRows(rows(localTrials));
const integrationStepRelativeDifferences = compareRows(rows(referenceTrials));
assert(nominal.every(Number.isFinite));
assert(jacobian.every(row => row.every(Number.isFinite)));
const numericalLimits = [1e-6, 1e-4, 1e-6, 1e-4];
assert(nominalNumericalDifference.every((value, row) => Math.abs(value) < numericalLimits[row]!));
const derivativeRelativeLimit = 0.001;
assert(perturbationStepRelativeDifferences.every(value => value < derivativeRelativeLimit), JSON.stringify(perturbationStepRelativeDifferences));
assert(integrationStepRelativeDifferences.every(value => value < derivativeRelativeLimit), JSON.stringify(integrationStepRelativeDifferences));
const report = {
  schema: "f7-apollo-free-return-closure-sensitivity-v1",
  generatedBy: "scripts/validate-apollo-free-return-closure-sensitivity.mts",
  input: {
    closureReport: { path: closureReport, sha256Utf8Lf: createHash("sha256").update(closureText).digest("hex") },
    ephemeris: { revision: DE440S_METADATA.revision, sha256 },
    frame: "Earth-centred ICRF",
    fixedEpochsTdbSecondsFromJ2000: {
      lunarApsis: closure.model.epochTdbSeconds + closure.replay.lunarApsisTimeS,
      earthApsis: closure.model.epochTdbSeconds + closure.replay.earthApsisTimeS,
    },
    forceModel: "Earth point mass and DE440 Moon/Sun differential point-mass gravity",
  },
  observables: [
    "lunar altitude km at the nominal lunar apsis epoch",
    "lunar radial speed m/s relative to the DE440 Moon",
    "Earth altitude km at the nominal Earth apsis epoch",
    "Earth radial speed m/s",
  ],
  nominal,
  controls: axes,
  localDerivative: {
    halfWidthMPerSec: localStepMPerSec / 2,
    jacobianRows: jacobian,
    doubleWidthJacobianRows: rows(localTrials),
    halfIntegrationStepJacobianRows: rows(referenceTrials),
    perturbationStepRelativeDifferences,
    integrationStepRelativeDifferences,
    derivativeRelativeLimit,
  },
  finiteProbes,
  numericalError: {
    comparison: "same controls and epochs, maxStepS 30 versus 15, relativeTolerance 2e-14",
    nominalMinusReference: nominalNumericalDifference,
    absoluteLimitsInObservableUnits: numericalLimits,
  },
  interpretation: [
    "The Jacobian describes local fixed-epoch sensitivity around the converged continuous-apsis solution.",
    "The Δvz column measures the ICRF Z response that was held fixed during the four-control closure solve.",
    "Finite probes use point-mass continuation, including trials with below-surface samples. A sampled altitude is not an apsis or a collision test.",
  ],
};
const text = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--check")) {
  assert(existsSync(output), `${output} is missing`);
  assert.equal(readFileSync(output, "utf8").replaceAll("\r\n", "\n"), text, `${output} is stale`);
  console.log("check ok");
} else {
  writeFileSync(output, text);
  console.log("wrote", output);
}
console.log(JSON.stringify({ nominal, jacobian, nominalNumericalDifference, perturbationStepRelativeDifferences, integrationStepRelativeDifferences }));
