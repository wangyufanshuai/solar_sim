import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Vec3 } from "../app/lib/astro/contract";
import type { Cr3bpState } from "../app/lib/flight/cr3bp";
import type { ApolloFreeReturnFixture } from "../app/lib/flight/apolloFreeReturn";

const require = createRequire(import.meta.url);
const { designApolloFreeReturn, simulateApolloFreeReturn, APOLLO_FREE_RETURN_RADII_KM } =
  require("../app/lib/flight/apolloFreeReturn.ts") as typeof import("../app/lib/flight/apolloFreeReturn");
const { earthMoonIcrfAxes, integrateCr3bp, jacobiConstant, EARTH_MOON_CR3BP_PARAMETERS, EARTH_MOON_PRIMARY_POSITIONS } =
  require("../app/lib/flight/cr3bp.ts") as typeof import("../app/lib/flight/cr3bp");
const { createApolloFreeReturnPlayback } =
  require("../app/lib/flight/flightPlayback.ts") as typeof import("../app/lib/flight/flightPlayback");
const { integrateSpacecraftTrajectory } =
  require("../app/lib/flight/spacecraftDynamics.ts") as typeof import("../app/lib/flight/spacecraftDynamics");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");

const root = join(import.meta.dirname, "..");
const fixturePath = "app/lib/flight/fixtures/apollo-free-return.json";
const reportPath = "docs/handoff/f7-apollo-free-return-report.json";
const kernel = readFileSync(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const nominalMoon = parseDe440Kernel(kernel).evaluateBodyRelative("moon", "earth", 0);
const axes = earthMoonIcrfAxes(nominalMoon.posKm, nominalMoon.velKmPerSec);
const design = designApolloFreeReturn();
const replay = simulateApolloFreeReturn(design, axes);
const p = EARTH_MOON_CR3BP_PARAMETERS;

const difference = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const meters = (v: Vec3): Vec3 => [v[0] * 1000, v[1] * 1000, v[2] * 1000];
function circularState(radiusKm: number, angle: number): { positionKm: Vec3; velocityKmPerSec: Vec3 } {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const [x, y] = axes;
  const position = (i: 0 | 1 | 2) => radiusKm * (cos * x[i] + sin * y[i]);
  const velocity = (i: 0 | 1 | 2) => radiusKm / p.timeUnitS * (-sin * x[i] + cos * y[i]);
  return { positionKm: [position(0), position(1), position(2)], velocityKmPerSec: [velocity(0), velocity(1), velocity(2)] };
}
const earthAt = (timeNormalized: number) =>
  circularState(p.distanceKm * EARTH_MOON_PRIMARY_POSITIONS.earth[0], timeNormalized);
const epochEarth = earthAt(0);
const epochCraft = replay.samples[0]!;

const reference = integrateSpacecraftTrajectory({
  craftId: "apollo-free-return-reference", epochTdbSeconds: 0, frame: "ICRF", origin: { bodyId: "earth" },
  sampleTimesS: replay.samples.map(sample => sample.timeS),
  initialState: {
    positionM: meters(difference(epochCraft.positionIcrfKm, epochEarth.positionKm)),
    velocityMPerSec: meters(difference(epochCraft.velocityIcrfKmPerSec, epochEarth.velocityKmPerSec)),
    massKg: 1,
  },
  model: {
    central: { muM3PerSec2: p.earthMuKm3PerSec2 * 1e9, radiusM: APOLLO_FREE_RETURN_RADII_KM.earth * 1000 },
    thirdBodies: [{
      id: "moon", muM3PerSec2: p.moonMuKm3PerSec2 * 1e9,
      stateAt: timeS => {
        const state = circularState(p.distanceKm, timeS / p.timeUnitS);
        return { positionM: meters(state.positionKm), velocityMPerSec: meters(state.velocityKmPerSec) };
      },
    }],
    dryMassKg: 1,
    thrust: () => ({ thrustN: [0, 0, 0], ispS: 1 }),
  },
  integrator: { maxStepS: 60, relativeTolerance: 2e-13, absoluteTolerance: [1e-5, 1e-5, 1e-5, 1e-8, 1e-8, 1e-8, 1e-8] },
});
let maxPositionDifferenceKm = 0;
let maxVelocityDifferenceKmPerSec = 0;
for (const [i, sample] of replay.samples.entries()) {
  const earth = earthAt(sample.timeNormalized);
  const actual = reference.trajectory.samples[i]!;
  maxPositionDifferenceKm = Math.max(maxPositionDifferenceKm,
    Math.hypot(...difference(actual.pos, difference(sample.positionIcrfKm, earth.positionKm))));
  maxVelocityDifferenceKmPerSec = Math.max(maxVelocityDifferenceKmPerSec,
    Math.hypot(...difference(actual.vel, difference(sample.velocityIcrfKmPerSec, earth.velocityKmPerSec))));
}
const perigeeIndex = replay.events.find(event => event.kind === "earth-perigee")!.sampleIndex;
const perigeeTime = replay.samples[perigeeIndex]!.timeS;
const referencePerigee = reference.trajectory.events.find(event => event.kind === "periapsis")!;
const referencePerigeeTime = referencePerigee.tdb.secondsSinceJ2000;
const referenceReturnAltitudeKm = Math.hypot(...reference.trajectory.samples[perigeeIndex]!.pos) - APOLLO_FREE_RETURN_RADII_KM.earth;
const scope = {
  source: "designed planar Earth–Moon CR3BP, single impulsive TLI",
  reference: "F3 geocentric inertial gravity with direct and indirect lunar acceleration",
  orientation: "DE440s at J2000 TDB, followed by the CR3BP circular mean motion",
  omissions: ["real lunar eccentricity", "solar perturbations", "gravity harmonics", "entry atmosphere", "navigation and targeting errors"],
};
const { samples, ...summary } = replay;
const fixture: ApolloFreeReturnFixture = {
  schema: "apollo-free-return",
  frame: {
    rotating: "earth-moon-synodic", inertial: "ICRF", origin: "model Earth–Moon barycenter",
    orientationEpochTdbSeconds: 0, axesAtOrientationEpoch: axes,
  },
  units: { timeS: "s from TLI", positionRotatingNormalized: "DU", velocityRotatingNormalized: "DU/TU", positionIcrfKm: "km", velocityIcrfKmPerSec: "km/s" },
  primaries: EARTH_MOON_PRIMARY_POSITIONS,
  radiiKm: APOLLO_FREE_RETURN_RADII_KM,
  parameters: p,
  scope,
  design: { target: design.target, parkingAltitudeKm: design.parkingAltitudeKm, burns: design.burns, lambertSeed: design.lambertSeed },
  ...summary,
  samples: [],
};
const fixtureText = JSON.stringify(fixture, null, 2).replace('"samples": []',
  '"samples": [\n' + samples.map(sample => "    " + JSON.stringify(sample)).join(",\n") + "\n  ]") + "\n";
const playback = createApolloFreeReturnPlayback({ ...fixture, samples }, "earth-moon-synodic");
const fractions = [1, 2, 3, 4, 5, 6, 7].map(index => index / 8);
const probeTimesS = samples.slice(0, -1).flatMap((row, index) =>
  fractions.map(fraction => row.timeS + fraction * (samples[index + 1]!.timeS - row.timeS)));
const probeLastS = samples.at(-1)!.timeS;
const preciseFirstIntervalStepS = 0.375;
const referenceStepS = 8;
const firstArcSamples = fractions.length;
const refinedFirst = integrateCr3bp(design.initialState, [0, ...probeTimesS.slice(0, firstArcSamples).map(t => t / p.timeUnitS)],
  preciseFirstIntervalStepS / p.timeUnitS).slice(1);
const refined = integrateCr3bp(design.initialState, [0, ...probeTimesS.map(t => t / p.timeUnitS), probeLastS / p.timeUnitS],
  referenceStepS / p.timeUnitS).slice(1);
const interpolation: {
  maxPosition: { timeS: number; errorM: number };
  maxFirstIntervalPosition: { timeS: number; errorM: number };
  maxJacobi: { timeS: number; error: number };
} = {
  maxPosition: { timeS: 0, errorM: 0 },
  maxFirstIntervalPosition: { timeS: 0, errorM: 0 },
  maxJacobi: { timeS: 0, error: 0 },
};
for (const [index, timeS] of probeTimesS.entries()) {
  const state = playback.stateAt(timeS)!;
  const [x, y, z] = state.posKm;
  const [vx, vy, vz] = state.velKmPerSec;
  const estimated: Cr3bpState = [x / p.distanceKm, y / p.distanceKm, z / p.distanceKm,
    vx / p.velocityUnitKmPerSec, vy / p.velocityUnitKmPerSec, vz / p.velocityUnitKmPerSec];
  const ref = refinedFirst[index] ?? refined[index]!;
  const errorM = 1000 * p.distanceKm * Math.hypot(estimated[0] - ref[0], estimated[1] - ref[1], estimated[2] - ref[2]);
  const error = Math.abs(jacobiConstant(estimated) - samples[0]!.jacobiConstant);
  if (errorM > interpolation.maxPosition.errorM) interpolation.maxPosition = { timeS, errorM };
  if (index < firstArcSamples && errorM > interpolation.maxFirstIntervalPosition.errorM) {
    interpolation.maxFirstIntervalPosition = { timeS, errorM };
  }
  if (error > interpolation.maxJacobi.error) interpolation.maxJacobi = { timeS, error };
}
assert.ok(interpolation.maxJacobi.error < 1e-6, "Playback Jacobi error exceeds 1e-6: " + JSON.stringify(interpolation.maxJacobi));
assert.ok(interpolation.maxPosition.errorM < 0.1, "Playback position interpolation must be within 0.1 m");

const report = {
  fixture: fixturePath,
  fixtureSha256: createHash("sha256").update(fixtureText).digest("hex"),
  sampleCount: samples.length,
  scope,
  designTargets: design.target,
  maxJacobiDrift: replay.maxJacobiDrift,
  moonPeriluneAltitudeKm: replay.moonPeriluneAltitudeKm,
  moonPeriluneErrorKm: replay.moonPeriluneAltitudeKm - design.target.lunarPeriluneAltitudeKm,
  earthPerigeeAltitudeKm: replay.earthReturnAltitudeKm,
  earthPerigeeErrorKm: replay.earthReturnAltitudeKm - design.target.vacuumEarthPerigeeAltitudeKm,
  returnWindow: replay.returnWindow,
  playbackInterpolation: { probes: probeTimesS.length, preciseFirstIntervalStepS, referenceStepS, ...interpolation },
  tliDeltaVKmPerSec: design.burns[0].magnitudeKmPerSec,
  f3Reference: {
    maxPositionDifferenceKm, maxVelocityDifferenceKmPerSec, referenceReturnAltitudeKm,
    referencePerigeeTimeDifferenceS: referencePerigeeTime - perigeeTime,
  },
};
assert.ok(replay.maxJacobiDrift < 1e-10, "Jacobi drift exceeds target");
assert.ok(Math.abs(report.moonPeriluneErrorKm) < 1e-4, "lunar altitude differs from design");
assert.ok(Math.abs(report.earthPerigeeErrorKm) < 1e-4, "Earth-return altitude differs from design");
assert.ok(Math.abs(referenceReturnAltitudeKm - design.target.vacuumEarthPerigeeAltitudeKm) < 1e-4, "F3 perigee altitude differs from design");
assert.ok(Math.abs(report.f3Reference.referencePerigeeTimeDifferenceS) < 1e-4, "F3 perigee time differs from shooting");
assert.ok(maxPositionDifferenceKm < 1e-4 && maxVelocityDifferenceKmPerSec < 1e-6, "F3 agreement outside tolerance");
assert.ok(reference.trajectory.events.every(event => event.kind !== "burn-start"), "Unexpected midcourse propulsion");

for (const [path, data] of [[fixturePath, fixtureText], [reportPath, JSON.stringify(report, null, 2) + "\n"]]) {
  if (process.argv.includes("--write")) writeFileSync(join(root, path!), data!);
  else assert.equal(readFileSync(join(root, path!), "utf8").replaceAll("\r\n", "\n"), data, path);
}
console.log(JSON.stringify(report, null, 2));
