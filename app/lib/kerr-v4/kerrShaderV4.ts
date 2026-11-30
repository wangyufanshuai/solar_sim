/**
 * WebGL2 (GLSL ES 3.00) per-pixel Kerr ray tracer.
 *
 * Same equations as kerrMetricKS.ts / kerrReferenceTracer.ts, in float32:
 * Hamiltonian null geodesics in Cartesian Kerr–Schild coordinates, classic RK4
 * with step h = uStepScale · max(r − r₊, 0.02), refined ×0.3 near the horizon, equatorial crossings refined
 * by two secant RK4 sub-steps, Novikov–Thorne disk with Page–Thorne flux and
 * exact blackbody colour at the observed temperature T_obs = g · T_em.
 *
 * uMode = 0  beauty image (tone-mapped sRGB)
 * uMode = 1  diagnostics for validation: (status, r_emit, g, order) — physical only;
 *            with uThin = 1: (status, I_thin, 0, crossings)
 * uMode = 2  linear HDR radiance (exposure applied, no tone map) for bloom pipelines
 *            status 1 = disk, 2 = captured, 3 = escaped, 4 = step budget exhausted
 */
import { blackbodyLinearSRGB, COLOR_T_MAX, COLOR_T_MIN, COLOR_TABLE_SIZE, FLUX_TABLE_SIZE, pageThorneFluxTable, type FluxTable } from "./kerrDiskModel";
import { buildCameraFrame, type KerrCameraFrame, type KerrCameraInput } from "./kerrCameraV4";
import { circularOrbit, iscoRadius, outerHorizon } from "./kerrMetricKS";
import { SHARED_CAPTURE_MARGIN, sharedEscapeRadius } from "./kerrReferenceTracer";

export const KERR_V4_VERSION = "kerr-v4-ks-hamiltonian-rk4" as const;

export const kerrVertexShaderV4 = /* glsl */ `#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`;

export const kerrFragmentShaderV4 = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

uniform vec2  uResolution;
uniform float uSpin;
uniform float uRh;
uniform float uCapture;
uniform float uRIn;
uniform float uROut;
uniform float uEscapeR;
uniform float uStepScale;
uniform int   uMaxSteps;
uniform vec3  uCamPos;
uniform vec4  uU;
uniform int   uSkyToInfinity; // 1: sky Doppler referred to infinity (infalling / geodesic observer), 0: to a static observer
uniform vec4  uEF;
uniform vec4  uER;
uniform vec4  uEU;
uniform mat4  uG;
uniform float uTanHalfFov;
uniform float uAspect;
uniform vec4  uFlux4[${FLUX_TABLE_SIZE / 4}];
uniform vec3  uBB[${COLOR_TABLE_SIZE}];
uniform vec4  uBBLogY4[${COLOR_TABLE_SIZE / 4}];
uniform float uDiskTMax;
uniform float uExposure;
uniform float uStarBrightness;
uniform float uTime;
uniform float uDiskDetail;
uniform float uLumGamma;
uniform int   uMode;
uniform vec2  uJitter;   // sub-pixel sample offset in pixels for temporal supersampling; 0 in validation
uniform int   uSkySource;             // 0 procedural stars; 1 catalogue stars + Milky Way texture (kerrSkyV4.ts)
uniform highp sampler2D uStarCells;   // 6N x 2N RGBA32F, two slots per cell: (cell x, cell y, flux re mag 0, T_eff)
uniform int   uStarCellsN;
uniform sampler2D uMilkyWay;          // equirect ICRS, value = sqrt(L / L_ref), row 0 = dec +90
uniform float uMilkyWayGain;          // display radiance at L = L_ref
uniform float uStarFlux;              // display radiance scale of a magnitude-0 star
uniform mat3  uIcrsFromKS;
// optically thin 230 GHz model (kerrThinDisk.ts): 0 = opaque thermal disk, 1 = transparent layer
uniform int   uThin;
uniform float uThinP;    // emissivity J ∝ r^-p
uniform float uIscoE;    // ISCO energy and angular momentum, kept by the plunging gas inside the ISCO
uniform float uIscoL;

out vec4 outColor;

float ksRadius(vec3 p) {
  float a2 = uSpin * uSpin;
  float b = dot(p, p) - a2;
  float r2 = 0.5 * (b + sqrt(b * b + 4.0 * a2 * p.z * p.z));
  return sqrt(max(r2, 1e-12));
}

