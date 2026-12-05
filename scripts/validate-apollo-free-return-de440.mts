import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { ApolloFreeReturnFixture } from "../app/lib/flight/apolloFreeReturn";
import type { Vec3 } from "../app/lib/astro/contract";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { buildApolloFreeReturnHighFidelityRequest } = require("../app/lib/flight/apolloFreeReturnHighFidelity.ts") as typeof import("../app/lib/flight/apolloFreeReturnHighFidelity");
const { integrateSpacecraftTrajectory } = require("../app/lib/flight/spacecraftDynamics.ts") as typeof import("../app/lib/flight/spacecraftDynamics");

const output = "docs/handoff/f7-apollo-free-return-de440-report.json";
const kernelPath = process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const kernel = parseDe440Kernel(readFileSync(kernelPath));
const replay = JSON.parse(readFileSync("app/lib/flight/fixtures/apollo-free-return.json", "utf8")) as ApolloFreeReturnFixture;
const epochTdbSeconds = replay.frame.orientationEpochTdbSeconds;
const endTdb = epochTdbSeconds + replay.samples.at(-1)!.timeS;
const evaluator = new De440Evaluator(kernel, {
  start: { scale: "TDB", secondsSinceJ2000: epochTdbSeconds },
  end: { scale: "TDB", secondsSinceJ2000: endTdb },
  frame: "ICRF", center: "SSB", bodyIds: ["earth", "moon", "sun"],
}, DE440S_METADATA.revision);
const request = buildApolloFreeReturnHighFidelityRequest(replay, evaluator);

function earthModelState(timeS: number): { positionKm: Vec3; velocityKmPerSec: Vec3 } {
  const angle = timeS / replay.parameters.timeUnitS;
  const [xAxis, yAxis] = replay.frame.axesAtOrientationEpoch;
  const earthRadius = replay.parameters.distanceKm * replay.primaries.earth[0]!;
  const cosine = Math.cos(angle), sine = Math.sin(angle), rate = earthRadius / replay.parameters.timeUnitS;
  return {
    positionKm: [earthRadius * (cosine * xAxis[0]! + sine * yAxis[0]!), earthRadius * (cosine * xAxis[1]! + sine * yAxis[1]!), earthRadius * (cosine * xAxis[2]! + sine * yAxis[2]!)],
    velocityKmPerSec: [rate * (-sine * xAxis[0]! + cosine * yAxis[0]!), rate * (-sine * xAxis[1]! + cosine * yAxis[1]!), rate * (-sine * xAxis[2]! + cosine * yAxis[2]!)],
  };
}

function distance(a: readonly number[], b: readonly number[]): number {
  return Math.hypot(...a.map((value, index) => value - b[index]!));
}

function fixtureEventTime(kind: string): number | null {
  const event = replay.events.find((candidate) => candidate.kind === kind);
  return event ? epochTdbSeconds + event.timeS : null;
}

