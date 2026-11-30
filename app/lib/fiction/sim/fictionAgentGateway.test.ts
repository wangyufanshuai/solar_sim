import { describe, expect, it } from "vitest";
import {
  loadFictionAgentGatewayDemo,
  replayFictionAgentDecisionLog,
  runFictionAgentGateway,
  scriptedFictionAgentProposer,
  validateFictionAgentProposal,
  type FictionGatewayCraft,
} from "./fictionAgentGateway";
import { defaultFictionCivilizationAgents, runFictionCivilizationReplay } from "./fictionCivilizationReplay";
import { loadFictionSignalDemo } from "./fictionSignalReplay";

async function example() {
  const signalReplay = await loadFictionSignalDemo();
  return { signalReplay, agents: defaultFictionCivilizationAgents(signalReplay), seed: 41, stepJulianYears: 0.5 };
}

const receiver = "fiction:civ/receiver";
const craft: FictionGatewayCraft = {
  id: "fiction:craft/test", ownerId: receiver, dryMassKg: 1000, massKg: 1080,
  ispSeconds: 320, maxImpulseKmPerSecond: 2, velocityKmPerSecond: [0, 0, 0],
};

describe("scripted fictional agent gateway", () => {
  it("only exposes deliveries to their recipient at rule time, and blocks early replies", async () => {
    const options = await example();
    const result = runFictionAgentGateway(options, [craft], observation => {
      expect(observation.received.every(receipt => receipt.arrivesAtJulianYears <= observation.timeJulianYears)).toBe(true);
      if (observation.civilizationId !== receiver) {
        expect(observation.received).toEqual([]);
        expect(observation.spacecraft).toEqual([]);
      } else if (observation.timeJulianYears === 11) {
        expect(observation.received).toEqual([]);
        return JSON.stringify({ action: { kind: "broadcast", replyTo: ["fiction:signal/a"] }, citedSignalIds: [] });
      } else if (observation.timeJulianYears === 11.5) {
        expect(observation.received.map(signal => signal.signalId)).toEqual(["fiction:signal/a", "fiction:signal/b"]);
      }
      return scriptedFictionAgentProposer(observation);
    });
    expect(result.log.entries.filter(entry => entry.rejection)).toEqual([
      expect.objectContaining({ timeJulianYears: 11, rejection: "signal-not-delivered", replies: [], civilizationAction: "go-silent" }),
    ]);
    expect(result.replay.signalReplay.emissions.some(signal => signal.senderId === receiver && signal.emittedAtJulianYears === 11)).toBe(false);
  });

  it("rejects an impulse that crosses c before it can change vehicle mass or velocity", async () => {
    const options = { ...await example(), endJulianYears: 0.5 };
    const fastCraft: FictionGatewayCraft = { ...craft, velocityKmPerSecond: [299792.4, 0, 0] };
    const result = runFictionAgentGateway(options, [fastCraft], observation => observation.civilizationId === receiver
      ? JSON.stringify({ action: { kind: "maneuver", craftId: craft.id, deltaVKmPerSecond: [0.1, 0, 0] }, citedSignalIds: [] })
      : scriptedFictionAgentProposer(observation));
    expect(result.log.entries.find(entry => entry.civilizationId === receiver)).toMatchObject({
      outcome: "rejected", rejection: "light-speed-limit",
    });
    expect(result.spacecraft).toEqual([fastCraft]);
  });

  it("uses the same proposal length limit for single turns and replay", async () => {
    const options = { ...await example(), endJulianYears: 0.5 };
    const atLimit = JSON.stringify({ action: { kind: "go-silent" }, citedSignalIds: [] }).padEnd(65_536);
    const overLimit = atLimit + " ";
    const rejected = { outcome: "rejected", rejection: "invalid-json-or-schema" };

    const result = runFictionAgentGateway(options, [], observation => {
      expect(validateFictionAgentProposal(observation, atLimit).outcome).toBe("accepted");
      expect(validateFictionAgentProposal(observation, overLimit)).toMatchObject(rejected);
      return overLimit;
    });

    expect(result.log.entries).toHaveLength(3);
    for (const entry of result.log.entries) {
      expect(entry).toMatchObject({ ...rejected, proposalJson: null, civilizationAction: "go-silent" });
    }
    expect(replayFictionAgentDecisionLog(options, [], result.log)).toEqual(result);
  });

  it("replays serialized proposals and rejects altered decisions or incomplete logs", async () => {
    const options = await example();
    const result = runFictionAgentGateway(options);
    expect(result.replay).toEqual(runFictionCivilizationReplay(options));
    expect(replayFictionAgentDecisionLog(options, [], JSON.parse(JSON.stringify(result.log)))).toEqual(result);
    const entries = [{ ...result.log.entries[0]!, outcome: "rejected" as const }, ...result.log.entries.slice(1)];
    expect(() => replayFictionAgentDecisionLog(options, [], { ...result.log, entries })).toThrow(/differs/);
    expect(() => replayFictionAgentDecisionLog(options, [], { ...result.log, entries: entries.slice(1) })).toThrow(/coverage/);
  });

  it("loads the review fixture with applied and rejected decisions for the same snapshots", async () => {
    const demo = await loadFictionAgentGatewayDemo();
    expect(demo.counterfactual).toBe(true);
    expect(demo.snapshots).toHaveLength(17);
    expect(demo.log.entries.filter(entry => entry.outcome === "rejected")).toHaveLength(7);
    expect(demo.log.entries.filter(entry => entry.maneuver)).toHaveLength(1);
    expect(demo.finalSpacecraft[0]?.massKg).toBeCloseTo(1046.1271425809195, 10);
  });
});
