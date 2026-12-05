import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { integrateSpacecraftTrajectory } = require("../app/lib/flight/spacecraftDynamics.ts") as typeof import("../app/lib/flight/spacecraftDynamics");
const { thirdBodyForceFromEphemeris } = require("../app/lib/flight/ephemerisForces.ts") as typeof import("../app/lib/flight/ephemerisForces");

const root = resolve(import.meta.dirname, "..");
const engineeringPath = join(root, "docs/handoff/f7-artemis-engineering-report.json");
const reportPath = join(root, "docs/handoff/f7-artemis-opf-dispersion-report.json");
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(
  process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris",
  "de440s.bsp",
));
const lunarMeanRadiusKm = 1_737.4;
const durationS = 50 * 60;
const outputStepS = 5;
const seed = 20261205;
const trialCount = 256;
const positionSigmaM = 100;
const velocitySigmaMPerSec = 1e-4;
const thrustMagnitudeSigmaFraction = 0.005;
const thrustPointingSigmaRad = 0.25 * Math.PI / 180;

type EngineeringReport = {
  source: { de440sSha256: string };
  poweredFlyby: {
    initial: { tdb: { secondsSinceJ2000: number }; posKm: number[]; velKmPerSec: number[] };
    burn: {
      durationS: number;
      thrustN: number;
      ispS: number;
      directionIcrf: number[];
      initialMassKg: number;
      modeledDryMassKg: number;
    };
    ignition: { tdbSeconds: number };
    cutoff: { tdbSeconds: number };
    perilune: { model: { altitudeKm: number; tdbSeconds: number } };
  };
};

const engineering = JSON.parse(readFileSync(engineeringPath, "utf8")) as EngineeringReport;
const kernelBytes = readFileSync(kernelPath);
const kernelSha256 = createHash("sha256").update(kernelBytes).digest("hex");
assert.equal(kernelSha256, engineering.source.de440sSha256);
const kernel = parseDe440Kernel(kernelBytes);
const initial = engineering.poweredFlyby.initial;
const burn = engineering.poweredFlyby.burn;
const start = initial.tdb.secondsSinceJ2000;
const end = start + durationS;
const evaluator = new De440Evaluator(kernel, {
  start: initial.tdb,
  end: { scale: "TDB", secondsSinceJ2000: end },
  bodyIds: ["earth", "moon", "sun"],
  frame: "ICRF",
  center: { bodyId: "earth" },
}, "de440s-2020-12-21");
const thirdBodies = [
  thirdBodyForceFromEphemeris(evaluator, "moon", "earth", DE440_GM[301]!),
  thirdBodyForceFromEphemeris(evaluator, "sun", "earth", DE440_GM[10]!),
];
const sampleTimesS = Array.from({ length: durationS / outputStepS + 1 }, (_, index) => index * outputStepS);
const initialPositionM = initial.posKm.map((value) => value * 1000) as [number, number, number];
const initialVelocityMPerSec = initial.velKmPerSec.map((value) => value * 1000) as [number, number, number];
const baseDirection = burn.directionIcrf;
const norm = (value: readonly number[]) => Math.hypot(...value);
const unit = (value: readonly number[]) => value.map((component) => component / norm(value));
const cross = (left: readonly number[], right: readonly number[]) => [
  left[1]! * right[2]! - left[2]! * right[1]!,
  left[2]! * right[0]! - left[0]! * right[2]!,
  left[0]! * right[1]! - left[1]! * right[0]!,
];
const baseUnit = unit(baseDirection);
const helper = Math.abs(baseUnit[0]!) < 0.8 ? [1, 0, 0] : [0, 1, 0];
const perpendicular1 = unit(cross(baseUnit, helper));
const perpendicular2 = cross(baseUnit, perpendicular1);

function normalGenerator(initialSeed: number) {
  let state = initialSeed >>> 0;
  const uniform = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return (((value ^ (value >>> 14)) >>> 0) + 0.5) / 2 ** 32;
  };
  return () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}

const normal = normalGenerator(seed);
const moonAltitude = (positionKm: readonly number[], epoch: number) => {
  const moon = evaluator.bodyState("moon", { scale: "TDB", secondsSinceJ2000: epoch }, "ICRF", { bodyId: "earth" });
  return norm(positionKm.map((value, index) => value - moon.posKm[index]!)) - lunarMeanRadiusKm;
};
const nominalModel = (direction: readonly number[], thrustN: number) => ({
  central: { muM3PerSec2: DE440_GM[399]!, radiusM: 6_378_137 },
  thirdBodies,
  dryMassKg: burn.modeledDryMassKg,
  thrust: (time: number) => ({
    thrustN: time >= engineering.poweredFlyby.ignition.tdbSeconds && time < engineering.poweredFlyby.cutoff.tdbSeconds
      ? direction.map((value) => value * thrustN) as [number, number, number]
      : [0, 0, 0] as [number, number, number],
    ispS: burn.ispS,
  }),
});
type Trial = {
  id: number;
  positionPerturbationM: number[];
  velocityPerturbationMPerSec: number[];
  thrustMagnitudeFactor: number;
  thrustPointingRad: number[];
};
const trials: Trial[] = [{
  id: 0,
  positionPerturbationM: [0, 0, 0],
  velocityPerturbationMPerSec: [0, 0, 0],
  thrustMagnitudeFactor: 1,
  thrustPointingRad: [0, 0],
}];
for (let id = 1; id <= trialCount; id++) {
  trials.push({
    id,
    positionPerturbationM: [positionSigmaM * normal(), positionSigmaM * normal(), positionSigmaM * normal()],
    velocityPerturbationMPerSec: [velocitySigmaMPerSec * normal(), velocitySigmaMPerSec * normal(), velocitySigmaMPerSec * normal()],
    thrustMagnitudeFactor: Math.max(0.5, 1 + thrustMagnitudeSigmaFraction * normal()),
    thrustPointingRad: [thrustPointingSigmaRad * normal(), thrustPointingSigmaRad * normal()],
  });
}

