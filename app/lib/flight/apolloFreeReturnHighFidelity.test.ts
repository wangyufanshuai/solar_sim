import { describe, expect, it } from "vitest";
import type { ApolloFreeReturnFixture } from "./apolloFreeReturn";
import { buildApolloFreeReturnHighFidelityRequest, earthCenteredApolloInitialState } from "./apolloFreeReturnHighFidelity";

const fixture = {
  frame: { axesAtOrientationEpoch: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] },
  parameters: { distanceKm: 10, timeUnitS: 2, moonMuKm3PerSec2: 1 },
  primaries: { earth: [-0.1, 0, 0] },
  samples: [{ tdb: { scale: "TDB", secondsSinceJ2000: 0 }, positionIcrfKm: [9, 2, 3], velocityIcrfKmPerSec: [4, 5, 6], timeS: 0 }],
} as unknown as ApolloFreeReturnFixture;

const ephemeris = {
  bodyState: () => ({
    tdb: { scale: "TDB", secondsSinceJ2000: 0 }, frame: "ICRF", center: { bodyId: "earth" },
    posKm: [0, 0, 0], velKmPerSec: [0, 0, 0],
  } as const),
};

describe("Apollo free-return DE440 request", () => {
  it("converts the CR3BP barycentric start sample to an Earth-centred SI state", () => {
    expect(earthCenteredApolloInitialState(fixture)).toEqual({
      positionM: [10_000, 2_000, 3_000], velocityMPerSec: [4_000, 5_500, 6_000], massKg: 1,
    });
  });

  it("publishes the archive sample schedule and Earth-centred lunar and solar forces", () => {
    const request = buildApolloFreeReturnHighFidelityRequest(fixture, ephemeris);
    expect(request.origin).toEqual({ bodyId: "earth" });
    expect(request.sampleTimesS).toEqual([0]);
    expect(request.model.thirdBodies?.map((body) => body.id)).toEqual(["moon", "sun"]);
    expect(request.geometricEvents).toHaveLength(3);
  });
});
