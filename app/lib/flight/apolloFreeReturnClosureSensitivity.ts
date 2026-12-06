export function centralDifference(
  positive: readonly number[],
  negative: readonly number[],
  halfStep: number,
): number[] {
  if (positive.length !== negative.length || !(halfStep > 0) || !Number.isFinite(halfStep)) {
    throw new RangeError("Centered difference inputs must have equal length and a positive finite half-step");
  }
  return positive.map((value, index) => (value - negative[index]!) / (2 * halfStep));
}

/** Compare corresponding derivatives of one observable with a unit denominator floor. */
export function maxNormalizedComponentDifference(left: readonly number[], right: readonly number[]): number {
  if (left.length !== right.length) throw new RangeError("Difference inputs must have equal length");
  return left.reduce((maximum, value, index) => {
    const reference = right[index]!;
    return Math.max(maximum, Math.abs(value - reference) / Math.max(Math.abs(value), Math.abs(reference), 1));
  }, 0);
}
