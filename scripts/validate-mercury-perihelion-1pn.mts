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

const root = resolve(import.meta.dirname, "..");
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(
  process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris",
  "de440s.bsp",
));
const reportPath = join(root, "docs/handoff/s8-mercury-perihelion-1pn-report.json");
const epochTdbSeconds = 0;
const centuryS = 36_525 * 86_400;
const durationS = centuryS;
const speedOfLightMPerSec = 299_792_458;
const radiansToArcsec = 180 * 3_600 / Math.PI;
const kernelBytes = readFileSync(kernelPath);
const kernelSha256 = createHash("sha256").update(kernelBytes).digest("hex");
const kernel = parseDe440Kernel(kernelBytes);
const evaluator = new De440Evaluator(kernel, {
  start: { scale: "TDB", secondsSinceJ2000: epochTdbSeconds },
  end: { scale: "TDB", secondsSinceJ2000: durationS },
  bodyIds: ["mercury", "sun"],
  frame: "ICRF",
  center: { bodyId: "sun" },
}, "de440s-2020-12-21");
const mercury = evaluator.bodyState("mercury", { scale: "TDB", secondsSinceJ2000: epochTdbSeconds }, "ICRF", { bodyId: "sun" });
const muSun = DE440_GM[10]!;
const initialState = {
  positionM: mercury.posKm.map((value) => value * 1000) as [number, number, number],
  velocityMPerSec: mercury.velKmPerSec.map((value) => value * 1000) as [number, number, number],
  massKg: 1,
};
const integrator = {
  relativeTolerance: 1e-12,
  absoluteTolerance: [1e-3, 1e-3, 1e-3, 1e-9, 1e-9, 1e-9, 1e-12],
  maxStepS: 6 * 3_600,
  maxAcceptedSteps: 1_000_000,
};
const model = (includeSchwarzschild1PN: boolean) => ({
  central: { muM3PerSec2: muSun, radiusM: 695_700_000, includeSchwarzschild1PN },
  dryMassKg: 1,
  thrust: () => ({ thrustN: [0, 0, 0] as [number, number, number], ispS: 300 }),
});
const discoveryTimesS = [0, durationS];

function discoverPeriapses(includeSchwarzschild1PN: boolean) {
  const result = integrateSpacecraftTrajectory({
    craftId: includeSchwarzschild1PN ? "mercury-1pn" : "mercury-newtonian",
    epochTdbSeconds,
    initialState,
    sampleTimesS: discoveryTimesS,
    model: model(includeSchwarzschild1PN),
    frame: "ICRF",
    origin: { bodyId: "sun" },
    integrator,
  });
  const epochs = result.trajectory.events
    .filter((event) => event.kind === "periapsis")
    .map((event) => event.tdb.secondsSinceJ2000)
    .filter((epoch, index, all) => index === 0 || epoch - all[index - 1]! > 1e-4);
  assert.ok(epochs.length > 100, "Mercury discovery run found too few periapses");
  return { result, epochs };
}

function samplePeriapses(includeSchwarzschild1PN: boolean, epochs: readonly number[]) {
  const sampleTimes = [0, ...epochs.map((epoch) => epoch - epochTdbSeconds)];
  const result = integrateSpacecraftTrajectory({
    craftId: includeSchwarzschild1PN ? "mercury-1pn-periapses" : "mercury-newtonian-periapses",
    epochTdbSeconds,
    initialState,
    sampleTimesS: sampleTimes,
    model: model(includeSchwarzschild1PN),
    frame: "ICRF",
    origin: { bodyId: "sun" },
    geometricEvents: [],
    integrator,
  });
  return result.trajectory.samples.slice(1);
}

function cross(left: readonly number[], right: readonly number[]): [number, number, number] {
  return [
    left[1]! * right[2]! - left[2]! * right[1]!,
    left[2]! * right[0]! - left[0]! * right[2]!,
    left[0]! * right[1]! - left[1]! * right[0]!,
  ];
}
function dot(left: readonly number[], right: readonly number[]): number {
  return left.reduce((sum, value, index) => sum + value * right[index]!, 0);
}
function norm(value: readonly number[]): number { return Math.hypot(...value); }
function unit(value: readonly number[]): [number, number, number] {
  const length = norm(value);
  return [value[0]! / length, value[1]! / length, value[2]! / length];
}

function eccentricityVector(sample: { pos: readonly number[]; vel: readonly number[] }) {
  const position = sample.pos.map((value) => value * 1000);
  const velocity = sample.vel.map((value) => value * 1000);
  const radius = norm(position);
  const speedSquared = dot(velocity, velocity);
  const radialSpeed = dot(position, velocity);
  return position.map((value, index) => ((speedSquared - muSun / radius) * value - radialSpeed * velocity[index]!) / muSun);
}

