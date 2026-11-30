/**
 * 美 9: disc-integrated planet photometry.
 *
 * Reference: Mallama & Hilton (2018), "Computing apparent planetary magnitudes for The Astronomical
 * Almanac", Astronomy and Computing 25, 10–24 (arXiv:1808.01973). Their V(1,α) is the V magnitude at
 * 1 AU from Sun and observer at phase angle α (degrees); equation numbers are given per body. The
 * geometric albedo follows from V(1,0) and the projected area of an equator-on disc, π·a·b:
 *     p = 10^(−0.4 (V(1,0) − V☉)) · AU² / (a·b),   V☉ = −26.75,
 * and the phase function is Φ(α) = 10^(−0.4 (V(1,α) − V(1,0))). Omitted terms: Mars' L(λe), L(Ls)
 * (rotation and season, ≤ 0.1 mag), Uranus' sub-latitude term (φ′ = 0), Saturn's rings (globe only),
 * Neptune's secular brightening (the post-2000 constant is used).
 *
 * Rendering model (an approximation, not a radiative-transfer solution): the planet surface stays a
 * Lambert sphere whose albedo map gives the pattern, and the direct sunlight on it is multiplied by
 *     gain(α, β) = k(β) · Φ(α) / Φ_L(α),
 * where Φ_L is the Lambert-sphere phase function and k(β) = p / ((2/3)·⟨A⟩_β) scales the map's
 * disc-weighted mean linear albedo ⟨A⟩_β to the measured geometric albedo. The disc-integrated
 * brightness then follows the measured phase curve at every α; the distribution of light across
 * the disc (limb darkening) is still Lambert's. α is the disc's phase angle, taken at the sphere's
 * centre (Sun–centre–camera), so every fragment of one disc gets the same gain. A per-fragment angle
 * would differ by up to asin(R/d) across the disc (9.6° at 6 radii) and, because the lit crescent sits
 * on the sunward limb, bias the gain upward at large α.
 *
 * β is the planetographic latitude of the Sun–camera bisector, the centre of the lit and visible
 * part of the disc; at opposition it equals the sub-solar and sub-observer latitude. ⟨A⟩_β is the
 * map mean a Lambert sphere shows at opposition with that sub-latitude, so k(β) is exact at α = 0
 * and an approximation elsewhere. It matters where the map's brightness changes with latitude and
 * the pole is far from the camera's plane: Uranus (pole near the ecliptic), Neptune, Earth. For the
 * other bodies k is the equator-on value at every β.
 *
 * Overview layers (美 9, second part): Venus is drawn as an opaque uniform cloud deck, Earth as day
 * map + white cloud layer + single-scattering shell. The gain applies to the deck (Venus) and to
 * the surface and the cloud layer (Earth). Earth's shell adds its own light; its disc-integrated
 * share pΦ_shell(α) (CPU reference of app/lib/earthAtmosphere.ts) is taken out of the target:
 *     gain = k(β) · (Φ(α) − pΦ_shell(α)/p) / Φ_L(α).
 */

import type * as THREE from "three";

export const AU_KM = 149597870.7;
export const V_SUN = -26.75;

type PhotometryReference = {
  /** equatorial and polar radius, km (IAU 2015) */
  a: number;
  b: number;
  /** V(1,α), α in degrees */
  v: (alphaDeg: number) => number;
  /** largest α the published curve covers; the gain is held constant beyond it */
  maxAlphaDeg: number;
  source: string;
};

const poly = (c: readonly number[]) => (x: number) => c.reduce((s, k, i) => s + k * x ** i, 0);

