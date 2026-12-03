/**
 * Roadmap 美 12-b: approximate positions and shapes of Phobos and Deimos for the Mars arrival views.
 * Codex's NAIF ephemeris (mar097) replaces the positions when it is delivered.
 *
 * Position (an approximation): a Kepler ellipse referred to the moon's Laplace plane, whose node and
 * periapsis turn at Mars's J2 secular rates
 *   dΩ/dt = −1.5 n J2 (R/p)² cos i,  dω/dt = 0.75 n J2 (R/p)² (5 cos² i − 1),  p = a (1 − e²),
 * the mean longitude advancing at the fitted rate n. The seven elements per moon (a, n, e cos ϖ,
 * e sin ϖ, i, Ω, λ at 2029-09-16 00:00 TDB) are a least-squares fit to JPL Horizons vectors (mar099,
 * Mars-centred, ICRF) over 2029-09-01 … 10-01, by scripts/flight/mars-moons-fit.py. The JPL SSD
 * mean-element table was the plan, but it gives angles to 0.1° and periods to 4 digits at epoch 2000,
 * which puts Phobos thousands of degrees off by 2029. Not modelled: J2 short-period terms, the Sun,
 * the other moon, Phobos's tidal acceleration. Against Horizons over the capture window
 * (2029-10-14 … 18): Phobos ≤ 1.12 km, Deimos ≤ 6.2 km (marsMoons.test.ts). Valid near 2029 only.
 * Laplace poles from the JPL SSD table: Phobos tilt 0 (Mars's IAU pole), Deimos 316.6°, 53.5°.
 *
 * Shape: triaxial ellipsoids with the IAU WGCCRE 2015 radii (Archinal et al. 2018). Orientation (an
 * approximation of synchronous rotation, librations ignored): the long axis points at Mars, the short
 * axis along the orbit normal.
 */
import type { Vec3 } from "./marsArrival";

const GM = 42828.37; // km³/s², Mars
const J2 = 1.9566e-3, R_J2 = 3396.0; // unnormalised J2 and its reference radius, km
const EPOCH_S = 937_483_200; // 2029-09-16 00:00 TDB, seconds from J2000

export type MarsMoon = {
  id: "phobos" | "deimos";
  naif: number;
  label: string;
  /** IAU WGCCRE 2015 radii along the long (Mars-pointing), intermediate and short (orbit-normal) axes, km */
  radiiKm: Vec3;
  /** normal reflectance used as the Lambert albedo (an approximation; Horizons: geometric albedo 0.06) */
  albedo: number;
  laplacePoleDeg: readonly [number, number];
  /** a (km), n (rad/s), e cos ϖ, e sin ϖ, i (rad), Ω (rad), λ (rad) at EPOCH_S, on the Laplace plane */
  elements: readonly [number, number, number, number, number, number, number];
};

export const MARS_MOONS: readonly MarsMoon[] = [
  {
    id: "phobos", naif: 401, label: "火卫一", radiiKm: [13.0, 11.4, 9.1], albedo: 0.07, laplacePoleDeg: [317.68143, 52.8865],
    elements: [9374.92302675267, 0.00022803309680583943, 0.005860337700568926, 0.014060496680780793, 0.01837114435499882, 2.1020458978543854, 1.8556398097845226],
  },
  {
    id: "deimos", naif: 402, label: "火卫二", radiiKm: [7.8, 6.0, 5.1], albedo: 0.07, laplacePoleDeg: [316.6, 53.5],
    elements: [23457.555154721194, 5.760424412628503e-5, -2.0243173454476076e-5, 0.00031943358480729383, 0.0311513812127584, -2.4902669901482213, -2.64423861289623],
  },
];

const rad = (d: number) => (d * Math.PI) / 180;
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };

/** rows X (ascending node of the Laplace plane on the ICRF equator), Y, pole */
function laplaceFrame([ra, dec]: readonly [number, number]): [Vec3, Vec3, Vec3] {
  const p: Vec3 = [Math.cos(rad(dec)) * Math.cos(rad(ra)), Math.cos(rad(dec)) * Math.sin(rad(ra)), Math.sin(rad(dec))];
  const x = norm(cross([0, 0, 1], p));
  return [x, cross(p, x), p];
}

/** the J2 secular rates of the node and the longitude of periapsis, rad/s */
export function secularRates(m: MarsMoon) {
  const [a, n, k, h, inc] = m.elements, e2 = k * k + h * h;
  const q = 1.5 * n * J2 * (R_J2 / (a * (1 - e2))) ** 2;
  return { node: -q * Math.cos(inc), periapsis: -q * Math.cos(inc) + 0.5 * q * (5 * Math.cos(inc) ** 2 - 1), meanMotionKepler: Math.sqrt(GM / a ** 3) };
}

/** Mars-centred ICRF position of the moon, km, at TDB seconds from J2000 */
export function moonPositionKm(m: MarsMoon, tdbS: number): Vec3 {
  const [a, n, k, h, inc, node0, lam0] = m.elements, e2 = k * k + h * h, e = Math.sqrt(e2);
  const rates = secularRates(m), dt = tdbS - EPOCH_S;
  const node = node0 + rates.node * dt, peri = Math.atan2(h, k) + rates.periapsis * dt;
  const M = lam0 + n * dt - peri, w = peri - node;
  let E = M;
  for (let i = 0; i < 8; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const xo = a * (Math.cos(E) - e), yo = a * Math.sqrt(1 - e2) * Math.sin(E);
  const x1 = xo * Math.cos(w) - yo * Math.sin(w), y1 = xo * Math.sin(w) + yo * Math.cos(w);
  const l: Vec3 = [x1 * Math.cos(node) - y1 * Math.cos(inc) * Math.sin(node), x1 * Math.sin(node) + y1 * Math.cos(inc) * Math.cos(node), y1 * Math.sin(inc)];
  const [X, Y, P] = laplaceFrame(m.laplacePoleDeg);
  return [0, 1, 2].map((j) => l[0] * X[j]! + l[1] * Y[j]! + l[2] * P[j]!) as unknown as Vec3;
}

/** body axes in ICRF: long axis at Mars, short axis along the orbit normal (see above) */
export function moonAxes(m: MarsMoon, tdbS: number): { long: Vec3; mid: Vec3; short: Vec3 } {
  const r = moonPositionKm(m, tdbS), r2 = moonPositionKm(m, tdbS + 60);
  const long = norm([-r[0], -r[1], -r[2]]), short = norm(cross(r, r2));
  return { long, mid: cross(short, long), short };
}
