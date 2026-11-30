/**
 * Roadmap S8 ① and ②: the pure helpers behind the two reference tabs of /flight/gr
 * (CassiniShapiroPanel.tsx, SolarLimbDeflectionPanel.tsx). Kept free of React so the unit test and
 * the pixel back-projection check (scripts/flight/s8-gr-pages-check.mts) exercise the same maps.
 */

export type Vec3 = readonly [number, number, number];

/** SVG coordinates are rounded to 0.01 px so the server and client renders agree. */
export const px = (v: number) => Math.round(v * 100) / 100;

/** Affine map from the domain [d0, d1] to the pixel range [r0, r1]. */
export function linearScale(d0: number, d1: number, r0: number, r1: number) {
  const k = (r1 - r0) / (d1 - d0);
  return (v: number) => px(r0 + (v - d0) * k);
}

/** Inverse of linearScale (pixels back to the domain), used for hover. */
export function linearInverse(d0: number, d1: number, r0: number, r1: number) {
  const k = (d1 - d0) / (r1 - r0);
  return (p: number) => d0 + (p - r0) * k;
}

/** Tick values that are integer multiples of `step` inside [d0, d1]. */
export function ticks(d0: number, d1: number, step: number): number[] {
  const out: number[] = [];
  for (let i = Math.ceil(d0 / step - 1e-9); i * step <= d1 + 1e-9; i++) out.push(Number((i * step).toPrecision(12)));
  return out;
}

/** Index of the entry of the ascending array `xs` closest to `x` (binary search). */
export function nearestIndex(xs: ArrayLike<number>, x: number): number {
  let lo = 0, hi = xs.length - 1;
  if (hi < 0) return -1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid]! <= x) lo = mid; else hi = mid;
  }
  return Math.abs(xs[hi]! - x) < Math.abs(xs[lo]! - x) ? hi : lo;
}

/** TDB seconds from J2000 (2000-01-01 12:00:00 TDB) as a TDB calendar string, milliseconds truncated
 * (TDB is a uniform scale, so Date's leap-second-free arithmetic is exact for it). */
export function tdbCalendar(tdbSeconds: number): string {
  const ms = Date.UTC(2000, 0, 1, 12) + Math.floor(tdbSeconds * 1000);
  return new Date(ms).toISOString().replace("T", " ").replace("Z", "");
}

const SUPERSCRIPT: Record<string, string> = { "-": "⁻", "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };

/** Signed scientific notation with a real minus sign, e.g. +4.23035×10⁻¹⁰. */
export function sci(v: number, digits: number): string {
  const [m, e] = Math.abs(v).toExponential(digits).split("e");
  const exp = String(Number(e)).split("").map((c) => SUPERSCRIPT[c] ?? c).join("");
  return `${v < 0 ? "−" : "+"}${m}×10${exp}`;
}

/** Fixed-point with a real minus sign (U+2212) for negative values. */
export const signed = (v: number, digits: number) => (v < 0 ? `−${Math.abs(v).toFixed(digits)}` : v.toFixed(digits));

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };

/**
 * Gnomonic (tangent-plane) projection about the unit direction `center`, north up and east left as on
 * the sky, ICRF north as "north" (same convention as EclipseDeflectionView.tsx). `pxPerTan` is pixels
 * per unit tangent-plane coordinate, so an angle θ from the centre lands at radius pxPerTan·tan θ.
 */
export function gnomonic(center: Vec3, pxPerTan: number, cx: number, cy: number) {
  const c = unit(center);
  const east = unit([-c[1], c[0], 0]);
  const north: Vec3 = [c[1] * east[2] - c[2] * east[1], c[2] * east[0] - c[0] * east[2], c[0] * east[1] - c[1] * east[0]];
  return (p: Vec3) => {
    const z = dot(p, c);
    return { x: px(cx - (dot(p, east) / z) * pxPerTan), y: px(cy - (dot(p, north) / z) * pxPerTan) };
  };
}

/** Unit vector halfway (on the great circle) between two unit vectors. */
export const midDirection = (a: Vec3, b: Vec3): Vec3 => unit([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