// Hamilton's equations; mirrors photonRhs() in kerrMetricKS.ts
void rhs(float kt, vec3 x, vec3 k, out vec3 dx, out vec3 dk) {
  float a = uSpin, a2 = a * a;
  float r = ksRadius(x);
  float r2 = r * r;
  float R2 = dot(x, x);
  float den = r * (2.0 * r2 - R2 + a2);
  vec3 dr = vec3(x.x * r2, x.y * r2, x.z * r2 + a2 * x.z) / den;
  float q = r2 * r2 + a2 * x.z * x.z;
  float f = 2.0 * r2 * r / q;
  vec3 dq = 4.0 * r2 * r * dr + vec3(0.0, 0.0, 2.0 * a2 * x.z);
  vec3 df = (6.0 * r2 * dr * q - 2.0 * r2 * r * dq) / (q * q);
  float s = r2 + a2;
  float nxv = r * x.x + a * x.y;
  float nyv = r * x.y - a * x.x;
  vec3 l = vec3(nxv / s, nyv / s, x.z / r);
  vec3 ds = 2.0 * r * dr;
  // dl_j/dx_i for j = x, y, z (vectors indexed by i)
  vec3 dlx = ((dr * x.x + vec3(r, a, 0.0)) * s - nxv * ds) / (s * s);
  vec3 dly = ((dr * x.y + vec3(-a, r, 0.0)) * s - nyv * ds) / (s * s);
  vec3 dlz = vec3(0.0, 0.0, 1.0 / r) - x.z * dr / r2;
  float L = -kt + dot(l, k);
  dx = k - f * L * l;
  vec3 dL = dlx * k.x + dly * k.y + dlz * k.z;
  dk = 0.5 * df * L * L + f * L * dL;
}

void rk4(float kt, vec3 x, vec3 k, float h, out vec3 xo, out vec3 ko) {
  vec3 dx1, dk1, dx2, dk2, dx3, dk3, dx4, dk4;
  rhs(kt, x, k, dx1, dk1);
  rhs(kt, x + 0.5 * h * dx1, k + 0.5 * h * dk1, dx2, dk2);
  rhs(kt, x + 0.5 * h * dx2, k + 0.5 * h * dk2, dx3, dk3);
  rhs(kt, x + h * dx3, k + h * dk3, dx4, dk4);
  xo = x + h / 6.0 * (dx1 + 2.0 * dx2 + 2.0 * dx3 + dx4);
  ko = k + h / 6.0 * (dk1 + 2.0 * dk2 + 2.0 * dk3 + dk4);
}

float fluxAt(int i) { return uFlux4[i / 4][i - 4 * (i / 4)]; }
float logYAt(int i) { return uBBLogY4[i / 4][i - 4 * (i / 4)]; }

float sampleFlux(float r) {
  if (r < uRIn || r > uROut) return 0.0;
  float t = (log(r) - log(uRIn)) / (log(uROut) - log(uRIn)) * float(${FLUX_TABLE_SIZE - 1});
  int i0 = clamp(int(floor(t)), 0, ${FLUX_TABLE_SIZE - 2});
  float w = t - float(i0);
  return mix(fluxAt(i0), fluxAt(i0 + 1), w);
}

// observed blackbody: linear sRGB chroma (Y=1) and ln Y(T) relative to 6500 K
vec3 blackbody(float T, out float lnY) {
  float t = (log(T) - log(${COLOR_T_MIN.toFixed(1)})) / (log(${COLOR_T_MAX.toFixed(1)}) - log(${COLOR_T_MIN.toFixed(1)})) * float(${COLOR_TABLE_SIZE - 1});
  t = clamp(t, 0.0, float(${COLOR_TABLE_SIZE - 1}) - 0.001);
  int i0 = int(floor(t));
  float w = t - float(i0);
  lnY = mix(logYAt(i0), logYAt(i0 + 1), w);
  return mix(uBB[i0], uBB[i0 + 1], w);
}

// circular-orbit emitter: returns k·u_em, so g = 1 / (k·u)
float kDotEmitter(float kt, vec3 x, vec3 k) {
  float a = uSpin;
  float r = ksRadius(vec3(x.xy, 0.0));
  float omega = 1.0 / (r * sqrt(r) + a);
  vec4 v = vec4(1.0, -omega * x.y, omega * x.x, 0.0);
  // g_{μν} = η + f l l at z = 0
  float a2 = a * a;
  float f = 2.0 / r;
  float s = r * r + a2;
  vec4 l = vec4(1.0, (r * x.x + a * x.y) / s, (r * x.y - a * x.x) / s, 0.0);
  float vl = dot(l, v);
  float vv = -v.x * v.x + dot(v.yzw, v.yzw) + f * vl * vl;
  float ut = inversesqrt(-vv);
  return ut * (kt * v.x + dot(k, v.yzw));
}

