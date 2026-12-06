/**
 * 美 11: the selected Moon on the home page lit with the LROC Hapke photometry of the Orion close-up
 * (flight/moonHapke.ts, maps built by scripts/flight/build-moon-lro-maps.mts).
 *
 * The patch replaces the Sun's direct diffuse light on the Moon's MeshPhysicalMaterial:
 *   directDiffuse = E · r_Hapke(i, e, g; w, b, c, Bs0, hs at this point) · detail
 * - E = pointLights[0].color, i.e. the Sun light's colour × intensity. The home Sun light has
 *   decay 0 and distance 0, so this is the irradiance on a surface normal to the beam, the quantity
 *   r_Hapke is defined against (radiance = r × E). It is the same E that three's Lambert term uses
 *   (Lambert radiance = E · cos i · albedo / π).
 * - i, e, g from the view-space normal, the direction to pointLights[0] and the direction to the
 *   camera at this fragment.
 * - Hapke parameters: Sato et al. (2014) 1° maps, bilinear between tile centres, edge rows held
 *   beyond ±70° (an approximation, as in the close-up).
 * - detail = LROC colour (linear) / the colour map's 1° mean luminance: sub-degree contrast and tint,
 *   an approximation that assumes the fine albedo ratio does not depend on geometry.
 * - normal: LOLA slopes in the local east-north-up frame (the basis is carried from the vertex
 *   shader in view space and interpolated, an approximation near the poles where "east" turns
 *   quickly); the limb is the smooth sphere. Near the limb a mapped normal that faces away from the
 *   camera is bent toward the view until cos e ≈ 0.05, as in the close-up.
 * - longitude = atan2(−z, x), latitude = asin(y) in the mesh's object frame: three's sphere UV puts
 *   u = 0.5 on +x, so the Hapke tiles line up with the equirectangular LROC map drawn on the same UV.
 * Indirect light (the scene's weak ambient and hemisphere lights) is kept as the 美 9 surfaces keep
 * it, scaled by uHapkeIndirect (1; the brightness check sets 0). Emission is set to 0: the
 * texture-mapped emissive fill Planet.tsx gives selected bodies would light the night side. The eclipse patch runs first and
 * its eclV factor is inserted after this code, so umbra and penumbra still multiply the result.
 */
import { useEffect, useState } from "react";
import * as THREE from "three";
import { HAPKE_GLSL } from "./flight/moonHapke";

const LRO = "/textures/moon-lro/";

export type MoonHapkeAssets = {
  color: THREE.Texture;
  normal: THREE.Texture;
  params: THREE.DataTexture;
  hs: THREE.DataTexture;
  mean: THREE.DataTexture;
};

let assetsPromise: Promise<MoonHapkeAssets> | null = null;

function loadAssets(): Promise<MoonHapkeAssets> {
  if (assetsPromise) return assetsPromise;
  const tex = new THREE.TextureLoader();
  const file = new THREE.FileLoader();
  file.setResponseType("arraybuffer");
  assetsPromise = Promise.all([
    tex.loadAsync(`${LRO}lroc-color-4k.webp`),
    tex.loadAsync(`${LRO}lola-normal-2k.webp`),
    file.loadAsync(`${LRO}moon-hapke-643nm.bin`) as Promise<ArrayBuffer>,
  ]).then(([color, normal, bin]) => {
    color.colorSpace = THREE.SRGBColorSpace;
    normal.colorSpace = THREE.NoColorSpace;
    for (const t of [color, normal]) { t.anisotropy = 4; t.needsUpdate = true; }
    // float32: [w, b, c, Bs0] 360×140, hs 360×140, mean luminance 360×180 (rows south to north)
    const f = new Float32Array(bin), N = 360 * 140;
    const data = (a: Float32Array<ArrayBuffer>, h: number, fmt: THREE.PixelFormat) => {
      const t = new THREE.DataTexture(a, 360, h, fmt, THREE.FloatType);
      t.needsUpdate = true;
      return t;
    };
    return {
      color, normal,
      params: data(f.subarray(0, 4 * N), 140, THREE.RGBAFormat),
      hs: data(f.subarray(4 * N, 5 * N), 140, THREE.RedFormat),
      mean: data(f.subarray(5 * N, 5 * N + 360 * 180), 180, THREE.RedFormat),
    };
  });
  assetsPromise.catch(() => { assetsPromise = null; });
  return assetsPromise;
}

/** The LRO maps once `enabled` has been true (loaded on first use, kept for the page's lifetime). */
export function useMoonHapkeAssets(enabled: boolean): MoonHapkeAssets | null {
  const [assets, setAssets] = useState<MoonHapkeAssets | null>(null);
  useEffect(() => {
    if (!enabled || assets) return;
    let live = true;
    loadAssets().then((a) => { if (live) setAssets(a); }).catch(() => { /* stays on the 美 9 surface */ });
    return () => { live = false; };
  }, [enabled, assets]);
  return assets;
}

/** switches shared by every Hapke Moon material (dev checks turn them off) */
export const moonHapkeSwitches = {
  uHapkeDetail: { value: 1 },
  uHapkeNormalMap: { value: 1 },
  uHapkeIndirect: { value: 1 },
};

