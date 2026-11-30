import { describe, expect, it } from "vitest";
import { optimizeEarthMarsMissionWindows } from "./earthMarsOptimization";
import { hyperbolicApproachPosition, incomingBPlane } from "./planetaryConics";
import { runMissionScript } from "./missionRuntime";
import { solveTargetedMission } from "./missionTargeting";

describe("general bounded mission targeting", () => {
  it("corrects a single impulse to a fixed-duration displacement", async () => {
    const evaluate = async ([deltaVMPerSec]: readonly number[]) => {
      const run = await runMissionScript({
        id: "targeting-single-impulse",
        revision: 1,
        epochTdbS: 600_000_000,
        frame: "ICRF",
        origin: "SSB",
        spacecraft: { dryMassKg: 1 },
        initialState: { positionM: [10_000, 0, 0], velocityMPerSec: [0, 0, 0], massKg: 100 },
        forceModel: { central: { muM3PerSec2: 0, radiusM: 0 } },
        segments: [
          { id: "impulse", kind: "impulsive-burn", endS: 0, deltaVMPerSec: [0, deltaVMPerSec, 0], ispS: 300 },
          { id: "coast", kind: "propagate", endS: 10, sampleStepS: 10 },
        ],
      });
      return [run.segments.at(-1)!.trajectory.samples.at(-1)!.pos[1]!];
    };

    const result = await solveTargetedMission(
      evaluate,
      [{ name: "fixed impulse", unit: "m/s", value: 40, step: 0.5, lower: 0, upper: 200 }],
      [{ name: "arrival y", unit: "km", target: 0.75, tolerance: 1e-7 }],
      { maxIterations: 12 },
    );

    expect(result.status).toBe("feasible");
    expect(result.stopReason).toBe("converged");
    expect(result.controlValues[0]).toBeCloseTo(75, 5);
    expect(result.goalValues[0]).toBeCloseTo(0.75, 8);
  });

  it("finds a known B-plane T root through the hyperbolic encounter mechanics", async () => {
    const mu = 42_828.375816;
    const excessSpeed = 3.2;
    const pole = [0, 0, 1] as const;
    const asymptote = [0, 1, 0] as const;
    const beforePeriapsis = -24 * 3_600;
    const velocityStepS = 0.1;
    const bPlaneT = (periapsisRadiusKm: number) => {
      const position = (elapsedS: number) => hyperbolicApproachPosition(
        asymptote, excessSpeed, periapsisRadiusKm, mu, pole, elapsedS,
      );
      const before = position(beforePeriapsis - velocityStepS);
      const after = position(beforePeriapsis + velocityStepS);
      const velocity = [
        (after[0] - before[0]) / (2 * velocityStepS),
        (after[1] - before[1]) / (2 * velocityStepS),
        (after[2] - before[2]) / (2 * velocityStepS),
      ] as const;
      return incomingBPlane(position(beforePeriapsis), velocity, mu, pole).bDotTKm;
    };
    const knownPeriapsisKm = 3_646.19;
    const targetBPlaneTKm = knownPeriapsisKm * Math.sqrt(
      1 + 2 * mu / (knownPeriapsisKm * excessSpeed ** 2),
    );

    const result = await solveTargetedMission(
      ([periapsisRadiusKm]) => [bPlaneT(periapsisRadiusKm!)],
      [{ name: "periapsis radius", unit: "km", value: 3_000, step: 0.5, lower: 2_000, upper: 6_000 }],
      [{ name: "B-plane T", unit: "km", target: targetBPlaneTKm, tolerance: 1e-4 }],
      { maxIterations: 16 },
    );

    expect(result.status).toBe("feasible");
    expect(result.controlValues[0]).toBeCloseTo(knownPeriapsisKm, 3);
    expect(result.goalValues[0]).toBeCloseTo(targetBPlaneTKm, 4);
  });

  it("reports a target outside a bounded control as a constraint violation", async () => {
    const result = await solveTargetedMission(
      ([value]) => [value!],
      [{ name: "bounded control", unit: "unit", value: 0.5, step: 0.1, lower: 0, upper: 1 }],
      [{ name: "value", unit: "unit", target: 2, tolerance: 1e-3 }],
    );

    expect(result.status).toBe("constraint-violation");
    expect(result.stopReason).toBe("bound-limited");
    expect(result.controlValues[0]).toBeCloseTo(1, 12);
    expect(result.boundHits[0]).toBe("upper");
    expect(result.maxResidualRatio).toBeGreaterThan(900);
  });

  it("distinguishes an inconsistent singular least-squares problem", async () => {
    const result = await solveTargetedMission(
      ([x, y]) => [x! + y!, 2 * (x! + y!)],
      [
        { name: "x", unit: "unit", value: 0, step: 0.01, lower: -10, upper: 10 },
        { name: "y", unit: "unit", value: 0, step: 0.01, lower: -10, upper: 10 },
      ],
      [
        { name: "first", unit: "unit", target: 1, tolerance: 1e-3 },
        { name: "inconsistent second", unit: "unit", target: 3, tolerance: 1e-3 },
      ],
    );

    expect(result.status).toBe("unresolved");
    expect(result.stopReason).toBe("rank-deficient");
    expect(result.jacobianRank).toBe(1);
    expect(result.maxResidualRatio).toBeGreaterThan(100);
  });

  it("corrects free controls when the unconstrained step points outside a bound", async () => {
    const result = await solveTargetedMission(
      ([x, y]) => [x! + y!, y!],
      [
        { name: "x", unit: "km", value: 0, step: 0.01, lower: 0, upper: 10 },
        { name: "y", unit: "km", value: 0, step: 0.01, lower: -10, upper: 10 },
      ],
      [
        { name: "first", unit: "km", target: -2, tolerance: 1.1 },
        { name: "second", unit: "km", target: 0, tolerance: 1.1 },
      ],
    );

    expect(result.status).toBe("feasible");
    expect(result.controlValues[0]).toBe(0);
    expect(result.controlValues[1]).toBeCloseTo(-1, 9);
  });

  it("retains a resolvable direction in an ill-conditioned Jacobian", async () => {
    const result = await solveTargetedMission(
      ([x, y]) => [x!, x! + 1e-9 * y!],
      [
        { name: "x", unit: "km", value: 0, step: 0.01, lower: -2, upper: 2 },
        { name: "y", unit: "km", value: 0, step: 0.01, lower: -2, upper: 2 },
      ],
      [
        { name: "strong", unit: "km", target: 1, tolerance: 1e-12 },
        { name: "weak", unit: "km", target: 1 + 1e-9, tolerance: 1e-12 },
      ],
      { jacobianProvider: async () => [[1, 0], [1, 1e-9]] },
    );

    expect(result.status).toBe("feasible");
    expect(result.jacobianRank).toBe(2);
    expect(result.controlValues[1]).toBeCloseTo(1, 4);
  });

  it("takes a representable one-sided step inside epoch bounds", async () => {
    const epoch = 800_000_000;
    const trials: number[] = [];
    const result = await solveTargetedMission(
      ([time]) => {
        trials.push(time!);
        return [time! - epoch];
      },
      [{ name: "epoch", unit: "s TDB", value: epoch, step: 1e-8, lower: epoch, upper: epoch + 0.5 }],
      [{ name: "elapsed", unit: "s", target: 0.125, tolerance: 1e-8 }],
    );

    expect(result.status).toBe("feasible");
    expect(trials[1]).toBeGreaterThan(epoch);
    expect(trials.every(time => time >= epoch && time <= epoch + 0.5)).toBe(true);
    expect(result.controlValues[0]).toBe(epoch + 0.125);
  });

  it("backs off when a full correction enters an unavailable trajectory region", async () => {
    let unavailableTrials = 0;
    const result = await solveTargetedMission(
      ([value]) => {
        if (value! > 1.5) {
          unavailableTrials++;
          throw new RangeError("No encounter on this trial");
        }
        return [value! ** 2];
      },
      [{ name: "control", unit: "1", value: 0.2, step: 0.01, lower: 0, upper: 3 }],
      [{ name: "square", unit: "1", target: 0.81, tolerance: 1e-8 }],
    );

    expect(unavailableTrials).toBeGreaterThan(0);
    expect(result.status).toBe("feasible");
    expect(result.controlValues[0]).toBeCloseTo(0.9, 7);
  });

  it("yields between trials and returns a distinct cancellation result", async () => {
    const controller = new AbortController();
    let yields = 0;
    const result = await solveTargetedMission(
      ([value]) => [value! ** 2],
      [{ name: "control", unit: "unit", value: 0.2, step: 0.01, lower: -1, upper: 1 }],
      [{ name: "square", unit: "unit", target: 0.8, tolerance: 1e-6 }],
      {
        signal: controller.signal,
        yieldControl: () => {
          yields++;
          if (yields === 3) controller.abort();
        },
      },
    );

    expect(yields).toBeGreaterThanOrEqual(3);
    expect(result.status).toBe("unresolved");
    expect(result.stopReason).toBe("cancelled");
  });

  it("honors cancellation while an evaluator trial is settling", async () => {
    const controller = new AbortController();
    const result = await solveTargetedMission(
      async () => {
        await Promise.resolve();
        controller.abort();
        return [1];
      },
      [{ name: "control", unit: "1", value: 0, step: 0.01, lower: 0, upper: 1 }],
      [{ name: "goal", unit: "1", target: 1, tolerance: 1e-6 }],
      { signal: controller.signal },
    );

    expect(result.stopReason).toBe("cancelled");
    expect(result.evaluations).toBe(1);
  });
});

