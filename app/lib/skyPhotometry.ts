/**
 * Roadmap A8 (sky): the star sky in the same physical scene units as the planets
 * (1 scene unit = SCENE_LUMINANCE_UNIT cd/m², app/lib/exposure.ts).
 *
 * Backdrop texture. The display tiers store sRGB(1 − e^(−l)) with l = 0.2·mw/P + 0.6·stars
 * (scripts/a9/build-sky-tiers.mts). Decoding l = −ln(1 − s) and multiplying by
 * SKY_CD_PER_DECODED_UNIT gives the Milky Way layer in cd/m². That constant comes from aperture
 * photometry of 162 catalogue stars (1.5 ≤ V < 3.25) on the NASA star layer, which shares the
 * Milky Way layer's unit (scripts/a9/sky-photometry.mts → public/data/sky-photometry.json):
 * zero point ±0.34 mag (robust σ). Known approximations:
 *  - the NASA maps are visualisation products: bright stars are compressed (Sirius 2.2 mag too
 *    faint), and the Milky Way contrast is stretched (poles 24.4–24.6 mag/arcsec², Sagittarius
 *    cloud 17.6; published integrated starlight is roughly 23.5–24 and 20);
 *  - the stars baked into the texture come out 1.6 mag too faint (the composite's star weight);
 *    the brightest stars are drawn on top by BrightStarCatalog with their catalogue flux;
 *  - the texture is filtered before decoding, so minified bright texels lose flux (Jensen).
 *
 * Point stars. A star of visual magnitude V gives illuminance E_v = 2.54e-6 lx · 10^(−0.4 V)
 * (V = 0 zero point, approximate). It is drawn as a normalised Gaussian of σ pixels, so the
 * sum over its pixels of radiance × pixel solid angle equals E_v / SCENE_LUMINANCE_UNIT.
 */
import * as THREE from "three";
import { SCENE_LUMINANCE_UNIT } from "./exposure";
import { SCENE_FROM_LEGACY_SKY, mul, transpose, type Vec3 } from "./skyFrame";

export const V0_ILLUMINANCE_LUX = 2.54e-6;
/** cd/m² per decoded unit l of the display sky tiers (public/data/sky-photometry.json) */
export const SKY_CD_PER_DECODED_UNIT = 0.021953;
/** scene radiance per decoded unit l */
export const SKY_SCENE_PER_DECODED_UNIT = SKY_CD_PER_DECODED_UNIT / SCENE_LUMINANCE_UNIT;

/** a star's illuminance in scene units (scene radiance × sr) */
export function starSceneIlluminance(vMag: number): number {
  return (V0_ILLUMINANCE_LUX * 10 ** (-0.4 * vMag)) / SCENE_LUMINANCE_UNIT;
}

/** solid angle of one pixel at the centre of a perspective projection (sr) */
export function centrePixelSolidAngle(projectionYY: number, heightPx: number): number {
  const s = 2 / (projectionYY * heightPx);
  return s * s;
}

