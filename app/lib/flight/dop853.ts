import { A, B, C, D, E3, E5 } from "./dop853Coefficients";

export type Derivative = (t: number, state: Float64Array, out: Float64Array) => void;

/** An eighth-order trial and embedded 5/3 error estimate; never mutates the input. */
export function dop853Step(
  derivative: Derivative, t: number, state: Float64Array, h: number,
  relativeTolerance: number, absoluteTolerance: readonly number[],
) {
  const n = state.length;
  const k = Array.from({ length: 16 }, () => new Float64Array(n));
  const next = new Float64Array(n);
  derivative(t, state, k[0]!);
  const stage = (s: number) => {
    next.set(state);
    const row: readonly number[] = A[s]!;
    for (let j = 0; j < s; j++) {
      for (let i = 0; i < n; i++) next[i] += h * (row[j] ?? 0) * k[j]![i]!;
    }
    derivative(t + C[s]! * h, next, k[s]!);
  };
  for (let s = 1; s < 12; s++) stage(s);
  next.set(state);
  for (let s = 0; s < 12; s++) {
    for (let i = 0; i < n; i++) next[i] += h * B[s]! * k[s]![i]!;
  }
  const result = next.slice();
  derivative(t + h, result, k[12]!);
  if (!result.every(Number.isFinite) || k.some(row => !row.every(Number.isFinite))) {
    throw new RangeError("DOP853 encountered a nonfinite derivative or state");
  }
  let e5Norm2 = 0, e3Norm2 = 0;
  for (let i = 0; i < n; i++) {
    const scale = absoluteTolerance[i]! + relativeTolerance * Math.max(Math.abs(state[i]!), Math.abs(result[i]!));
    let e5 = 0, e3 = 0;
    for (let s = 0; s < 13; s++) {
      e5 += E5[s]! * k[s]![i]!;
      e3 += E3[s]! * k[s]![i]!;
    }
    e5Norm2 += (e5 / scale) ** 2;
    e3Norm2 += (e3 / scale) ** 2;
  }
  const denominator = e5Norm2 + 0.01 * e3Norm2;
  const error = denominator === 0 ? 0 : Math.abs(h) * e5Norm2 / Math.sqrt(denominator * n);
  if (!Number.isFinite(error)) throw new RangeError("DOP853 error estimate is not finite");

  let dense: Float64Array[] | undefined;
  const interpolate = (fraction: number) => {
    if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) throw new RangeError("Dense-output fraction must be in [0,1]");
    if (fraction === 0) return state.slice();
    if (fraction === 1) return result.slice();
    if (!dense) {
      for (let s = 13; s < 16; s++) stage(s);
      dense = Array.from({ length: 7 }, () => new Float64Array(n));
      for (let i = 0; i < n; i++) {
        const delta = result[i]! - state[i]!;
        dense[0]![i] = delta;
        dense[1]![i] = h * k[0]![i]! - delta;
        dense[2]![i] = 2 * delta - h * (k[12]![i]! + k[0]![i]!);
        for (let row = 0; row < 4; row++) {
          for (let s = 0; s < 16; s++) dense[row + 3]![i] += h * D[row]![s]! * k[s]![i]!;
        }
      }
      if (dense.some(row => !row.every(Number.isFinite))) throw new RangeError("Nonfinite DOP853 continuous extension");
    }
    const out = new Float64Array(n);
    for (let s = 0; s < 7; s++) {
      const factor = s % 2 === 0 ? fraction : 1 - fraction;
      for (let i = 0; i < n; i++) out[i] = (out[i]! + dense[6 - s]![i]!) * factor;
    }
    for (let i = 0; i < n; i++) out[i] += state[i]!;
    return out;
  };
  return { state: result, error, interpolate };
}