// metric inner product at the equatorial point (x, y, 0): g = η + f l l with f = 2/r there
float gEq(vec4 l, float f, vec4 p, vec4 q) {
  return -p.x * q.x + dot(p.yzw, q.yzw) + f * dot(l, p) * dot(l, q);
}

// thin-disk emitter: Keplerian outside the ISCO, Cunningham plunge inside; returns k·u.
// Mirrors thinDiskVelocity()/plungeVelocity() in kerrThinDisk.ts: u = T e_t + A e_ρ + B e_φ,
// u_t = −E and u·∂_φ = L fix T and B linearly in A, u·u = −1 is quadratic in A, and the
// root with dr/dτ < 0 is taken.
float kDotThinEmitter(float kt, vec3 x, vec3 k, float r) {
  if (r >= uRIn) return kDotEmitter(kt, x, k);
  float a = uSpin;
  float f = 2.0 / r;
  float s = r * r + a * a;
  vec4 l = vec4(1.0, (r * x.x + a * x.y) / s, (r * x.y - a * x.x) / s, 0.0);
  float rho = length(x.xy);
  vec4 et = vec4(1.0, 0.0, 0.0, 0.0), er = vec4(0.0, x.x / rho, x.y / rho, 0.0), ep = vec4(0.0, -x.y / rho, x.x / rho, 0.0);
  float m11 = gEq(l, f, et, et), m12 = gEq(l, f, et, ep), m22 = gEq(l, f, ep, ep);
  float det = m11 * m22 - m12 * m12;
  float gtr = gEq(l, f, et, er), gpr = gEq(l, f, ep, er);
  // (T, B) = (T0 + T1 A, B0 + B1 A)
  float T0 = (-uIscoE * m22 - m12 * uIscoL / rho) / det, T1 = (-gtr * m22 + m12 * gpr) / det;
  float B0 = (m11 * uIscoL / rho + m12 * uIscoE) / det, B1 = (-m11 * gpr + m12 * gtr) / det;
  vec4 v0 = T0 * et + B0 * ep, v1 = T1 * et + er + B1 * ep;
  float c2 = gEq(l, f, v1, v1), c1 = 2.0 * gEq(l, f, v0, v1), c0 = gEq(l, f, v0, v0) + 1.0;
  float sq = sqrt(max(c1 * c1 - 4.0 * c2 * c0, 0.0));
  vec4 ua = v0 + v1 * ((-c1 + sq) / (2.0 * c2)), ub = v0 + v1 * ((-c1 - sq) / (2.0 * c2));
  // dr/dτ ∝ (x, y)·(u^x, u^y) in the plane (∂_i r ∝ x_i at z = 0)
  vec4 u = dot(x.xy, ua.yz) <= dot(x.xy, ub.yz) ? ua : ub;
  return kt * u.x + dot(k, u.yzw);
}

// 230 GHz display map for the thin model: matplotlib "afmhot" ramp of the scaled intensity
// (a false-colour map, not a visible-light colour)
vec3 afmhot(float v) {
  v = clamp(v, 0.0, 1.0);
  return clamp(vec3(2.0 * v, 2.0 * v - 0.5, 2.0 * v - 1.0), 0.0, 1.0);
}

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(i), n100 = hash13(i + vec3(1, 0, 0)), n010 = hash13(i + vec3(0, 1, 0)), n110 = hash13(i + vec3(1, 1, 0));
  float n001 = hash13(i + vec3(0, 0, 1)), n101 = hash13(i + vec3(1, 0, 1)), n011 = hash13(i + vec3(0, 1, 1)), n111 = hash13(i + vec3(1, 1, 1));
  return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y), mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
}

// Presentation-only emissivity pattern (procedural noise, not a turbulence or MHD
// simulation) at disk radius r, azimuth phi, after the flow has sheared it for a
// time t. Built in (ln r, angle) space:
//  - the angle is phi − Ω(r)·t plus 2.2·ln r, so features are trailing spirals;
//  - filaments: 5 octaves of ridged value noise, ~7× finer radially than
//    azimuthally, with the radius warped by a low-frequency noise so they meander;
//  - clumps: one low-frequency noise for broad bright and dim patches;
//  - lanes: 1D noise in ln r for irregular darker annuli.
// Returns a multiplier with mean ≈ 1.
float diskPattern(float r, float phi, float t, float seed) {
  float omega = 1.0 / (r * sqrt(r) + uSpin);
  float lr = log(r);
  float v = phi - omega * t + 2.2 * lr + seed;
  vec2 c = vec2(cos(v), sin(v));
  float warp = vnoise(vec3(c * 1.3, lr * 2.0 + 7.3 + seed));
  float clump = vnoise(vec3(c * 2.1 + 3.7, lr * 3.5 + seed));
  float l = lr + 0.12 * (warp - 0.5);
  float fil = 0.0, amp = 0.5, fr = 1.0;
  for (int o = 0; o < 5; o++) {
    float n = vnoise(vec3(c * 1.6 * fr, l * 11.0 * fr + float(o) * 3.1 + seed));
    fil += amp * (1.0 - abs(2.0 * n - 1.0));
    amp *= 0.55;
    fr *= 2.07;
  }
  fil /= 1.055;
  float lanes = 0.6 + 0.4 * smoothstep(0.25, 0.6, vnoise(vec3(l * 6.0, 1.7, 4.2 + seed)));
  return (0.22 + 2.6 * fil * fil) * (0.65 + 0.7 * clump) * lanes;
}

