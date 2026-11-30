/**
 * Roadmap A8: one exposure model, in EV100, for every scene drawn through the post pipeline.
 *
 * Scene luminance unit. Planets are lit with a constant display irradiance E = SUN_DISPLAY_IRRADIANCE
 * (no 1/d² fall-off; see sunPhotosphereMaterial.ts), so a Lambert surface of albedo ρ has scene
 * radiance ρE/π. We define one scene unit so that this equals the luminance of the same surface
 * under the Sun at 1 AU, ρ·E_v/π:
 *     1 scene unit = E_v / E  cd/m²,   E_v = 1.27e5 lx
 * (E_v ≈ 1361 W/m² × 93 lm/W, the luminous efficacy of sunlight above the atmosphere; approximate).
 *
 * Exposure (Lagarde & de Rousiers 2014, saturation-based ISO 100):
 *     H = 1 / (1.2 · 2^EV100)          in 1/(cd/m²);   scene multiplier m = unit · H
 * Reflected-light metering of a mean luminance L̄ (cd/m², calibration constant K = 12.5):
 *     EV100 = log2(L̄ · 100 / K) − compensation
 * so a frame whose mean is L̄ is exposed to m·L̄ = 12.5/120 ≈ 0.104 before tone mapping.
 * Adaptation is exponential in EV: EV(t+dt) = target + (EV(t) − target)·e^(−dt/τ).
 */
import { SUN_DISPLAY_IRRADIANCE } from "./sunPhotosphereMaterial";

export const SOLAR_ILLUMINANCE_1AU_LUX = 1.27e5;
/** cd/m² per scene radiance unit */
export const SCENE_LUMINANCE_UNIT = SOLAR_ILLUMINANCE_1AU_LUX / SUN_DISPLAY_IRRADIANCE;
export const METER_K = 12.5;
/**
 * auto-exposure and slider limits (EV100): −10 meters a mean of 1.2e-4 cd/m² (about a dark
 * natural night sky, ≈ 22 mag/arcsec²), so the physical star sky and Milky Way can be exposed;
 * 24 is well beyond direct sunlight
 */
export const EV_MIN = -10;
export const EV_MAX = 24;

/** scene-unit multiplier applied before tone mapping for a given EV100 */
export function evToExposure(ev100: number): number {
  return SCENE_LUMINANCE_UNIT / (1.2 * 2 ** ev100);
}

export function exposureToEv(multiplier: number): number {
  return Math.log2(SCENE_LUMINANCE_UNIT / (1.2 * multiplier));
}

/** EV100 a reflected-light meter sets for mean scene luminance `meanSceneLum` (scene units) */
export function meteredEv(meanSceneLum: number, compensation = 0): number {
  const ev = Math.log2((Math.max(meanSceneLum, 1e-12) * SCENE_LUMINANCE_UNIT * 100) / METER_K) - compensation;
  return Math.min(EV_MAX, Math.max(EV_MIN, ev));
}

/** exponential adaptation toward `target`, time constant tau seconds */
export function adaptEv(previous: number, target: number, dt: number, tau: number): number {
  return target + (previous - target) * Math.exp(-Math.max(dt, 0) / Math.max(tau, 1e-6));
}

/**
 * Log-average luminance of the pixels at or above `floor` (scene units), the quantity the GPU
 * meter computes: exp2(Σ w·log2 L / Σ w), w = [L ≥ floor]. Returns null if no pixel qualifies.
 */
export function maskedLogAverage(luminances: ArrayLike<number>, floor: number): number | null {
  let s = 0, n = 0;
  for (let i = 0; i < luminances.length; i++) {
    const l = luminances[i];
    if (l >= floor) { s += Math.log2(l); n++; }
  }
  return n > 0 ? 2 ** (s / n) : null;
}