type CompilePatch = (shader: THREE.WebGLProgramParametersWithUniforms) => void;

const VERTEX_DECL = /* glsl */ `
varying vec3 vHapkeObj; varying vec2 vHapkeUv;
varying vec3 vHapkeEast; varying vec3 vHapkeNorth; varying vec3 vHapkeUp;`;
const VERTEX_BODY = /* glsl */ `
  vHapkeObj = position; vHapkeUv = uv;
  {
    vec3 up = normalize(position);
    vec3 e = vec3(up.z, 0.0, -up.x);
    vec3 east = length(e) > 1e-6 ? normalize(e) : vec3(1.0, 0.0, 0.0);
    vHapkeUp = normalMatrix * up; vHapkeEast = normalMatrix * east; vHapkeNorth = normalMatrix * cross(up, east);
  }`;

const FRAGMENT_DECL = /* glsl */ `
uniform sampler2D uHapkeColor; uniform sampler2D uHapkeNormal; uniform sampler2D uHapkeParams; uniform sampler2D uHapkeHs; uniform sampler2D uHapkeMean;
uniform float uHapkeDetail; uniform float uHapkeNormalMap; uniform float uHapkeIndirect;
varying vec3 vHapkeObj; varying vec2 vHapkeUv;
varying vec3 vHapkeEast; varying vec3 vHapkeNorth; varying vec3 vHapkeUp;
${HAPKE_GLSL}
// bilinear between texel centres (x wraps, y clamps); xy in texels, centre of texel i at i + 0.5
vec4 hapkeBilinear(sampler2D t, ivec2 size, vec2 xy) {
  vec2 f = xy - 0.5, b = floor(f), a = f - b;
  int x0 = int(b.x), y0 = int(b.y);
  x0 = x0 < 0 ? x0 + size.x : x0;
  int x1 = x0 + 1 >= size.x ? 0 : x0 + 1;
  int ya = clamp(y0, 0, size.y - 1), yb = clamp(y0 + 1, 0, size.y - 1);
  return mix(mix(texelFetch(t, ivec2(x0, ya), 0), texelFetch(t, ivec2(x1, ya), 0), a.x),
             mix(texelFetch(t, ivec2(x0, yb), 0), texelFetch(t, ivec2(x1, yb), 0), a.x), a.y);
}`;

const FRAGMENT_BODY = /* glsl */ `
  #if NUM_POINT_LIGHTS > 0
  {
    vec3 up = normalize(vHapkeObj);
    float latDeg = degrees(asin(clamp(up.y, -1.0, 1.0)));
    float lonDeg = degrees(atan(-up.z, up.x));
    lonDeg = lonDeg < 0.0 ? lonDeg + 360.0 : lonDeg;
    vec3 nV = normalize(vHapkeUp);
    if (uHapkeNormalMap > 0.5) {
      vec3 t = texture2D(uHapkeNormal, vHapkeUv).xyz * 2.0 - 1.0;
      nV = normalize(normalize(vHapkeEast) * t.x + normalize(vHapkeNorth) * t.y + nV * t.z);
    }
    vec3 posV = -vViewPosition;
    vec3 vV = normalize(vViewPosition);
    vec3 sV = normalize(pointLights[0].position - posV);
    float ce = dot(nV, vV);
    if (ce < 0.05) nV = normalize(nV + (0.05 - ce) * vV);
    vec4 hp = hapkeBilinear(uHapkeParams, ivec2(360, 140), vec2(lonDeg, latDeg + 70.0));
    float hhs = hapkeBilinear(uHapkeHs, ivec2(360, 140), vec2(lonDeg, latDeg + 70.0)).x;
    float hr = hapkeReflectance(dot(nV, sV), dot(nV, vV), dot(sV, vV), hp, hhs);
    vec3 detail = vec3(1.0);
    if (uHapkeDetail > 0.5) detail = texture2D(uHapkeColor, vHapkeUv).rgb / max(hapkeBilinear(uHapkeMean, ivec2(360, 180), vec2(lonDeg, latDeg + 90.0)).x, 1e-3);
    reflectedLight.directDiffuse = pointLights[0].color * hr * detail;
    reflectedLight.directSpecular = vec3(0.0);
    // no emission: Planet.tsx keeps a texture-mapped emissive fill on selected bodies every frame
    totalEmissiveRadiance = vec3(0.0);
    reflectedLight.indirectDiffuse *= uHapkeIndirect;
    reflectedLight.indirectSpecular *= uHapkeIndirect;
  }
  #endif`;

/** onBeforeCompile for the Moon's surface material; `next` (the eclipse patch) runs first. */
export function moonHapkeOnBeforeCompile(assets: MoonHapkeAssets, next?: CompilePatch): CompilePatch {
  const uniforms = {
    uHapkeColor: { value: assets.color }, uHapkeNormal: { value: assets.normal },
    uHapkeParams: { value: assets.params }, uHapkeHs: { value: assets.hs }, uHapkeMean: { value: assets.mean },
    ...moonHapkeSwitches,
  };
  return (shader) => {
    next?.(shader);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${VERTEX_DECL}`)
      .replace("#include <project_vertex>", `#include <project_vertex>\n${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${FRAGMENT_DECL}`)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>\n${FRAGMENT_BODY}`);
  };
}