// Presentation-only disk structure; multiplies the physical emissivity and is never
// used in uMode 1. With uTime = 0 it is one static pattern. When the disk is
// animated, differential rotation would wind any fixed pattern into ever finer
// rings, so two copies are sheared for at most DISK_RESEED_M each, half a period
// apart, and cross-faded with triangular weights (each copy is re-seeded while its
// weight is zero). This is a display loop, not an evolution of the flow.
const float DISK_RESEED_M = 60.0;
float diskStructure(float r, float phi) {
  float s;
  if (uTime == 0.0) {
    s = diskPattern(r, phi, 0.0, 0.0);
  } else {
    float p1 = uTime / DISK_RESEED_M, p2 = p1 + 0.5;
    float t1 = fract(p1), t2 = fract(p2);
    float w1 = 1.0 - abs(2.0 * t1 - 1.0);
    float a = diskPattern(r, phi, (t1 - 0.5) * DISK_RESEED_M, floor(p1) * 2.39);
    float b = diskPattern(r, phi, (t2 - 0.5) * DISK_RESEED_M, floor(p2) * 2.39 + 1.1);
    // the mean of two uncorrelated patterns has less contrast; restore it about 1
    s = max(1.0 + (mix(b, a, w1) - 1.0) / sqrt(w1 * w1 + (1.0 - w1) * (1.0 - w1)), 0.05);
  }
  return mix(1.0, s, uDiskDetail);
}

// unit sky direction of cube-face grid coordinates (inverse of the face/uv split in sky())
vec3 faceDir(float face, vec2 uv) {
  if (face < 0.5) return normalize(vec3(1.0, uv));
  if (face < 1.5) return normalize(vec3(-1.0, uv));
  if (face < 2.5) return normalize(vec3(uv.x, 1.0, uv.y));
  if (face < 3.5) return normalize(vec3(uv.x, -1.0, uv.y));
  if (face < 4.5) return normalize(vec3(uv, 1.0));
  return normalize(vec3(uv, -1.0));
}

// Sky Doppler (S7). skyD = ν_camera / ν_ref is 1 for the static camera; for a moving
// camera it is computed per ray in main() (ν_ref: a static observer at the camera for the
// circular-orbit observer, infinity for the infalling and general geodesic ones). A blackbody star of
// temperature T is seen as a blackbody of temperature skyD·T (exact: I_ν/ν³ is invariant),
// so its chroma comes from skyD·T and its visible-band intensity scales by Y(skyD·T)/Y(T).
// Its solid angle change from aberration is already in the Jacobian magnification mu.
// The diffuse Milky Way / galactic band is not a blackbody; it is re-coloured as if it were
// a 4500 K blackbody (approximation: one effective temperature for integrated starlight).
const float SKY_DIFFUSE_T = 4500.0;
vec3 starDoppler(float T, float skyD, out vec3 chroma) {
  float lnY0, lnY1;
  chroma = blackbody(T * skyD, lnY1);
  if (skyD == 1.0) return chroma;
  blackbody(T, lnY0);
  return chroma * exp(lnY1 - lnY0);
}
vec3 diffuseDoppler(float skyD) {
  if (skyD == 1.0) return vec3(1.0);
  float lnY0, lnY1;
  vec3 c0 = blackbody(SKY_DIFFUSE_T, lnY0);
  vec3 c1 = blackbody(SKY_DIFFUSE_T * skyD, lnY1);
  return c1 / max(c0, vec3(1e-6)) * exp(lnY1 - lnY0);
}

