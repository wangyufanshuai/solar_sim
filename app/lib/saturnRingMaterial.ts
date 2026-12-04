/** Saturn ring slab material, shared by AtlasSaturnRings and the A7 GPU measurements. */
import * as THREE from "three";
import { SATURN_RING_REGIONS } from "./saturnRingOptics";
import { SUN_DISPLAY_IRRADIANCE } from "./sunPhotosphereMaterial";
import { ECLIPSE_DISC_GLSL } from "./eclipseShadow";

/**
 * Effective single-scattering albedo × phase calibration per ring region (linear RGB),
 * times RING_COLOR_GAIN. A presentation calibration, not a measured spectrum: greyer,
 * darker C ring and Cassini Division, cream B ring, slightly greyer A ring.
 * Regions blend across 1.50–1.56, 1.94–1.96 and 2.02–2.04 R_S.
 */
export const RING_COLOR_LINEAR = {
  inner: [0.5, 0.46, 0.41],
  b: [1.0, 0.86, 0.66],
  cassini: [0.56, 0.52, 0.47],
  a: [0.86, 0.78, 0.65],
} as const;
export const RING_COLOR_GAIN = 3;
const v3 = (c: readonly number[]) => `vec3(${c.map((x) => x.toFixed(3)).join(", ")})`;

const RING_TAU_GLSL = SATURN_RING_REGIONS.map(([r0, r1, tau]) => `  if (r >= ${r0.toFixed(3)} && r < ${r1.toFixed(3)}) return ${tau.toFixed(2)};`).join("\n");

/**
 * Saturn's rings as a thin slab lit by the Sun (equations in saturnRingOptics.ts):
 * normal optical depth τ(r) from the region table times procedural fine structure
 * (value noise, an approximation of the real ringlets); view opacity 1 − e^{−τ/μ};
 * lit face = single-scattering reflection, unlit face = diffuse transmission, so the
 * dense B ring goes dark and the C ring / Cassini Division glow when seen from the
 * unlit side. Output is premultiplied (radiance, opacity).
 *
 * Saturn's shadow on the ring (美 7-a): the same calculation as the eclipse shader on the
 * moons (app/lib/eclipseShadow.ts). The fragment is placed at q·R_km from Saturn's centre,
 * q = its offset from the centre in display radii (scene axes are the physics axes), so the
 * shadow lands on the drawn ring. From that point the planet is a disc of angular radius
 * asin(R_km/|p|) at angular separation sep from the Sun's centre; the visible fraction of
 * the limb-darkened solar disc (RGB, ECLIPSE_ANNULI annuli) gives umbra and penumbra.
 * Inputs are the eclipse uniforms of Saturn's globe (Sun vector in km from Saturn's centre,
 * IAU solar radius, Saturn's mean radius 58 232 km). Approximations: the planet is the drawn
 * sphere (the real flattening, 0.098, is not modelled); light time is ignored; the reflection
 * and transmission terms still use the display Sun position, only the shadow is physical.
 */
