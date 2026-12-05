import { describe, expect, it } from "vitest";
import { runMissionScript } from "./missionRuntime";
import { compareMissionRuns, compareMissionRunsIgnoringEvents } from "./missionConvergence";

const coast = { id: "coast", kind: "propagate" as const, endS: 120, sampleTimesS: [0, 60, 120] };
const burn = { id: "burn", kind: "impulsive-burn" as const, endS: 120, deltaVMPerSec: [0, 1, 0] as [number, number, number], ispS: 300 };
const script = {
  id: "convergence-test",
  revision: 1,
  epochTdbS: 0,
  frame: "ICRF" as const,
  origin: "SSB" as const,
  spacecraft: { dryMassKg: 1 },
  initialState: { positionM: [7_000_000, 0, 0] as [number, number, number], velocityMPerSec: [0, 7_500, 0] as [number, number, number], massKg: 2 },
  forceModel: { central: { muM3PerSec2: 3.986004415e14, radiusM: 6_378_137 } },
  integrator: { relativeTolerance: 1e-8, maxStepS: 20 },
  segments: [coast, burn],
};

describe("mission convergence comparison", () => {
  it("compares samples, segment endpoints, events, mass and delta-v", async () => {
    const loose = await runMissionScript(script);
    const tight = await runMissionScript({ ...script, integrator: { relativeTolerance: 1e-12, maxStepS: 20 } });
    const result = compareMissionRuns(loose, tight);
    expect(result.comparedSamples).toBe(4);
    expect(result.comparedEvents).toBe(2);
    expect(result.maxSamplePositionDifferenceKm).toBeGreaterThanOrEqual(result.maxSegmentEndPositionDifferenceKm);
    expect(result.maxEventTimeDifferenceS).toBe(0);
    expect(result.deltaVDifferenceMPerSec).toBe(0);
    expect(result.propellantRemainingDifferenceKg).toBe(0);
  });

  it("rejects runs with different segment or sample shapes", async () => {
    const run = await runMissionScript(script);
    const other = await runMissionScript({ ...script, segments: [{ ...coast, sampleTimesS: [0, 120] }, burn] });
    expect(() => compareMissionRuns(run, other)).toThrow(/sample count/i);
  });

  it("retains state sensitivity when an alternate force model changes event topology", async () => {
    const loose = await runMissionScript(script);
    const altered = { ...loose, events: [] };
    const result = compareMissionRunsIgnoringEvents(loose, altered);
    expect(result.comparedSamples).toBe(4);
    expect(result.comparedEvents).toBe(0);
    expect(result.maxSamplePositionDifferenceKm).toBe(0);
  });
});