function analyze(result: ReturnType<typeof integrateSpacecraftTrajectory>) {
  let maxPositionDifferenceKm = 0;
  let maxVelocityDifferenceKmPerSec = 0;
  let maxPositionTimeS = 0;
  let maxVelocityTimeS = 0;
  let minLunarAltitudeKm = Infinity;
  let minEarthAltitudeKm = Infinity;
  let minLunarTimeS = 0;
  let minEarthTimeS = 0;
  for (const [index, high] of result.trajectory.samples.entries()) {
    const cr3bp = replay.samples[index]!;
    const earth = earthModelState(cr3bp.timeS);
    const crPosition = cr3bp.positionIcrfKm.map((value, axis) => value - earth.positionKm[axis]!) as Vec3;
    const crVelocity = cr3bp.velocityIcrfKmPerSec.map((value, axis) => value - earth.velocityKmPerSec[axis]!) as Vec3;
    const positionDifferenceKm = distance(high.pos, crPosition);
    const velocityDifferenceKmPerSec = distance(high.vel, crVelocity);
    if (positionDifferenceKm > maxPositionDifferenceKm) { maxPositionDifferenceKm = positionDifferenceKm; maxPositionTimeS = cr3bp.timeS; }
    if (velocityDifferenceKmPerSec > maxVelocityDifferenceKmPerSec) { maxVelocityDifferenceKmPerSec = velocityDifferenceKmPerSec; maxVelocityTimeS = cr3bp.timeS; }
    const moon = evaluator.bodyState("moon", high.tdb, "ICRF", { bodyId: "earth" });
    const lunarAltitudeKm = distance(high.pos, moon.posKm) - 1_737.4;
    const earthAltitudeKm = Math.hypot(...high.pos) - 6_378.137;
    if (lunarAltitudeKm < minLunarAltitudeKm) { minLunarAltitudeKm = lunarAltitudeKm; minLunarTimeS = cr3bp.timeS; }
    if (earthAltitudeKm < minEarthAltitudeKm) { minEarthAltitudeKm = earthAltitudeKm; minEarthTimeS = cr3bp.timeS; }
  }
  const eventComparison = [
    ["earth-periapsis", "earth-perigee"],
    ["earth-interface-in", "earth-interface-in"],
    ["earth-interface-out", "earth-interface-out"],
  ].map(([highLabel, fixtureKind]) => {
    const event = result.trajectory.events.find((candidate) => candidate.label === highLabel);
    const highTime = event?.tdb.secondsSinceJ2000 ?? null;
    const designTime = fixtureEventTime(fixtureKind!);
    return { label: highLabel, highFidelityTimeS: highTime, cr3bpTimeS: designTime, differenceS: highTime === null || designTime === null ? null : highTime - designTime };
  });
  return {
    diagnostics: result.diagnostics, sampleCount: result.trajectory.samples.length,
    maxPositionDifferenceKm: { value: maxPositionDifferenceKm, timeS: maxPositionTimeS },
    maxVelocityDifferenceKmPerSec: { value: maxVelocityDifferenceKmPerSec, timeS: maxVelocityTimeS },
    minLunarAltitudeKm: { value: minLunarAltitudeKm, timeS: minLunarTimeS },
    minEarthAltitudeKm: { value: minEarthAltitudeKm, timeS: minEarthTimeS }, eventComparison,
  };
}

const result = integrateSpacecraftTrajectory(request);
const moonOnlyResult = integrateSpacecraftTrajectory({
  ...request,
  model: { ...request.model, thirdBodies: request.model.thirdBodies?.filter((body) => body.id === "moon") },
});
const fullDiagnostics = analyze(result);
const moonOnlyDiagnostics = analyze(moonOnlyResult);

const report = {
  schema: "f7-apollo-free-return-de440-sensitivity-v1",
  generatedBy: "scripts/validate-apollo-free-return-de440.mts",
  input: {
    fixture: "app/lib/flight/fixtures/apollo-free-return.json",
    ephemeris: { revision: DE440S_METADATA.revision, sha256: DE440S_METADATA.sha256, path: kernelPath },
    forceModel: "Earth central gravity plus direct DE440 Moon and Sun third-body forces",
    initialState: "The CR3BP fixture TLI sample converted from the model Earth–Moon barycentre to an Earth-centred state at TDB J2000",
    retargeting: "none",
  },
  ...fullDiagnostics,
  variants: [{ id: "DE440-moon-sun", ...fullDiagnostics }, { id: "DE440-moon-only", ...moonOnlyDiagnostics }],
  interpretation: [
    "The comparison measures how the CR3BP design moves under DE440 lunar and solar forcing from the same TLI initial state.",
    "A new targeting solve is required before interpreting the DE440 trajectory as a mission design solution.",
    "The high-fidelity propagation uses spherical Earth gravity and omits Earth harmonics, atmosphere, propulsion execution errors and navigation uncertainty.",
    "The point-mass integrator continues after the sampled lunar-surface crossing so later Earth-periapsis values are continuation diagnostics rather than a surviving spacecraft trajectory.",
  ],
};

assert(result.trajectory.samples.length === replay.samples.length);
assert(result.diagnostics.acceptedSteps > 0);
const text = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--check")) {
  assert(existsSync(output), `${output} is missing`);
  assert.equal(readFileSync(output, "utf8").replaceAll("\r\n", "\n"), text, `${output} is stale`);
  console.log("check ok");
} else {
  writeFileSync(output, text);
  console.log("wrote", output);
}
console.log(JSON.stringify({
  full: fullDiagnostics,
  moonOnly: moonOnlyDiagnostics,
}));
