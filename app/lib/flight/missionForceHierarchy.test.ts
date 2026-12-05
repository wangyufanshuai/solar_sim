import { describe, expect, it } from "vitest";
import { filterMissionThirdBodies } from "./missionForceHierarchy";
import type { MissionScript } from "./missionScript";

const script: MissionScript = {
  id: "force-filter", revision: 1, epochTdbS: 0, frame: "ICRF", origin: "SSB",
  spacecraft: { dryMassKg: 1 },
  initialState: { positionM: [1, 0, 0], velocityMPerSec: [0, 1, 0], massKg: 2 },
  forceModel: { central: { muM3PerSec2: 1, radiusM: 0 }, thirdBodies: [
    { id: "sun", muM3PerSec2: 2 }, { id: "moon", muM3PerSec2: 3 },
  ] },
  segments: [
    { id: "global", kind: "propagate", endS: 1 },
    { id: "local", kind: "propagate", endS: 2, forceModel: {
      central: { muM3PerSec2: 1, radiusM: 0 },
      thirdBodies: [{ id: "earth", muM3PerSec2: 4 }],
    } },
  ],
};

describe("mission third-body force hierarchy", () => {
  it("filters global and segment force models without touching other mission fields", () => {
    const filtered = filterMissionThirdBodies(script, ["sun"]);
    expect(filtered.forceModel.thirdBodies).toEqual([{ id: "sun", muM3PerSec2: 2 }]);
    expect((filtered.segments[1] as Extract<MissionScript["segments"][number], { kind: "propagate" }>).forceModel?.thirdBodies).toEqual([]);
    expect(filtered.initialState).toEqual(script.initialState);
    expect(filtered.segments[0]).toEqual(script.segments[0]);
  });

  it("retains a circular model only when its body remains enabled", () => {
    const withCircular = { ...script, forceModel: { ...script.forceModel,
      thirdBodies: [{ id: "moon", muM3PerSec2: 3 }],
      circularThirdBody: { id: "moon", distanceM: 10, timeUnitS: 2, axes: [[1, 0, 0] as [number, number, number], [0, 1, 0] as [number, number, number]] as const },
    } };
    expect(filterMissionThirdBodies(withCircular, ["moon"]).forceModel.circularThirdBody).toBeDefined();
    expect(filterMissionThirdBodies(withCircular, ["sun"]).forceModel.circularThirdBody).toBeUndefined();
  });
});
