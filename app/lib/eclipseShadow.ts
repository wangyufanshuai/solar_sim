/**
 * Eclipse and moon shadows (roadmap A11).
 *
 * Algorithm: for a point P on a receiving body, the fraction of the Sun's radiant flux that
 * reaches P when other bodies (spheres) stand between P and the Sun. Geometry is done in
 * physical space (N-body positions in km, IAU mean radii), not in the display scene, whose
 * radii and distances are compressed; the shaded point is found on the receiver's true sphere
 * along the fragment's direction from the display centre, so shadows land at the right
 * latitude/longitude on the displayed globe.
 *
 * The solar disc is split into N_ANNULI concentric annuli of angular radius ρ. An occluding
 * disc of angular radius α at angular separation d covers the fraction θ/π of an annulus,
 * cos θ = (ρ² + d² − α²)/(2ρd) (all or none when the circles do not cross). Each annulus is
 * weighted by the photosphere's quadratic limb-darkening law per channel (the same law the
 * Sun shader uses), so penumbrae are slightly redder at their inner edge, as observed.
 *
 * Approximations, stated:
 *  - flat-sky geometry on the solar disc (angles ≤ 0.3° at Earth, exact to ~1e-5);
 *  - bodies are spheres with their mean radius (no oblateness; Jupiter's limb is ±3.3 %);
 *  - Earth's atmosphere (美 7-b) is reduced to two approximations, see "Earth's shadow on the Moon";
 *  - several occluders multiply their visible fractions (treats their overlaps as independent);
 *  - light-time is ignored (positions are geometric, at one instant).
 *
 * Earth's shadow on the Moon (美 7-b). Shadow size: Danjon's rule, as in NASA's lunar eclipse
 * tables — Earth's radius is taken at latitude 45° (0.998340 × 6378.137 km) and enlarged by 1/85
 * for the opaque lower atmosphere, so the occluder radius is EARTH_SHADOW_RADIUS_KM for umbra and
 * penumbra alike. Red light in the umbra: sunlight refracted through the atmosphere (approximation,
 * after Link's flux-conservation model). A ray grazing at tangent height h, impact parameter
 * b = R + h, is bent by δ(h) = δ₀·e^(−h/H) (δ₀ = 2 × 34.5′ horizontal refraction, H = 8 km) and
 * dimmed by Rayleigh plus aerosol extinction along the tangent path, T = exp(−τ(λ)·√(2πR/H)·δ/δ₀).
 * Seen from the shaded point (distance d), the atmosphere at azimuth φ and apparent angle β = b/d
 * from Earth's centre shows the sky at signed angle s = β − δ along the same azimuth. Surface
 * brightness is conserved, so the refracted fraction of sunlight is
 *   (1/(π α_s²)) ∫ T · β · m(s) · ds / (1 + d·δ/H)
 * over 0 ≤ h ≤ the Danjon layer (rays above it already count as direct light), where m(s) is the
 * azimuth range (radians) for which the source direction lies inside the solar disc (uniform disc,
 * no limb darkening) and dβ = ds/(1 + d·δ/H) = dh/d. Midpoint rule on 48 cells (see
 * earthRefractionTable). Not modelled: clouds, ozone (Chappuis band) and the atmosphere's
 * oblateness. Values: τ_R(λ) =
 * 0.0088·λ^−4.05 and τ_aer = 0.05·(λ/0.55 µm)^−1.3 at λ = 0.61 / 0.55 / 0.465 µm for R / G / B.
 *
 * Saturn's rings on Saturn: the ray from the shaded point toward the Sun is intersected with
 * the ring plane; the ring is an absorbing screen with the region optical depths τ(r) of
 * saturnRingOptics.ts (region levels only, no ringlets) and slant transmission exp(−τ/μ₀),
 * μ₀ = |ŝ·N|. Approximations: point Sun for the ring shadow (its 0.03° disc would blur the
 * edges by ~30 km), no forward-scattered light through the ring, and ring radii measured in
 * units of the displayed sphere's radius, so the shadow matches the drawn ring.
 */

import * as THREE from "three";
import { SUN_LIMB_U1_RGB, SUN_LIMB_U2_RGB } from "./sunPhotosphereMaterial";
import { SATURN_RING_REGIONS } from "./saturnRingOptics";