const SKY_ICRS_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_ICRS_FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
uniform float uScale;
#ifdef SKY_MASK_COUNT
uniform vec4 uMask[SKY_MASK_COUNT]; // texture-local unit direction, cos(radius)
#endif
varying vec3 vDir;
const float PI = 3.141592653589793;
#ifdef SKY_MASK_COUNT
// decoded texel l = −ln(1 − s) along texture-local direction q, filtered with the pixel's gradients
vec3 decodedAt(vec3 q, vec2 dx, vec2 dy) {
  vec2 uv = vec2(atan(q.z, -q.x) / (2.0 * PI), 1.0 - acos(clamp(q.y, -1.0, 1.0)) / PI);
  return -log(1.0 - min(textureGrad(uMap, uv, dx, dy).rgb, vec3(254.5 / 255.0)));
}
// background inside mask disc (centre c, cos radius cr): inverse-distance² blend of 8 samples on a
// ring at 1.25 × the radius around c (an interpolation, not the true sky under the star)
vec3 maskFill(vec3 d, vec3 c, float cr, vec2 dx, vec2 dy) {
  vec3 e1 = normalize(cross(c, abs(c.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 e2 = cross(c, e1);
  float rr = 1.25 * acos(cr);
  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  for (int k = 0; k < 8; k++) {
    float a = float(k) * (PI / 4.0);
    vec3 q = normalize(c * cos(rr) + (e1 * cos(a) + e2 * sin(a)) * sin(rr));
    vec3 dq = d - q;
    float w = 1.0 / (dot(dq, dq) + 1e-12);
    acc += w * decodedAt(q, dx, dy);
    wsum += w;
  }
  return acc / wsum;
}
#endif
void main() {
  vec3 d = normalize(vDir);
  float u = atan(d.z, -d.x) / (2.0 * PI);
  float v = 1.0 - acos(clamp(d.y, -1.0, 1.0)) / PI;
  float uw = fract(u);
  vec2 dx = vec2(dFdx(u), dFdx(v));
  vec2 dy = vec2(dFdy(u), dFdy(v));
  vec2 dxw = vec2(dFdx(uw), dx.y);
  vec2 dyw = vec2(dFdy(uw), dy.y);
  if (abs(dxw.x) + abs(dyw.x) < abs(dx.x) + abs(dy.x)) { dx = dxw; dy = dyw; }
  vec3 s = min(textureGrad(uMap, vec2(u, v), dx, dy).rgb, vec3(254.5 / 255.0));
  vec3 l = -log(1.0 - s);
#ifdef SKY_MASK_COUNT
  for (int i = 0; i < SKY_MASK_COUNT; i++) {
    if (dot(d, uMask[i].xyz) > uMask[i].w) { l = maskFill(d, uMask[i].xyz, uMask[i].w, dx, dy); break; }
  }
#endif
  gl_FragColor = vec4(l * uScale, 1.0);
}
`;

/** a disc of the backdrop texture to replace: scene direction (J2000 ecliptic) and angular radius */
export type SkyMask = { sceneDir: Vec3; radiusDeg: number };

/**
 * Backdrop material: per-fragment equirectangular lookup (see IcrsSkySphere.tsx for the frame),
 * then radiance = −ln(1 − s)·SKY_SCENE_PER_DECODED_UNIT with s the sRGB-decoded texel.
 *
 * masks (optional, roadmap S6): discs whose texels are replaced by an inverse-distance² blend of 8
 * samples on a ring at 1.25 × the disc radius, used to take stars that another layer draws at a
 * moved position out of the baked texture. The fill is an interpolation of the surrounding sky
 * (approximation: structure of the Milky Way inside the disc is lost). Without masks the shader is
 * the unmasked one (SKY_MASK_COUNT undefined).
 */
export function createIcrsSkyMaterial(masks: readonly SkyMask[] = []): THREE.ShaderMaterial {
  // the sphere mesh sits in a group with matrix SCENE_FROM_LEGACY_SKY (orthogonal), so a scene
  // direction n is the texture-local direction transpose(M)·n
  const toLocal = transpose(SCENE_FROM_LEGACY_SKY);
  const uMask = masks.map((m) => {
    const l = mul(toLocal, m.sceneDir), n = Math.hypot(...l);
    return new THREE.Vector4(l[0] / n, l[1] / n, l[2] / n, Math.cos((m.radiusDeg * Math.PI) / 180));
  });
  return new THREE.ShaderMaterial({
    vertexShader: SKY_ICRS_VERTEX,
    fragmentShader: SKY_ICRS_FRAGMENT,
    defines: masks.length ? { SKY_MASK_COUNT: masks.length } : {},
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: { uMap: { value: null as THREE.Texture | null }, uScale: { value: SKY_SCENE_PER_DECODED_UNIT }, ...(masks.length ? { uMask: { value: uMask } } : {}) },
  });
}

/** Gaussian point-spread width in pixels (one physical pixel; scaled by the device pixel ratio) */
export const STAR_PSF_SIGMA_PX = 0.7;

const STAR_VERTEX = /* glsl */ `
attribute float aFlux;
attribute vec3 aStarColor;
uniform float uSigma;
varying vec3 vRadiance;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  // a pixel at angle θ off the optical axis subtends Ω_centre·cos³θ
  float cosTheta = max(-mv.z / length(mv.xyz), 1e-3);
  gl_PointSize = ceil(6.0 * uSigma) + 1.0;
  vRadiance = aStarColor * aFlux / (cosTheta * cosTheta * cosTheta);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}
`;

const STAR_FRAGMENT = /* glsl */ `
uniform float uSigma;
uniform float uPixelSolidAngle;
varying vec3 vRadiance;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  vec2 p = (gl_PointCoord - 0.5) * (ceil(6.0 * uSigma) + 1.0);
  float r2 = dot(p, p);
  if (r2 > 9.0 * uSigma * uSigma) discard;
  float psf = exp(-0.5 * r2 / (uSigma * uSigma)) / (2.0 * PI * uSigma * uSigma);
  gl_FragColor = vec4(vRadiance * psf / uPixelSolidAngle, 1.0);
  #include <logdepthbuf_fragment>
}
`;

/**
 * Additive point material for stars with `aFlux` = starSceneIlluminance(V) and `aStarColor` of
 * unit Rec.709 luminance. The pixel solid angle is taken from the camera and render target being
 * drawn (so cube faces of the relativistic camera get their own): the centre-pixel value, divided
 * per star by cos³θ, θ the star's angle from the optical axis (exact for a pinhole projection; the
 * cos³θ variation across one sprite is neglected). The Gaussian is truncated at 3σ (98.9 % of its
 * flux; sampled at pixel centres the sum stays within 3 % of 1, skyPhotometry.test.ts).
 */
export function createStarPointMaterial(sigmaPx: number): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    vertexShader: STAR_VERTEX,
    fragmentShader: STAR_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uSigma: { value: sigmaPx }, uPixelSolidAngle: { value: 1e-6 } },
  });
  return material;
}

const drawSize = new THREE.Vector2();
/** call from the points object's onBeforeRender */
export function updateStarPixelSolidAngle(material: THREE.ShaderMaterial, renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
  const target = renderer.getRenderTarget();
  const height = target ? target.height : renderer.getDrawingBufferSize(drawSize).y;
  material.uniforms.uPixelSolidAngle.value = centrePixelSolidAngle(camera.projectionMatrix.elements[5], Math.max(1, height));
}

/** scale an RGB colour to unit Rec.709 luminance */
export function unitLuminance(r: number, g: number, b: number): [number, number, number] {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return y > 0 ? [r / y, g / y, b / y] : [1, 1, 1];
}
