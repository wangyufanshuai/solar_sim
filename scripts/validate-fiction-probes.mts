import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { FictionAgentRejection } from "../app/lib/fiction/sim/fictionAgentGateway";
import type { FictionProbeFlight, FictionProbeVehicle } from "../app/lib/fiction/sim/fictionProbe";
import type { FictionProbeDemo } from "../app/lib/fiction/sim/fictionProbeReplay";
import type { FictionCivilizationId } from "../app/lib/fiction/sim/fictionSignalReplay";

const require = createRequire(import.meta.url);
const { runFictionAgentGateway, scriptedFictionAgentProposer, validateFictionAgentProposal } =
  require("../app/lib/fiction/sim/fictionAgentGateway.ts") as typeof import("../app/lib/fiction/sim/fictionAgentGateway");
const { loadFictionNarrativeScenario } =
  require("../app/lib/fiction/sim/fictionNarrativeAgents.ts") as typeof import("../app/lib/fiction/sim/fictionNarrativeAgents");
const { sampleFictionProbeFlight } = require("../app/lib/fiction/sim/fictionProbe.ts") as typeof import("../app/lib/fiction/sim/fictionProbe");
const { loadFictionProbeTimeline, replayFictionProbeDemo } =
  require("../app/lib/fiction/sim/fictionProbeReplay.ts") as typeof import("../app/lib/fiction/sim/fictionProbeReplay");
const { createFictionTimeline, loadFictionTimelineOrbit } =
  require("../app/lib/fiction/sim/fictionTimeline.ts") as typeof import("../app/lib/fiction/sim/fictionTimeline");

const c = 299_792_458;
const g = 9.80665;
const yearS = 365.25 * 86_400;
const receiver = "fiction:civ/receiver";
const sourceA = "fiction:civ/source-a";
const sourceB = "fiction:civ/source-b";
const pulse = {
  id: "fiction:probe/pulse", ownerId: receiver, propulsion: "nuclear-pulse",
  loadedMassKg: 1e10, dryMassKg: 100, effectiveExhaustVelocityMPerSec: 0.3 * c, maxRapidityDelta: 6,
} as const satisfies FictionProbeVehicle;
const sail = {
  id: "fiction:probe/sail", ownerId: receiver, propulsion: "light-sail", loadedMassKg: 100, maxRapidityDelta: 6,
  launchBeam: { availableEnergyJ: 1e21, maxEmittedPowerW: 1e13 },
  brakeReservation: {
    siteId: sourceB, launchAtJulianYears: 20, availableEnergyJ: 1e21, maxEmittedPowerW: 1e13,
  },
} as const satisfies FictionProbeVehicle;
const probeFleet: readonly FictionProbeVehicle[] = [
  pulse, sail,
  { ...pulse, id: "fiction:probe/low-fuel", loadedMassKg: 500 },
  { ...pulse, id: "fiction:probe/low-rapidity", maxRapidityDelta: 1 },
  { ...sail, id: "fiction:probe/low-output", launchBeam: { ...sail.launchBeam, maxEmittedPowerW: 1 },
    brakeReservation: { ...sail.brakeReservation, launchAtJulianYears: 22 } },
  { ...sail, id: "fiction:probe/low-braking-energy",
    brakeReservation: { ...sail.brakeReservation, launchAtJulianYears: 24, availableEnergyJ: 1 } },
  { ...sail, id: "fiction:probe/wrong-slot",
    brakeReservation: { ...sail.brakeReservation, launchAtJulianYears: 30 } },
];

