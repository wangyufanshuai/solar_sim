/**
 * Roadmap A10: what an observer moving at speed β = v/c sees (special relativity, flat space).
 *
 * Geometry (exact). The observer moves along unit vector b in the scene's rest frame. For a
 * source in direction n (rest frame) at angle θ from b, the observed direction n′ is at θ′ with
 *   cos θ′ = (cos θ + β) / (1 + β cos θ)            (aberration)
 * and the Doppler factor ν_obs/ν_rest is
 *   D = γ (1 + β cos θ) = 1 / (γ (1 − β cos θ′)).
 * Solid angles transform as dΩ′ = dΩ / D², specific intensity as I_ν/ν³ = invariant.
 *
 * Colour and brightness. A blackbody of temperature T seen with Doppler factor D is exactly a
 * blackbody of temperature D·T (I′_ν′(ν′) = D³ B_{ν′/D}(T) = B_ν′(D·T)). A pixel's colour is
 * therefore shifted by fitting a temperature T to its chromaticity, splitting it into a blackbody
 * part and a residual, and shifting the blackbody part:
 *   L = luminance(rgb),  residual = rgb − L·bb(T)
 *   out = Y(D·T)/Y(T) × (L·bb(D·T) + residual)
 * where bb(T) is the linear-sRGB blackbody colour normalised to Y = 1 and Y(T) its CIE-Y
 * luminance. This is exact for blackbody pixels (residual 0) and the identity at D = 1. For any
 * other pixel (reflected sunlight with a coloured albedo, emission lines, glow sprites more
 * saturated than a blackbody) it is an approximation: only the brightness of the off-locus
 * residual changes, its hue is kept. (A per-channel ratio rgb ⊙ bb(D·T)/bb(T) was tried first and
 * turned saturated orange glows magenta: their excess blue was multiplied by b(D·T)/b(T) ≈ 10.)
 *
 * Temperature fit: the chroma coordinate s = ln((g + b + ε) / (r + ε)) (ε relative to the pixel) increases monotonically with
 * T from 1000 K to 10⁶ K (the blue channel alone is clipped to 0 below 2000 K, so it is not used
 * on its own). Pixels redder than 1000 K or bluer than 10⁶ K are clamped to those ends.
 *
 * Not modelled (labelled in the UI): light-travel time (objects are drawn where they are now,
 * not where they were when the light left), and the scene's HTML labels are not aberrated.
 */
import { blackbodyLinearSRGB } from "./kerr-v4/kerrDiskModel";

export type Vec3 = [number, number, number];

export const lorentzGamma = (beta: number) => 1 / Math.sqrt(1 - beta * beta);

/** Rest-frame angle cosine → observed angle cosine (both measured from the velocity). */
export const aberrateCos = (cosRest: number, beta: number) => (cosRest + beta) / (1 + beta * cosRest);
/** Observed angle cosine → rest-frame angle cosine. */
export const deaberrateCos = (cosObs: number, beta: number) => (cosObs - beta) / (1 - beta * cosObs);
/** Doppler factor ν_obs/ν_rest from the observed direction. */
export const dopplerFromObserved = (cosObs: number, beta: number) => 1 / (lorentzGamma(beta) * (1 - beta * cosObs));
/** Doppler factor ν_obs/ν_rest from the rest-frame direction. */
export const dopplerFromRest = (cosRest: number, beta: number) => lorentzGamma(beta) * (1 + beta * cosRest);

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Rotate unit vector n in the plane (n, b) so that its angle cosine from b becomes `cosNew`. */
function rotateToCos(n: Vec3, b: Vec3, cosNew: number): Vec3 {
  const c = dot(n, b);
  let e: Vec3 = [n[0] - c * b[0], n[1] - c * b[1], n[2] - c * b[2]];
  const len = Math.hypot(e[0], e[1], e[2]);
  if (len < 1e-12) return c >= 0 ? [...b] as Vec3 : [-b[0], -b[1], -b[2]]; // along the axis: fixed
  e = [e[0] / len, e[1] / len, e[2] / len];
  const s = Math.sqrt(Math.max(0, 1 - cosNew * cosNew));
  return [cosNew * b[0] + s * e[0], cosNew * b[1] + s * e[1], cosNew * b[2] + s * e[2]];
}

