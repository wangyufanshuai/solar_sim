/**
 * The Sun's photosphere material (shared by SunBody and the A7 GPU measurements in
 * scripts/a7-visual-physics.mts), plus the display sunlight constant.
 */
import * as THREE from "three";
import { photosphereLinearColor } from "./stellarPhotosphere";

/**
 * Sunlight on every body, in three.js punctual-light units (irradiance at normal
 * incidence; a Lambert surface of albedo A then has radiance A·E/π). Display
 * approximation: the light has no 1/d² falloff (decay 0), because the orbit atlas
 * compresses heliocentric distances and a physical falloff would leave the outer
 * planets black. Every body is shown at one common exposure, as a spacecraft camera
 * exposes for its target; relative brightness between planets is not preserved,
 * direction of illumination (phase, terminator) is.
 */
export const SUN_DISPLAY_IRRADIANCE = 3.4;
/** Quadratic limb-darkening coefficients (u1, u2) used per channel by the shader below. */
export const SUN_LIMB_U1_RGB = [0.40, 0.50, 0.62] as const;
export const SUN_LIMB_U2_RGB = [0.20, 0.20, 0.18] as const;

/** Solid angle of the solar disc seen from 1 AU, π(R☉ / 1 AU)² ≈ 6.79e-5 sr. */
export const SUN_SOLID_ANGLE_1AU = Math.PI * (695_700 / 149_597_870.7) ** 2;
/** Disc average of 1 − u1·x − u2·x² (x = 1 − μ, weight 2μ dμ) = 1 − u1/3 − u2/6, green channel. */
const SUN_LIMB_DISC_MEAN = 1 - SUN_LIMB_U1_RGB[1] / 3 - SUN_LIMB_U2_RGB[1] / 6;
/**
 * Roadmap A8: radiance of the solar disc centre (linear, before tone mapping), in the same units
 * as the light on the planets. A small disc of mean radiance L̄ gives irradiance E = L̄·Ω, so the
 * Sun that lights every body with SUN_DISPLAY_IRRADIANCE has a centre radiance
 * E / (Ω☉ · limb-darkening disc mean) ≈ 6.26e4, i.e. ≈ 7.2e4 × a white cloud (0.8·E/π): the
 * physical Sun-to-cloud ratio. At any exposure that shows the planets the disc is display white.
 */
export const SUN_SURFACE_DISPLAY_RADIANCE = SUN_DISPLAY_IRRADIANCE / (SUN_SOLID_ANGLE_1AU * SUN_LIMB_DISC_MEAN);
/**
 * Per-channel cap on the photosphere output, under the half-float maximum (65504) of the render
 * targets. It only cuts the brightest granules at the disc centre; anything above ~16 after
 * exposure is display white, and 6.0e4 still is at the darkest auto exposure (EV100 24).
 */
export const SUN_HALF_FLOAT_CAP = 6.0e4;
/**
 * Neutral-density "solar filter" for the solar close-up: it divides the disc back to a centre
 * radiance of 1 (≈ ND 4.8, the strength of a white-light solar filter), so granulation and limb
 * darkening are visible there, as through a real filter, without changing anything else.
 */
export const SUN_SOLAR_FILTER = 1 / SUN_SURFACE_DISPLAY_RADIANCE;

