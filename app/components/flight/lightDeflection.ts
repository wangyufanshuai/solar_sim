/**
 * Roadmap S8 ①: bending of starlight by the Sun, seen by an observer at distance d from the Sun's
 * centre, for a star at infinity.
 *
 * First-order PPN, straight-line ray, observer at rest relative to the Sun: a ray seen at apparent
 * elongation θ (angle Sun centre – star at the observer) has impact parameter b = d sin θ. Of its
 * total bend 2(1 + γ) GM/(c² b), the part collected before it reaches the observer is
 *   δ = (1 + γ)/2 · (2GM/(c² b)) · (1 + cos θ) = (1 + γ) · GM/(c² d) · cot(θ/2),
 * and the star is seen displaced by δ away from the Sun along the great circle through both.
 * At the limb (b = R☉, γ = 1) this is 4GM/(c² R☉) · (1 + cos θ)/2 = 1.7512″.
 *
 * Neglected: second order in GM/(c² b) (≤ 15π/4 (GM/(c² R☉))² ≈ 1.7e-11 rad at the limb, 3.5e-6″),
 * the observer's velocity (annual aberration moves Sun and stars alike and is not part of this
 * displacement), the Sun's oblateness and motion, and bending by the Moon and the Earth.
 * lightDeflection.test.ts compares δ with an exact Schwarzschild ray integration.
 */
import type { Vec3 } from "../../lib/skyFrame";

/** DE440 GM of the Sun, m³/s² (the value provisionalEphemerisService.ts uses, in km³/s² there) */
export const GM_SUN_M3_S2 = 132712440041.279419e9;
export const C_M_S = 299_792_458;
/** GM☉/c², m */
export const SUN_GRAVITATIONAL_RADIUS_M = GM_SUN_M3_S2 / (C_M_S * C_M_S);
/** IAU 2015 nominal solar radius, m */
export const SOLAR_RADIUS_M = 6.957e8;
export const AU_M = 1.495978707e11;
export const RAD_TO_ARCSEC = (180 / Math.PI) * 3600;

/** δ for a ray seen at apparent elongation θ (rad) by an observer at distance d (m) from the Sun */
export function deflectionRad(apparentElongationRad: number, observerSunDistanceM: number, gamma = 1): number {
  return (1 + gamma) * (SUN_GRAVITATIONAL_RADIUS_M / observerSunDistanceM) / Math.tan(apparentElongationRad / 2);
}

/**
 * Apparent elongation of a star whose undeflected (catalogue) elongation is θ₀: the root of
 * θ − δ(θ) = θ₀, by Newton's method (δ ≪ θ, two steps reach float64 precision).
 */
export function apparentElongationRad(trueElongationRad: number, observerSunDistanceM: number, gamma = 1): number {
  const k = (1 + gamma) * (SUN_GRAVITATIONAL_RADIUS_M / observerSunDistanceM);
  let th = trueElongationRad;
  for (let i = 0; i < 4; i++) {
    const t = Math.tan(th / 2);
    const f = th - k / t - trueElongationRad;
    const df = 1 + k / (2 * Math.sin(th / 2) ** 2);
    th -= f / df;
  }
  return th;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };

/** angle between two unit vectors, atan2(|a × b|, a · b) (accurate at small angles) */
export function angleBetween(a: Vec3, b: Vec3): number {
  const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return Math.atan2(Math.hypot(c[0]!, c[1]!, c[2]!), dot(a, b));
}

export type DeflectedStar = {
  /** undeflected elongation, rad */
  trueElongation: number;
  /** apparent elongation, rad */
  apparentElongation: number;
  /** δ, rad (true, not magnified) */
  deflection: number;
  /** direction shown: the catalogue direction turned away from the Sun by magnify · δ */
  shownDir: Vec3;
};

/**
 * Deflection of one star (unit vectors, any common frame). `magnify` scales only the displacement
 * drawn (1 = true size); the reported δ is always the physical one.
 */
export function deflectStar(starDir: Vec3, sunDir: Vec3, observerSunDistanceM: number, magnify = 1, gamma = 1): DeflectedStar {
  const th0 = angleBetween(starDir, sunDir);
  const th = apparentElongationRad(th0, observerSunDistanceM, gamma);
  const d = th - th0;
  // e: unit vector at the star, tangent to the great circle, pointing away from the Sun
  const c = dot(starDir, sunDir);
  const e = norm([starDir[0] * c - sunDir[0], starDir[1] * c - sunDir[1], starDir[2] * c - sunDir[2]]);
  const a = magnify * d;
  const shownDir: Vec3 = [
    starDir[0] * Math.cos(a) + e[0] * Math.sin(a),
    starDir[1] * Math.cos(a) + e[1] * Math.sin(a),
    starDir[2] * Math.cos(a) + e[2] * Math.sin(a),
  ];
  return { trueElongation: th0, apparentElongation: th, deflection: d, shownDir };
}
