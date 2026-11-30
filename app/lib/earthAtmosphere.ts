/**
 * Earth atmosphere, single scattering (roadmap 美 5 / A7).
 *
 * Algorithm: ray-marched single scattering through a spherical shell with exponential
 * Rayleigh and Mie density profiles (Nishita et al. 1993). Physical parameters are those of
 * Bruneton's 2017 reference implementation (Rg = 6360 km, Rt = 6420 km, Rayleigh scattering
 * at 680/550/440 nm, H_R = 8 km; Mie scattering 3.996e-3 /km, extinction 4.44e-3 /km,
 * H_M = 1.2 km, g = 0.8).
 *
 * Approximations, stated:
 *  - single scattering only (no multiple-scattering term, so the twilight sky and the night
 *    side of the terminator are too dark);
 *  - no ozone absorption layer;
 *  - three wavelengths stand in for the spectrum (R/G/B = 680/550/440 nm), no spectral
 *    integration against the display primaries;
 *  - Mie phase is Cornette–Shanks;
 *  - the in-scattered light is added on top of the surface; the surface itself is not
 *    attenuated by the view-path transmittance;
 *  - a sample is either fully lit or fully in the planet's shadow (no penumbra).
 *
 * Quadrature: each segment is split at its point of closest approach to the planet centre
 * (where density peaks) and each half is sampled at t = t_c ± L·u², u at midpoints, so the
 * samples crowd where the integrand is largest. The same code runs on the CPU (here) and on
 * the GPU (ATMOSPHERE_GLSL below); `singleScattering` with many samples is the converged
 * reference that the shader's sample counts are tested against.
 *
 * Output is radiance per unit solar irradiance at normal incidence (sr^-1, per channel).
 * Multiplying by the scene's sun irradiance E gives radiance on the same scale as the
 * Lambert surfaces (A·E/π).
 */

import * as THREE from "three";
import { SUN_DISPLAY_IRRADIANCE } from "./sunPhotosphereMaterial";

export interface AtmosphereShellProfile {
  readonly groundRadiusKm: number;
  readonly topRadiusKm: number;
  readonly rayleighScattering: readonly [number, number, number];
  readonly rayleighScaleHeightKm: number;
  readonly mieScattering: number;
  readonly mieExtinction: number;
  readonly mieScaleHeightKm: number;
  readonly mieG: number;
  readonly mieBaseAltitudeKm?: number;
}

export const ATMOSPHERE = {
  groundRadiusKm: 6360,
  topRadiusKm: 6420,
  rayleighScattering: [5.802e-3, 13.558e-3, 33.1e-3] as const, // km^-1 at 680, 550, 440 nm
  rayleighScaleHeightKm: 8,
  mieScattering: 3.996e-3, // km^-1
  mieExtinction: 4.44e-3, // km^-1
  mieScaleHeightKm: 1.2,
  mieG: 0.8,
} as const;

/** Sample counts the shader uses: per half-segment on the view ray, and per half on the sun ray. */
export const ATMOSPHERE_VIEW_SAMPLES = 16;
export const ATMOSPHERE_LIGHT_SAMPLES = 8;

