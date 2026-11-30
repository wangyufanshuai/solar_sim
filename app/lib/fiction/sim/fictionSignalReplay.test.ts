import { describe, expect, it } from "vitest";
import { deliveredSignalsAt, indexFictionSignalDeliveries, loadFictionSignalDemo, scheduleFictionSignals } from "./fictionSignalReplay";

const receiver = "fiction:civ/receiver" as const;

describe("X2-a fictional signal replay", () => {
  it("reproduces all prepared arrivals from the fixture geometry", async () => {
    const replay = await loadFictionSignalDemo();
    expect(replay.counterfactual).toBe(true);
    expect(scheduleFictionSignals(replay.emissions, replay.sites)).toEqual(replay.deliveries);
    expect(replay.deliveries.map(delivery => delivery.arrivesAtJulianYears)).toEqual([11.3, 11.3, 13.3]);
    expect(scheduleFictionSignals([...replay.emissions].reverse(), [...replay.sites].reverse()))
      .toEqual(replay.deliveries);
  });

  it("includes the two tied deliveries at the boundary and retains the later pending one", async () => {
    const replay = await loadFictionSignalDemo();
    expect(deliveredSignalsAt(replay, receiver, 11.299999999999998)).toEqual([]);
    expect(deliveredSignalsAt(replay, receiver, 11.3).map(event => event.signalId))
      .toEqual(["fiction:signal/a", "fiction:signal/b"]);
    expect(deliveredSignalsAt(replay, receiver, 12)).toEqual(replay.deliveries.slice(0, 2));
    expect(deliveredSignalsAt(replay, "fiction:civ/source-a", 12)).toEqual([]);
    expect(replay.deliveries.at(-1)?.arrivesAtJulianYears).toBe(13.3);
    expect(() => deliveredSignalsAt(replay, receiver, 13.3)).toThrow(RangeError);
  });

  it("keeps indexed delivery queries in replay order at tied boundaries", async () => {
    const replay = await loadFictionSignalDemo();
    const index = indexFictionSignalDeliveries(replay);
    expect(index.deliveriesAt(receiver, 11.3)).toEqual(deliveredSignalsAt(replay, receiver, 11.3));
    expect(index.deliveriesAt(receiver, 12)).toEqual(replay.deliveries.slice(0, 2));
    expect(index.deliveriesAt("fiction:civ/source-a", 12)).toEqual([]);
  });

  it("computes independent arrivals for multiple recipients of the same signal", async () => {
    const replay = await loadFictionSignalDemo();
    const origin = replay.emissions[0]!;
    const deliveries = scheduleFictionSignals([{ ...origin, receiverIds: [receiver, origin.senderId] }], replay.sites);
    expect(deliveries.map(({ receiverId, arrivesAtJulianYears }) => [receiverId, arrivesAtJulianYears]))
      .toEqual([[origin.senderId, 0], [receiver, 11.3]]);
    expect(new Set(deliveries.map(event => event.id)).size).toBe(2);
  });

  it("rejects unresolved recipients and duplicate emissions", async () => {
    const replay = await loadFictionSignalDemo();
    const origin = replay.emissions[0]!;
    expect(() => scheduleFictionSignals([{ ...origin, receiverIds: ["fiction:civ/missing"] }], replay.sites))
      .toThrow(RangeError);
    expect(() => scheduleFictionSignals([origin, origin], replay.sites)).toThrow(RangeError);
  });
});
