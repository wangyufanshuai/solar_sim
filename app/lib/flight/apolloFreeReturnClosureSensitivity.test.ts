import { describe, expect, it } from "vitest";
import { centralDifference, maxNormalizedComponentDifference } from "./apolloFreeReturnClosureSensitivity";

describe("Apollo free-return closure sensitivity helpers", () => {
  it("forms a centered derivative for each observable", () => {
    expect(centralDifference([12, -4], [8, 2], 2)).toEqual([1, -1.5]);
  });

  it("scales each difference by the larger magnitude with a unit floor", () => {
    expect(maxNormalizedComponentDifference([0.3, -100, 2], [0, -105, 2.25])).toBe(0.3);
    expect(maxNormalizedComponentDifference([-100, 2], [-105, 2.25])).toBeCloseTo(1 / 9, 12);
  });
});