/** IAU/JPL mean radii, km. */
export const BODY_RADIUS_KM: Record<string, number> = {
  sun: 695700,
  mercury: 2439.4, venus: 6051.8, earth: 6371.0, moon: 1737.4,
  mars: 3389.5, phobos: 11.08, deimos: 6.27,
  jupiter: 69911, io: 1821.6, europa: 1560.8, ganymede: 2634.1, callisto: 2410.3,
  saturn: 58232, titan: 2574.7, rhea: 763.8, iapetus: 734.5, dione: 561.4, tethys: 531.1, enceladus: 252.1, mimas: 198.2,
  uranus: 25362, titania: 788.4, oberon: 761.4, umbriel: 584.7, ariel: 578.9, miranda: 235.8,
  neptune: 24622, triton: 1353.4,
  pluto: 1188.3, charon: 606.0,
};

/** Bodies that can shadow each receiver (at most ECLIPSE_MAX_OCCLUDERS, largest first). */
export const ECLIPSE_OCCLUDERS: Record<string, readonly string[]> = {
  earth: ["moon"],
  moon: ["earth"],
  mars: ["phobos", "deimos"],
  phobos: ["mars"], deimos: ["mars"],
  jupiter: ["ganymede", "callisto", "io", "europa"],
  io: ["jupiter", "ganymede", "europa", "callisto"],
  europa: ["jupiter", "ganymede", "io", "callisto"],
  ganymede: ["jupiter", "callisto", "io", "europa"],
  callisto: ["jupiter", "ganymede", "io", "europa"],
  saturn: ["titan", "rhea", "iapetus", "dione"],
  titan: ["saturn"], rhea: ["saturn"], iapetus: ["saturn"], dione: ["saturn"], tethys: ["saturn"], enceladus: ["saturn"], mimas: ["saturn"],
  uranus: ["titania", "oberon", "umbriel", "ariel"],
  titania: ["uranus"], oberon: ["uranus"], umbriel: ["uranus"], ariel: ["uranus"], miranda: ["uranus"],
  neptune: ["triton"],
  triton: ["neptune"],
  pluto: ["charon"],
  charon: ["pluto"],
};

/** Danjon: Earth's radius at latitude 45° enlarged by 1/85 (km); Earth's shadow on the Moon. */
export const EARTH_SHADOW_RADIUS_KM = 6378.137 * 0.99834 * (86 / 85);
/** Refraction parameters of Earth's atmosphere (see header). */
export const EARTH_REFRACTION = {
  solidRadiusKm: 6378.137 * 0.99834,
  delta0: 2 * (34.5 / 60) * (Math.PI / 180),
  scaleHeightKm: 8,
  // zenith optical depth (Rayleigh + aerosol) at 0.61 / 0.55 / 0.465 µm
  tauZenith: [0.61, 0.55, 0.465].map((l) => 0.0088 * l ** -4.05 + 0.05 * (l / 0.55) ** -1.3) as [number, number, number],
} as const;

export const REFRACTION_STEPS = 48;

/**
 * Per-cell terms of the refraction integral (see header) for a shaded point at distance d (km)
 * from Earth's centre: vec4(s, w·T_R, w·T_G, w·T_B) per cell, w = β·Δβ = β·Δh/d. The cells are
 * uniform in v(h) = ((s(h) − s(0))/(s(top) − s(0)) + h/top)/2, so none is wide in either s or h
 * (s changes fast low in the atmosphere, h high up); midpoint rule, cell edges by bisection.
 * Independent of the Sun's position, so the renderer builds it once per frame at the Moon's
 * centre (the ±0.5 % change of d across the Moon is ignored there).
 */
