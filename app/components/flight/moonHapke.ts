/**
 * Roadmap 美 11-a: lunar photometry for the Moon in the Orion close-up.
 *
 * Hapke model in the form Sato et al. (2014, JGR Planets 119, 1775) fitted to LROC WAC per 1° tile
 * (PDS product WAC_HAPKEPARAMMAP_643NM):
 *   r(i, e, g) = (w / 4π) · μ0e / (μ0e + μe) · [p(g)·B_SH(g) + H(μ0e)·H(μe) − 1] · S(i, e, ψ)
 * - porosity K = 1 and no coherent-backscatter term (the product fixes BC0 = 0);
 * - p(g): double Henyey–Greenstein,
 *     (1 + c)/2 · (1 − b²)/(1 − 2b cos g + b²)^{3/2} + (1 − c)/2 · (1 − b²)/(1 + 2b cos g + b²)^{3/2};
 * - B_SH(g) = 1 + Bs0 / (1 + tan(g/2) / hs) (shadow-hiding opposition effect; 1 when hs = 0);
 * - H: Hapke's (2002) approximation to Chandrasekhar's H function,
 *     H(x) = 1 / (1 − w x [r0 + (1 − 2 r0 x)/2 · ln((1 + x)/x)]),  r0 = (1 − γ)/(1 + γ), γ = √(1 − w);
 * - S, μ0e, μe: Hapke's (1984) macroscopic roughness correction with θ̄ = 23.657° (the product's
 *   constant), ψ the azimuth between the incidence and emission planes.
 * r is the bidirectional reflectance (1/sr): radiance = r × the Sun's irradiance on a surface
 * normal to the beam. r = 0 when i ≥ 90° or e ≥ 90°.
 *
 * `HAPKE_GLSL` is the same model in GLSL for the shader; `hapkeReflectance` is the reference the
 * close-up check compares the rendered pixels against.
 */
export const THETA_BAR_DEG = 23.657;

export type HapkeParams = { w: number; b: number; c: number; bs0: number; hs: number };

const TAN_T = Math.tan((THETA_BAR_DEG * Math.PI) / 180);
const CHI = 1 / Math.sqrt(1 + Math.PI * TAN_T * TAN_T);
/** smallest angle used in the roughness terms (rad), keeps tan(x) away from 0 */
const EPS = 1e-4;

export function hFunction(x: number, w: number) {
  if (x <= 0) return 1;
  const gamma = Math.sqrt(1 - w), r0 = (1 - gamma) / (1 + gamma);
  return 1 / (1 - w * x * (r0 + ((1 - 2 * r0 * x) / 2) * Math.log((1 + x) / x)));
}

export function phaseFunction(cosG: number, b: number, c: number) {
  const b2 = 1 - b * b;
  return ((1 + c) / 2) * b2 / (1 - 2 * b * cosG + b * b) ** 1.5 + ((1 - c) / 2) * b2 / (1 + 2 * b * cosG + b * b) ** 1.5;
}

const e1 = (x: number) => Math.exp(-2 / (Math.PI * TAN_T * Math.tan(x)));
const e2 = (x: number) => Math.exp(-1 / (Math.PI * TAN_T * TAN_T * Math.tan(x) ** 2));
const eta = (x: number) => CHI * (Math.cos(x) + Math.sin(x) * TAN_T * e2(x) / (2 - e1(x)));

/** Hapke (1984) roughness: effective cosines and the shadowing function */
export function roughness(cosI: number, cosE: number, cosPsi: number) {
  const i = Math.max(EPS, Math.acos(Math.min(1, cosI))), e = Math.max(EPS, Math.acos(Math.min(1, cosE)));
  const psi = Math.acos(Math.max(-1, Math.min(1, cosPsi)));
  const s2 = (1 - Math.cos(psi)) / 2; // sin²(ψ/2)
  const f = psi >= Math.PI - 1e-9 ? 0 : Math.exp(-2 * Math.tan(psi / 2));
  const m0 = Math.cos(i) / eta(i), m = Math.cos(e) / eta(e);
  if (i <= e) {
    const d = 2 - e1(e) - (psi / Math.PI) * e1(i);
    const mu0e = CHI * (Math.cos(i) + Math.sin(i) * TAN_T * (Math.cos(psi) * e2(e) + s2 * e2(i)) / d);
    const mue = CHI * (Math.cos(e) + Math.sin(e) * TAN_T * (e2(e) - s2 * e2(i)) / d);
    return { mu0e, mue, s: (mue / eta(e)) * m0 * CHI / (1 - f + f * CHI * m0) };
  }
  const d = 2 - e1(i) - (psi / Math.PI) * e1(e);
  const mu0e = CHI * (Math.cos(i) + Math.sin(i) * TAN_T * (e2(i) - s2 * e2(e)) / d);
  const mue = CHI * (Math.cos(e) + Math.sin(e) * TAN_T * (Math.cos(psi) * e2(i) + s2 * e2(e)) / d);
  return { mu0e, mue, s: (mue / eta(e)) * m0 * CHI / (1 - f + f * CHI * m) };
}

