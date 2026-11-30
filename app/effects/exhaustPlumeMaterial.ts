/**
 * Roadmap F3 / C4: engine plume material — a display mapping, not a radiative model of the exhaust.
 *
 * Drawn on an open cone whose uv.y runs 1 at the nozzle to 0 at the far end (three's
 CylinderGeometry with the nozzle at the top). Emission per fragment:
 *   I = uIntensity · uGain · exp(−3 a) · (1 − a)² · |n · v|^1.5 · (0.88 + 0.12 · flicker)
 * with a = 1 − uv.y the axial coordinate, |n · v| (view-space normal against view direction) a
 * stand-in for the optical path through the cone (bright on the axis, fading at the silhouette),
 * and a small time flicker. The (1 − a)² factor takes the emission to zero at the open far end,
 * so the cone's rim does not show as an edge. Spacecraft.tsx draws two such cones (a narrow core
 * and a wide, fainter shell) with their own uGain. The colour runs from `uCore` at the nozzle to `uTail`. Blending is
 * additive, depth write off. uIntensity is |F| / F_ref from spacecraftDisplay.ts (`plumeDisplay`);
 * the cone length (set by the caller) is proportional to the exhaust velocity Isp · g₀.
 */
import * as THREE from "three";

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vUv;
varying vec3 vNormalV;
varying vec3 vViewDir;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormalV = normalize(normalMatrix * normal);
  vViewDir = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}
`;

const fragmentShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uIntensity;
uniform float uTime;
uniform float uGain;
uniform vec3 uCore;
uniform vec3 uTail;
varying vec2 vUv;
varying vec3 vNormalV;
varying vec3 vViewDir;
void main() {
  #include <logdepthbuf_fragment>
  float a = clamp(1.0 - vUv.y, 0.0, 1.0);
  float facing = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 1.5);
  float flicker = sin(uTime * 37.0 + a * 23.0) * sin(uTime * 23.0 - a * 11.0);
  float fade = (1.0 - a) * (1.0 - a);
  float I = uIntensity * uGain * exp(-3.0 * a) * fade * facing * (0.88 + 0.12 * flicker);
  vec3 col = mix(uCore, uTail, a) * I;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export type ExhaustPlumeUniforms = {
  uIntensity: { value: number };
  uTime: { value: number };
  uGain: { value: number };
  uCore: { value: THREE.Color };
  uTail: { value: THREE.Color };
};

export function createExhaustPlumeMaterial(): THREE.ShaderMaterial & { uniforms: ExhaustPlumeUniforms } {
  const uniforms: ExhaustPlumeUniforms = {
    uIntensity: { value: 0 },
    uTime: { value: 0 },
    /** display gain so a reference-thrust plume reads at the default exposure (EV100 15) */
    uGain: { value: 1.6 },
    uCore: { value: new THREE.Color(1.0, 0.86, 0.62) },
    uTail: { value: new THREE.Color(0.55, 0.35, 0.9) },
  };
  const m = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  return m as THREE.ShaderMaterial & { uniforms: ExhaustPlumeUniforms };
}
