import { describe, expect, it } from "vitest";
import type { ApolloFreeReturnFixture } from "./apolloFreeReturn";
import archive from "./fixtures/apollo-free-return.json";
import type { EphemerisEvaluator } from "../astro/contract";
import type { IntegratedTrajectoryResult } from "./spacecraftDynamics";
import {
  APOLLO_FREE_RETURN_TARGETING_GOALS,
  APOLLO_FREE_RETURN_TARGETING_CONTROLS,
  buildApolloFreeReturnTargetingProblem,
  apolloFreeReturnTargetingTimes,
  extractApolloFreeReturnTargetingObservables,
} from "./apolloFreeReturnTargeting";

const replay = archive as unknown as ApolloFreeReturnFixture;

const evaluator: Pick<EphemerisEvaluator, "bodyState"> = {
  bodyState: () => ({
    tdb: { scale: "TDB", secondsSinceJ2000: 0 },
    frame: "ICRF",
    center: { bodyId: "earth" },
    posKm: [10, 20, 30],
    velKmPerSec: [0, 0, 0],
  }),
};

function result(): IntegratedTrajectoryResult {
  return {
    trajectory: {
      craftId: "test",
      frame: "ICRF",
      origin: { bodyId: "earth" },
      samples: [
        { tdb: { scale: "TDB", secondsSinceJ2000: 0 }, pos: [0, 0, 0], vel: [0, 0, 0], massKg: 1, thrustN: [0, 0, 0], attitude: [0, 0, 0, 1] },
        { tdb: { scale: "TDB", secondsSinceJ2000: 271_200 }, pos: [1_747.4 + 10, 20, 30], vel: [0, 0, 0], massKg: 1, thrustN: [0, 0, 0], attitude: [0, 0, 0, 1] },
        { tdb: { scale: "TDB", secondsSinceJ2000: 495_464.84560178476 }, pos: [6_423.137, 0, 0], vel: [0, 2, 0], massKg: 1, thrustN: [0, 0, 0], attitude: [0, 0, 0, 1] },
      ],
      events: [],
      provenance: { source: "integrated" },
    },
    diagnostics: { acceptedSteps: 1, rejectedSteps: 0, maxNormalizedError: 0, minStepS: 1, maxStepS: 1 },
  };
}

describe("Apollo free-return high-fidelity targeting contract", () => {
  it("freezes two TDB epochs and exposes planar TLI controls", () => {
    expect(apolloFreeReturnTargetingTimes(replay)).toEqual({ encounterTimeS: 271_200, returnEpochTdbSeconds: 495_464.84560178476 });
    expect(APOLLO_FREE_RETURN_TARGETING_CONTROLS.map(({ name, unit }) => [name, unit])).toEqual([
      ["TLI Δvx", "m/s"], ["TLI Δvy", "m/s"],
    ]);
    expect(APOLLO_FREE_RETURN_TARGETING_GOALS.map(({ name, unit }) => [name, unit])).toEqual([
      ["lunar altitude", "km"], ["Earth altitude", "km"],
    ]);
  });

  it("extracts fixed-epoch lunar and Earth altitudes", () => {
    expect(extractApolloFreeReturnTargetingObservables(result(), evaluator, apolloFreeReturnTargetingTimes(replay))).toEqual([
      expect.closeTo(10, 12),
      expect.closeTo(45, 12),
    ]);
  });

  it("applies a TLI velocity correction in m/s without changing its Z component", () => {
    const problem = buildApolloFreeReturnTargetingProblem(replay, evaluator);
    const initial = problem.propagate([0, 0]).trajectory.samples[0]!;
    const corrected = problem.propagate([2, -3]).trajectory.samples[0]!;
    expect(corrected.vel).toEqual([
      expect.closeTo(initial.vel[0] + 0.002, 12),
      expect.closeTo(initial.vel[1] - 0.003, 12),
      initial.vel[2],
    ]);
  });
});
