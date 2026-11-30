/**
 * Roadmap F3 / C4: screen-space trajectory band.
 *
 * Geometry: one instance per path segment, a 4-vertex quad (`position.x` 0 = segment start, 1 = end;
 * `position.y` −1 / +1 = the two sides). Instance attributes carry the segment's end points (scene
 * units, relative to the mesh's own origin, which the caller keeps near the camera — see
 * floatingOrigin.ts), the end times in seconds from the trajectory start, the piece kind (coast /
 * burn / linear, spacecraftDisplay.ts) and the thrust fraction |F| / F_ref.
 *
 * Vertex shader: both ends go to view space; an end behind the near plane is moved along the
 * segment onto it (a segment entirely behind is collapsed off screen); the ends are projected, and
 * the quad is widened by `uWidthPx` pixels perpendicular to the projected segment and extended by
 * half a width along it so consecutive segments overlap at joints. Log depth follows three's chunks.
 *
 * Fragment shader: the time varying is interpolated perspective-correctly along the segment;
 * fragments with t inside `uHole` are discarded (the global band leaves a hole where the
 * finer, origin-relative local band is drawn); t ≤ `uNow` is the flown part (full opacity),
 * t > `uNow` the unflown part (`uUnflownAlpha`). Burn pieces are tinted from orange to white-hot
 * with the thrust fraction. The colours are display choices.
 */