export const PHOTOMETRY_REFERENCE: Record<string, PhotometryReference> = {
  mercury: { a: 2440.53, b: 2440.53, maxAlphaDeg: 150, source: "Eq. 2", v: poly([-0.613, 6.328e-2, -1.6336e-3, 3.3644e-5, -3.4265e-7, 1.6893e-9, -3.0334e-12]) },
  venus: { a: 6051.8, b: 6051.8, maxAlphaDeg: 150, source: "Eq. 3 (α ≤ 163.7°)", v: poly([-4.384, -1.044e-3, 3.687e-4, -2.814e-6, 8.938e-9]) },
  earth: { a: 6378.137, b: 6356.752, maxAlphaDeg: 150, source: "Eq. 5", v: poly([-3.99, -1.06e-3, 2.054e-4]) },
  mars: {
    a: 3396.19, b: 3376.2, maxAlphaDeg: 120, source: "Eq. 6 (α ≤ 50°), Eq. 7 beyond (approximate per the paper)",
    v: (x) => (x <= 50 ? poly([-1.601, 0.02267, -1.302e-4])(x) : poly([-0.367, -0.02573, 3.445e-4])(x)),
  },
  jupiter: {
    a: 71492, b: 66854, maxAlphaDeg: 130, source: "Eq. 8 (α ≤ 12°), Eq. 9 (Cassini, Mayorga et al. 2016)",
    v: (x) => {
      if (x <= 12) return poly([-9.395, -3.7e-4, 6.16e-4])(x);
      const t = x / 180;
      return -9.428 - 2.5 * Math.log10(1 - 1.507 * t - 0.363 * t ** 2 - 0.062 * t ** 3 + 2.809 * t ** 4 - 1.876 * t ** 5);
    },
  },
  saturn: {
    a: 60268, b: 54364, maxAlphaDeg: 150, source: "Eq. 11 (α ≤ 6°), Eq. 12 beyond; globe only",
    v: (x) => (x <= 6 ? poly([-8.95, -3.7e-4, 6.16e-4])(x) : poly([-8.94, 2.446e-4, 2.672e-4, -1.505e-6, 4.767e-9])(x)),
  },
  uranus: { a: 25559, b: 24973, maxAlphaDeg: 150, source: "Eq. 15 (φ′ = 0)", v: poly([-7.11, 6.587e-3, 1.045e-4]) },
  neptune: { a: 24764, b: 24341, maxAlphaDeg: 130, source: "Eq. 17 (after 2000)", v: poly([-7.0, 7.944e-3, 9.617e-5]) },
};

export function referenceGeometricAlbedo(id: string): number {
  const r = PHOTOMETRY_REFERENCE[id];
  return 10 ** (-0.4 * (r.v(0) - V_SUN)) * (AU_KM * AU_KM) / (r.a * r.b);
}

/** Φ(α) = 10^(−0.4 (V(1,α) − V(1,0))), with α clamped to the published range */
export function referencePhase(id: string, alphaDeg: number): number {
  const r = PHOTOMETRY_REFERENCE[id];
  const x = Math.min(Math.max(alphaDeg, 0), r.maxAlphaDeg);
  return 10 ** (-0.4 * (r.v(x) - r.v(0)));
}

/** Lambert sphere, disc-integrated, relative to full phase */
export function lambertPhase(alphaRad: number): number {
  return (Math.sin(alphaRad) + (Math.PI - alphaRad) * Math.cos(alphaRad)) / Math.PI;
}

export const PHASE_TABLE_STEP_DEG = 5;
export const PHASE_TABLE_SIZE = 180 / PHASE_TABLE_STEP_DEG + 1;

/**
 * Earth's single-scattering shell, disc-integrated, in the units of p·Φ, at α = 0, 5, …, 150°.
 * Generated by `scripts/m9/earth-photometry-tables.mts` from `singleScattering` (16/8 samples per
 * ray, whole shell out to the top radius, Rec. 709 luminance, normalised by the ground radius²).
 */
export const EARTH_SHELL_PPHI = [
  5.7486e-2, 5.675e-2, 5.5024e-2, 5.2686e-2, 4.9911e-2, 4.6824e-2, 4.3533e-2, 4.0138e-2, 3.6727e-2, 3.3384e-2,
  3.018e-2, 2.7175e-2, 2.4417e-2, 2.1939e-2, 1.9761e-2, 1.7891e-2, 1.6321e-2, 1.5033e-2, 1.3998e-2, 1.3179e-2,
  1.2532e-2, 1.201e-2, 1.1566e-2, 1.1152e-2, 1.0726e-2, 1.025e-2, 9.6955e-3, 9.0422e-3, 8.2815e-3, 7.4161e-3,
  6.4602e-3,
] as const;

/** Earth's V-band geometric albedo (Mallama, Krobusek & Pavlov 2017, table 7), the reference's normalisation */
export const EARTH_GEOMETRIC_ALBEDO = 0.434;

/** share of Earth's p·Φ(α) that is not the shell's: 1 − pΦ_shell/(p·Φ), shell linear in α between nodes */
export function earthSurfaceShare(alphaDeg: number): number {
  const a = Math.min(Math.max(alphaDeg, 0), 150);
  const x = a / 5, i = Math.min(Math.floor(x), 29);
  const shell = EARTH_SHELL_PPHI[i]! + (EARTH_SHELL_PPHI[i + 1]! - EARTH_SHELL_PPHI[i]!) * (x - i);
  return Math.max(0, 1 - shell / (EARTH_GEOMETRIC_ALBEDO * referencePhase("earth", a)));
}

/**
 * Φ(α)/Φ_L(α) at α = 0, 5, …, 180° (Earth: times its non-shell share). Beyond the published range
 * the value at maxAlphaDeg is held (Φ_L → 0 near 180°, so the measured ratio cannot be extended there).
 */
