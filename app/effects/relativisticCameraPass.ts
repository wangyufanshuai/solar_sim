/**
 * Roadmap A10: scene render pass for an observer moving at β along a unit vector (world space).
 *
 * β = 0: renders the scene exactly like three's RenderPass (the same call, nothing else runs).
 * β > 0: the scene is rendered once into a cube map at the camera position (rest-frame sky around
 * the observer, six 90° faces, half-float linear). A full-screen pass then, per output pixel:
 *   1. builds the observed view direction n′ from the camera's inverse projection and rotation;
 *   2. de-aberrates it to the rest-frame direction n:  cos θ = (cos θ′ − β)/(1 − β cos θ′),
 *      n in the plane (n′, b) — see app/lib/relativisticCamera.ts;
 *   3. samples the cube map along n;
 *   4. applies the Doppler colour/brightness shift with D = 1/(γ(1 − β cos θ′)): fit T to the
 *      pixel chromaticity, out = Y(D·T)/Y(T) × (rgb + L·(bb(D·T) − bb(T))), L = pixel luminance
 *      (exact for blackbody pixels, an approximation otherwise; same tables and algorithm as
 *      dopplerShiftColor).
 * Geometry and the radiance transform are exact; a source's total flux therefore scales by D² of
 * the bolometric D⁴ automatically, as long as the source is resolved on the cube face.
 *
 * The cube map is mipmapped and sampled with hardware LOD from the screen-space derivatives of the
 * rest direction, so compressed (forward) regions are area-averaged rather than point-sampled.
 *
 * Approximations (labelled in the UI): finite cube-face resolution (point sprites keep their
 * face-pixel size), no light-travel-time delay, HTML overlays are not aberrated, and every
 * object is treated as at rest in the scene frame (only the observer moves).
 */
