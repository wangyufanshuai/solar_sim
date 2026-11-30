/**
 * Roadmap A8 余项: the Kerr tracer's linear output expressed in the scene luminance unit of
 * app/lib/exposure.ts, so that the shared post pipeline (EV exposure → diffraction PSF → ACES in
 * OutputPass) exposes the Kerr studio exactly like the Sun and the planets.
 *
 * What the trace writes (uMode 2, uExposure = 1) for a disk pixel:
 *     chroma(T_obs) · exp(γ · ln(Y(T_obs) / Y(6500 K)))
 * chroma is the blackbody's linear-sRGB colour scaled to CIE Y = 1 (negative sRGB components of very
 * red or blue blackbodies are clamped to 0, so Y deviates slightly from 1 there), Y is the CIE 1931
 * luminance integral of the Planck spectrum, T_obs = g · T_disk. With γ = 1 (Science preset) the pixel
 * luminance is Y(T_obs)/Y(6500 K) exactly; multiplying by the absolute luminance of a 6500 K blackbody
 * gives cd/m², and dividing by SCENE_LUMINANCE_UNIT gives scene units:
 *     L_scene = trace · L_v(6500 K) / SCENE_LUMINANCE_UNIT ≈ trace · 8.2e4
 * The Cinematic preset uses γ = 0.42, which compresses the luminance range around 6500 K; there the
 * luminance is physical only for T_obs = 6500 K (a display transform, labelled as such in the shader).
 *
 * L_v(T) = 683 lm/W · ∫ ȳ(λ) B_λ(T) dλ, with the same two-lobe ȳ fit (Wyman, Sloan & Shirley 2013)
 * as the shader's colour tables, 1 nm steps over 360–830 nm. Check against the scene's own Sun: the
 * scene photosphere has a disc-mean luminance of E_v / Ω☉ = 1.87e9 cd/m², the 5772 K blackbody gives
 * 1.84e9 cd/m² (kerrSceneRadiance.test.ts); the two calibrations agree to 1.4 %.
 *
 * Neutral-density filter. A thermal disk at 4000–10000 K is as bright as a stellar photosphere
 * (≈ 1e8–1e10 cd/m²), far above anything the EV range (−10…24) is meant to expose. Like the solar
 * close-up (SUN_SOLAR_FILTER, ND ≈ 4.8), the Kerr studio is viewed through a neutral-density filter,
 * KERR_SCENE_ND = 5.1 (transmission 10^−5.1). Without the filter, at one EV, the Kerr disk and the Sun
 * keep their physical luminance ratio L_v(T_obs)/L_sun (for γ = 1). ND 5.1 is chosen so that at the
 * scene-default EV 15 the disk is exposed as before this change (the old in-shader Narkowicz ACES at
 * exposure 0.5 matches three.js's ACES at 0.6015, so 0.6015 = 0.9499 · 8.23e4 · 10^−ND → ND 5.114).
 *
 * The lensed sky is not physical: its stars and Milky Way are display values chosen relative to the
 * disk (KERR_SKY_STAR_FLUX_V4, KERR_SKY_MILKYWAY_GAIN_V4) and pass through the same scale. Relative to
 * the physical sky photometry of the solar scene (skyPhotometry.ts) they are ~1e10 too bright, so the
 * lensed star field stays visible next to the disk.
 */
import { SCENE_LUMINANCE_UNIT } from "../exposure";

/** Kerr colour/luminance tables are relative to a blackbody at this temperature (kerrShaderV4.ts) */
export const KERR_REFERENCE_TEMPERATURE_K = 6500;
/** neutral-density filter in front of the Kerr studio camera (log10 attenuation) */
export const KERR_SCENE_ND = 5.1;

const ybar = (l: number) =>
  0.821 * Math.exp(-0.5 * ((l - 568.8) / (l < 568.8 ? 46.9 : 40.5)) ** 2) +
  0.286 * Math.exp(-0.5 * ((l - 530.9) / (l < 530.9 ? 16.3 : 31.1)) ** 2);

/** photopic luminance of a blackbody at temperature T, cd/m² */
export function blackbodyLuminanceCdM2(T: number): number {
  const h = 6.62607015e-34, c = 2.99792458e8, k = 1.380649e-23;
  let s = 0;
  for (let nm = 360; nm <= 830; nm++) {
    const l = nm * 1e-9;
    s += ybar(nm) * ((2 * h * c * c) / l ** 5 / Math.expm1((h * c) / (l * k * T))) * 1e-9;
  }
  return 683 * s;
}

/** scene radiance per unit of trace output, without the filter */
export const KERR_TRACE_TO_SCENE = blackbodyLuminanceCdM2(KERR_REFERENCE_TEMPERATURE_K) / SCENE_LUMINANCE_UNIT;

/** scene radiance per unit of trace output as drawn in the Kerr studio (through the ND filter) */
export const KERR_SCENE_RADIANCE_SCALE = KERR_TRACE_TO_SCENE * 10 ** -KERR_SCENE_ND;