export function createSunPhotosphereMaterial(map: THREE.Texture | null = null): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
  transparent: false,
  depthWrite: true,
  depthTest: true,
  toneMapped: true,
  uniforms: {
    uTexture: { value: map },
    uHasTexture: { value: map ? 1 : 0 },
    uTime: { value: 0 },
    uCloseup: { value: 0 },
    uMaterialDepth: { value: 0 },
    uV55SolarArt: { value: 0 },
    uV55GlobalColor: { value: 0 },
    uExposure: { value: 1 },
    // 1 = draw granulation; 0 = smooth photosphere (used by the A7 limb-darkening measurement)
    uGranulation: { value: 1 },
    // T_eff = 5772 K blackbody chromaticity (linear sRGB, Y = 1) times the disc-centre radiance
    uPhotosphere: { value: new THREE.Color(...photosphereLinearColor(5772)).multiplyScalar(SUN_SURFACE_DISPLAY_RADIANCE) },
  },
  vertexShader: `
    varying vec2 vUv;
    varying vec3 vNrm;
    varying vec3 vView;
    varying vec3 vObj;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    void main() {
      vUv = uv;
      vObj = position;
      vNrm = normalize(normalMatrix * normal);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vView = mv.xyz;
      gl_Position = projectionMatrix * mv;
      #include <logdepthbuf_vertex>
    }
  `,
  fragmentShader: `
    uniform float uTime;
    uniform float uExposure;
    uniform float uGranulation;
    uniform vec3 uPhotosphere;
    varying vec3 vNrm;
    varying vec3 vView;
    varying vec3 vObj;
    #include <logdepthbuf_pars_fragment>
    vec3 hash33(vec3 p) {
      p = fract(p * vec3(0.1031, 0.1030, 0.0973));
      p += dot(p, p.yxz + 33.33);
      return fract((p.xxy + p.yxx) * p.zyx);
    }
    // Worley noise: distance to the nearest and second-nearest jittered cell centre
    vec2 worley(vec3 p) {
      vec3 i = floor(p), f = fract(p);
      float d1 = 8.0, d2 = 8.0;
      for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec3 g = vec3(float(x), float(y), float(z));
        vec3 o = g + hash33(i + g) - f;
        float d = dot(o, o);
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
      }
      return sqrt(vec2(d1, d2));
    }
    // Granulation contrast field with mean ≈ 0: bright cell interiors, dark lanes.
    float granulation(vec3 p, float freq) {
      vec2 w = worley(p * freq);
      float lane = smoothstep(0.0, 0.35, w.y - w.x);
      float interior = 1.0 - smoothstep(0.0, 0.9, w.x);
      return 0.55 * lane + 0.45 * interior - 0.58;
    }
    void main() {
      vec3 n = normalize(vNrm);
      vec3 v = normalize(-vView);
      float mu = clamp(dot(n, v), 0.0, 1.0);
      float x = 1.0 - mu;
      // Quadratic limb darkening per channel, I/I0 = 1 - u1 x - u2 x^2 with x = 1 - mu.
      // Representative solar visible-band coefficients at ~610 / 550 / 465 nm (an
      // approximation; darkening is stronger at shorter wavelength, so the limb reddens).
      vec3 u1 = vec3(${SUN_LIMB_U1_RGB.join(", ")});
      vec3 u2 = vec3(${SUN_LIMB_U2_RGB.join(", ")});
      vec3 limb = max(vec3(0.0), 1.0 - u1 * x - u2 * x * x);
      // Granulation: Worley cells on the unit sphere, slowly evolving. Real granules are
      // ~1/1400 of the solar radius; here they are ~1/90 (exaggerated so they can be
      // seen) and each scale fades to its mean once a cell is under ~3 pixels. RMS
      // contrast ~10% at disc centre, decreasing toward the limb.
      vec3 p = normalize(vObj);
      float fw = length(fwidth(p));
      vec3 drift = vec3(0.0, uTime * 0.004, 0.0);
      float g1 = granulation(p + drift, 90.0) * smoothstep(0.35, 0.12, fw * 90.0);
      float g2 = granulation(p * 1.0 + drift * 0.3 + 11.0, 14.0) * 0.5 * smoothstep(0.35, 0.12, fw * 14.0);
      float contrast = 0.16 * mix(0.35, 1.0, mu);
      float gran = 1.0 + uGranulation * contrast * (g1 + g2);
      vec3 color = min(uPhotosphere * limb * gran * uExposure, vec3(${SUN_HALF_FLOAT_CAP.toFixed(1)}));
      gl_FragColor = vec4(color, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <logdepthbuf_fragment>
    }
  `,
      });
}