export type V3 = readonly [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const at = (o: V3, d: V3, t: number): V3 => [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];

/** Ray–sphere (centre at origin) intersections, or null. d is unit. */
export function raySphere(o: V3, d: V3, r: number): [number, number] | null {
  // disc = r² − |o − (o·d)d|²: the perpendicular-distance form, which keeps precision when
  // the camera is many radii away (b² − c would cancel catastrophically in float32)
  const b = dot(o, d);
  const q = at(o, d, -b);
  const disc = r * r - dot(q, q);
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  return [-b - s, -b + s];
}

export function rayleighPhase(mu: number): number {
  return (3 / (16 * Math.PI)) * (1 + mu * mu);
}

export function miePhase(mu: number, g: number = ATMOSPHERE.mieG): number {
  const g2 = g * g;
  return ((3 / (8 * Math.PI)) * (1 - g2) * (1 + mu * mu)) / ((2 + g2) * Math.pow(1 + g2 - 2 * g * mu, 1.5));
}

/**
 * Visit quadrature nodes on [t0, t1] along o + d·t, crowded around the point of closest
 * approach t_c (clamped into the segment): t = t_c − (t_c − t0)·u² and t = t_c + (t1 − t_c)·u²
 * with u = (i + ½)/n; weight = |dt/du|·du.
 */
function forEachNode(o: V3, d: V3, t0: number, t1: number, n: number, visit: (t: number, w: number) => void) {
  const tc = Math.min(Math.max(-dot(o, d), t0), t1);
  const halves: [number, number][] = [[tc - t0, -1], [t1 - tc, 1]];
  for (const [len, sign] of halves) {
    if (len <= 0) continue;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      visit(tc + sign * len * u * u, (2 * len * u) / n);
    }
  }
}

/** ∫ρ dt over a step of length dt with ρ log-linear between a and b. */
export function expSegment(a: number, b: number, dt: number): number {
  const r = Math.log(b / a);
  return Math.abs(r) < 1e-4 ? 0.5 * (a + b) * dt : ((b - a) * dt) / r;
}

/** Rayleigh and Mie optical depth (density integrals, km) from p towards d to the top of the atmosphere; null if the ray hits the ground. */
export function opticalDepthToTop(p: V3, d: V3, n: number): [number, number] | null {
  const A = ATMOSPHERE;
  const ground = raySphere(p, d, A.groundRadiusKm);
  if (ground && ground[0] > 0) return null;
  const top = raySphere(p, d, A.topRadiusKm);
  if (!top) return [0, 0];
  let r = 0, m = 0;
  forEachNode(p, d, 0, Math.max(top[1], 0), n, (t, w) => {
    const h = Math.hypot(...at(p, d, t)) - A.groundRadiusKm;
    r += Math.exp(-h / A.rayleighScaleHeightKm) * w;
    m += Math.exp(-h / A.mieScaleHeightKm) * w;
  });
  return [r, m];
}

/**
 * Single-scattered radiance (per unit solar irradiance, sr^-1, RGB) along the view ray o + d·t,
 * o and d in km relative to the planet centre, d and sun unit vectors.
 */
export function singleScattering(o: V3, d: V3, sun: V3, viewSamples = ATMOSPHERE_VIEW_SAMPLES, lightSamples = ATMOSPHERE_LIGHT_SAMPLES): [number, number, number] {
  const A = ATMOSPHERE;
  const top = raySphere(o, d, A.topRadiusKm);
  if (!top || top[1] <= 0) return [0, 0, 0];
  const t0 = Math.max(top[0], 0);
  let t1 = top[1];
  const ground = raySphere(o, d, A.groundRadiusKm);
  if (ground && ground[0] > 0) t1 = Math.min(t1, ground[0]);

  // nodes sorted by t so the view-path optical depth can be accumulated in order
  const nodes: [number, number][] = [];
  forEachNode(o, d, t0, t1, viewSamples, (t, w) => nodes.push([t, w]));
  nodes.sort((a, b) => a[0] - b[0]);

  const sumR = [0, 0, 0];
  const sumM = [0, 0, 0]; // Mie scattering is grey, but its transmittance is coloured by Rayleigh extinction
  let odR = 0, odM = 0, prevT = t0, prevRhoR = 0, prevRhoM = 0;
  for (let k = 0; k < nodes.length; k++) {
    const [t, w] = nodes[k];
    const p = at(o, d, t);
    const h = Math.hypot(...p) - A.groundRadiusKm;
    const rhoR = Math.exp(-h / A.rayleighScaleHeightKm);
    const rhoM = Math.exp(-h / A.mieScaleHeightKm);
    // view-path optical depth from t0 to t: density interpolated exponentially between
    // successive nodes (exact where it falls off exponentially along the ray); the first
    // interval uses the node's own density as a constant
    if (k === 0) { odR = rhoR * (t - t0); odM = rhoM * (t - t0); }
    else { odR += expSegment(prevRhoR, rhoR, t - prevT); odM += expSegment(prevRhoM, rhoM, t - prevT); }
    prevT = t; prevRhoR = rhoR; prevRhoM = rhoM;
    const light = opticalDepthToTop(p, sun, lightSamples);
    if (!light) continue;
    const tauR = odR + light[0], tauM = odM + light[1];
    for (let c = 0; c < 3; c++) {
      const T = Math.exp(-(A.rayleighScattering[c] * tauR + A.mieExtinction * tauM));
      sumR[c] += T * rhoR * w;
      sumM[c] += T * rhoM * w;
    }
  }
  const mu = dot(d, sun);
  const pR = rayleighPhase(mu), pM = miePhase(mu);
  return [0, 1, 2].map((c) => A.rayleighScattering[c] * sumR[c] * pR + A.mieScattering * sumM[c] * pM) as [number, number, number];
}