// Procedural catalogue-free starfield (not a star catalogue), sampled by the lensed
// escape direction d, so the Einstein ring and multiple images come for free.
// Stars are point sources: each one is placed on cube-face grids (3×3 neighbour
// search), its sky offset from d is mapped back to pixel units through the local
// lensing Jacobian (ex, ey = sky displacement per pixel step), and it is drawn as
// a fixed screen-space Gaussian PSF of sigma 0.6 px. Its brightness is multiplied by
// the point-source magnification mu = (unlensed pixel solid angle) / (lensed pixel
// solid angle), capped at 40 for display. Stars therefore stay round and brighten
// near the critical curve instead of smearing into arcs.
// Fluxes are drawn from a power law N(>S) ∝ S^-1.25 (an approximation to bright-star
// number counts) over a 300:1 range, so a few stars are bright and most are faint.
// Colours are blackbody chromaticities for temperatures uniform in ln T between
// 3300 K and 12000 K (an illustrative spread, not a stellar population model).
vec3 sky(vec3 d, vec3 ex, vec3 ey, float pixAngle, float skyD) {
  vec3 ad = abs(d);
  float face;
  vec2 uv;
  if (ad.x >= ad.y && ad.x >= ad.z) { face = d.x > 0.0 ? 0.0 : 1.0; uv = d.yz / ad.x; }
  else if (ad.y >= ad.z) { face = d.y > 0.0 ? 2.0 : 3.0; uv = d.xz / ad.y; }
  else { face = d.z > 0.0 ? 4.0 : 5.0; uv = d.xy / ad.z; }
  float a11 = dot(ex, ex), a12 = dot(ex, ey), a22 = dot(ey, ey);
  float det = max(a11 * a22 - a12 * a12, 1e-24);
  float mu = min(pixAngle * pixAngle / sqrt(det), 40.0);
  vec3 col = vec3(0.0);
  for (int layer = 0; layer < 3; layer++) {
    float N = 110.0 + 80.0 * float(layer);
    vec2 g = (uv * 0.5 + 0.5) * N;
    vec2 base = floor(g);
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        vec2 cell = base + vec2(float(dx), float(dy));
        vec3 key = vec3(cell, face * 13.0 + float(layer) * 101.0);
        float hsh = hash13(key);
        if (hsh < 0.9) continue;
        vec2 pos = cell + 0.15 + 0.7 * vec2(hash13(key + 1.7), hash13(key + 5.3));
        vec3 o = faceDir(face, pos / N * 2.0 - 1.0) - d;
        // least-squares pixel offset q with o ≈ q.x ex + q.y ey
        vec2 b = vec2(dot(o, ex), dot(o, ey));
        vec2 q = vec2(a22 * b.x - a12 * b.y, a11 * b.y - a12 * b.x) / det;
        float psf = exp(-dot(q, q) * 1.39);
        if (psf < 1e-4) continue;
        float flux = min(pow(max(1.0 - (hsh - 0.9) / 0.1, 1e-4), -0.8), 300.0);
        vec3 sc;
        vec3 sd = starDoppler(exp(mix(8.1017, 9.3927, hash13(key + 9.1))), skyD, sc);
        col += sd * flux * mu * psf * 0.03;
      }
    }
  }
  // faint galactic band around a tilted great circle; smooth value-noise clouds and
  // dust lanes (presentation only, not a Milky Way model)
  vec3 n = normalize(vec3(0.25, 0.9, 0.35));
  float lat = dot(d, n);
  float cloud = 0.55 * vnoise(d * 9.0) + 0.3 * vnoise(d * 23.0 + 4.1) + 0.15 * vnoise(d * 61.0 + 9.7);
  float band = exp(-pow(lat / (0.13 + 0.06 * cloud), 2.0));
  float dust = smoothstep(0.35, 0.75, vnoise(d * 15.0 + 2.3)) * exp(-pow(lat / 0.05, 2.0));
  col += vec3(0.62, 0.55, 0.47) * diffuseDoppler(skyD) * band * (0.006 + 0.03 * cloud * cloud) * (1.0 - 0.7 * dust);
  return col * uStarBrightness;
}