type Trial = readonly [number, FictionCivilizationId, string, FictionCivilizationId, FictionAgentRejection | null, ("claim-speed" | "cite-early")?];
const trials: readonly Trial[] = [
  [2, receiver, pulse.id, sourceA, "unsupported-observation"],
  [4, sourceA, pulse.id, receiver, "craft-unavailable"],
  [6, receiver, pulse.id, sourceA, "unsupported-observation", "cite-early"],
  [10, receiver, "fiction:probe/absent", sourceA, "craft-unavailable"],
  [12, receiver, "fiction:probe/low-fuel", sourceA, "insufficient-fuel"],
  [14, receiver, "fiction:probe/low-rapidity", sourceA, "delta-v-limit"],
  [16, receiver, pulse.id, sourceA, null],
  [18, receiver, pulse.id, sourceA, "craft-unavailable"],
  [20, receiver, sail.id, sourceB, null],
  [22, receiver, "fiction:probe/low-output", sourceB, "insufficient-energy"],
  [24, receiver, "fiction:probe/low-braking-energy", sourceB, "insufficient-energy"],
  [26, receiver, "fiction:probe/low-fuel", sourceA, "invalid-json-or-schema", "claim-speed"],
  [28, receiver, "fiction:probe/wrong-slot", sourceB, "craft-unavailable"],
  [30, receiver, "fiction:probe/wrong-slot", sourceA, "craft-unavailable"],
  [32, receiver, "fiction:probe/low-fuel", receiver, "unsupported-observation"],
];

