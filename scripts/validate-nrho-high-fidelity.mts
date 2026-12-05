import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import type { Vec3 } from "../app/lib/astro/contract";

const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { correctNrho92, earthMoonIcrfAxes, integrateCr3bp, sampleCr3bpState, EARTH_MOON_CR3BP_PARAMETERS, EARTH_MOON_PRIMARY_POSITIONS } =
  require("../app/lib/flight/cr3bp.ts") as typeof import("../app/lib/flight/cr3bp");
const { thirdBodyForceFromEphemeris } = require("../app/lib/flight/ephemerisForces.ts") as typeof import("../app/lib/flight/ephemerisForces");
const { integrateSpacecraftTrajectory } = require("../app/lib/flight/spacecraftDynamics.ts") as typeof import("../app/lib/flight/spacecraftDynamics");

const root = resolve(import.meta.dirname, "..");
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const reportPath = join(root, "docs/handoff/f7-nrho-high-fidelity-report.json");
const kernelBytes = readFileSync(kernelPath);
const kernelSha256 = createHash("sha256").update(kernelBytes).digest("hex");
const kernel = parseDe440Kernel(kernelBytes);
const epochTdbSeconds = 0;
const correction = correctNrho92();
const periodS = correction.periodNormalized * EARTH_MOON_CR3BP_PARAMETERS.timeUnitS;
const sampleTimesS = Array.from({ length: 257 }, (_, index) => periodS * index / 256);
const evaluator = new De440Evaluator(kernel, {
  start: { scale: "TDB", secondsSinceJ2000: epochTdbSeconds },
  end: { scale: "TDB", secondsSinceJ2000: periodS },
  bodyIds: ["earth", "moon", "sun", "earth-moon-barycenter"],
  frame: "ICRF",
  center: { bodyId: "earth" },
}, "de440s-2020-12-21");

const lunar = evaluator.bodyState("moon", { scale: "TDB", secondsSinceJ2000: epochTdbSeconds }, "ICRF", { bodyId: "earth" });
const axes = earthMoonIcrfAxes(lunar.posKm, lunar.velKmPerSec);
const mu = EARTH_MOON_CR3BP_PARAMETERS.massParameter;

function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function axesVector(x: number, y: number, z: number, scale: number): Vec3 {
  const [i, j, k] = axes;
  return [
    scale * (x * i[0] + y * j[0] + z * k[0]),
    scale * (x * i[1] + y * j[1] + z * k[1]),
    scale * (x * i[2] + y * j[2] + z * k[2]),
  ];
}

function earthBarycentreState(timeNormalized: number): { positionIcrfKm: Vec3; velocityIcrfKmPerSec: Vec3 } {
  const theta = timeNormalized;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return {
    positionIcrfKm: axesVector(-mu * cos, -mu * sin, 0, EARTH_MOON_CR3BP_PARAMETERS.distanceKm),
    velocityIcrfKmPerSec: axesVector(mu * sin, -mu * cos, 0, EARTH_MOON_CR3BP_PARAMETERS.velocityUnitKmPerSec),
  };
}

function sampleEarthRelative(state: readonly number[], timeNormalized: number): { positionKm: Vec3; velocityKmPerSec: Vec3 } {
  const craft = sampleCr3bpState(state as import("../app/lib/flight/cr3bp").Cr3bpState, timeNormalized, axes);
  const earth = earthBarycentreState(timeNormalized);
  return { positionKm: subtract(craft.positionIcrfKm, earth.positionIcrfKm), velocityKmPerSec: subtract(craft.velocityIcrfKmPerSec, earth.velocityIcrfKmPerSec) };
}

const initialCr3bp = sampleEarthRelative(correction.initialState, 0);
const initialState = {
  positionM: initialCr3bp.positionKm.map(value => value * 1000) as Vec3,
  velocityMPerSec: initialCr3bp.velocityKmPerSec.map(value => value * 1000) as Vec3,
  massKg: 1,
};
const model = {
  central: { muM3PerSec2: DE440_GM[399]!, radiusM: 6_378_137 },
  thirdBodies: [
    thirdBodyForceFromEphemeris(evaluator, "moon", "earth", DE440_GM[301]!),
    thirdBodyForceFromEphemeris(evaluator, "sun", "earth", DE440_GM[10]!),
  ],
  dryMassKg: 1,
  thrust: () => ({ thrustN: [0, 0, 0] as Vec3, ispS: 300 }),
};
const propagated = integrateSpacecraftTrajectory({
  craftId: "nrho-9-2-de440-validation",
  epochTdbSeconds,
  initialState,
  sampleTimesS,
  model,
  frame: "ICRF",
  origin: { bodyId: "earth" },
  integrator: {
    relativeTolerance: 2.5e-12,
    absoluteTolerance: [1e-3, 1e-3, 1e-3, 1e-9, 1e-9, 1e-9, 1e-12],
    maxStepS: 180,
    maxAcceptedSteps: 250_000,
  },
});