import * as THREE from "three";

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 aStart;
attribute vec3 aEnd;
attribute vec2 aTime;
attribute float aKind;
attribute float aThrust;
uniform vec2 uResolution;
uniform float uWidthPx;
uniform float uNear;
varying float vTime;
varying float vKind;
varying float vThrust;
varying float vSide;
void main() {
  vec4 s = modelViewMatrix * vec4(aStart, 1.0);
  vec4 e = modelViewMatrix * vec4(aEnd, 1.0);
  float zNear = -uNear;
  if (s.z > zNear && e.z > zNear) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (s.z > zNear) s = e + (s - e) * ((zNear - e.z) / (s.z - e.z));
  if (e.z > zNear) e = s + (e - s) * ((zNear - s.z) / (e.z - s.z));
  vec4 cs = projectionMatrix * s;
  vec4 ce = projectionMatrix * e;
  vec2 ps = cs.xy / cs.w * 0.5 * uResolution;
  vec2 pe = ce.xy / ce.w * 0.5 * uResolution;
  vec2 dir = pe - ps;
  float len = length(dir);
  dir = len > 1e-6 ? dir / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  bool isEnd = position.x > 0.5;
  vec4 c = isEnd ? ce : cs;
  vec2 offPx = (nrm * position.y + dir * (isEnd ? 0.5 : -0.5)) * 0.5 * uWidthPx;
  c.xy += offPx / (0.5 * uResolution) * c.w;
  gl_Position = c;
  vTime = isEnd ? aTime.y : aTime.x;
  vKind = aKind;
  vThrust = aThrust;
  vSide = position.y;
  #include <logdepthbuf_vertex>
}
`;

const fragmentShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uNow;
uniform vec2 uHole;
uniform float uUnflownAlpha;
uniform float uOpacity;
uniform vec3 uCoast;
uniform vec3 uBurn;
uniform vec3 uBurnHot;
uniform vec3 uLinear;
varying float vTime;
varying float vKind;
varying float vThrust;
varying float vSide;
void main() {
  #include <logdepthbuf_fragment>
  if (vTime > uHole.x && vTime < uHole.y) discard;
  vec3 col = vKind < 0.5 ? uCoast : (vKind < 1.5 ? mix(uBurn, uBurnHot, clamp(vThrust - 0.5, 0.0, 1.0)) : uLinear);
  float flown = step(vTime, uNow);
  float alpha = uOpacity * mix(uUnflownAlpha, 1.0, flown);
  // unflown: dimmer; edges: soft 1-px falloff
  col *= mix(0.55, 1.0, flown);
  alpha *= smoothstep(1.0, 0.55, abs(vSide));
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export type TrajectoryBandUniforms = {
  uResolution: { value: THREE.Vector2 };
  uWidthPx: { value: number };
  uNear: { value: number };
  uNow: { value: number };
  uHole: { value: THREE.Vector2 };
  uUnflownAlpha: { value: number };
  uOpacity: { value: number };
  uCoast: { value: THREE.Color };
  uBurn: { value: THREE.Color };
  uBurnHot: { value: THREE.Color };
  uLinear: { value: THREE.Color };
};

/** no hole */
export const BAND_NO_HOLE = new THREE.Vector2(1, -1);

export function createTrajectoryBandMaterial(widthPx = 2.5): THREE.ShaderMaterial & { uniforms: TrajectoryBandUniforms } {
  const uniforms: TrajectoryBandUniforms = {
    uResolution: { value: new THREE.Vector2(1, 1) },
    uWidthPx: { value: widthPx },
    uNear: { value: 1e-3 },
    uNow: { value: 0 },
    uHole: { value: BAND_NO_HOLE.clone() },
    uUnflownAlpha: { value: 0.45 },
    uOpacity: { value: 0.92 },
    uCoast: { value: new THREE.Color(0.35, 0.85, 1.0) },
    uBurn: { value: new THREE.Color(1.0, 0.55, 0.15) },
    uBurnHot: { value: new THREE.Color(1.0, 0.92, 0.75) },
    uLinear: { value: new THREE.Color(0.55, 0.55, 0.6) },
  };
  const m = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false });
  return m as THREE.ShaderMaterial & { uniforms: TrajectoryBandUniforms };
}

/** the shared 4-vertex quad of every segment instance */
function quadGeometry(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1, 0], 3));
  g.setIndex([0, 2, 1, 2, 3, 1]);
  return g;
}

/**
 * Band geometry for `capacity` segments. Fill the instance attributes with `writeBandSegments` and
 * set `instanceCount`.
 */
export function createTrajectoryBandGeometry(capacity: number): THREE.InstancedBufferGeometry {
  const g = quadGeometry();
  const usage = THREE.DynamicDrawUsage;
  g.setAttribute("aStart", new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(usage));
  g.setAttribute("aEnd", new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(usage));
  g.setAttribute("aTime", new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2).setUsage(usage));
  g.setAttribute("aKind", new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(usage));
  g.setAttribute("aThrust", new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(usage));
  g.instanceCount = 0;
  return g;
}

/**
 * Fills segments i = 0 … n−2 from n points (`xyz` as float32-ready scene coordinates, already relative
 * to the mesh origin), point times `t` (s from the trajectory start) and per-segment kind / thrust
 * (index i describes the segment from point i to i+1).
 */
export function writeBandSegments(
  g: THREE.InstancedBufferGeometry,
  xyz: ArrayLike<number>,
  t: ArrayLike<number>,
  kind: ArrayLike<number>,
  thrust: ArrayLike<number>,
  n: number,
): void {
  const aStart = g.getAttribute("aStart") as THREE.InstancedBufferAttribute;
  const aEnd = g.getAttribute("aEnd") as THREE.InstancedBufferAttribute;
  const aTime = g.getAttribute("aTime") as THREE.InstancedBufferAttribute;
  const aKind = g.getAttribute("aKind") as THREE.InstancedBufferAttribute;
  const aThrust = g.getAttribute("aThrust") as THREE.InstancedBufferAttribute;
  const segs = Math.max(0, Math.min(n - 1, aKind.count));
  const S = aStart.array as Float32Array, E = aEnd.array as Float32Array, T = aTime.array as Float32Array;
  const K = aKind.array as Float32Array, F = aThrust.array as Float32Array;
  for (let i = 0; i < segs; i++) {
    S[i * 3] = xyz[i * 3]!; S[i * 3 + 1] = xyz[i * 3 + 1]!; S[i * 3 + 2] = xyz[i * 3 + 2]!;
    E[i * 3] = xyz[i * 3 + 3]!; E[i * 3 + 1] = xyz[i * 3 + 4]!; E[i * 3 + 2] = xyz[i * 3 + 5]!;
    T[i * 2] = t[i]!; T[i * 2 + 1] = t[i + 1]!;
    K[i] = kind[i]!; F[i] = thrust[i]!;
  }
  for (const a of [aStart, aEnd, aTime, aKind, aThrust]) a.needsUpdate = true;
  g.instanceCount = segs;
}