/** Observed direction n′ → the rest-frame direction n the light came from (unit vectors). */
export const restDirection = (nObs: Vec3, b: Vec3, beta: number): Vec3 => rotateToCos(nObs, b, deaberrateCos(dot(nObs, b), beta));
/** Rest-frame direction n → where the moving observer sees it. */
export const observedDirection = (nRest: Vec3, b: Vec3, beta: number): Vec3 => rotateToCos(nRest, b, aberrateCos(dot(nRest, b), beta));

// --- blackbody tables ---------------------------------------------------------------------

/** Forward table range (target temperatures D·T); outside it lnY is extrapolated, colour clamped. */
export const DOPPLER_T_MIN = 300;
export const DOPPLER_T_MAX = 3e6;
export const DOPPLER_TABLE_SIZE = 256;
/** Range in which a pixel temperature is fitted from its chromaticity. */
export const FIT_T_MIN = 1000;
export const FIT_T_MAX = 1e6;
/** Below this the linear-sRGB blackbody colour is out of gamut; the colour is held at this T. */
const COLOR_FLOOR_T = 1000;
const CHROMA_EPS = 1e-4;

/** CIE 1931 ȳ (multi-lobe Gaussian fit, Wyman, Sloan & Shirley 2013 — same as kerrDiskModel). */
function ybar(l: number): number {
  const g = (mu: number, s1: number, s2: number) => { const t = (l - mu) / (l < mu ? s1 : s2); return Math.exp(-0.5 * t * t); };
  return 0.821 * g(568.8, 46.9, 40.5) + 0.286 * g(530.9, 16.3, 31.1);
}
/** Planck B_λ up to a constant, λ in nm. */
export const planckLambda = (lNm: number, T: number) => { const l = lNm * 1e-9; return 1 / (l ** 5 * Math.expm1(1.438776877e-2 / (l * T))); };
/** ln of the CIE-Y luminance of a blackbody, relative to 6500 K (2 nm steps, 380–780 nm). */
export function blackbodyLnY(T: number): number {
  const Y = (t: number) => { let s = 0; for (let l = 380; l <= 780; l += 2) s += ybar(l) * planckLambda(l, t); return s; };
  return Math.log(Y(T)) - Math.log(Y(6500));
}
/** ln Y of an arbitrary spectrum I(λ) on the same grid, relative to a 6500 K blackbody. */
export function spectrumLnY(I: (lNm: number) => number): number {
  let s = 0, r = 0;
  for (let l = 380; l <= 780; l += 2) { s += ybar(l) * I(l); r += ybar(l) * planckLambda(l, 6500); }
  return Math.log(s) - Math.log(r);
}

/** Scale-invariant chroma coordinate s = ln((g + b + ε)/(r + ε)), ε = 1e-4 × the brightest channel. */
export const chromaCoordinate = (r: number, g: number, b: number) => {
  const e = CHROMA_EPS * Math.max(r, g, b) + 1e-30;
  return Math.log((g + b + e) / (r + e));
};

export type DopplerTables = {
  /** DOPPLER_TABLE_SIZE × rgba, uniform in ln T over [DOPPLER_T_MIN, DOPPLER_T_MAX]: rgb = bb(T) (Y = 1), a = ln Y(T) */
  forward: Float32Array;
  /**
   * DOPPLER_TABLE_SIZE entries of ln T, uniform in u = −ln(sInf − s) over [uMin, uMax]. s saturates
   * towards its Rayleigh–Jeans limit sInf at high T, where sInf − s ∝ 1/T, so u ≈ ln T + const there
   * and a uniform u grid resolves hot pixels as well as cool ones.
   */
  inverse: Float32Array;
  sInf: number;
  uMin: number;
  uMax: number;
};

let cached: DopplerTables | null = null;
const lnTAt = (i: number, n: number, t0: number, t1: number) => Math.log(t0) + ((Math.log(t1) - Math.log(t0)) * i) / (n - 1);