export function earthRefractionTable(d: number, out: Float32Array = new Float32Array(4 * REFRACTION_STEPS)): Float32Array {
  const { solidRadiusKm: R, delta0, scaleHeightKm: H, tauZenith } = EARTH_REFRACTION;
  const top = EARTH_SHADOW_RADIUS_KM - R;
  const air = Math.sqrt((2 * Math.PI * R) / H);
  const sOf = (h: number) => (R + h) / d - delta0 * Math.exp(-h / H);
  const s0 = sOf(0), span = sOf(top) - s0;
  const vOf = (h: number) => 0.5 * ((sOf(h) - s0) / span + h / top);
  const hOf = (v: number, lo: number) => {
    let hi = top; // v(h) is increasing
    for (let k = 0; k < 30; k++) { const m = 0.5 * (lo + hi); if (vOf(m) < v) lo = m; else hi = m; }
    return 0.5 * (lo + hi);
  };
  let hEdge = 0;
  for (let i = 0; i < REFRACTION_STEPS; i++) {
    const h = hOf((i + 0.5) / REFRACTION_STEPS, hEdge);
    const hNext = i + 1 === REFRACTION_STEPS ? top : hOf((i + 1) / REFRACTION_STEPS, h);
    const delta = delta0 * Math.exp(-h / H);
    const w = (((R + h) / d) * (hNext - hEdge)) / d;
    out[4 * i] = sOf(h);
    for (let c = 0; c < 3; c++) out[4 * i + 1 + c] = w * Math.exp(-tauZenith[c] * air * (delta / delta0));
    hEdge = hNext;
  }
  return out;
}

/** Sum of a refraction table over the solar disc: m(s) = azimuth range inside the disc (radians). */
export function refractedFromTable(table: ArrayLike<number>, theta: number, alphaSun: number): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  const t = Math.max(theta, 1e-12), norm = Math.PI * alphaSun * alphaSun;
  for (let i = 0; i < REFRACTION_STEPS; i++) {
    const a = Math.max(Math.abs(table[4 * i]), 1e-12);
    const m = 2 * Math.acos(Math.min(1, Math.max(-1, (a * a + t * t - alphaSun * alphaSun) / (2 * a * t))));
    for (let c = 0; c < 3; c++) out[c] += (m * table[4 * i + 1 + c]) / norm;
  }
  return out;
}

/**
 * Sunlight refracted into the shadow by Earth's atmosphere, as a fraction of unobstructed
 * sunlight (RGB): d = distance to Earth's centre (km), theta = angle between Earth's and the
 * Sun's centres seen from the point, alphaSun = the Sun's angular radius there (see header).
 */
export function earthRefractedLight(d: number, theta: number, alphaSun: number): [number, number, number] {
  return refractedFromTable(earthRefractionTable(d, new Float32Array(4 * REFRACTION_STEPS)), theta, alphaSun);
}

export const ECLIPSE_MAX_OCCLUDERS = 4;
export const ECLIPSE_ANNULI = 16;