export function createSaturnRingMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      uSunPos: { value: new THREE.Vector3() },
      uCenter: { value: new THREE.Vector3() },
      uNormal: { value: new THREE.Vector3(0, 1, 0) },
      uR: { value: 1 },
      uRLocal: { value: 1 },
      uE: { value: SUN_DISPLAY_IRRADIANCE },
      // 1 = procedural ringlet structure; 0 = region optical depths only (A7 measurements)
      uFineStructure: { value: 1 },
      // 0 = no planet shadow on the ring (dev switch for same-instant on/off captures)
      uPlanetShadow: { value: 1 },
      // Saturn's eclipse uniforms (km, relative to its centre); copied each frame from the globe
      uEclSun: { value: new THREE.Vector3() },
      uEclSunR: { value: 0 },
      uEclBodyR: { value: 0 },
    },
    vertexShader: /* glsl */ `
      uniform float uRLocal;
      varying vec3 vWorld;
      varying float vR;
      void main() {
        vR = length(position.xy) / uRLocal;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunPos;
      uniform vec3 uCenter;
      uniform vec3 uNormal;
      uniform float uR;
      uniform float uE;
      uniform float uFineStructure;
      uniform float uPlanetShadow;
      uniform vec3 uEclSun;
      uniform float uEclSunR;
      uniform float uEclBodyR;
      varying vec3 vWorld;
      varying float vR;
${ECLIPSE_DISC_GLSL}
      float h11(float x) { return fract(sin(x * 127.1) * 43758.5453); }
      float vn(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h11(i), h11(i + 1.0), f); }
      float baseTau(float r) {
${RING_TAU_GLSL}
        return 0.0;
      }
      // effective single-scattering albedo × phase calibration per region (linear RGB);
      // greyer, darker C ring and Cassini Division, cream B ring (presentation calibration)
      vec3 ringColor(float r) {
        vec3 c = ${v3(RING_COLOR_LINEAR.inner)};
        c = mix(c, ${v3(RING_COLOR_LINEAR.b)}, smoothstep(1.50, 1.56, r));
        c = mix(c, ${v3(RING_COLOR_LINEAR.cassini)}, smoothstep(1.94, 1.96, r));
        c = mix(c, ${v3(RING_COLOR_LINEAR.a)}, smoothstep(2.02, 2.04, r));
        return c * ${RING_COLOR_GAIN.toFixed(3)};
      }
      void main() {
        float r = vR;
        // box-filter the region table over this pixel's radial footprint (5 taps) so the
        // sharp region edges do not alias into dashes at grazing view angles
        float fwr = fwidth(r);
        float tau = 0.0;
        for (int k = -2; k <= 2; k++) tau += baseTau(r + float(k) * 0.25 * fwr);
        tau *= 0.2;
        // the F ring (~0.008 R_S wide) is drawn as a Gaussian at least ~1.5 px wide with its
        // equivalent width τ·Δr conserved, so it stays continuous instead of breaking into dashes
        if (r >= 2.30) {
          float sigma = max(0.0035, 1.5 * fwr);
          tau = 0.5 * 0.008 / (2.5066 * sigma) * exp(-0.5 * pow((r - 2.326) / sigma, 2.0));
        }
        // procedural ringlet structure: multiplicative modulation with mean ≈ 1
        // each octave fades out where it is finer than ~2 pixels (fwidth), so it never aliases
        float w = fwr;
        float a1 = smoothstep(0.5, 0.15, w * 900.0), a2 = smoothstep(0.5, 0.15, w * 2600.0);
        float fine = 0.15 * vn(r * 140.0 + 3.0) + 0.55 * mix(0.5, vn(r * 900.0), a1) + 0.3 * mix(0.5, vn(r * 2600.0 + 7.0), a2);
        if (r < 2.30) tau *= mix(1.0, mix(0.35, 1.65, fine), uFineStructure);
        vec3 s = normalize(uSunPos - vWorld);
        vec3 v = normalize(cameraPosition - vWorld);
        float ns = dot(uNormal, s), nv = dot(uNormal, v);
        float mu0 = max(abs(ns), 1e-3), mu = max(abs(nv), 1e-3);
        float opacity = 1.0 - exp(-tau / mu);
        float iof;
        if (ns * nv > 0.0) {
          iof = 0.25 * mu0 / (mu0 + mu) * (1.0 - exp(-tau * (1.0 / mu0 + 1.0 / mu)));
        } else if (abs(mu0 - mu) < 1e-4) {
          iof = 0.25 * tau / mu * exp(-tau / mu);
        } else {
          iof = 0.25 * mu0 / (mu0 - mu) * (exp(-tau / mu0) - exp(-tau / mu));
        }
        // Saturn's shadow: visible fraction of the solar disc past the planet's disc (see header)
        vec3 lit = vec3(1.0);
        if (uPlanetShadow > 0.5 && uEclSunR > 0.0) {
          vec3 p = (vWorld - uCenter) / uR * uEclBodyR;
          vec3 sv = uEclSun - p, v = -p;
          float cvs = dot(v, sv);
          if (cvs > 0.0) {
            float as_ = eclAsin(min(1.0, uEclSunR / length(sv)));
            float ao = eclAsin(min(1.0, uEclBodyR / length(v)));
            lit = eclDiscVisible(as_, ao, eclAtan(length(cross(v, sv)), cvs));
          }
        }
        vec3 radiance = ringColor(r) * iof * lit * uE / 3.14159265;
        gl_FragColor = vec4(radiance, opacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

