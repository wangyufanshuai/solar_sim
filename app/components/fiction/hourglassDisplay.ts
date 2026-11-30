/**
 * Roadmap X1-v: display helpers for /fiction/hourglass, without React or three.js.
 *
 * The replay (Codex, app/lib/fiction) is in its own frame FICTION_HOURGLASS / FICTION_BENCHMARK:
 * AU, Julian years, AU/Julian year, z normal to the inner-binary orbit plane. The page draws in that
 * frame directly (camera up = +z), so no frame conversion happens here.
 *
 * Starlight on screen (same exposure model as the real scenes, app/lib/exposure.ts): a star of
 * irradiance E (W/m², from the replay) lights the planet with three.js irradiance
 *     SUN_DISPLAY_IRRADIANCE · (E / 1361 W/m²) · K(T_eff) / K(5772 K)
 * in the colour of a T_eff blackbody normalised to luminance 1. K(T) is the luminous efficacy of a
 * Planck spectrum, 683 lm/W · ∫B_λ ȳ dλ / ∫B_λ dλ, with ȳ from the Wyman–Sloan–Shirley fit of the
 * CIE 1931 observer, summed from 380 to 780 nm in 2 nm steps, and ∫B_λ dλ = σT⁴/π exactly. Treating
 * a photosphere as a blackbody is an approximation (labelled on the page).
 */
import { SUN_DISPLAY_IRRADIANCE, SUN_HALF_FLOAT_CAP } from "../../lib/sunPhotosphereMaterial";
import type { FictionBody, FictionBodyState, FictionReplay, FictionVector3 } from "../../lib/fiction/sim/fictionReplayContract";

export const SOLAR_CONSTANT_WM2 = 1361;
export const SUN_TEFF_K = 5772;
export const FREEZING_K = 273.15;

type V3 = [number, number, number];

/** CIE 1931 ȳ, Wyman–Sloan–Shirley (2013) multi-lobe fit */
function yBar(lambdaNm: number): number {
  const g = (x: number, mu: number, s1: number, s2: number) => {
    const t = (x - mu) / (x < mu ? s1 : s2);
    return Math.exp(-0.5 * t * t);
  };
  return 0.821 * g(lambdaNm, 568.8, 46.9, 40.5) + 0.286 * g(lambdaNm, 530.9, 16.3, 31.1);
}

/** luminous efficacy of a blackbody, lm/W (see header) */
export function blackbodyLuminousEfficacy(teffK: number): number {
  const c1 = 3.741771852e-16, c2 = 1.438776877e-2, sigma = 5.670374419e-8; // W·m², m·K, W/(m²K⁴)
  let visible = 0;
  for (let l = 380; l <= 780; l += 2) {
    const m = l * 1e-9;
    // spectral exitance M_λ = c1 / (λ⁵ (e^{c2/λT} − 1)), per metre; × 2e-9 m step
    visible += (c1 / (m ** 5 * (Math.exp(c2 / (m * teffK)) - 1))) * yBar(l) * 2e-9;
  }
  return (683 * visible) / (sigma * teffK ** 4);
}

/** three.js irradiance of a star on the planet (see header) */
export function starDisplayIrradiance(irradianceWm2: number, teffK: number): number {
  return SUN_DISPLAY_IRRADIANCE * (irradianceWm2 / SOLAR_CONSTANT_WM2) * (blackbodyLuminousEfficacy(teffK) / blackbodyLuminousEfficacy(SUN_TEFF_K));
}

/**
 * Mean radiance of a star disc of angular radius θ that delivers `displayIrradiance`: E / (πθ²)
 * (small-angle solid angle; no limb darkening), capped under the half-float maximum like the Sun.
 */
export function starDiscRadiance(displayIrradiance: number, angularRadiusRad: number): number {
  return Math.min(displayIrradiance / (Math.PI * angularRadiusRad ** 2), SUN_HALF_FLOAT_CAP);
}

export const sub = (a: ArrayLike<number>, b: ArrayLike<number>): V3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const cross = (a: ArrayLike<number>, b: ArrayLike<number>): V3 => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
const norm = (a: ArrayLike<number>) => Math.hypot(a[0]!, a[1]!, a[2]!);
const scale = (a: ArrayLike<number>, k: number): V3 => [a[0]! * k, a[1]! * k, a[2]! * k];

export function angleDeg(a: ArrayLike<number>, b: ArrayLike<number>): number {
  // atan2 form: accurate for small angles, unlike acos of the dot product
  return (Math.atan2(norm(cross(a, b)), dot(a, b)) * 180) / Math.PI;
}

/**
 * Gravitational constant of a replay in AU³/(mass unit · Julian year²). The Hourglass replay uses
 * solar masses (4π²). A benchmark uses G = 1 in its own units, so in the published AU / Julian-year
 * series G = auPerLengthUnit³ / julianYearsPerTimeUnit² (masses stay in benchmark units).
 */
export function replayG(replay: FictionReplay): number {
  const s = replay.benchmarkUnitScale;
  return s ? s.auPerLengthUnit ** 3 / s.julianYearsPerTimeUnit ** 2 : 4 * Math.PI ** 2;
}


/**
 * Osculating two-body ellipse of a relative state (r, v, μ = G·M): the conic a body would follow if
 * every other mass vanished at this instant. A drawing aid only, NOT the integrated orbit. Points
 * are relative to the primary, closed (n + 1 points); null for an unbound (e ≥ 1) state.
 */