describe("continuous Earth–Mars windows", () => {
  const unclosed = { bodyState: () => { throw new RangeError("Trial trajectory did not close"); } };

  it("samples off-grid dates and flight times while preserving unresolved trial statuses", () => {
    const result = optimizeEarthMarsMissionWindows(unclosed, [1_000, 2_000], [310, 320]);

    expect(result.grid.selected).toBeNull();
    expect(result.status).toBe("unresolved");
    expect(result.stopReason).toBe("no-feasible-seed");
    expect(result.selected).toBeNull();
    expect(result.trials.map(({ departureTdbSeconds, nominalFlightDays, status }) =>
      [departureTdbSeconds, nominalFlightDays, status])).toEqual([
      [1_000, 315, "unresolved"], [1_500, 310, "unresolved"], [1_500, 315, "unresolved"],
      [1_500, 320, "unresolved"], [2_000, 315, "unresolved"],
    ]);
  });

  it("accepts fixed axes and leaves an unclosed single-point search unresolved", () => {
    const result = optimizeEarthMarsMissionWindows(unclosed, [1_000], [310]);

    expect(result.bounds).toEqual({ departureTdbSeconds: [1_000, 1_000], nominalFlightDays: [310, 310] });
    expect(result.trials).toHaveLength(0);
    expect(result.grid.cells[0]).toMatchObject({ status: "unresolved", detail: "Trial trajectory did not close" });
    expect(result.status).toBe("unresolved");
  });
});