// Catalogue sky (uSkySource 1). Same point-source method as sky(): each star of the
// cube-face cell texture is mapped to pixel units through the lensing Jacobian and drawn
// as a sigma 0.6 px Gaussian times the point-source magnification mu (capped at 40).
// Star colour is the blackbody chromaticity at its T_eff. The diffuse Milky Way is the
// NASA SVS map sampled with the lensed footprint (textureGrad), so it is lensed as an
// extended source. d, ex, ey are in KS axes; uIcrsFromKS rotates them to ICRS.
vec3 catalogueSky(vec3 dKs, vec3 exKs, vec3 eyKs, float pixAngle, float skyD) {
  vec3 d = uIcrsFromKS * dKs, ex = uIcrsFromKS * exKs, ey = uIcrsFromKS * eyKs;
  vec3 ad = abs(d);
  float face;
  vec2 uv;
  if (ad.x >= ad.y && ad.x >= ad.z) { face = d.x > 0.0 ? 0.0 : 1.0; uv = d.yz / ad.x; }
  else if (ad.y >= ad.z) { face = d.y > 0.0 ? 2.0 : 3.0; uv = d.xz / ad.y; }
  else { face = d.z > 0.0 ? 4.0 : 5.0; uv = d.xy / ad.z; }
  float a11 = dot(ex, ex), a12 = dot(ex, ey), a22 = dot(ey, ey);
  float det = max(a11 * a22 - a12 * a12, 1e-24);
  float mu = min(pixAngle * pixAngle / sqrt(det), 40.0);
  float N = float(uStarCellsN);
  vec2 base = floor((uv * 0.5 + 0.5) * N);
  vec3 col = vec3(0.0);
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 cell = base + vec2(float(dx), float(dy));
      if (cell.x < 0.0 || cell.y < 0.0 || cell.x >= N || cell.y >= N) continue;
      for (int slot = 0; slot < 2; slot++) {
        vec4 st = texelFetch(uStarCells, ivec2(int(face) * uStarCellsN + int(cell.x), slot * uStarCellsN + int(cell.y)), 0);
        if (st.z <= 0.0) break;
        vec3 o = faceDir(face, (cell + st.xy) / N * 2.0 - 1.0) - d;
        vec2 b = vec2(dot(o, ex), dot(o, ey));
        vec2 q = vec2(a22 * b.x - a12 * b.y, a11 * b.y - a12 * b.x) / det;
        float psf = exp(-dot(q, q) * 1.39);
        if (psf < 1e-4) continue;
        vec3 sc;
        col += starDoppler(st.w, skyD, sc) * st.z * uStarFlux * mu * psf;
      }
    }
  }
  // Milky Way: equirect with u = 0.5 - ra/(2 pi), v (texture, row 0 at the top) = 1 - dec_colatitude/pi
  const float TAU = 6.28318531;
  vec2 mw = vec2(0.5 - atan(d.y, d.x) / TAU, 1.0 - acos(clamp(d.z, -1.0, 1.0)) / 3.14159265);
  vec3 dx1 = normalize(d + ex), dy1 = normalize(d + ey);
  vec2 gx = vec2(0.5 - atan(dx1.y, dx1.x) / TAU, 1.0 - acos(clamp(dx1.z, -1.0, 1.0)) / 3.14159265) - mw;
  vec2 gy = vec2(0.5 - atan(dy1.y, dy1.x) / TAU, 1.0 - acos(clamp(dy1.z, -1.0, 1.0)) / 3.14159265) - mw;
  gx.x -= floor(gx.x + 0.5);
  gy.x -= floor(gy.x + 0.5);
  vec3 e = textureGrad(uMilkyWay, mw, gx, gy).rgb;
  col += e * e * uMilkyWayGain * diffuseDoppler(skyD);
  return col * uStarBrightness;
}

vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec3 toSRGB(vec3 c) {
  return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  vec2 ndc = ((gl_FragCoord.xy + uJitter) / uResolution) * 2.0 - 1.0;
  float sx = ndc.x * uTanHalfFov * uAspect;
  float sy = ndc.y * uTanHalfFov;
  vec4 kUp = -uU + (uEF + sx * uER + sy * uEU) * inversesqrt(1.0 + sx * sx + sy * sy);
  vec4 kLow = uG * kUp;
  float kt = kLow.x;
  vec3 x = uCamPos;
  vec3 k = kLow.yzw;

  float status = 4.0;
  float rEmit = 0.0;
  float gEmit = 0.0;
  float order = 0.0;
  float phiEmit = 0.0;
  vec3 escapeDir = vec3(0.0);
  float iThin = 0.0;

  for (int i = 0; i < 4000; i++) {
    if (i >= uMaxSteps) break;
    float r = ksRadius(x);
    // finer steps inside ~2M of the horizon, where near-extremal photon orbits live
    float h = uStepScale * max(r - uRh, 0.02) * mix(0.3, 1.0, smoothstep(uRh, uRh + 2.0, r));
    vec3 xn, kn;
    rk4(kt, x, k, h, xn, kn);
    if (x.z * xn.z < 0.0 && max(abs(x.z), abs(xn.z)) > 1e-6) {
      // secant refinement of the equatorial crossing from the last accepted state
      float lo = 0.0, hi = h, zlo = x.z, zhi = xn.z;
      vec3 xc = xn, kc = kn;
      for (int it = 0; it < 3; it++) {
        float t = lo + (hi - lo) * zlo / (zlo - zhi);
        rk4(kt, x, k, t, xc, kc);
        if (xc.z * zlo > 0.0) { lo = t; zlo = xc.z; } else { hi = t; zhi = xc.z; }
      }
      float rc = ksRadius(vec3(xc.xy, 0.0));
      if (uThin == 1) {
        // transparent layer: add g³ J(r) and keep going (I_obs = Σ g³ J over crossings)
        if (rc > uRh && rc <= uROut) {
          float gc = 1.0 / kDotThinEmitter(kt, xc, kc, rc);
          iThin += gc * gc * gc * pow(rc, -uThinP);
        }
      } else if (rc >= uRIn && rc <= uROut) {
        status = 1.0;
        rEmit = rc;
        gEmit = 1.0 / kDotEmitter(kt, xc, kc);
        phiEmit = atan(xc.y, xc.x);
        break;
      }
      order += 1.0;
    }
    x = xn;
    k = kn;
    float rn = ksRadius(x);
    if (rn < uCapture) { status = 2.0; break; }
    vec3 dx, dk;
    rhs(kt, x, k, dx, dk);
    if (rn > uEscapeR && dot(x, dx) > 0.0) { status = 3.0; escapeDir = normalize(dx); break; }
  }

  if (uMode == 1) {
    outColor = uThin == 1 ? vec4(status, iThin, 0.0, order) : vec4(status, rEmit, gEmit, order);
    return;
  }
  if (uThin == 1) {
    // no stars at 230 GHz; uExposure maps the intensity onto the colour ramp. afmhot is a
    // display-referred colour map: written as is in mode 0, decoded to linear for the HDR path
    vec3 c = afmhot(iThin * uExposure);
    vec3 lin = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
    outColor = uMode == 2 ? vec4(lin, 1.0) : vec4(c, 1.0);
    return;
  }

  // Lensing Jacobian of the escape direction per pixel (2×2 quad differences, after
  // the loop so control flow has reconverged). Where a neighbour in the quad did not
  // escape the difference is meaningless; fall back to the unlensed footprint.
  float pixAngle = 2.0 * uTanHalfFov / uResolution.y;
  vec3 ex = dFdx(escapeDir), ey = dFdy(escapeDir);
  ex -= escapeDir * dot(escapeDir, ex);
  ey -= escapeDir * dot(escapeDir, ey);
  if (!(length(ex) < 60.0 * pixAngle && length(ey) < 60.0 * pixAngle) || length(cross(ex, ey)) < 1e-4 * pixAngle * pixAngle) {
    vec3 t1 = normalize(cross(escapeDir, abs(escapeDir.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
    ex = t1 * pixAngle;
    ey = cross(escapeDir, t1) * pixAngle;
  }

  vec3 col = vec3(0.0);
  if (status == 1.0) {
    float F = sampleFlux(rEmit) * diskStructure(rEmit, phiEmit);
    // presentation taper so the disk does not end in a hard edge at rOut
    F *= mix(1.0, smoothstep(uROut, 0.6 * uROut, rEmit), uDiskDetail);
    float Tobs = gEmit * uDiskTMax * pow(max(F, 0.0), 0.25);
    if (Tobs > 0.0) {
      float lnY;
      vec3 chroma = blackbody(Tobs, lnY);
      // uLumGamma = 1 is the physical visible-band luminance; < 1 compresses the
      // Doppler/temperature dynamic range for display (colour is unchanged).
      col = chroma * exp(lnY * uLumGamma);
    }
  } else if (status == 3.0) {
    // skyD = skyRef/k_t (skyDoppler() in kerrCameraV4.ts): skyRef = √(−g_tt) for the static and
    // circular observers (exactly 1 for the static camera, whose u has no spatial part, so static
    // images are unchanged bit for bit), skyRef = 1 (frequency relative to infinity) for the
    // infalling and general geodesic observers, which may be inside the ergosphere where g_tt > 0
    float skyD = dot(uU.yzw, uU.yzw) > 0.0 ? (uSkyToInfinity == 1 ? 1.0 : sqrt(max(-uG[0][0], 0.0))) / kt : 1.0;
    col = uSkySource == 1 ? catalogueSky(escapeDir, ex, ey, pixAngle, skyD) : sky(escapeDir, ex, ey, pixAngle, skyD);
  }
  col *= uExposure;
  if (uMode == 2) { outColor = vec4(col, 1.0); return; } // linear HDR for an external bloom/tone-map pass
  outColor = vec4(toSRGB(acesFilm(col)), 1.0);
}
`;

// --- uniform packing shared by the demo page and the R3F component ----------

export type KerrRenderSettingsV4 = {
  /** outer disk radius in M */
  rOut: number;
  /** peak local disk temperature in kelvin (presentation scale; changes colour, not geometry) */
  diskTMax: number;
  exposure: number;
  /** step = stepScale · (r − r₊); 0.04 interactive, 0.015 still */
  stepScale: number;
  maxSteps: number;
  starBrightness: number;
  /** 0 = physical Page–Thorne emissivity only; 1 = full presentation turbulence + outer taper */
  diskDetail: number;
  /** exponent on the blackbody visible luminance: 1 = physical, < 1 = compressed for display */
  luminanceGamma: number;
  /** "thin230": optically thin equatorial layer (kerrThinDisk.ts), false-colour 230 GHz intensity */
  emission?: "thermal" | "thin230";
  /** thin model emissivity J ∝ r^-p (default 3) */
  thinProfileP?: number;
};

/** Cinematic preset: physical geometry, redshift and colour; documented presentation transforms on top. */
export const KERR_V4_CINEMATIC: KerrRenderSettingsV4 = {
  rOut: 28,
  diskTMax: 7000,
  exposure: 0.5,
  stepScale: 0.04,
  maxSteps: 1500,
  starBrightness: 1,
  diskDetail: 0.85,
  luminanceGamma: 0.42,
};

/** Science preset: smooth Page–Thorne emissivity and physical visible-band luminance. */
export const KERR_V4_SCIENCE: KerrRenderSettingsV4 = {
  ...KERR_V4_CINEMATIC,
  diskDetail: 0,
  luminanceGamma: 1,
  exposure: 0.9,
};

export const KERR_V4_DEFAULTS = KERR_V4_CINEMATIC;

/** ln of the CIE-Y luminance of a blackbody, relative to 6500 K, sampled like blackbodyColorTable(). */
export function blackbodyLogLuminanceTable(n = COLOR_TABLE_SIZE): Float32Array {
  const Y = (T: number) => {
    let s = 0;
    for (let l = 380; l <= 780; l += 2) {
      const lam = l * 1e-9;
      const ybar = 0.821 * Math.exp(-0.5 * Math.pow((l - 568.8) / (l < 568.8 ? 46.9 : 40.5), 2)) + 0.286 * Math.exp(-0.5 * Math.pow((l - 530.9) / (l < 530.9 ? 16.3 : 31.1), 2));
      s += ybar / (Math.pow(lam, 5) * (Math.exp(1.438776877e-2 / (lam * T)) - 1));
    }
    return s;
  };
  const ref = Math.log(Y(6500));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const T = Math.exp(Math.log(COLOR_T_MIN) + ((Math.log(COLOR_T_MAX) - Math.log(COLOR_T_MIN)) * i) / (n - 1));
    out[i] = Math.log(Y(T)) - ref;
  }
  return out;
}

export type KerrUniformValuesV4 = {
  frame: KerrCameraFrame;
  flux: FluxTable;
  bb: Float32Array;
  bbLogY: Float32Array;
  rh: number;
  capture: number;
  escapeR: number;
  /** ISCO energy / angular momentum for the plunging region of the thin model */
  iscoE: number;
  iscoL: number;
};

const tableCache = new Map<string, { flux: FluxTable }>();
let bbCache: { bb: Float32Array; bbLogY: Float32Array } | null = null;

export function prepareKerrUniformsV4(camera: KerrCameraInput, settings: KerrRenderSettingsV4): KerrUniformValuesV4 {
  const frame = buildCameraFrame(camera);
  const key = `${camera.spin.toFixed(6)}:${settings.rOut}`;
  let t = tableCache.get(key);
  if (!t) {
    t = { flux: pageThorneFluxTable(camera.spin, settings.rOut) };
    tableCache.set(key, t);
  }
  if (!bbCache) {
    const bb = new Float32Array(COLOR_TABLE_SIZE * 3);
    for (let i = 0; i < COLOR_TABLE_SIZE; i++) {
      const T = Math.exp(Math.log(COLOR_T_MIN) + ((Math.log(COLOR_T_MAX) - Math.log(COLOR_T_MIN)) * i) / (COLOR_TABLE_SIZE - 1));
      bb.set(blackbodyLinearSRGB(T), i * 3);
    }
    bbCache = { bb, bbLogY: blackbodyLogLuminanceTable() };
  }
  const rh = outerHorizon(camera.spin);
  const D = Math.hypot(...camera.position);
  const isco = circularOrbit(camera.spin, iscoRadius(camera.spin));
  return {
    frame,
    flux: t.flux,
    bb: bbCache.bb,
    bbLogY: bbCache.bbLogY,
    rh,
    capture: rh + SHARED_CAPTURE_MARGIN,
    escapeR: sharedEscapeRadius(D, settings.rOut),
    iscoE: isco.energy,
    iscoL: isco.angularMomentum,
  };
}

/** Column-major Float32Array for a symmetric 4×4 metric. */
export function metricToMat4(g: number[][]): Float32Array {
  const m = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) m[c * 4 + r] = g[r][c];
  return m;
}
