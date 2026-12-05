import { describe, expect, it } from "vitest";
import { empiricalQuantiles, quantileChanges } from "./fictionCivilizationStatistics";

describe("fiction civilization count statistics", () => {
  it("uses nearest-rank quantiles for integer action counts", () => {
    expect(empiricalQuantiles([0, 1, 2, 3])).toEqual({ p10: 0, median: 1, p90: 3 });
  });

  it("reports absolute count changes without fractional interpolation", () => {
    expect(quantileChanges([0, 1, 2, 3], [0, 1, 3, 4])).toEqual({
      smaller: { p10: 0, median: 1, p90: 3 },
      larger: { p10: 0, median: 1, p90: 4 },
      absoluteDifference: { p10: 0, median: 0, p90: 1 },
      maxAbsoluteDifference: 1,
    });
  });
});