/** cos ψ from the cosines of incidence, emission and phase */
export function cosAzimuth(cosI: number, cosE: number, cosG: number) {
  const den = Math.sqrt(Math.max(0, 1 - cosI * cosI) * Math.max(0, 1 - cosE * cosE));
  return den < 1e-12 ? 1 : Math.max(-1, Math.min(1, (cosG - cosI * cosE) / den));
}

/** bidirectional reflectance r(i, e, g), 1/sr */
export function hapkeReflectance(cosI: number, cosE: number, cosG: number, p: HapkeParams) {
  if (cosI <= 0 || cosE <= 0) return 0;
  const { mu0e, mue, s } = roughness(cosI, cosE, cosAzimuth(cosI, cosE, cosG));
  const tanHalfG = Math.sqrt(Math.max(0, (1 - cosG) / (1 + cosG)));
  const bsh = p.hs > 0 ? 1 + p.bs0 / (1 + tanHalfG / p.hs) : 1;
  const ms = hFunction(mu0e, p.w) * hFunction(mue, p.w) - 1;
  return (p.w / (4 * Math.PI)) * (mu0e / (mu0e + mue)) * (phaseFunction(cosG, p.b, p.c) * bsh + ms) * s;
}

/** the same model in GLSL: `float hapkeReflectance(float cosI, float cosE, float cosG, vec4 wbcBs0, float hs)` */
export const HAPKE_GLSL = /* glsl */ `
const float HAPKE_PI = 3.141592653589793;
const float TAN_T = ${TAN_T.toFixed(9)};
const float CHI = ${CHI.toFixed(9)};
float hapkeH(float x, float w) {
  if (x <= 0.0) return 1.0;
  float gam = sqrt(1.0 - w), r0 = (1.0 - gam) / (1.0 + gam);
  return 1.0 / (1.0 - w * x * (r0 + (1.0 - 2.0 * r0 * x) * 0.5 * log((1.0 + x) / x)));
}
float hapkeP(float cg, float b, float c) {
  float b2 = 1.0 - b * b;
  return (1.0 + c) * 0.5 * b2 / pow(1.0 - 2.0 * b * cg + b * b, 1.5) + (1.0 - c) * 0.5 * b2 / pow(1.0 + 2.0 * b * cg + b * b, 1.5);
}
float hapkeE1(float x) { return exp(-2.0 / (HAPKE_PI * TAN_T * tan(x))); }
float hapkeE2(float x) { float t = tan(x); return exp(-1.0 / (HAPKE_PI * TAN_T * TAN_T * t * t)); }
float hapkeEta(float x) { return CHI * (cos(x) + sin(x) * TAN_T * hapkeE2(x) / (2.0 - hapkeE1(x))); }
float hapkeReflectance(float cosI, float cosE, float cosG, vec4 wbcBs0, float hs) {
  if (cosI <= 0.0 || cosE <= 0.0) return 0.0;
  float den = sqrt(max(0.0, 1.0 - cosI * cosI) * max(0.0, 1.0 - cosE * cosE));
  float cpsi = den < 1e-12 ? 1.0 : clamp((cosG - cosI * cosE) / den, -1.0, 1.0);
  float i = max(1e-4, acos(min(1.0, cosI))), e = max(1e-4, acos(min(1.0, cosE))), psi = acos(cpsi);
  float s2 = (1.0 - cpsi) * 0.5;
  float f = psi >= HAPKE_PI - 1e-6 ? 0.0 : exp(-2.0 * tan(psi * 0.5));
  float m0 = cos(i) / hapkeEta(i), m = cos(e) / hapkeEta(e);
  float mu0e, mue, s;
  if (i <= e) {
    float d = 2.0 - hapkeE1(e) - psi / HAPKE_PI * hapkeE1(i);
    mu0e = CHI * (cos(i) + sin(i) * TAN_T * (cpsi * hapkeE2(e) + s2 * hapkeE2(i)) / d);
    mue = CHI * (cos(e) + sin(e) * TAN_T * (hapkeE2(e) - s2 * hapkeE2(i)) / d);
    s = mue / hapkeEta(e) * m0 * CHI / (1.0 - f + f * CHI * m0);
  } else {
    float d = 2.0 - hapkeE1(i) - psi / HAPKE_PI * hapkeE1(e);
    mu0e = CHI * (cos(i) + sin(i) * TAN_T * (hapkeE2(i) - s2 * hapkeE2(e)) / d);
    mue = CHI * (cos(e) + sin(e) * TAN_T * (cpsi * hapkeE2(i) + s2 * hapkeE2(e)) / d);
    s = mue / hapkeEta(e) * m0 * CHI / (1.0 - f + f * CHI * m);
  }
  float w = wbcBs0.x;
  float tanHalfG = sqrt(max(0.0, (1.0 - cosG) / (1.0 + cosG)));
  float bsh = hs > 0.0 ? 1.0 + wbcBs0.w / (1.0 + tanHalfG / hs) : 1.0;
  float ms = hapkeH(mu0e, w) * hapkeH(mue, w) - 1.0;
  return w / (4.0 * HAPKE_PI) * mu0e / (mu0e + mue) * (hapkeP(cosG, wbcBs0.y, wbcBs0.z) * bsh + ms) * s;
}
`;