function checkFlight(flight: FictionProbeFlight) {
  const distanceM = flight.distanceLy * c * yearS;
  const gamma = 1 + g * distanceM / (2 * c ** 2);
  const beta = Math.sqrt(1 - 1 / gamma ** 2);
  const eta = Math.acosh(gamma);
  const coordinateDuration = 2 * c / g * Math.sqrt(gamma ** 2 - 1);
  const properDuration = 2 * c / g * eta;
  const coordinateTimeErrorS = Math.abs(coordinateDuration - flight.coordinateDurationS);
  const arrivalTimestampErrorS = Math.abs((flight.arrivalAtJulianYears - flight.launchAtJulianYears) * yearS - coordinateDuration);
  const properTimeErrorS = Math.abs(properDuration - flight.properDurationS);
  assert.ok(flight.arrivalAtJulianYears - flight.launchAtJulianYears > flight.distanceLy);
  assert.ok(coordinateTimeErrorS < 1e-6 && arrivalTimestampErrorS < 1e-6 && properTimeErrorS < 1e-6);
  assert.ok(Math.abs(beta - flight.peakBeta) < 1e-14);

  const end = sampleFictionProbeFlight(flight, flight.arrivalAtJulianYears)!;
  assert.equal(end.phase, "arrived");
  assert.deepEqual(end.positionLy, flight.destination.positionLy);
  assert.deepEqual(end.velocityMPerSec, [0, 0, 0]);
  assert.equal(sampleFictionProbeFlight(flight, flight.launchAtJulianYears - 1e-6), null);
  let maxPositionErrorLy = 0;
  let maxBetaError = 0;
  for (let i = 0; i <= 128; i++) {
    const time = flight.launchAtJulianYears + (flight.arrivalAtJulianYears - flight.launchAtJulianYears) * i / 128;
    const frame = sampleFictionProbeFlight(flight, time)!;
    const elapsed = (time - flight.launchAtJulianYears) * yearS;
    const legTime = Math.max(0, Math.min(elapsed, coordinateDuration - elapsed));
    const u = g * legTime / c;
    const fraction = (Math.sqrt(1 + u * u) - 1) / (2 * (gamma - 1));
    const progress = elapsed > coordinateDuration / 2 ? 1 - fraction : fraction;
    const offset = flight.destination.positionLy.map((value, axis) => value - flight.origin.positionLy[axis]!);
    maxPositionErrorLy = Math.max(maxPositionErrorLy, Math.hypot(...frame.positionLy.map((value, axis) =>
      value - (flight.origin.positionLy[axis]! + progress * offset[axis]!))));
    maxBetaError = Math.max(maxBetaError, Math.abs(frame.beta - u / Math.sqrt(1 + u * u)));
    assert.ok(Math.hypot(...frame.velocityMPerSec) < c);
  }
  assert.ok(maxPositionErrorLy < 1e-12 && maxBetaError < 1e-12);
  let maxPropulsionRelativeError: number;
  if (flight.propulsion === "nuclear-pulse") {
    const remaining = flight.loadedMassKg * Math.pow((1 - beta) / (1 + beta), c / flight.effectiveExhaustVelocityMPerSec);
    maxPropulsionRelativeError = Math.abs(flight.arrivalMassKg / remaining - 1);
  } else {
    // Integrate incoming energy crossing the moving sail using the Doppler momentum per
    // reflected photon and dt/deta = c cosh(eta)/g, independently of the closed energy sums.
    function incidentEnergy(sign: 1 | -1) {
      const n = 2048;
      const h = eta / n;
      let sum = 0;
      for (let i = 0; i <= n; i++) {
        const e = i * h;
        const flux = flight.loadedMassKg * g * c / 2 * (1 + sign * Math.tanh(e));
        sum += flux * c / g * Math.cosh(e) * (i === 0 || i === n ? 1 : i % 2 ? 4 : 2);
      }
      return sum * h / 3;
    }
    const launchPower = flight.loadedMassKg * g * c / 2 * (1 + beta) / (1 - beta);
    maxPropulsionRelativeError = Math.max(
      Math.abs(flight.launchBeamEnergyJ / incidentEnergy(1) - 1),
      Math.abs(flight.brakeBeamEnergyJ / incidentEnergy(-1) - 1),
      Math.abs(flight.launchBeamPeakPowerW / launchPower - 1),
    );
    assert.equal(flight.fuelConsumedKg, 0);
    assert.ok(flight.firstBrakeEmissionJulianYears < flight.launchAtJulianYears + flight.distanceLy);
  }
  assert.ok(maxPropulsionRelativeError < 1e-12);
  return {
    probeId: flight.probeId, propulsion: flight.propulsion, distanceLy: flight.distanceLy,
    launchAtJulianYears: flight.launchAtJulianYears, arrivalAtJulianYears: flight.arrivalAtJulianYears,
    coordinateDurationJulianYears: flight.coordinateDurationS / yearS, properDurationJulianYears: flight.properDurationS / yearS,
    peakBeta: flight.peakBeta, deltaRapidity: flight.deltaRapidity,
    fuelConsumedKg: flight.fuelConsumedKg, arrivalMassKg: flight.arrivalMassKg,
    ...(flight.propulsion === "light-sail" ? { beam: {
      launchEnergyJ: flight.launchBeamEnergyJ, launchPeakPowerW: flight.launchBeamPeakPowerW,
      brakingEnergyJ: flight.brakeBeamEnergyJ, brakingPeakPowerW: flight.brakeBeamPeakPowerW,
      firstBrakeEmissionJulianYears: flight.firstBrakeEmissionJulianYears,
    } } : { logMassRatio: flight.logMassRatio }),
    coordinateTimeErrorS, arrivalTimestampErrorS, properTimeErrorS, maxPositionErrorLy, maxBetaError, maxPropulsionRelativeError,
  };
}