export function phaseCorrectionTable(id: string): Float32Array {
  const r = PHOTOMETRY_REFERENCE[id];
  const out = new Float32Array(PHASE_TABLE_SIZE);
  const share = id === "earth" ? earthSurfaceShare : () => 1;
  const at = (deg: number) => (share(deg) * referencePhase(id, deg)) / lambertPhase((deg * Math.PI) / 180);
  for (let i = 0; i < PHASE_TABLE_SIZE; i++) out[i] = at(Math.min(i * PHASE_TABLE_STEP_DEG, r.maxAlphaDeg));
  return out;
}

/**
 * Disc-weighted mean linear (Rec. 709 luminance) albedo of each planet's overview map
 * (`public/textures/planets/{id}.jpg`), measured by `scripts/m9/texture-mean-albedo.mts`: latitude
 * weight cos³φ, which is what a Lambert sphere's disc shows with Sun and observer in its equatorial
 * plane, averaged over rotation (the weight is then the same at every phase angle). Earth (surface +
 * clouds + atmosphere shell) and Venus (cloud deck over a separate surface) are calibrated through
 * LATITUDE_ALBEDO_SCALE and VENUS_DECK_ALBEDO below.
 */
export const MAP_MEAN_ALBEDO: Record<string, number> = {
  mercury: 0.2304,
  mars: 0.1766,
  jupiter: 0.4042,
  saturn: 0.6684,
  uranus: 0.5744,
  neptune: 0.1443,
};

/** k = p / ((2/3)·⟨A⟩): direct-light scale that brings the map's mean to the geometric albedo */
export function albedoScale(id: string, meanAlbedo = MAP_MEAN_ALBEDO[id]): number {
  if (!meanAlbedo || !PHOTOMETRY_REFERENCE[id]) return 1;
  return referenceGeometricAlbedo(id) / ((2 / 3) * meanAlbedo);
}

/** k · Φ(α)/Φ_L(α) at the table nodes, or null for bodies without a reference */
export function photometricGainTable(id: string, meanAlbedo = MAP_MEAN_ALBEDO[id]): Float32Array | null {
  if (!PHOTOMETRY_REFERENCE[id] || !meanAlbedo) return null;
  const k = albedoScale(id, meanAlbedo);
  return phaseCorrectionTable(id).map((g) => g * k);
}

export const LATITUDE_TABLE_STEP_DEG = 15;
export const LATITUDE_TABLE_SIZE = 180 / LATITUDE_TABLE_STEP_DEG + 1;

/**
 * k(β) at β = −90, −75, …, 90° for maps whose brightness changes with latitude.
 * - Uranus, Neptune: Codex's table (`docs/handoff/m9-photometry-reference.json`, oppositionTexture;
 *   maps sha256 d15239d4… and cb42ea82…; Uranus' p includes Eq. 15's latitude term).
 * - Earth: day map + overview cloud layer composite, `scripts/m9/earth-photometry-tables.mts`,
 *   p = 0.434.
 */
export const LATITUDE_ALBEDO_SCALE: Record<string, readonly number[]> = {
  uranus: [1.9224, 1.8708, 1.7713, 1.6447, 1.5108, 1.3846, 1.2759, 1.2172, 1.1778, 1.1559, 1.1475, 1.1489, 1.1584],
  neptune: [9.2425, 8.6736, 7.4664, 6.3253, 5.506, 5.0259, 4.8599, 4.993, 5.433, 6.183, 7.1406, 7.9924, 8.3382],
  earth: [1.756, 1.7998, 1.9251, 2.1154, 2.3284, 2.4925, 2.5316, 2.4243, 2.2274, 2.0237, 1.8662, 1.7717, 1.7414],
};