function periapsisAngles(samples: readonly { tdb: { secondsSinceJ2000: number }; pos: readonly number[]; vel: readonly number[] }[]) {
  assert.ok(samples.length > 100);
  const first = unit(eccentricityVector(samples[0]!));
  const angularMomentum = cross(
    samples[0]!.pos.map((value) => value * 1000),
    samples[0]!.vel.map((value) => value * 1000),
  );
  const normal = unit(angularMomentum);
  const perpendicular = unit(cross(normal, first));
  const raw = samples.map((sample) => {
    const direction = unit(eccentricityVector(sample));
    return Math.atan2(dot(direction, perpendicular), dot(direction, first));
  });
  const unwrapped = [raw[0]!];
  for (let index = 1; index < raw.length; index++) {
    let angle = raw[index]!;
    const previous = unwrapped[index - 1]!;
    while (angle - previous > Math.PI) angle -= 2 * Math.PI;
    while (angle - previous < -Math.PI) angle += 2 * Math.PI;
    unwrapped.push(angle);
  }
  return samples.map((sample, index) => ({
    tdbSeconds: sample.tdb.secondsSinceJ2000,
    angleRad: unwrapped[index]!,
    eccentricity: norm(eccentricityVector(sample)),
  }));
}

function linearSlope(rows: readonly { tdbSeconds: number; angleRad: number }[]) {
  const meanTime = rows.reduce((sum, row) => sum + row.tdbSeconds, 0) / rows.length;
  const meanAngle = rows.reduce((sum, row) => sum + row.angleRad, 0) / rows.length;
  const numerator = rows.reduce((sum, row) => sum + (row.tdbSeconds - meanTime) * (row.angleRad - meanAngle), 0);
  const denominator = rows.reduce((sum, row) => sum + (row.tdbSeconds - meanTime) ** 2, 0);
  return numerator / denominator;
}

const newtonianDiscovery = discoverPeriapses(false);
const relativisticDiscovery = discoverPeriapses(true);
const newtonianRows = periapsisAngles(samplePeriapses(false, newtonianDiscovery.epochs));
const relativisticRows = periapsisAngles(samplePeriapses(true, relativisticDiscovery.epochs));
const newtonianSlope = linearSlope(newtonianRows);
const relativisticSlope = linearSlope(relativisticRows);
const initialPosition = initialState.positionM;
const initialVelocity = initialState.velocityMPerSec;
const radius = norm(initialPosition);
const speedSquared = dot(initialVelocity, initialVelocity);
const specificEnergy = speedSquared / 2 - muSun / radius;
const semiMajorAxisM = -muSun / (2 * specificEnergy);
const initialEccentricity = norm(eccentricityVector({ pos: initialPosition.map((value) => value / 1000), vel: initialVelocity.map((value) => value / 1000) }));
const orbitalPeriodS = 2 * Math.PI * Math.sqrt(semiMajorAxisM ** 3 / muSun);
const expectedPerOrbitRad = 6 * Math.PI * muSun / (semiMajorAxisM * (1 - initialEccentricity ** 2) * speedOfLightMPerSec ** 2);
const expectedSlope = expectedPerOrbitRad / orbitalPeriodS;
const toArcsecPerCentury = (slope: number) => slope * centuryS * radiansToArcsec;
const newtonianRate = toArcsecPerCentury(newtonianSlope);
const relativisticRate = toArcsecPerCentury(relativisticSlope);
const expectedRate = toArcsecPerCentury(expectedSlope);
const report = {
  schema: "s8-mercury-perihelion-1pn-v1",
  source: {
    kernelPath,
    kernelBytes: kernelBytes.length,
    kernelSha256,
    revision: "de440s-2020-12-21",
    epochTdbSeconds,
    frame: "Sun-centred ICRF",
    timeScale: "TDB",
  },
  model: {
    durationS,
    durationJulianYears: durationS / (365.25 * 86_400),
    centralBody: "sun",
    centralMuM3PerSec2: muSun,
    newtonian: "point-mass Newtonian two-body",
    relativistic: "point-mass plus static Schwarzschild 1PN correction",
    omissions: ["other planets", "solar J2", "solar quadrupole time variation", "asteroid perturbations", "ephemeris fitting"],
    periapsisExtraction: "DOP853 periapsis event roots followed by a second propagation at the event epochs",
  },
  initialOrbit: {
    semiMajorAxisM,
    eccentricity: initialEccentricity,
    orbitalPeriodS,
    periapses: { newtonian: newtonianRows.length, relativistic: relativisticRows.length },
  },
  precessionArcsecPerJulianCentury: {
    newtonian: newtonianRate,
    schwarzschild1PN: relativisticRate,
    closedForm: expectedRate,
    newtonianAbsoluteRate: Math.abs(newtonianRate),
    onePNRelativeError: Math.abs(relativisticRate - expectedRate) / Math.abs(expectedRate),
  },
  diagnostics: {
    newtonian: newtonianDiscovery.result.diagnostics,
    schwarzschild1PN: relativisticDiscovery.result.diagnostics,
    meanEccentricity: {
      newtonian: newtonianRows.reduce((sum, row) => sum + row.eccentricity, 0) / newtonianRows.length,
      schwarzschild1PN: relativisticRows.reduce((sum, row) => sum + row.eccentricity, 0) / relativisticRows.length,
    },
  },
};
assert.ok(report.precessionArcsecPerJulianCentury.newtonianAbsoluteRate < 0.05);
assert.ok(report.precessionArcsecPerJulianCentury.onePNRelativeError < 0.01);
const output = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--write")) writeFileSync(reportPath, output);
else assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), output);
console.log(output);