export function dopplerTables(): DopplerTables {
  if (cached) return cached;
  const n = DOPPLER_TABLE_SIZE;
  const forward = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const T = Math.exp(lnTAt(i, n, DOPPLER_T_MIN, DOPPLER_T_MAX));
    forward.set(blackbodyLinearSRGB(Math.max(T, COLOR_FLOOR_T)), i * 4);
    forward[i * 4 + 3] = blackbodyLnY(T);
  }
  // fine forward samples of u(T) over the fit range, then invert onto a uniform u grid
  const cInf = blackbodyLinearSRGB(1e10);
  const sInf = chromaCoordinate(cInf[0], cInf[1], cInf[2]);
  const m = 4096;
  const lnT: number[] = [], u: number[] = [];
  for (let i = 0; i < m; i++) {
    lnT.push(lnTAt(i, m, FIT_T_MIN, FIT_T_MAX));
    const c = blackbodyLinearSRGB(Math.exp(lnT[i]));
    u.push(-Math.log(sInf - chromaCoordinate(c[0], c[1], c[2])));
  }
  for (let i = 1; i < m; i++) if (!(u[i] > u[i - 1])) throw new Error(`chroma coordinate not monotonic at T=${Math.exp(lnT[i])}`);
  const uMin = u[0], uMax = u[m - 1];
  const inverse = new Float32Array(n);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const ui = uMin + ((uMax - uMin) * i) / (n - 1);
    while (k < m - 2 && u[k + 1] < ui) k++;
    const w = Math.min(1, Math.max(0, (ui - u[k]) / (u[k + 1] - u[k])));
    inverse[i] = lnT[k] + w * (lnT[k + 1] - lnT[k]);
  }
  cached = { forward, inverse, sInf, uMin, uMax };
  return cached;
}

/** Linear interpolation into a uniform table (clamped); `stride`/`offset` select a channel. */
function lerpTable(t: Float32Array, x: number, n: number, stride = 1, offset = 0): number {
  const f = Math.min(n - 1, Math.max(0, x));
  const i0 = Math.min(n - 2, Math.floor(f));
  const w = f - i0;
  return t[i0 * stride + offset] * (1 - w) + t[(i0 + 1) * stride + offset] * w;
}

/** Temperature (K) whose blackbody chromaticity matches the pixel, clamped to [FIT_T_MIN, FIT_T_MAX]. */
export function fitTemperature(r: number, g: number, b: number, tables = dopplerTables()): number {
  const n = DOPPLER_TABLE_SIZE;
  const u = -Math.log(Math.max(1e-9, tables.sInf - chromaCoordinate(r, g, b)));
  const x = ((u - tables.uMin) / (tables.uMax - tables.uMin)) * (n - 1);
  return Math.exp(lerpTable(tables.inverse, x, n));
}

/** bb(T) rgb and ln Y(T) from the forward table; ln Y is extrapolated linearly in ln T outside it. */
export function blackbodyFromTable(T: number, tables = dopplerTables()): { rgb: Vec3; lnY: number } {
  const n = DOPPLER_TABLE_SIZE;
  const step = (Math.log(DOPPLER_T_MAX) - Math.log(DOPPLER_T_MIN)) / (n - 1);
  const x = (Math.log(T) - Math.log(DOPPLER_T_MIN)) / step;
  const f = tables.forward;
  const rgb: Vec3 = [lerpTable(f, x, n, 4, 0), lerpTable(f, x, n, 4, 1), lerpTable(f, x, n, 4, 2)];
  let lnY = lerpTable(f, x, n, 4, 3);
  if (x < 0) lnY += x * (f[7] - f[3]);
  else if (x > n - 1) lnY += (x - (n - 1)) * (f[(n - 1) * 4 + 3] - f[(n - 2) * 4 + 3]);
  return { rgb, lnY };
}

/** Doppler colour/brightness shift of one linear-sRGB pixel (algorithm in the file header). */
export function dopplerShiftColor(rgb: Vec3, D: number, tables = dopplerTables()): Vec3 {
  const T = fitTemperature(rgb[0], rgb[1], rgb[2], tables);
  const a = blackbodyFromTable(T, tables), c = blackbodyFromTable(T * D, tables);
  const k = Math.exp(c.lnY - a.lnY);
  const L = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return [0, 1, 2].map((i) => Math.max(0, k * (rgb[i] + L * (c.rgb[i] - a.rgb[i])))) as Vec3;
}
