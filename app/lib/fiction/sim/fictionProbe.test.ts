import { describe, expect, it } from "vitest";
import { replayFictionAgentDecisionLog, runFictionAgentGateway, scriptedFictionAgentProposer } from "./fictionAgentGateway";
import { loadFictionNarrativeScenario } from "./fictionNarrativeAgents";
import type { FictionProbeFlight, FictionProbeVehicle } from "./fictionProbe";

const receiver = "fiction:civ/receiver";
const sourceA = "fiction:civ/source-a";
const sourceB = "fiction:civ/source-b";
const pulse = {
  id: "fiction:probe/pulse-test", ownerId: receiver, propulsion: "nuclear-pulse",
  loadedMassKg: 1e10, dryMassKg: 100, effectiveExhaustVelocityMPerSec: 0.3 * 299_792_458, maxRapidityDelta: 6,
} as const satisfies FictionProbeVehicle;
const sail = {
  id: "fiction:probe/sail-test", ownerId: receiver, propulsion: "light-sail",
  loadedMassKg: 100, maxRapidityDelta: 6,
  launchBeam: { availableEnergyJ: 1e21, maxEmittedPowerW: 1e13 },
  brakeReservation: {
    siteId: sourceB, launchAtJulianYears: 14, availableEnergyJ: 1e21, maxEmittedPowerW: 1e13,
  },
} as const satisfies FictionProbeVehicle;
const proposal = (probeId: string, destinationId: string) =>
  JSON.stringify({ action: { kind: "launch-probe", probeId, destinationId }, citedSignalIds: [] });

function advancePositiveUlps(value: number, steps: number): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  view.setBigUint64(0, view.getBigUint64(0) + BigInt(steps));
  return view.getFloat64(0);
}

describe("X6 probe launch adjudication", () => {
  it("uses delivered contact to unlock launch, consumes the vehicle once and replays the result", async () => {
    const { options, spacecraft } = await loadFictionNarrativeScenario();
    const configured = { ...options, probeFleet: [pulse] };
    const run = runFictionAgentGateway(configured, spacecraft, observation => {
      if (observation.civilizationId !== receiver || ![10, 12, 14].includes(observation.timeJulianYears)) {
        return scriptedFictionAgentProposer(observation);
      }
      if (observation.timeJulianYears === 10) expect(observation.probeOperations?.destinations).toEqual([]);
      return proposal(pulse.id, sourceA);
    });
    const outcomes = run.log.entries.filter(entry => entry.proposalJson === proposal(pulse.id, sourceA));
    expect(outcomes.map(entry => entry.rejection)).toEqual(["unsupported-observation", null, "craft-unavailable"]);
    expect(run.probeFlights).toHaveLength(1);
    const flight = run.probeFlights![0]!;
    expect(flight.distanceLy).toBe(11.3);
    expect(flight.arrivalAtJulianYears).toBeGreaterThan(23.3);
    expect(flight.fuelConsumedKg).toBeGreaterThan(0);
    expect(flight.arrivalMassKg).toBeGreaterThanOrEqual(100);
    expect(replayFictionAgentDecisionLog(configured, spacecraft, JSON.parse(JSON.stringify(run.log)))).toEqual(run);
  });

  it("requires a scheduled receiver beam for a rest-to-rest sail and checks its energy budget", async () => {
    const { options } = await loadFictionNarrativeScenario();
    const depleted = {
      ...sail, id: "fiction:probe/depleted-sail",
      brakeReservation: { ...sail.brakeReservation, availableEnergyJ: 1, launchAtJulianYears: 16 },
    };
    const run = runFictionAgentGateway({ ...options, probeFleet: [sail, depleted] }, [], observation => {
      if (observation.civilizationId !== receiver) return scriptedFictionAgentProposer(observation);
      switch (observation.timeJulianYears) {
        case 12: case 14: return proposal(sail.id, sourceB);
        case 16: return proposal(depleted.id, sourceB);
        default: return scriptedFictionAgentProposer(observation);
      }
    });
    expect(run.log.entries.filter(entry => entry.proposalJson?.includes('"launch-probe"')).map(entry => entry.rejection))
      .toEqual(["craft-unavailable", null, "insufficient-energy"]);
    expect(run.probeFlights).toHaveLength(1);
    expect(run.probeFlights![0]).toMatchObject({ propulsion: "light-sail", fuelConsumedKg: 0, arrivalMassKg: 100 });
  });

  it("only accepts up to four ulps in derived outputs when replaying a recorded launch", async () => {
    const { options, spacecraft } = await loadFictionNarrativeScenario();
    const configured = { ...options, probeFleet: [pulse] };
    const run = runFictionAgentGateway(configured, spacecraft, observation => {
      if (observation.civilizationId === receiver && observation.timeJulianYears === 12) return proposal(pulse.id, sourceA);
      return scriptedFictionAgentProposer(observation);
    });
    const flight = run.probeFlights![0]!;
    function replayWith(launchedProbe: FictionProbeFlight) {
      const entries = run.log.entries.map(entry => entry.launchedProbe ? { ...entry, launchedProbe } : entry);
      return replayFictionAgentDecisionLog(configured, spacecraft, { ...run.log, entries });
    }
    const shiftedMass = (steps: number) => ({ ...flight, arrivalMassKg: advancePositiveUlps(flight.arrivalMassKg, steps) });
    expect(replayWith(shiftedMass(4))).toEqual(run);
    expect(() => replayWith(shiftedMass(5))).toThrow(/differs/);
    expect(() => replayWith({ ...flight, loadedMassKg: advancePositiveUlps(flight.loadedMassKg, 1) })).toThrow(/differs/);
    expect(() => replayWith({ ...flight, launchAtJulianYears: advancePositiveUlps(flight.launchAtJulianYears, 1) })).toThrow(/differs/);
    expect(() => replayWith({ ...flight, arrivalMassKg: NaN })).toThrow(/differs/);
    expect(() => replayWith({ ...flight, arrivalMassKg: Infinity })).toThrow(/differs/);
    expect(() => replayWith({ ...flight, probeId: flight.probeId + "/changed" })).toThrow(/differs/);
    const missing = { ...flight };
    Reflect.deleteProperty(missing, "arrivalMassKg");
    expect(() => replayWith(missing)).toThrow(/differs/);
  });
});