/** Sphere radius of the shell mesh relative to the planet's scene radius. */
export const ATMOSPHERE_SHELL_SCALE = ATMOSPHERE.topRadiusKm / ATMOSPHERE.groundRadiusKm;

const f = (x: number) => x.toExponential(6);

/**
 * GLSL single scattering, using the same shell geometry and phase functions as the CPU
 * reference. If the aerosol has an elevated base, split the view and light paths at its
 * two crossings so the integrator never interpolates across a density discontinuity.
 */
function atmosphereGlsl(profile: AtmosphereShellProfile) {
  const raisedAerosol = (profile.mieBaseAltitudeKm ?? 0) > 0;
  const isEarth = profile === ATMOSPHERE;
  const opticallyThick = profile.mieExtinction > 1;
  return /* glsl */ `
#define A_LAYERED ${raisedAerosol ? 1 : 0}
#define A_THICK ${opticallyThick ? 1 : 0}
const float A_RG = ${f(profile.groundRadiusKm)};
const float A_RT = ${f(profile.topRadiusKm)};
const vec3 A_BR = vec3(${profile.rayleighScattering.map(f).join(", ")});
const float A_HR = ${f(profile.rayleighScaleHeightKm)};
const float A_BMS = ${f(profile.mieScattering)};
const float A_BME = ${f(profile.mieExtinction)};
const float A_HM = ${f(profile.mieScaleHeightKm)};
const float A_H0 = ${f(profile.mieBaseAltitudeKm ?? 0)};
const float A_G = ${f(profile.mieG)};
const int A_NV = ${isEarth ? ATMOSPHERE_VIEW_SAMPLES : opticallyThick ? 48 : 24};
const int A_NL = ${isEarth ? ATMOSPHERE_LIGHT_SAMPLES : 16};
const float A_PI = 3.141592653589793;

bool aSphere(vec3 o, vec3 d, float r, out vec2 t) {
  float b = dot(o, d);
  vec3 q = o - b * d;
  float disc = r * r - dot(q, q);
  if (disc < 0.0) return false;
  float s = sqrt(disc);
  t = vec2(-b - s, -b + s);
  return true;
}

vec2 aDensity(vec3 p, bool hasAerosol) {
  float h = length(p) - A_RG;
  return vec2(exp(-h / A_HR), hasAerosol ? exp(-max(0.0, h - A_H0) / A_HM) : 0.0);
}

#if A_LAYERED
vec4 aLayerEndpoints(vec3 o, vec3 d, float lo, float hi) {
  vec2 t;
  if (aSphere(o, d, A_RG + A_H0, t)) return vec4(lo, clamp(t, lo, hi), hi);
  return vec4(lo, hi, hi, hi);
}

bool aHasAerosol(vec3 o, vec3 d, float lo, float hi) {
  return length(o + (0.5 * (lo + hi)) * d) >= A_RG + A_H0;
}
#endif

vec2 aColumnSegment(vec3 o, vec3 d, float t0, float t1, bool hasAerosol) {
  vec2 od = vec2(0.0);
  float tc = clamp(-dot(o, d), t0, t1);
  for (int side = 0; side < 2; side++) {
    float len = side == 0 ? tc - t0 : t1 - tc;
    float sign_ = side == 0 ? -1.0 : 1.0;
    if (len <= 0.0) continue;
    for (int i = 0; i < A_NL; i++) {
      float u = (float(i) + 0.5) / float(A_NL);
      float w = 2.0 * len * u / float(A_NL);
      od += aDensity(o + d * (tc + sign_ * len * u * u), hasAerosol) * w;
    }
  }
  return od;
}

// Density integrals from p toward the Sun, with hard occlusion by the spherical ground.
bool aDepthToTop(vec3 p, vec3 d, out vec2 od) {
  od = vec2(0.0);
  vec2 g;
  if (aSphere(p, d, A_RG, g) && g.x > 0.0) return false;
  vec2 t;
  if (!aSphere(p, d, A_RT, t)) return true;
  float end = max(t.y, 0.0);
#if A_LAYERED
  vec4 bounds = aLayerEndpoints(p, d, 0.0, end);
  for (int i = 0; i < 3; i++) {
    float lo = bounds[i];
    float hi = bounds[i + 1];
    if (hi > lo) od += aColumnSegment(p, d, lo, hi, aHasAerosol(p, d, lo, hi));
  }
#else
  od = aColumnSegment(p, d, 0.0, end, true);
#endif
  return true;
}

// Integral of log-linear density between quadrature nodes, with zero columns below the aerosol.
vec2 aExpSegment(vec2 a, vec2 b, float dt) {
  vec2 r = log(max(b, vec2(1e-30))) - log(max(a, vec2(1e-30)));
  vec2 small = step(abs(r), vec2(1e-4));
  vec2 safeR = mix(r, vec2(1.0), small);
  return mix((b - a) * dt / safeR, 0.5 * (a + b) * dt, small);
}

void aScatterSegment(
  vec3 o, vec3 d, vec3 sun, float t0, float t1, bool hasAerosol,
  inout vec2 od, inout vec3 sumR, inout vec3 sumM
) {
  float tc = clamp(-dot(o, d), t0, t1);
  float prevT = t0;
  vec2 prevRho = vec2(0.0);
  bool first = true;
  // Increasing t: walk u backwards on the near half, forwards on the far half.
  for (int k = 0; k < 2 * A_NV; k++) {
    bool firstHalf = k < A_NV;
    int i = firstHalf ? A_NV - 1 - k : k - A_NV;
    float len = firstHalf ? tc - t0 : t1 - tc;
    if (len <= 0.0) continue;
    float u = (float(i) + 0.5) / float(A_NV);
#if A_THICK
    // The opaque Venus cloud has a sharp source region at the outer boundary.
    float fraction = u * u * (3.0 - 2.0 * u);
    float weight = 6.0 * u * (1.0 - u);
#else
    float fraction = u * u;
    float weight = 2.0 * u;
#endif
    float t = tc + (firstHalf ? -1.0 : 1.0) * len * fraction;
    float w = len * weight / float(A_NV);
    vec3 p = o + d * t;
    vec2 rho = aDensity(p, hasAerosol);
#if A_LAYERED
    if (first) prevRho = aDensity(o + d * t0, hasAerosol);
    od += aExpSegment(prevRho, rho, t - prevT);
    first = false;
#else
    if (first) { od += rho * (t - t0); first = false; }
    else od += aExpSegment(prevRho, rho, t - prevT);
#endif
    prevT = t;
    prevRho = rho;
#if A_THICK
    // At optical depth 16 the remaining transmission is below 1.2e-7.
    if (A_BME * od.y > 16.0) return;
#endif
    vec2 odl;
    if (!aDepthToTop(p, sun, odl)) continue;
    vec2 tau = od + odl;
    vec3 T = exp(-(A_BR * tau.x + A_BME * tau.y));
    sumR += T * rho.x * w;
    sumM += T * rho.y * w;
  }
#if A_LAYERED
  od += aExpSegment(prevRho, aDensity(o + d * t1, hasAerosol), t1 - prevT);
#endif
}

// Single-scattered radiance per unit solar irradiance (sr^-1).
vec3 atmosphereSingleScattering(vec3 o, vec3 d, vec3 sun) {
  vec2 top;
  if (!aSphere(o, d, A_RT, top) || top.y <= 0.0) return vec3(0.0);
  float t0 = max(top.x, 0.0);
  float t1 = top.y;
  vec2 g;
  if (aSphere(o, d, A_RG, g) && g.x > 0.0) t1 = min(t1, g.x);
  vec3 sumR = vec3(0.0);
  vec3 sumM = vec3(0.0);
  vec2 od = vec2(0.0);
#if A_LAYERED
  vec4 bounds = aLayerEndpoints(o, d, t0, t1);
  for (int i = 0; i < 3; i++) {
    float lo = bounds[i];
    float hi = bounds[i + 1];
#if A_THICK
    if (A_BME * od.y > 16.0) break;
#endif
    if (hi > lo) aScatterSegment(o, d, sun, lo, hi, aHasAerosol(o, d, lo, hi), od, sumR, sumM);
  }
#else
  aScatterSegment(o, d, sun, t0, t1, true, od, sumR, sumM);
#endif
  float mu = clamp(dot(d, sun), -1.0, 1.0);
  float pR = 3.0 / (16.0 * A_PI) * (1.0 + mu * mu);
  float g2 = A_G * A_G;
  float pM = 3.0 / (8.0 * A_PI) * (1.0 - g2) * (1.0 + mu * mu) / ((2.0 + g2) * pow(1.0 + g2 - 2.0 * A_G * mu, 1.5));
  return A_BR * sumR * pR + A_BMS * sumM * pM;
}
`;
}