const fetchBefore = globalThis.fetch;
let networkRequests = 0;
globalThis.fetch = async () => {
  networkRequests++;
  throw new Error("Fiction probe replay attempted a network request");
};
try {
  const { options, spacecraft } = await loadFictionNarrativeScenario();
  const run = runFictionAgentGateway({ ...options, probeFleet }, spacecraft, observation => {
    const trial = trials.find(([time, civilizationId]) =>
      observation.civilizationId === civilizationId && observation.timeJulianYears === time);
    if (!trial) return scriptedFictionAgentProposer(observation);
    const [, , probeId, destinationId, expected, spoof] = trial;
    const proposalJson = JSON.stringify({
      action: { kind: "launch-probe", probeId, destinationId, ...(spoof === "claim-speed" ? { beta: 1.5 } : {}) },
      citedSignalIds: spoof === "cite-early" ? ["fiction:signal/a"] : [],
    });
    assert.equal(validateFictionAgentProposal(observation, proposalJson).rejection, expected);
    return proposalJson;
  });
  const cases = trials.map(([timeJulianYears, civilizationId, probeId, destinationId, expected]) => {
    const actual = run.log.entries.find(entry => entry.timeJulianYears === timeJulianYears && entry.civilizationId === civilizationId)!;
    assert.equal(actual.rejection, expected);
    assert.equal(Boolean(actual.launchedProbe), expected === null);
    return { timeJulianYears, civilizationId, probeId, destinationId, expected, actual: actual.rejection };
  });
  const fixture: FictionProbeDemo = { counterfactual: true, probeFleet, log: run.log };
  const root = join(import.meta.dirname, "..");
  const fixturePath = join(root, "app/lib/fiction/fixtures/fiction-probe-demo.json");
  const reportPath = join(root, "docs/handoff/x6-fiction-probe-report.json");
  const fixtureText = JSON.stringify(fixture, null, 2) + "\n";
  const write = process.argv.includes("--write");
  const serialized = write ? fixtureText : readFileSync(fixturePath, "utf8").replaceAll("\r\n", "\n");
  assert.equal(serialized, fixtureText);

  const [orbit, replay] = await Promise.all([loadFictionTimelineOrbit(), replayFictionProbeDemo(JSON.parse(serialized))]);
  assert.deepEqual(replay, run);
  const original = createFictionTimeline(orbit, run.replay, run.log);
  const rerun = createFictionTimeline(orbit, replay.replay, replay.log);
  const flights = run.probeFlights!;
  assert.equal(flights.length, 2);
  assert.equal(original.events.filter(event => event.kind === "probe-launched").length, 2);
  assert.equal(original.events.filter(event => event.kind === "probe-arrived").length, 2);
  assert.deepEqual(original.events, rerun.events);
  const times = new Set(original.snapshots.map(snapshot => snapshot.timeJulianYears));
  for (const flight of flights) {
    assert.ok(original.frameAt(flight.launchAtJulianYears).probes.some(sample => sample.probeId === flight.probeId));
    assert.ok(original.frameAt(flight.arrivalAtJulianYears).probes.some(sample =>
      sample.probeId === flight.probeId && sample.phase === "arrived"));
    for (let i = 0; i <= 128; i++) {
      times.add(flight.launchAtJulianYears + (flight.arrivalAtJulianYears - flight.launchAtJulianYears) * i / 128);
    }
  }
  for (const time of times) assert.deepEqual(original.frameAt(time), rerun.frameAt(time));
  if (!write) {
    const consumer = await loadFictionProbeTimeline();
    assert.deepEqual(consumer.events, original.events);
    for (const time of times) assert.deepEqual(consumer.frameAt(time), original.frameAt(time));
  }
  const report = {
    counterfactual: true, seed: run.log.seed,
    fixtureSha256: createHash("sha256").update(fixtureText).digest("hex"),
    proposalCases: cases, invalidRejected: cases.filter(item => item.expected !== null && item.actual !== null).length,
    civilizationFrames: run.replay.snapshots.length, matchingPlaybackFrames: times.size, networkRequests,
    flights: flights.map(checkFlight),
  };
  assert.equal(networkRequests, 0);
  const reportText = JSON.stringify(report, null, 2) + "\n";
  if (write) {
    writeFileSync(fixturePath, fixtureText);
    writeFileSync(reportPath, reportText);
  } else {
    assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), reportText);
  }
  console.log(JSON.stringify({ invalidRejected: report.invalidRejected, matchingPlaybackFrames: report.matchingPlaybackFrames, networkRequests, flights: report.flights }));
} finally {
  globalThis.fetch = fetchBefore;
}
