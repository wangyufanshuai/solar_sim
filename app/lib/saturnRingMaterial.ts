/** Saturn ring slab material, shared by AtlasSaturnRings and the A7 GPU measurements. */
import * as THREE from "three";
import { SATURN_RING_REGIONS } from "./saturnRingOptics";
import { SUN_DISPLAY_IRRADIANCE } from "./sunPhotosphereMaterial";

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
 * unlit side. Saturn's shadow: fragments whose ray toward the Sun hits the planet
 * sphere are unlit. Output is premultiplied (radiance, opacity).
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
      varying vec3 vWorld;
      varying float vR;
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
        // Saturn's shadow: ray from the ring point toward the Sun against the planet sphere
        vec3 d = vWorld - uCenter;
        float b = dot(d, s);
        float lit = 1.0;
        if (b < 0.0) lit = smoothstep(uR * 0.985, uR * 1.015, length(d - b * s));
        vec3 radiance = ringColor(r) * iof * lit * uE / 3.14159265;
        gl_FragColor = vec4(radiance, opacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

