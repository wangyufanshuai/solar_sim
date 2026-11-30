import { describe, expect, it } from "vitest";
import { runMissionProgram, type MissionProgram } from "./missionProgram";

const script: MissionProgram = {
  id: "target-test", revision: 1, epochTdbS: 100_000_000, frame: "ICRF", origin: "SSB",
  spacecraft: { dryMassKg: 50 },
  initialState: { positionM: [10_000, 0, 0], velocityMPerSec: [0, 0, 0], massKg: 100 },
  forceModel: { central: { muM3PerSec2: 0, radiusM: 0 } },
  segments: [
    { id: "impulse", kind: "impulsive-burn", endS: 0, deltaVMPerSec: [0, 0, 0], ispS: 300 },
    { id: "observe", kind: "propagate", endS: 10, sampleStepS: 5 },
    {
      id: "pick-dv", kind: "target-vary-achieve", endS: 10,
      controls: [{ kind: "impulse-component", segmentId: "impulse", axis: 1, lower: -20, upper: 20, step: 0.1 }],
      goals: [{ kind: "position", segmentId: "observe", axis: 1, target: 50, tolerance: 1e-6 }],
    },
    { id: "arrive", kind: "propagate", endS: 20, sampleStepS: 5 },
  ],
};

describe("serialized target-vary-achieve directive", () => {
  it("targets the selected sphere contact when a leg has multiple crossing radii", async () => {
    const epoch = script.epochTdbS;
    const result = await runMissionProgram({ ...script, origin: { bodyId: "mars-barycenter" },
      initialState: { positionM: [-1_000, 300, 0], velocityMPerSec: [100, 0, 0], massKg: 100 },
      segments: [
        { id: "impulse", kind: "impulsive-burn", endS: 0, deltaVMPerSec: [0, 0, 0], ispS: 300 },
        { id: "approach", kind: "propagate", endS: 16, events: [
          { id: "outer", kind: "soi", radiusM: 500 },
          { id: "inner", kind: "entry-sphere", radiusM: 400 },
        ] },
        { id: "target-entry", kind: "target-vary-achieve", endS: 16,
          controls: [{ kind: "impulse-component", segmentId: "impulse", axis: 0, step: 0.1, lower: -20, upper: 20 }],
          goals: [{ kind: "event-time", event: "soi", eventLabel: "inner", segmentId: "approach",
            target: epoch + 7, tolerance: 1e-5 }],
        },
      ] });
    expect(result.status).toBe("feasible");
    if (!result.run) throw new Error("Expected a targeted entry");
    const entry = result.run.events.find(event => event.label === "inner")!;
    expect(entry.tdb.secondsSinceJ2000 - epoch).toBeCloseTo(7, 5);
    expect(result.targeting[0]!.solution.controlValues[0]).toBeCloseTo((1000 - Math.sqrt(400 ** 2 - 300 ** 2)) / 7 - 100, 4);
  });

  it("solves prior segments and propagates later ones with the resolved burn", async () => {
    const result = await runMissionProgram(JSON.parse(JSON.stringify(script)));
    expect(result.status).toBe("feasible");
    if (result.status !== "feasible") throw new Error("Targeting did not converge");
    expect(result.targeting[0]!.solution.controlValues[0]).toBeCloseTo(5, 8);
    expect(result.run.segments.map(segment => segment.id)).toEqual(["impulse", "observe", "arrive"]);
    expect(result.run.segments.at(-1)!.trajectory.samples.at(-1)!.pos[1]).toBeCloseTo(0.1, 10);
    expect(result.run.deltaVMPerSec).toBeCloseTo(5, 8);
    expect(script.segments[0]).toMatchObject({ deltaVMPerSec: [0, 0, 0] });
  });

  it("returns the active bound when the requested position is unreachable", async () => {
    const segments = script.segments.map(segment => segment.kind === "target-vary-achieve"
      ? { ...segment, controls: [{ ...segment.controls[0]!, lower: -1, upper: 1 }] } : segment);
    const result = await runMissionProgram({ ...script, segments });
    expect(result).toMatchObject({ status: "constraint-violation", run: null, resolvedScript: null, targeting: [
      { solution: { stopReason: "bound-limited", controlValues: [1] } },
    ] });
  });

  it("rejects forward references and does not expose a partial mission", async () => {
    const segments = script.segments.map(segment => segment.kind === "target-vary-achieve"
      ? { ...segment, goals: segment.goals.map(goal => ({ ...goal, segmentId: "arrive" })) } : segment);
    await expect(runMissionProgram({ ...script, segments })).rejects.toThrow(/arrive.*preced/i);
  });

  it("preserves later explicit samples and burn windows after changing earlier leg duration", async () => {
    const program: MissionProgram = { ...script, initialState: { ...script.initialState, velocityMPerSec: [0, 2, 0] }, segments: [
      { id: "coast", kind: "propagate", endS: 10, sampleTimesS: [0, 5, 10] },
      { id: "choose-duration", kind: "target-vary-achieve", endS: 10,
        controls: [{ kind: "leg-duration", segmentId: "coast", lower: 1, upper: 20, step: 1 }],
        goals: [{ kind: "position", segmentId: "coast", axis: 1, target: 27, tolerance: 1e-6 }] },
      { id: "burn", kind: "finite-burn", endS: 30, ignitionS: 13, cutoffS: 17,
        thrustN: [0, 1, 0], ispS: 300, sampleTimesS: [0, 7, 20] },
      { id: "choose-duration-again", kind: "target-vary-achieve", endS: 30,
        controls: [{ kind: "burn-duration", segmentId: "burn", lower: 2, upper: 8, step: 1 }],
        goals: [{ kind: "event-time", segmentId: "burn", event: "burn-end", target: script.epochTdbS + 22.5, tolerance: 1e-6 }] },
    ] };
    const result = await runMissionProgram(program);
    expect(result.status).toBe("feasible");
    if (result.status !== "feasible") throw new Error("Sequential targeting did not converge");
    expect(result.targeting.map(item => item.id)).toEqual(["choose-duration", "choose-duration-again"]);
    expect(result.resolvedScript.segments[1]).toMatchObject({ ignitionS: expect.closeTo(16.5, 6), cutoffS: expect.closeTo(22.5, 6) });
    const times = result.run.segments[1]!.trajectory.samples.map(sample => sample.tdb.secondsSinceJ2000 - script.epochTdbS);
    expect(times).toEqual([13.5, 20.5, 33.5]);
  });
});