function runTrial(trial: Trial) {
  const direction = unit(baseUnit.map((value, index) =>
    value + trial.thrustPointingRad[0]! * perpendicular1[index]! + trial.thrustPointingRad[1]! * perpendicular2[index]!));
  const result = integrateSpacecraftTrajectory({
    craftId: "artemis-opf-dispersion",
    epochTdbSeconds: start,
    initialState: {
      positionM: initialPositionM.map((value, index) => value + trial.positionPerturbationM[index]!) as [number, number, number],
      velocityMPerSec: initialVelocityMPerSec.map((value, index) => value + trial.velocityPerturbationMPerSec[index]!) as [number, number, number],
      massKg: burn.initialMassKg,
    },
    sampleTimesS,
    model: nominalModel(direction, burn.thrustN * trial.thrustMagnitudeFactor),
    frame: "ICRF",
    origin: { bodyId: "earth" },
    geometricEvents: [],
    maneuverTimesS: [engineering.poweredFlyby.ignition.tdbSeconds - start, engineering.poweredFlyby.cutoff.tdbSeconds - start],
    integrator: {
      relativeTolerance: 1e-12,
      absoluteTolerance: [1e-3, 1e-3, 1e-3, 1e-9, 1e-9, 1e-9, 1e-8],
      maxStepS: 5,
    },
  });
  let minimumAltitudeKm = Infinity;
  let timeAtMinimumS = 0;
  for (let index = 0; index < result.trajectory.samples.length; index++) {
    const sample = result.trajectory.samples[index]!;
    const altitudeKm = moonAltitude(sample.pos, start + sampleTimesS[index]!);
    if (altitudeKm < minimumAltitudeKm) {
      minimumAltitudeKm = altitudeKm;
      timeAtMinimumS = sampleTimesS[index]!;
    }
  }
  const cutoffIndex = Math.round((engineering.poweredFlyby.cutoff.tdbSeconds - start) / outputStepS);
  return {
    id: trial.id,
    diagnostics: result.diagnostics,
    minimumMoonAltitudeKm: minimumAltitudeKm,
    timeAtMinimumS,
    massAtCutoffKg: result.trajectory.samples[cutoffIndex]!.massKg,
  };
}

const results = trials.map(runTrial);
const percentile = (values: readonly number[], probability: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * probability;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (index - lower);
};
const summarize = (values: readonly number[]) => ({
  min: Math.min(...values),
  p05: percentile(values, 0.05),
  p50: percentile(values, 0.5),
  p95: percentile(values, 0.95),
  max: Math.max(...values),
});
const altitudes = results.map((result) => result.minimumMoonAltitudeKm);
const times = results.map((result) => result.timeAtMinimumS);
const masses = results.map((result) => result.massAtCutoffKg);
const nominal = results[0]!;
const report = {
  schema: "f7-artemis-opf-dispersion-v1",
  source: {
    engineeringReport: engineeringPath,
    kernelPath,
    kernelBytes: kernelBytes.length,
    kernelSha256,
    frame: "Earth-centred ICRF",
    timeScale: "TDB",
  },
  model: {
    arcDurationS: durationS,
    outputStepS,
    forceModel: "Earth point mass plus DE440 Moon and Sun differential point masses",
    finiteBurn: { thrustN: burn.thrustN, ispS: burn.ispS, durationS: burn.durationS },
    omissions: ["Earth harmonics", "Moon harmonics", "SRP", "atmosphere", "RCS pulses", "guidance corrections"],
    lunarRadiusKm: lunarMeanRadiusKm,
    periluneExtraction: "minimum on a 5 s output grid",
  },
  ensemble: {
    seed,
    trials: results.length,
    perturbations: {
      positionSigmaM,
      velocitySigmaMPerSec,
      thrustMagnitudeSigmaFraction,
      thrustPointingSigmaDeg: 0.25,
    },
    nominalEngineeringPerilune: engineering.poweredFlyby.perilune.model,
    nominalGridResult: nominal,
    minimumMoonAltitudeKm: summarize(altitudes),
    timeAtMinimumS: summarize(times),
    massAtCutoffKg: summarize(masses),
    altitudeP05P95WidthKm: percentile(altitudes, 0.95) - percentile(altitudes, 0.05),
    allTrajectoriesAbove100Km: altitudes.every((value) => value > 100),
  },
  diagnostics: {
    rejectedSteps: Math.max(...results.map((result) => result.diagnostics.rejectedSteps)),
    acceptedStepsMin: Math.min(...results.map((result) => result.diagnostics.acceptedSteps)),
    acceptedStepsMax: Math.max(...results.map((result) => result.diagnostics.acceptedSteps)),
  },
};
assert.equal(report.diagnostics.rejectedSteps, 0);
assert.ok(nominal.minimumMoonAltitudeKm > 100 && nominal.minimumMoonAltitudeKm < 200);
assert.ok(report.ensemble.allTrajectoriesAbove100Km);
const output = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--write")) writeFileSync(reportPath, output);
else assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), output);
console.log(output);