export const ATMOSPHERE_GLSL = atmosphereGlsl(ATMOSPHERE);

const vertexShader = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vCenter;
  varying float vScale;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main() {
    vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    vCenter = modelMatrix[3].xyz;
    vScale = length(modelMatrix[0].xyz);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const fragmentShader = (scattering: string) => /* glsl */ `
  uniform vec3 uSun;
  uniform float uE;
  uniform float uRadius;
  varying vec3 vWorld;
  varying vec3 vCenter;
  varying float vScale;
  #include <logdepthbuf_pars_fragment>
  ${scattering}
  void main() {
    float kmPerUnit = A_RG / (uRadius * vScale);
    vec3 d = normalize(vWorld - cameraPosition);
    vec3 o = (cameraPosition - vCenter) * kmPerUnit;
    vec3 L = uE * atmosphereSingleScattering(o, d, normalize(uSun));
    gl_FragColor = vec4(L, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <logdepthbuf_fragment>
  }
`;

/**
 * Place the shell material at the profile's top radius. The supplied radius is the ground
 * radius in local scene units. Output is additive radiance uE × L with the scene's sun irradiance.
 */
export function createAtmosphereShellMaterial(
  radius: number,
  profile: AtmosphereShellProfile,
  sunIrradiance = SUN_DISPLAY_IRRADIANCE,
) {
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader: fragmentShader(profile === ATMOSPHERE ? ATMOSPHERE_GLSL : atmosphereGlsl(profile)),
    uniforms: {
      uSun: { value: new THREE.Vector3(1, 0, 0) },
      uE: { value: sunIrradiance },
      uRadius: { value: radius },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
}

export function createEarthAtmosphereMaterial(radius: number, sunIrradiance = SUN_DISPLAY_IRRADIANCE) {
  return createAtmosphereShellMaterial(radius, ATMOSPHERE, sunIrradiance);
}