const srgbToLinear = (byte: number) => {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
/**
 * Venus' overview cloud deck is a uniform 1×1 map of sRGB (250, 241, 219) (SolarSystemBodies.tsx);
 * its linear Rec. 709 luminance is the deck's Lambert albedo.
 */
export const VENUS_DECK_ALBEDO = 0.2126 * srgbToLinear(250) + 0.7152 * srgbToLinear(241) + 0.0722 * srgbToLinear(219);

/** k(β) at the latitude nodes, or null for bodies without a calibrated map */
export function albedoScaleTable(id: string): Float32Array | null {
  const table = LATITUDE_ALBEDO_SCALE[id];
  if (table) return Float32Array.from(table);
  const k = id === "venus" ? referenceGeometricAlbedo("venus") / ((2 / 3) * VENUS_DECK_ALBEDO) : MAP_MEAN_ALBEDO[id] ? albedoScale(id) : null;
  return k === null ? null : new Float32Array(LATITUDE_TABLE_SIZE).fill(k);
}

export type PhotometricTables = { phase: Float32Array; latitude: Float32Array };

/** shader tables for a body: Φ/Φ_L by phase angle and k by latitude, or null */
export function photometricTables(id: string): PhotometricTables | null {
  const latitude = PHOTOMETRY_REFERENCE[id] ? albedoScaleTable(id) : null;
  return latitude ? { phase: phaseCorrectionTable(id), latitude } : null;
}

/** Linear interpolation of the phase table, as the shader does it (for tests). */
export function gainAt(table: ArrayLike<number>, alphaDeg: number): number {
  const x = Math.min(Math.max(alphaDeg, 0), 180) / PHASE_TABLE_STEP_DEG;
  const i = Math.min(Math.floor(x), PHASE_TABLE_SIZE - 2);
  return table[i] + (table[i + 1] - table[i]) * (x - i);
}

/** Linear interpolation of the latitude table, as the shader does it (for tests). */
export function latitudeScaleAt(table: ArrayLike<number>, betaDeg: number): number {
  const x = (Math.min(Math.max(betaDeg, -90), 90) + 90) / LATITUDE_TABLE_STEP_DEG;
  const i = Math.min(Math.floor(x), LATITUDE_TABLE_SIZE - 2);
  return table[i] + (table[i + 1] - table[i]) * (x - i);
}

/** latitude (degrees) of the Sun–camera bisector against the pole; inputs need not be unit */
export function bisectorLatitudeDeg(toSun: readonly number[], toEye: readonly number[], pole: readonly number[]): number {
  const unit = (v: readonly number[]) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
  const s = unit(toSun), e = unit(toEye), p = unit(pole);
  const sum = s.map((x, i) => x + e[i]!);
  const h = Math.hypot(...sum) > 1e-4 ? unit(sum) : s;
  return (Math.asin(Math.min(1, Math.max(-1, h[0]! * p[0]! + h[1]! * p[1]! + h[2]! * p[2]!))) * 180) / Math.PI;
}

export const PHOTOMETRY_GLSL = /* glsl */ `
uniform float uPhotoGain[${PHASE_TABLE_SIZE}];
uniform float uPhotoLat[${LATITUDE_TABLE_SIZE}];
varying vec3 vPhotoCenter;
varying vec3 vPhotoPole;
float photometricGain(vec3 toSun, vec3 toEye) {
  vec3 s = normalize(toSun);
  vec3 e = normalize(toEye);
  float x = degrees(acos(clamp(dot(s, e), -1.0, 1.0))) / ${PHASE_TABLE_STEP_DEG.toFixed(1)};
  int i = int(min(floor(x), ${(PHASE_TABLE_SIZE - 2).toFixed(1)}));
  float f = x - float(i);
  float g0 = uPhotoGain[0];
  float g1 = uPhotoGain[0];
  for (int j = 0; j < ${PHASE_TABLE_SIZE}; j++) {
    if (j == i) g0 = uPhotoGain[j];
    if (j == i + 1) g1 = uPhotoGain[j];
  }
  vec3 h = s + e;
  h = dot(h, h) > 1e-8 ? normalize(h) : s;
  float y = (degrees(asin(clamp(dot(h, normalize(vPhotoPole)), -1.0, 1.0))) + 90.0) / ${LATITUDE_TABLE_STEP_DEG.toFixed(1)};
  int m = int(min(floor(y), ${(LATITUDE_TABLE_SIZE - 2).toFixed(1)}));
  float fy = y - float(m);
  float k0 = uPhotoLat[0];
  float k1 = uPhotoLat[0];
  for (int j = 0; j < ${LATITUDE_TABLE_SIZE}; j++) {
    if (j == m) k0 = uPhotoLat[j];
    if (j == m + 1) k1 = uPhotoLat[j];
  }
  return mix(g0, g1, f) * mix(k0, k1, fy);
}
`;

type CompilePatch = (shader: THREE.WebGLProgramParametersWithUniforms) => void;

/**
 * onBeforeCompile for a planet's MeshStandard/MeshPhysical surface or cloud layer: multiplies the
 * direct diffuse light of the Sun (the scene's only point light) by gain(α, β). α comes from the
 * centre→Sun and centre→camera directions in view space (the mesh origin is the planet centre), β
 * from the mesh's local +y axis (the body group carries the pole orientation; the meshes only spin
 * about +y). `next` (e.g. the eclipse patch) runs first.
 */
export function photometricOnBeforeCompile(tables: PhotometricTables, next?: CompilePatch): CompilePatch {
  const uniforms = { uPhotoGain: { value: tables.phase }, uPhotoLat: { value: tables.latitude } };
  return (shader) => {
    next?.(shader);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vPhotoCenter;\nvarying vec3 vPhotoPole;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\n  vPhotoCenter = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;\n  vPhotoPole = mat3(modelViewMatrix) * vec3(0.0, 1.0, 0.0);",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${PHOTOMETRY_GLSL}`)
      .replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
  #if NUM_POINT_LIGHTS > 0
    reflectedLight.directDiffuse *= photometricGain(pointLights[0].position - vPhotoCenter, -vPhotoCenter);
  #endif`,
      );
  };
}
