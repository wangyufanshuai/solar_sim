/**
 * Roadmap F3 / C4: floating render origin for the flight view. Pure float64 functions, no three.js.
 *
 * The GPU works in float32, whose spacing near a value x is about |x| · 2⁻²³. A geocentric
 * coordinate at lunar distance (≈ 384 scene units of 1000 km) is therefore quantised to ≈ 30 m, and a
 * float32 product `modelView · position` whose two terms each sit near 384 units loses the same
 * amount to cancellation. Close to a 5 m spacecraft that is far larger than the craft itself.
 *
 * The cure used here: pick a render origin O near the camera (the focus: Earth, Moon or the craft),
 * subtract it from every float64 state on the CPU — `(x − O) / kmPerUnit` in float64 — and only then
 * let the value become float32 (a three.js Object3D position, which three composes in float64
 * matrices, or a Float32Array vertex buffer). Anything near the camera then has a small coordinate
 * and keeps its relative precision; distant objects keep an absolute error of |x − O| · 2⁻²⁴,
 * which shrinks with them on screen.
 */
import type { Vec3 } from "../../lib/astro/contract";

/** float64 (p − origin) / kmPerUnit, the value handed to three.js */
export function relativeToOrigin(p: Vec3, origin: Vec3, kmPerUnit: number): [number, number, number] {
  return [(p[0] - origin[0]) / kmPerUnit, (p[1] - origin[1]) / kmPerUnit, (p[2] - origin[2]) / kmPerUnit];
}

/** writes float64 (p − origin) / kmPerUnit into a float32 buffer at vertex `index` */
export function writeRelative(out: Float32Array, index: number, p: Vec3, origin: Vec3, kmPerUnit: number): void {
  out[index * 3] = (p[0] - origin[0]) / kmPerUnit;
  out[index * 3 + 1] = (p[1] - origin[1]) / kmPerUnit;
  out[index * 3 + 2] = (p[2] - origin[2]) / kmPerUnit;
}

/** half the float32 spacing at |x| (round-to-nearest error bound), same unit as x */
export function float32HalfUlp(x: number): number {
  const a = Math.abs(x);
  if (a === 0) return 0;
  return 2 ** (Math.floor(Math.log2(a)) - 24);
}

/**
 * Screen error in pixels of a position error `errKm` seen from `distanceKm` with a vertical field of
 * view `fovDeg` on a viewport `heightPx` tall (small-angle, centre of the view).
 */
export function pixelsForError(errKm: number, distanceKm: number, fovDeg: number, heightPx: number): number {
  const pxPerRad = heightPx / 2 / Math.tan((fovDeg * Math.PI) / 360);
  return (errKm / distanceKm) * pxPerRad;
}
