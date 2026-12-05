export type EmpiricalQuantiles = {
  readonly p10: number;
  readonly median: number;
  readonly p90: number;
};

const QUANTILE_FRACTIONS = { p10: 0.1, median: 0.5, p90: 0.9 } as const;

function sortedFiniteValues(values: readonly number[]): number[] {
  if (values.length === 0 || values.some((value) => !Number.isFinite(value))) {
    throw new RangeError("Quantiles require at least one finite value");
  }
  return [...values].sort((a, b) => a - b);
}

/**
 * Returns empirical nearest-rank quantiles. This keeps an integer count metric
 * on the observed count lattice instead of creating fractional action counts
 * through linear interpolation between two seeds.
 */
export function empiricalQuantiles(values: readonly number[]): EmpiricalQuantiles {
  const sorted = sortedFiniteValues(values);
  const atFraction = (fraction: number) => sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)]!;
  return {
    p10: atFraction(QUANTILE_FRACTIONS.p10),
    median: atFraction(QUANTILE_FRACTIONS.median),
    p90: atFraction(QUANTILE_FRACTIONS.p90),
  };
}

export function quantileChanges(smallerValues: readonly number[], largerValues: readonly number[]) {
  const smaller = empiricalQuantiles(smallerValues);
  const larger = empiricalQuantiles(largerValues);
  const absoluteDifference = {
    p10: Math.abs(larger.p10 - smaller.p10),
    median: Math.abs(larger.median - smaller.median),
    p90: Math.abs(larger.p90 - smaller.p90),
  };
  return {
    smaller,
    larger,
    absoluteDifference,
    maxAbsoluteDifference: Math.max(...Object.values(absoluteDifference)),
  };
}