const cr3bpStates = integrateCr3bp(correction.initialState, sampleTimesS.map(time => time / EARTH_MOON_CR3BP_PARAMETERS.timeUnitS));
const rows = propagated.trajectory.samples.map((sample, index) => {
  const cr3bp = sampleEarthRelative(cr3bpStates[index]!, sampleTimesS[index]! / EARTH_MOON_CR3BP_PARAMETERS.timeUnitS);
  const positionM = sample.pos.map(value => value * 1000) as Vec3;
  const velocityMPerSec = sample.vel.map(value => value * 1000) as Vec3;
  const cr3bpPositionM = cr3bp.positionKm.map(value => value * 1000) as Vec3;
  const cr3bpVelocityMPerSec = cr3bp.velocityKmPerSec.map(value => value * 1000) as Vec3;
  const moon = evaluator.bodyState("moon", { scale: "TDB", secondsSinceJ2000: sampleTimesS[index]! }, "ICRF", { bodyId: "earth" });
  const earthAltitudeKm = Math.hypot(...sample.pos) - 6_378.137;
  const moonAltitudeKm = Math.hypot(...subtract(sample.pos, moon.posKm)) - 1_737.4;
  return {
    timeS: sampleTimesS[index],
    positionM,
    velocityMPerSec,
    cr3bpPositionM,
    cr3bpVelocityMPerSec,
    directPositionDifferenceM: Math.hypot(...subtract(positionM, cr3bpPositionM)),
    directVelocityDifferenceMPerSec: Math.hypot(...subtract(velocityMPerSec, cr3bpVelocityMPerSec)),
    earthAltitudeKm,
    moonAltitudeKm,
  };
});
const max = <T extends Record<string, number>>(items: readonly T[], key: keyof T) =>
  items.reduce((best, item) => item[key] > best[key] ? item : best, items[0]!);
const maxPosition = max(rows, "directPositionDifferenceM");
const maxVelocity = max(rows, "directVelocityDifferenceMPerSec");
const minimumEarth = rows.reduce((best, row) => row.earthAltitudeKm < best.earthAltitudeKm ? row : best, rows[0]!);
const minimumMoon = rows.reduce((best, row) => row.moonAltitudeKm < best.moonAltitudeKm ? row : best, rows[0]!);

const python = spawnSync(process.env.SOLAR_SIM_PYTHON ?? "python", [join(root, "scripts/validate-nrho-high-fidelity.py")], {
  cwd: root,
  encoding: "utf8",
  input: JSON.stringify({
    kernelPath,
    initialState: [...initialState.positionM, ...initialState.velocityMPerSec],
    timesS: sampleTimesS,
    typescriptStates: rows.map(row => [...row.positionM, ...row.velocityMPerSec]),
    muM3PerSec2: { 301: DE440_GM[301], 399: DE440_GM[399], 10: DE440_GM[10] },
  }),
  maxBuffer: 2_000_000,
});
assert.ifError(python.error);
assert.equal(python.status, 0, python.stderr);
const independent = JSON.parse(python.stdout) as {
  scipyVersion: string;
  maxPositionDifferenceM: number;
  maxVelocityDifferenceMPerSec: number;
  functionEvaluations: number;
};
assert.ok(independent.maxPositionDifferenceM < 1e-3, "TypeScript and SciPy position paths differ by more than 1 mm");
assert.ok(independent.maxVelocityDifferenceMPerSec < 1e-6, "TypeScript and SciPy velocity paths differ by more than 1 micrometre/s");

const report = {
  schema: "f7-nrho-high-fidelity-v1",
  source: {
    kernelFile: kernelPath,
    kernelBytes: kernelBytes.length,
    kernelSha256,
    revision: "de440s-2020-12-21",
    epochTdbSeconds,
    frame: "Earth-centred ICRF",
  },
  model: {
    centralBody: "earth",
    thirdBodies: ["moon", "sun"],
    gravity: "DE440 differential point-mass tides",
    omitted: ["Earth J2 and higher harmonics", "solar radiation pressure", "atmosphere", "thrust", "Earth-Moon rotating-model correction"],
  },
  cr3bpSeed: {
    family: "L2-southern 9:2",
    periodDays: correction.periodNormalized * EARTH_MOON_CR3BP_PARAMETERS.timeUnitS / 86_400,
    sampleCount: sampleTimesS.length,
    initialStateEarthCentered: initialState,
    axes,
  },
  directPropagation: {
    periodS,
    sampleCount: rows.length,
    diagnostics: propagated.diagnostics,
    maxPositionDifferenceFromCr3bpM: maxPosition.directPositionDifferenceM,
    maxPositionDifferenceFromCr3bpAtS: maxPosition.timeS,
    maxVelocityDifferenceFromCr3bpMPerSec: maxVelocity.directVelocityDifferenceMPerSec,
    maxVelocityDifferenceFromCr3bpAtS: maxVelocity.timeS,
    minimumEarthAltitudeKm: minimumEarth.earthAltitudeKm,
    minimumMoonAltitudeKm: minimumMoon.moonAltitudeKm,
    endpointPositionDifferenceFromCr3bpM: rows.at(-1)!.directPositionDifferenceM,
    endpointVelocityDifferenceFromCr3bpMPerSec: rows.at(-1)!.directVelocityDifferenceMPerSec,
  },
  independentReference: { method: "SciPy DOP853 plus CSPICE spkgeo_c DE440 states", ...independent },
};

const output = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--write")) writeFileSync(reportPath, output);
else assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), output);
console.log(JSON.stringify(report, null, 2));