import * as THREE from "three";
import { Pass, FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { DOPPLER_T_MAX, DOPPLER_T_MIN, DOPPLER_TABLE_SIZE, dopplerTables, FIT_T_MAX, FIT_T_MIN } from "../lib/relativisticCamera";

const N = DOPPLER_TABLE_SIZE;

const fragment = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform samplerCube tCube;
uniform sampler2D tForward; // N×1 rgba: bb rgb (Y = 1), ln Y
uniform sampler2D tInverse; // N×1 r: ln T on a uniform u grid
uniform mat4 uInvProj;
uniform mat3 uCamRot;
uniform vec3 uDir;
uniform float uBeta;
uniform float uDoppler; // 1 = shift colours, 0 = geometry only
uniform float uSInf, uUMin, uUMax;
in vec2 vUv;
out vec4 outColor;

float lerpR(sampler2D t, float x) {
  float f = clamp(x, 0.0, float(${N - 1}));
  int i0 = min(int(floor(f)), ${N - 2});
  float w = f - float(i0);
  return mix(texelFetch(t, ivec2(i0, 0), 0).r, texelFetch(t, ivec2(i0 + 1, 0), 0).r, w);
}
// bb(T) and ln Y(T); ln Y is extrapolated linearly in ln T outside the table
vec4 blackbody(float T) {
  float step_ = (log(${DOPPLER_T_MAX.toExponential()}) - log(${DOPPLER_T_MIN.toFixed(1)})) / float(${N - 1});
  float x = (log(T) - log(${DOPPLER_T_MIN.toFixed(1)})) / step_;
  float f = clamp(x, 0.0, float(${N - 1}));
  int i0 = min(int(floor(f)), ${N - 2});
  float w = f - float(i0);
  vec4 v = mix(texelFetch(tForward, ivec2(i0, 0), 0), texelFetch(tForward, ivec2(i0 + 1, 0), 0), w);
  if (x < 0.0) v.a += x * (texelFetch(tForward, ivec2(1, 0), 0).a - texelFetch(tForward, ivec2(0, 0), 0).a);
  else if (x > float(${N - 1})) v.a += (x - float(${N - 1})) * (texelFetch(tForward, ivec2(${N - 1}, 0), 0).a - texelFetch(tForward, ivec2(${N - 2}, 0), 0).a);
  return v;
}
vec3 dopplerShift(vec3 rgb, float D) {
  float m = max(rgb.r, max(rgb.g, rgb.b));
  if (m <= 0.0) return rgb;
  float e = 1e-4 * m;
  float s = log((rgb.g + rgb.b + e) / (rgb.r + e));
  float u = -log(max(1e-9, uSInf - s));
  float T = exp(lerpR(tInverse, (u - uUMin) / (uUMax - uUMin) * float(${N - 1})));
  T = clamp(T, ${FIT_T_MIN.toFixed(1)}, ${FIT_T_MAX.toExponential()});
  vec4 a = blackbody(T), c = blackbody(T * D);
  float k = exp(c.a - a.a);
  float L = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  return max(vec3(0.0), k * (rgb + L * (c.rgb - a.rgb)));
}
void main() {
  // unproject on the near plane (z = −1): at the far plane w → 0 and float32 loses the direction
  vec4 view = uInvProj * vec4(vUv * 2.0 - 1.0, -1.0, 1.0);
  vec3 nObs = normalize(uCamRot * (view.xyz / view.w));
  float cObs = clamp(dot(nObs, uDir), -1.0, 1.0);
  float cRest = (cObs - uBeta) / (1.0 - uBeta * cObs);
  vec3 e = nObs - cObs * uDir;
  float el = length(e);
  vec3 nRest = el > 1e-7 ? cRest * uDir + sqrt(max(0.0, 1.0 - cRest * cRest)) * (e / el) : sign(cObs) * uDir;
  vec3 rgb = texture(tCube, nRest).rgb;
  if (uDoppler > 0.5) {
    float D = sqrt(1.0 - uBeta * uBeta) / (1.0 - uBeta * cObs);
    rgb = dopplerShift(rgb, D);
  }
  outColor = vec4(rgb, 1.0);
}`;

const vertex = /* glsl */ `
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function tableTexture(data: Float32Array, channels: 1 | 4): THREE.DataTexture {
  const rgba = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) for (let c = 0; c < 4; c++) rgba[i * 4 + c] = channels === 4 ? data[i * 4 + c] : c === 0 ? data[i] : 0;
  const t = new THREE.DataTexture(rgba, N, 1, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

/** Cube face edge in pixels: enough for the forward magnification, capped (memory: 6 × S² × 8 B). */
export function relativisticCubeFaceSize(viewportHeightPx: number, fovYDeg: number, beta: number, cap: number): number {
  const centrePxPerRad = viewportHeightPx / 2 / Math.tan((fovYDeg * Math.PI) / 360);
  const forwardD = Math.sqrt((1 + beta) / (1 - beta));
  const want = 2 * centrePxPerRad * Math.min(forwardD, 2); // face centre has S/2 px per radian
  return Math.min(cap, Math.max(256, 2 ** Math.ceil(Math.log2(want))));
}

export class RelativisticCameraPass extends Pass {
  beta = 0;
  /** unit velocity direction, world space */
  direction = new THREE.Vector3(0, 0, -1);
  doppler = true;
  faceSizeCap = 1024;
  /** cube face texel type (the post pipeline sets FloatType where it renders to float) */
  textureType: THREE.TextureDataType = THREE.HalfFloatType;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  private renderPass: RenderPass;
  private cubeTarget: THREE.WebGLCubeRenderTarget | null = null;
  private cubeCamera: THREE.CubeCamera | null = null;
  private quad: FullScreenQuad;
  private material: THREE.ShaderMaterial;
  private viewportHeight = 1;

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.renderPass = new RenderPass(scene, camera);
    this.needsSwap = false; // like RenderPass: writes into readBuffer
    const t = dopplerTables();
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: vertex,
      fragmentShader: fragment,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tCube: { value: null },
        tForward: { value: tableTexture(t.forward, 4) },
        tInverse: { value: tableTexture(t.inverse, 1) },
        uInvProj: { value: new THREE.Matrix4() },
        uCamRot: { value: new THREE.Matrix3() },
        uDir: { value: new THREE.Vector3(0, 0, -1) },
        uBeta: { value: 0 },
        uDoppler: { value: 1 },
        uSInf: { value: t.sInf },
        uUMin: { value: t.uMin },
        uUMax: { value: t.uMax },
      },
    });
    this.quad = new FullScreenQuad(this.material);
  }

  setSize(_width: number, height: number) {
    this.viewportHeight = height;
    this.renderPass.setSize(_width, height);
  }

  private ensureCube(size: number) {
    if (this.cubeTarget && this.cubeTarget.width === size && this.cubeTarget.texture.type === this.textureType) return;
    this.cubeTarget?.dispose();
    this.cubeTarget = new THREE.WebGLCubeRenderTarget(size, { type: this.textureType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    this.cubeCamera = new THREE.CubeCamera(this.camera.near, this.camera.far, this.cubeTarget);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, deltaTime: number, maskActive: boolean) {
    if (!(this.beta > 0)) {
      this.renderPass.renderToScreen = this.renderToScreen;
      this.renderPass.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
      return;
    }
    const beta = Math.min(this.beta, 0.999);
    this.ensureCube(relativisticCubeFaceSize(this.viewportHeight, this.camera.fov, beta, this.faceSizeCap));
    const cubeCamera = this.cubeCamera!;
    this.camera.updateMatrixWorld();
    for (const c of cubeCamera.children as THREE.PerspectiveCamera[]) {
      c.near = this.camera.near;
      c.far = this.camera.far;
      c.updateProjectionMatrix();
    }
    this.camera.getWorldPosition(cubeCamera.position);
    cubeCamera.updateMatrixWorld();
    cubeCamera.update(renderer, this.scene);

    const u = this.material.uniforms;
    u.tCube.value = this.cubeTarget!.texture;
    u.uInvProj.value.copy(this.camera.projectionMatrixInverse);
    u.uCamRot.value.setFromMatrix4(this.camera.matrixWorld);
    u.uDir.value.copy(this.direction).normalize();
    u.uBeta.value = beta;
    u.uDoppler.value = this.doppler ? 1 : 0;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    this.quad.render(renderer);
  }

  dispose() {
    this.cubeTarget?.dispose();
    this.material.uniforms.tForward.value.dispose();
    this.material.uniforms.tInverse.value.dispose();
    this.material.dispose();
    this.quad.dispose();
    this.renderPass.dispose();
  }
}