export type V3 = readonly [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Fraction of a circle of radius rho (centred on the solar disc) inside a disc of radius alpha at distance d. */
export function annulusCoveredFraction(rho: number, alpha: number, d: number): number {
  if (alpha >= d + rho) return 1;
  if (d >= rho + alpha || rho >= d + alpha) return 0;
  const c = (rho * rho + (d - alpha) * (d + alpha)) / (2 * rho * d);
  return Math.acos(Math.min(1, Math.max(-1, c))) / Math.PI;
}

export function limbDarkening(mu: number, c: number): number {
  return 1 - SUN_LIMB_U1_RGB[c] * (1 - mu) - SUN_LIMB_U2_RGB[c] * (1 - mu) * (1 - mu);
}

/** Visible fraction of the solar disc's flux (RGB) behind one occluder, by annuli. */
// Primitive of μ times the quadratic limb law.
function limbMoment(mu: number, channel: number): number {
  const u1 = SUN_LIMB_U1_RGB[channel], u2 = SUN_LIMB_U2_RGB[channel];
  return mu * mu * ((1 - u1 - u2) / 2 + mu * ((u1 + 2 * u2) / 3 - u2 * mu / 4));
}

export function discVisibleFraction(sunAngularRadius: number, occAngularRadius: number, separation: number, annuli = ECLIPSE_ANNULI): [number, number, number] {
  if (separation >= sunAngularRadius + occAngularRadius) return [1, 1, 1];
  if (occAngularRadius >= separation + sunAngularRadius) return [0, 0, 0];
  const muAt = (angularRadius: number) => Math.sqrt(Math.max(0, 1 - (angularRadius / sunAngularRadius) ** 2));
  const inner = muAt(Math.abs(occAngularRadius - separation));
  const outer = muAt(occAngularRadius + separation);
  const width = inner - outer;
  const total = [0, 1, 2].map(channel => limbMoment(1, channel));
  const hidden = total.map((value, channel) => occAngularRadius > separation ? value - limbMoment(inner, channel) : 0);
  // Cubic mapping crowds samples at the two arc tangencies where the integrand bends sharply.
  for (let k = 0; k < annuli && width > 0; k++) {
    const u = (k + 0.5) / annuli;
    const mu = outer + width * u * u * (3 - 2 * u);
    const rho = sunAngularRadius * Math.sqrt(1 - mu * mu);
    const weight = annulusCoveredFraction(rho, occAngularRadius, separation) * mu * width * 6 * u * (1 - u) / annuli;
    for (let c = 0; c < 3; c++) hidden[c] += weight * limbDarkening(mu, c);
  }
  return hidden.map((value, channel) => Math.max(0, 1 - value / total[channel])) as [number, number, number];
}

/** refracts: the occluder is Earth with its atmosphere (adds earthRefractedLight). */
export type Occluder = { center: V3; radiusKm: number; refracts?: boolean };

/**
 * Sunlight fraction (RGB) at point p (km), sun centre `sun` (km) with radius sunRadiusKm,
 * behind the given occluders.
 */
export function eclipseVisibility(p: V3, sun: V3, sunRadiusKm: number, occluders: readonly Occluder[], annuli = ECLIPSE_ANNULI): [number, number, number] {
  const s = sub(sun, p);
  const ds = len(s);
  const as = Math.asin(Math.min(1, sunRadiusKm / ds));
  const out: [number, number, number] = [1, 1, 1];
  for (const o of occluders) {
    const v = sub(o.center, p);
    const dv = len(v);
    if (dv <= o.radiusKm || dv >= ds || dot(v, s) <= 0) continue;
    const ao = Math.asin(o.radiusKm / dv);
    // atan2(|v×s|, v·s): acos(v·s) has no precision left at sub-milliradian angles in float32
    const cx = v[1] * s[2] - v[2] * s[1], cy = v[2] * s[0] - v[0] * s[2], cz = v[0] * s[1] - v[1] * s[0];
    const sep = Math.atan2(Math.hypot(cx, cy, cz), dot(v, s));
    const f = discVisibleFraction(as, ao, sep, annuli);
    const r = o.refracts ? earthRefractedLight(dv, sep, as) : [0, 0, 0];
    for (let c = 0; c < 3; c++) out[c] *= Math.min(1, f[c] + r[c]);
  }
  return out;
}

/** Region optical depth of Saturn's rings at radius r (units of the planet radius). */
export function ringTau(r: number): number {
  for (const [r0, r1, tau] of SATURN_RING_REGIONS) if (r >= r0 && r < r1) return tau;
  return 0;
}

/**
 * Direct-sunlight transmission through Saturn's rings at unit-sphere point n, Sun direction
 * sunDir (unit), ring-plane normal ringNormal (unit).
 */
export function ringTransmission(n: V3, sunDir: V3, ringNormal: V3): number {
  const sn = dot(sunDir, ringNormal);
  if (Math.abs(sn) < 1e-6) return 1;
  const t = -dot(n, ringNormal) / sn;
  if (t <= 0) return 1;
  const r = len([n[0] + t * sunDir[0], n[1] + t * sunDir[1], n[2] + t * sunDir[2]]);
  return Math.exp(-ringTau(r) / Math.abs(sn));
}

const g = (x: number) => x.toFixed(6);
const RING_TAU_GLSL = SATURN_RING_REGIONS.map(([r0, r1, tau]) => `  if (r >= ${r0.toFixed(3)} && r < ${r1.toFixed(3)}) return ${tau.toFixed(2)};`).join("\n");

/**
 * GLSL port of `discVisibleFraction` (same annuli, same limb law): eclDiscVisible(as, ao, sep),
 * plus float32-safe eclAsin / eclAtan. Shared by the body shaders below and Saturn's ring shader.
 */
export const ECLIPSE_DISC_GLSL = /* glsl */ `
const vec3 ECL_U1 = vec3(${SUN_LIMB_U1_RGB.map(g).join(", ")});
const vec3 ECL_U2 = vec3(${SUN_LIMB_U2_RGB.map(g).join(", ")});
const int ECL_N = ${ECLIPSE_ANNULI};

// GPU asin/atan are polynomial approximations (ANGLE/D3D11: ~5e-5 rad absolute), which is
// ~1 % of a 4.7 mrad solar radius. Small arguments use the Taylor series to x^7 (truncation
// < 2e-9 rad below 0.2); larger ones fall back to the built-ins.
float eclAsin(float x) {
  if (x > 0.2) return asin(x);
  float x2 = x * x;
  return x * (1.0 + x2 * (1.0 / 6.0 + x2 * (3.0 / 40.0 + x2 * (5.0 / 112.0))));
}
float eclAtan(float y, float x) {
  if (x <= 0.0 || y > 0.2 * x) return atan(y, x);
  float t = y / x, t2 = t * t;
  return t * (1.0 - t2 * (1.0 / 3.0 - t2 * (1.0 / 5.0 - t2 * (1.0 / 7.0))));
}

float eclAnnulus(float rho, float alpha, float d) {
  if (alpha >= d + rho) return 1.0;
  if (d >= rho + alpha || rho >= d + alpha) return 0.0;
  float c = (rho * rho + (d - alpha) * (d + alpha)) / (2.0 * rho * d);
  return acos(clamp(c, -1.0, 1.0)) / 3.141592653589793;
}

vec3 eclLimbMoment(float mu) {
  return mu * mu * ((1.0 - ECL_U1 - ECL_U2) / 2.0 + mu * ((ECL_U1 + 2.0 * ECL_U2) / 3.0 - ECL_U2 * mu / 4.0));
}

vec3 eclDiscVisible(float as_, float ao, float sep) {
  if (sep >= as_ + ao) return vec3(1.0);
  if (ao >= sep + as_) return vec3(0.0);
  float innerRatio = abs(ao - sep) / as_;
  float outerRatio = (ao + sep) / as_;
  float inner = sqrt(max(0.0, 1.0 - innerRatio * innerRatio));
  float outer = sqrt(max(0.0, 1.0 - outerRatio * outerRatio));
  float width = inner - outer;
  vec3 total = eclLimbMoment(1.0);
  vec3 hidden = ao > sep ? total - eclLimbMoment(inner) : vec3(0.0);
  if (width > 0.0) for (int k = 0; k < ECL_N; k++) {
    float u = (float(k) + 0.5) / float(ECL_N);
    float mu = outer + width * u * u * (3.0 - 2.0 * u);
    float rho = as_ * sqrt(1.0 - mu * mu);
    float weight = eclAnnulus(rho, ao, sep) * mu * width * 6.0 * u * (1.0 - u) / float(ECL_N);
    hidden += weight * (1.0 - ECL_U1 * (1.0 - mu) - ECL_U2 * (1.0 - mu) * (1.0 - mu));
  }
  return max(vec3(0.0), 1.0 - hidden / total);
}
`;

/** GLSL port of `eclipseVisibility` (same annuli, same limb law). Uniforms are km relative to the receiver's centre. */
export const ECLIPSE_GLSL = /* glsl */ `
uniform vec3 uEclSun;
uniform float uEclSunR;
uniform float uEclBodyR;
uniform vec4 uEclOcc[${ECLIPSE_MAX_OCCLUDERS}];
uniform vec4 uEclRing; // xyz: ring-plane normal (world), w > 0: the receiver has rings
uniform float uEclAtmSlot; // 1 + index of the occluder slot that is Earth with its atmosphere; 0: none
${ECLIPSE_DISC_GLSL}
uniform vec4 uEclAtm[${REFRACTION_STEPS}]; // earthRefractionTable at the receiver's centre
// port of refractedFromTable (see header)
vec3 eclRefracted(float theta, float alphaSun) {
  float t = max(theta, 1e-12);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${REFRACTION_STEPS}; i++) {
    vec4 e = uEclAtm[i];
    float a = max(abs(e.x), 1e-12);
    sum += 2.0 * acos(clamp((a * a + t * t - alphaSun * alphaSun) / (2.0 * a * t), -1.0, 1.0)) * e.yzw;
  }
  return sum / (3.141592653589793 * alphaSun * alphaSun);
}
float eclRingTau(float r) {
${RING_TAU_GLSL}
  return 0.0;
}
float eclRingT(vec3 n, vec3 s, vec3 N) {
  float sn = dot(s, N);
  if (abs(sn) < 1e-6) return 1.0;
  float t = -dot(n, N) / sn;
  if (t <= 0.0) return 1.0;
  return exp(-eclRingTau(length(n + t * s)) / abs(sn));
}

// n: unit direction of the shaded point from the receiver's centre (world axes = physics axes)
vec3 eclipseVisibility(vec3 n) {
  vec3 p = n * uEclBodyR;
  vec3 s = uEclSun - p;
  float ds = length(s);
  float as_ = eclAsin(min(1.0, uEclSunR / ds));
  vec3 vis = vec3(1.0);
  for (int i = 0; i < ${ECLIPSE_MAX_OCCLUDERS}; i++) {
    vec4 o = uEclOcc[i];
    if (o.w <= 0.0) continue;
    vec3 v = o.xyz - p;
    float dv = length(v);
    if (dv <= o.w || dv >= ds || dot(v, s) <= 0.0) continue;
    float ao = eclAsin(o.w / dv);
    float sep = eclAtan(length(cross(v, s)), dot(v, s)); // not acos: float32 precision at small angles
    vec3 f = eclDiscVisible(as_, ao, sep);
    if (float(i) + 1.0 == uEclAtmSlot) f = min(vec3(1.0), f + eclRefracted(sep, as_));
    vis *= f;
  }
  if (uEclRing.w > 0.0) vis *= eclRingT(n, normalize(s), uEclRing.xyz);
  return vis;
}
`;

// --- three.js glue -------------------------------------------------------------------------

export type EclipseUniforms = {
  uEclSun: { value: THREE.Vector3 };
  uEclSunR: { value: number };
  uEclBodyR: { value: number };
  uEclOcc: { value: THREE.Vector4[] };
  uEclRing: { value: THREE.Vector4 };
  uEclAtmSlot: { value: number };
  uEclAtm: { value: Float32Array };
};

export function createEclipseUniforms(bodyId: string): EclipseUniforms {
  return {
    uEclSun: { value: new THREE.Vector3(1e8, 0, 0) },
    uEclSunR: { value: BODY_RADIUS_KM.sun },
    uEclBodyR: { value: BODY_RADIUS_KM[bodyId] ?? 1 },
    uEclOcc: { value: Array.from({ length: ECLIPSE_MAX_OCCLUDERS }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uEclRing: { value: new THREE.Vector4(0, 0, 0, 0) },
    uEclAtmSlot: { value: 0 },
    uEclAtm: { value: new Float32Array(4 * REFRACTION_STEPS) },
  };
}

/**
 * onBeforeCompile for MeshStandard/MeshPhysical materials: multiplies the direct (sun) light,
 * and the emissive fill that stands in for sunlit fill, by the eclipse visibility. Ambient and
 * hemisphere light are left alone, except on the Moon (Earth's refracting slot set), where they
 * are multiplied too so the umbra shows the refracted light (美 7-b).
 */
export function eclipseOnBeforeCompile(uniforms: EclipseUniforms) {
  return (shader: THREE.WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vEclDir;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\n  vEclDir = (modelMatrix * vec4(transformed, 1.0)).xyz - modelMatrix[3].xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vEclDir;\n${ECLIPSE_GLSL}`)
      .replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
  vec3 eclV = eclipseVisibility(normalize(vEclDir));
  reflectedLight.directDiffuse *= eclV;
  reflectedLight.directSpecular *= eclV;
  totalEmissiveRadiance *= eclV;
  // the Moon (the receiver with Earth's refracting slot): the presentation fill would otherwise be
  // ~15× the refracted light in Earth's umbra and turn it grey, so it is shadowed as well
  if (uEclAtmSlot > 0.0) {
    reflectedLight.indirectDiffuse *= eclV;
    reflectedLight.indirectSpecular *= eclV;
  }
  #ifdef USE_CLEARCOAT
    clearcoatSpecularDirect *= eclV;
  #endif
  #ifdef USE_SHEEN
    sheenSpecularDirect *= eclV;
  #endif`,
      );
  };
}

/**
 * Same eclipse factor for the presentation overlays drawn over a body (key fill, depth and
 * colour-grade layers, limb rim, band mask, selection fill). These add or replace light on the
 * lit surface, so their output colour is scaled by the sunlight fraction as well; without it
 * an umbra would keep the overlays' light. Works for ShaderMaterial and built-in materials:
 * the varying is written at the end of the vertex main(), the factor is applied before tone
 * mapping (built-ins) or at the end of main() (ShaderMaterial).
 */
export function eclipseOverlayOnBeforeCompile(uniforms: EclipseUniforms) {
  const beforeLastBrace = (src: string, code: string) => {
    const i = src.lastIndexOf("}");
    return src.slice(0, i) + code + "\n" + src.slice(i);
  };
  return (shader: THREE.WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = beforeLastBrace(
      "varying vec3 vEclDir;\n" + shader.vertexShader,
      "  vEclDir = (modelMatrix * vec4(position, 1.0)).xyz - modelMatrix[3].xyz;",
    );
    const apply = "  gl_FragColor.rgb *= eclipseVisibility(normalize(vEclDir));\n";
    const frag = `varying vec3 vEclDir;
${ECLIPSE_GLSL}
${shader.fragmentShader}`;
    shader.fragmentShader = frag.includes("#include <tonemapping_fragment>")
      ? frag.replace("#include <tonemapping_fragment>", `${apply}#include <tonemapping_fragment>`)
      : beforeLastBrace(frag, apply);
  };
}

const AU_KM = 149597870.7;

/**
 * Fill a receiver's uniforms from heliocentric/barycentric positions in AU (flat xyz array,
 * index i → [3i, 3i+2]); `indexOf` maps body ids to indices. Relative vectors are formed in
 * double precision before they reach float32 uniforms.
 */
let eclipsesEnabled = true;
/** Dev switch for same-instant before/after shots: with eclipses off every occluder slot is emptied. */
export function setEclipsesEnabled(on: boolean) { eclipsesEnabled = on; }
let earthRefractionEnabled = true;
/** Dev switch (美 7-b before/after captures): false = Danjon shadow without refracted light. */
export function setEarthRefractionEnabled(on: boolean) { earthRefractionEnabled = on; }
export function eclipsesAreEnabled() { return eclipsesEnabled; }

/**
 * `overrideKm` (美 7-c): positions in km about any common origin, e.g. the Galilean shadow
 * ephemeris (galileanShadowSource.ts). It is used for this receiver only when it holds the
 * receiver, the Sun and every listed occluder, so one receiver never mixes two sources.
 */
export function updateEclipseUniforms(
  u: EclipseUniforms, bodyId: string, posAu: ArrayLike<number>, indexOf: (id: string) => number,
  overrideKm?: Readonly<Record<string, ArrayLike<number>>> | null,
) {
  const i = indexOf(bodyId), si = indexOf("sun");
  if (i < 0 || si < 0) return;
  const occ = ECLIPSE_OCCLUDERS[bodyId] ?? [];
  const ov = overrideKm && overrideKm[bodyId] && overrideKm.sun && occ.every((id) => overrideKm[id]) ? overrideKm : null;
  const rel = (j: number, out: { x: number; y: number; z: number }, id: string) => {
    if (ov) {
      const a = ov[id]!, o = ov[bodyId]!;
      out.x = a[0] - o[0]; out.y = a[1] - o[1]; out.z = a[2] - o[2];
      return;
    }
    out.x = (posAu[3 * j] - posAu[3 * i]) * AU_KM;
    out.y = (posAu[3 * j + 1] - posAu[3 * i + 1]) * AU_KM;
    out.z = (posAu[3 * j + 2] - posAu[3 * i + 2]) * AU_KM;
  };
  rel(si, u.uEclSun.value, "sun");
  const ring = u.uEclRing.value;
  ring.w = eclipsesEnabled && Math.hypot(ring.x, ring.y, ring.z) > 0.5 ? 1 : 0;
  u.uEclAtmSlot.value = 0;
  for (let k = 0; k < ECLIPSE_MAX_OCCLUDERS; k++) {
    const v = u.uEclOcc.value[k];
    const id = occ[k];
    const j = id ? indexOf(id) : -1;
    if (j < 0 || !eclipsesEnabled) { v.set(0, 0, 0, 0); continue; }
    rel(j, v, id!);
    // Earth seen from the Moon: Danjon-enlarged shadow plus refracted light (美 7-b)
    if (id === "earth" && bodyId === "moon") {
      v.w = EARTH_SHADOW_RADIUS_KM;
      u.uEclAtmSlot.value = k + 1;
      if (earthRefractionEnabled) earthRefractionTable(Math.hypot(v.x, v.y, v.z), u.uEclAtm.value);
      else u.uEclAtm.value.fill(0);
    }
    else v.w = BODY_RADIUS_KM[id] ?? 0;
  }
}
