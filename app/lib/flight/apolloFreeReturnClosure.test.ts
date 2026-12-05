import { describe, expect, it } from "vitest";
import { apsisObservables, applyApolloTliCorrection } from "./apolloFreeReturnClosure";

describe("Apollo DE440 event targeting", () => {
  it("computes altitude and signed radial speed in the moving body's frame", () => {
    const position = [8_000, 4_000, 1_000] as const;
    const center = [6_000, 4_000, 1_000] as const;
    const centerVelocity = [1, 2, 3] as const;
    expect(apsisObservables(position, [0.75, 4, 5], 1_737.4, center, centerVelocity))
      .toEqual([expect.closeTo(262.6, 10), -250]);
    expect(apsisObservables(position, [1.5, 4, 5], 1_737.4, center, centerVelocity))
      .toEqual([expect.closeTo(262.6, 10), 500]);
  });

  it("leaves the departure point and mass fixed while correcting all three velocity axes in SI", () => {
    expect(applyApolloTliCorrection({
      positionM: [6_578_137, 0, 0], velocityMPerSec: [500, 11_000, -120], massKg: 1,
    }, [-5, -100, 8])).toEqual({
      positionM: [6_578_137, 0, 0], velocityMPerSec: [495, 10_900, -112], massKg: 1,
    });
  });
});