export function osculatingEllipse(r: ArrayLike<number>, v: ArrayLike<number>, mu: number, n = 256): Float64Array | null {
  const h = cross(r, v), rn = norm(r);
  const eVec = sub(scale(cross(v, h), 1 / mu), scale(r, 1 / rn));
  const e = norm(eVec);
  const energy = dot(v, v) / 2 - mu / rn;
  if (!(energy < 0) || e >= 1) return null;
  const a = -mu / (2 * energy), b = a * Math.sqrt(1 - e * e);
  // in-plane basis: p toward periapsis (or along r for a circle), q = ĥ × p
  const hn = norm(h);
  const p = e > 1e-12 ? scale(eVec, 1 / e) : scale(r, 1 / rn);
  const q = scale(cross(h, p), 1 / hn);
  const out = new Float64Array(3 * (n + 1));
  for (let k = 0; k <= n; k++) {
    const E = (2 * Math.PI * k) / n, x = a * (Math.cos(E) - e), y = b * Math.sin(E);
    for (let j = 0; j < 3; j++) out[3 * k + j] = x * p[j]! + y * q[j]!;
  }
  return out;
}

/** mass-weighted centre of some of the states */
export function barycentre(bodies: readonly FictionBody[], states: readonly FictionBodyState[], ids: readonly string[]): { pos: V3; vel: V3; mass: number } {
  const mass = new Map(bodies.map((b) => [b.id, b.massSolar]));
  const pos: V3 = [0, 0, 0], vel: V3 = [0, 0, 0];
  let m = 0;
  for (const s of states) {
    if (!ids.includes(s.id)) continue;
    const w = mass.get(s.id)!;
    m += w;
    for (let j = 0; j < 3; j++) { pos[j] += w * s.posAu[j]!; vel[j] += w * s.velAuPerJulianYear[j]!; }
  }
  return { pos: scale(pos, 1 / m), vel: scale(vel, 1 / m), mass: m };
}

/**
 * Zonal temperatures as a texture column: `rows` rows from the south pole (row 0) to the north
 * pole, linear in latitude like the UV v of a sphere mesh. Each row takes the band whose equal-area
 * edges sin φ = −1 + 2k/n contain the row's latitude — bands are drawn as the control volumes the
 * model solves for (piecewise constant), not smoothed.
 */
export function bandIndexRows(bands: number, rows: number): Uint16Array {
  const out = new Uint16Array(rows);
  for (let r = 0; r < rows; r++) {
    const lat = -Math.PI / 2 + (Math.PI * (r + 0.5)) / rows;
    out[r] = Math.min(bands - 1, Math.floor(((Math.sin(lat) + 1) / 2) * bands));
  }
  return out;
}

/**
 * Diverging temperature colour (sRGB 0–255): neutral grey at 273.15 K (freezing), blue toward
 * 200 K, orange toward 330 K, linear in temperature on each side and clamped beyond.
 */
export const TEMPERATURE_COLD_K = 200;
export const TEMPERATURE_HOT_K = 330;
const COLD = [47, 109, 181], MID = [150, 150, 150], HOT = [205, 98, 38];
export function temperatureColor(tK: number): [number, number, number] {
  const [from, to, u] = tK < FREEZING_K
    ? [MID, COLD, Math.min(1, (FREEZING_K - tK) / (FREEZING_K - TEMPERATURE_COLD_K))]
    : [MID, HOT, Math.min(1, (tK - FREEZING_K) / (TEMPERATURE_HOT_K - FREEZING_K))];
  return [0, 1, 2].map((j) => Math.round(from[j]! + u * (to[j]! - from[j]!))) as [number, number, number];
}

/** area-weighted mean of equal-area bands = plain mean */
export const bandMean = (t: readonly number[]) => t.reduce((s, x) => s + x, 0) / t.length;

/**
 * Orientation of the planet mesh as a quaternion [x, y, z, w]: the mesh's +Y (the pole of a three.js
 * sphere) turned onto the spin axis by the shortest rotation, then turned by the spin angle about the
 * axis. The meridian that counts as longitude 0 is a display convention (the replay defines none).
 */
export function spinQuaternion(axis: FictionVector3, angleRad: number): [number, number, number, number] {
  const n = norm(axis), u: V3 = [axis[0] / n, axis[1] / n, axis[2] / n];
  // shortest arc +Y → u
  const c = u[1], ax: V3 = [u[2], 0, -u[0]]; // (0,1,0) × u
  let qa: [number, number, number, number];
  if (c < -1 + 1e-12) qa = [1, 0, 0, 0];
  else { const s = Math.sqrt(2 * (1 + c)); qa = [ax[0] / s, ax[1] / s, ax[2] / s, s / 2]; }
  const h = angleRad / 2, sh = Math.sin(h);
  const qs: [number, number, number, number] = [u[0] * sh, u[1] * sh, u[2] * sh, Math.cos(h)];
  // q = qs · qa (apply qa first)
  const [x1, y1, z1, w1] = qs, [x2, y2, z2, w2] = qa;
  return [
    w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2,
    w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2,
    w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2,
    w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2,
  ];
}

export const DAYS_PER_JULIAN_YEAR = 365.25;

/** "纪元后 1.2345 年（第 451.0 天）" */
export function formatEra(elapsedJulianYears: number): string {
  return `纪元后 ${elapsedJulianYears.toFixed(4)} 儒略年（第 ${(elapsedJulianYears * DAYS_PER_JULIAN_YEAR).toFixed(1)} 天）`;
}
