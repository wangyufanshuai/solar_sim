import { describe, expect, it } from "vitest";
import type { ImportedEphemeris } from "./importedEphemeris";
import { createArtemisReplay } from "./artemisReplay";
import { importEpoch } from "./importTime";
import { burnIntervals, segmentConsistency } from "../../components/flight/trajectoryMath";

const start = importEpoch("2022-11-16T08:48:00", "TDB");
const end = importEpoch("2022-12-11T17:18:00", "TDB");
const ephemeris: ImportedEphemeris = {
  craftId: "naif:-1023",
  name: "Orion",
  source: "Horizons",
  sourceReference: "Test vector table",
  notes: [],
  segments: [{
    frame: "ICRF", center: { bodyId: "earth" }, timeSystem: "TDB", usableStart: start, usableEnd: end,
    states: [
      { tdb: start, posKm: [11_000, 0, 0], velKmPerSec: [2, 8, 0] },
      { tdb: end, posKm: [6500, 10, 0], velKmPerSec: [-10, 0, 0] },
    ],
  }],
};

describe("Artemis I Horizons replay", () => {
  it("keeps launch, TLI and landing in the timeline outside the usable trajectory", () => {
    const replay = createArtemisReplay(ephemeris);
    expect(replay.missionTimeline.filter(({ coverage }) => coverage === "before-ephemeris").map(({ id }) => id))
      .toEqual(["launch", "tli", "icps-separation"]);
    expect(replay.missionTimeline.filter(({ coverage }) => coverage === "after-ephemeris").map(({ id }) => id))
      .toEqual(["entry-interface", "splashdown"]);
    expect(replay.trajectory.events.map(({ tdb }) => tdb))
      .toEqual(replay.missionTimeline.filter(({ coverage }) => coverage === "covered").map(({ tdb }) => tdb));
    expect(replay.importInfo.ancillary).toEqual({ mass: "unavailable", thrust: "unavailable", attitude: "unavailable" });
    expect(replay.trajectory.samples.map(({ tdb, pos, vel }) => ({ tdb, posKm: pos, velKmPerSec: vel })))
      .toEqual(ephemeris.segments[0]!.states);
  });

  it("rejects a different spacecraft or origin before publishing an Orion timeline", () => {
    expect(() => createArtemisReplay({ ...ephemeris, craftId: "naif:-1024" })).toThrow(RangeError);
    expect(() => createArtemisReplay({
      ...ephemeris, segments: [{ ...ephemeris.segments[0]!, center: { bodyId: "moon" } }],
    })).toThrow(RangeError);
  });

  it("provides finite display inputs and four bounded Orion burns", () => {
    const { trajectory } = createArtemisReplay(ephemeris);
    expect(segmentConsistency(trajectory).every(({ residualRatio }) => Number.isFinite(residualRatio))).toBe(true);
    const intervals = burnIntervals(trajectory);
    expect(intervals).toHaveLength(4);
    for (const [i, duration] of [149.6, 87.9, 105.1, 207.1].entries()) {
      expect(intervals[i]!.end - intervals[i]!.start).toBeCloseTo(duration, 5);
    }
  });
});
