import { describe, expect, it } from "vitest";
import { loadFictionSignalDemo, type FictionSignalReplay } from "./fictionSignalReplay";
import {
  createFictionDeliveryCursor, createFictionCivilizationObservationIndex, defaultFictionCivilizationAgents, loadFictionCivilizationDemo,
  observationsFor, rerunFictionCivilizationReplay, runFictionCivilizationReplay,
} from "./fictionCivilizationReplay";

describe("X2-b deterministic civilization replay", () => {
  it("indexes delivered observations per civilization at exact time boundaries", async () => {
    const replay = await loadFictionCivilizationDemo();
    const index = createFictionCivilizationObservationIndex(replay);
    expect(index.receivedAt("fiction:civ/receiver", 11.3)).toEqual(observationsFor(replay, "fiction:civ/receiver", 11.3));
    expect(index.receivedAt("fiction:civ/receiver", 12)).toEqual(observationsFor(replay, "fiction:civ/receiver", 12));
    expect(index.receivedAt("fiction:civ/source-a", 12)).toEqual([]);
  });

  it("advances delivery visibility without rebuilding prior recipient lists", async () => {
    const replay = await loadFictionSignalDemo();
    const cursor = createFictionDeliveryCursor(replay.deliveries);
    expect(cursor.advance(0)).toEqual(new Map());
    expect(cursor.advance(11.3).get("fiction:civ/receiver")?.map(delivery => delivery.signalId))
      .toEqual(["fiction:signal/a", "fiction:signal/b"]);
    expect(cursor.advance(12).get("fiction:civ/receiver")?.map(delivery => delivery.signalId))
      .toEqual(["fiction:signal/a", "fiction:signal/b"]);
    expect(cursor.advance(13.3).get("fiction:civ/receiver")?.map(delivery => delivery.signalId))
      .toEqual(["fiction:signal/a", "fiction:signal/b", "fiction:signal/c"]);
  });

  it("replays the committed fixture with the same seed frame by frame", async () => {
    const replay = await loadFictionCivilizationDemo();
    expect(rerunFictionCivilizationReplay(replay)).toEqual(replay);
    expect(rerunFictionCivilizationReplay(replay, replay.seed + 1).snapshots).not.toEqual(replay.snapshots);
  });

  it("exposes only delivered observations for the relevant civilization", async () => {
    const signals = await loadFictionSignalDemo();
    const replay = runFictionCivilizationReplay({
      signalReplay: signals,
      agents: defaultFictionCivilizationAgents(signals),
      seed: 20261119,
      stepJulianYears: 0.1,
    });
    const receiver = "fiction:civ/receiver" as const;
    const sourceA = "fiction:civ/source-a" as const;
    const sourceB = "fiction:civ/source-b" as const;
    expect(observationsFor(replay, receiver, 11.3).map(event => event.signalId))
      .toEqual(["fiction:signal/a", "fiction:signal/b"]);
    expect(observationsFor(replay, sourceA, 11.3).map(event => event.signalId))
      .not.toContain("fiction:signal/b");
    expect(observationsFor(replay, sourceB, 11.3).map(event => event.signalId))
      .not.toContain("fiction:signal/a");
    expect(observationsFor(replay, receiver, 12).length).toBe(2);
  });

  it("replays generated replies and exposes arrivals at their exact time between rule ticks", async () => {
    const source = "fiction:civ/source-a" as const;
    const receiver = "fiction:civ/receiver" as const;
    const other = "fiction:civ/source-b" as const;
    const fixture = await loadFictionSignalDemo();
    const signals: FictionSignalReplay = {
      ...fixture, window: { startJulianYears: 0, endJulianYears: 1 },
      sites: [
        { id: source, positionLy: [0, 0, 0] },
        { id: receiver, positionLy: [0.25, 0, 0] },
        { id: other, positionLy: [0.25, 0, 0] },
      ],
      emissions: [fixture.emissions[0]!], deliveries: [],
    };
    const agents = defaultFictionCivilizationAgents(signals);
    const replay = runFictionCivilizationReplay({ signalReplay: signals, agents, seed: 41, stepJulianYears: 0.5 });
    const [received, reply] = replay.events.filter(event => event.kind === "signal-received");
    expect(observationsFor(replay, receiver, 0.24999)).toEqual([]);
    expect(observationsFor(replay, receiver, 0.25)).toEqual([received]);
    expect(received).toMatchObject({ civilizationId: receiver, timeJulianYears: 0.25, tick: 1, signalId: "fiction:signal/a" });
    expect(observationsFor(replay, other, 1)).toEqual([]);
    expect(observationsFor(replay, source, 0.74999)).toEqual([]);
    expect(observationsFor(replay, source, 0.75)).toEqual([reply]);
    expect(reply).toMatchObject({ civilizationId: source, timeJulianYears: 0.75, tick: 2 });
    expect(replay.events.filter(event => event.action === "broadcast").map(event => event.civilizationId))
      .toEqual([receiver, source]);
    expect(replay.initialEmissions).toHaveLength(1);
    expect(replay.signalReplay.emissions).toHaveLength(3);
    expect(rerunFictionCivilizationReplay(replay)).toEqual(replay);

    const depleted = runFictionCivilizationReplay({
      signalReplay: signals,
      agents: agents.map(agent => agent.id === receiver ? { ...agent, startingEnergy: 4 } : agent),
      seed: 41, stepJulianYears: 0.5,
    });
    expect(observationsFor(depleted, receiver, 0.25)).toEqual([received]);
    expect(depleted.signalReplay.emissions).toHaveLength(1);
  });

  it("makes co-located arrivals visible on the first matching frame without cascading actions in the same tick", async () => {
    const fixture = await loadFictionSignalDemo();
    const signals: FictionSignalReplay = {
      ...fixture, window: { startJulianYears: 0, endJulianYears: 1 },
      sites: fixture.sites.map(site => ({ ...site, positionLy: [0, 0, 0] })),
      emissions: [fixture.emissions[0]!], deliveries: [],
    };
    const agents = defaultFictionCivilizationAgents(signals);
    const replay = runFictionCivilizationReplay({ signalReplay: signals, agents, seed: 41 });
    const [original, response] = replay.events.filter(event => event.kind === "signal-received");
    expect(original).toMatchObject({ timeJulianYears: 0, tick: 0 });
    expect(response).toMatchObject({ timeJulianYears: 1, tick: 1 });
    expect(replay.events.filter(event => event.action === "broadcast")).toHaveLength(1);
    for (const snapshot of replay.snapshots) for (const state of snapshot.states) {
      expect(state.knownSignalIds).toEqual(observationsFor(replay, state.id, snapshot.timeJulianYears).map(event => event.signalId));
    }
  });

  it("keeps actions, resources and state hashes deterministic", async () => {
    const replay = await loadFictionCivilizationDemo();
    expect(replay.ruleVersion).toBe("x2-rule-v1");
    expect(replay.snapshots).toHaveLength(121);
    expect(replay.snapshots.every(snapshot => /^[0-9a-f]{8}$/.test(snapshot.stateHashAfter))).toBe(true);
    expect(replay.events.some(event => event.kind === "action" && event.action === "broadcast")).toBe(true);
    expect(replay.snapshots.at(-1)?.states.every(state =>
      state.energy >= 0 && state.water >= 0 && state.knownSignalIds.every(Boolean),
    )).toBe(true);
  });

  it("rejects unknown civilization observations", async () => {
    const replay = await loadFictionCivilizationDemo();
    expect(() => observationsFor(replay, "fiction:civ/missing", 1)).toThrow(RangeError);
  });
});
