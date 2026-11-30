import { describe, expect, it } from "vitest";
import { createSlsAscentRequest, simulateSlsAscent, SLS_ASCENT_REFERENCE } from "./slsMission";

describe("F7-b SLS finite-thrust ascent", () => {
  it("separates booster cutoff, booster separation, and core-stage separation", () => {
    const request = createSlsAscentRequest();
    expect(request.staging?.map(stage => stage.timeS)).toEqual([132, 191, 196, 495, 7056]);
    expect(request.maneuverTimesS).toEqual(expect.arrayContaining([126, 132, 483, 495, 3176, 3198, 5367, 6447]));
    expect(request.initialState.massKg).toBe(2_608_000);
  });

  it("publishes the osculating insertion state at core MECO and both ICPS burns", () => {
    const { insertion, missionEvents, trajectory } = simulateSlsAscent();
    const { launchEpochTdbSeconds, coreCutoffS, publishedInsertion } = SLS_ASCENT_REFERENCE;
    const event = missionEvents.find(event => event.id === "orbit-insertion")!;
    const state = trajectory.samples[insertion.sampleIndex]!;
    expect(event.tdbSecondsSinceJ2000).toBe(launchEpochTdbSeconds + coreCutoffS);
    expect(state.tdb.secondsSinceJ2000).toBe(event.tdbSecondsSinceJ2000);
    expect(state.thrustN).toEqual([0, 0, 0]);
    expect(insertion.speedKmPerSec).toBe(Math.hypot(...state.vel));
    expect(Math.abs(insertion.speedKmPerSec - publishedInsertion.speedKmPerSec)).toBeLessThan(0.002);
    expect(Math.abs(insertion.apogeeAltitudeKm - publishedInsertion.apogeeAltitudeKm)).toBeLessThan(5);
    expect(Math.abs(insertion.perigeeAltitudeKm - publishedInsertion.perigeeAltitudeKm)).toBeLessThan(5);
    expect(trajectory.events.filter(event => event.label?.startsWith("ICPS")).map(event => event.kind))
      .toEqual(["burn-start", "burn-end", "burn-start", "burn-end"]);
  });

  it("converges after halving the DOP853 step across the staged mission", () => {
    const coarse = simulateSlsAscent({ maxStepS: 2 }).trajectory.samples;
    const tight = simulateSlsAscent({ maxStepS: 1 }).trajectory.samples;
    const maxPositionDifferenceKm = Math.max(...coarse.map((sample, i) =>
      Math.hypot(...sample.pos.map((value, axis) => value - tight[i]!.pos[axis]!))));
    expect(maxPositionDifferenceKm).toBeLessThan(0.002);
    expect(Math.abs(coarse.at(-1)!.massKg - tight.at(-1)!.massKg)).toBeLessThan(0.01);
  });
});
