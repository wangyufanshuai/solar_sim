/**
 * Roadmap A8 余项: the scene camera's diffraction PSF applied to the exposed linear HDR frame, in
 * place of a threshold bloom. Model, fit and error budget: diffractionPsf.ts.
 *
 * Per frame:
 *   1. level 0: separable Gaussian blur of the full-resolution frame, σ = PSF_LEVEL0_SIGMA;
 *   2. levels 1…K: 2×2 box downsample of the previous (unblurred) level — one bilinear tap at the
 *      shared corner of the 2×2 block (exact for even sizes; odd sizes shift the block by up to half
 *      a texel), then a separable Gaussian blur with σ = PSF_LEVEL_SIGMA level texels;
 *   3. composite: out = w_id · frame + Σ_k w_k · level_k (cubic B-spline upsampling from 4 bilinear
 *      taps, GPU Gems 2 ch. 20; bilinear upsampling left square iso-contours around saturated
 *      sources), weights per colour
 *      channel from fitDiffractionPsf, Σ w = 1 per channel (energy conserving).
 * There is no threshold: every pixel is spread by the same PSF; only sources far above display white
 * (the Sun, bright stars at long exposures) leave a visible halo. Outside the frame is black (light
 * from sources beyond the frame edge is missing, and light spread past the edge is lost).
 * Blur targets are half float; the input must therefore be capped below 65504.
 *
 * Input clip (an approximation, not optics): the exposure pass in front clips at PSF_HEADROOM_EV above
 * display white. Physically the PSF acts before any sensor clipping, so a real camera's halo grows
 * with the full source flux. But the Orbit Atlas draws bodies enlarged (the overview Sun ≈ 30× its
 * angular size) at physical surface radiance, which overstates their flux by the area ratio; spread
 * by an energy-conserving PSF that gave a saturated glare ≈ 300 px across. The clip bounds that. Its
 * cost: halos of sources more than PSF_HEADROOM_EV above display white (the Sun at true size at
 * daylight EVs) are fainter than diffraction alone would make them.
 */
import * as THREE from "three";
import { FullScreenQuad, Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { fitDiffractionPsf, PSF_LEVEL0_SIGMA, PSF_LEVEL_SIGMA, PSF_MIP_LEVELS, SCENE_PSF_CAMERA, type PsfCamera } from "./diffractionPsf";

/** the exposed frame is clipped this many EV above display white before the PSF (see above) */
export const PSF_HEADROOM_EV = 4;

const TAPS = 4;

const vertex = /* glsl */ `
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const downFrag = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
in vec2 vUv;
out vec4 outColor;
void main() { outColor = vec4(texture(tSrc, vUv).rgb, 1.0); }`;

const blurFrag = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uStep;
uniform float uW[${TAPS + 1}];
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 s = texture(tSrc, vUv).rgb * uW[0];
  for (int i = 1; i <= ${TAPS}; i++) {
    vec2 d = float(i) * uStep;
    vec2 a = vUv + d, b = vUv - d;
    // outside the frame is black
    if (all(lessThanEqual(a, vec2(1.0)))) s += texture(tSrc, a).rgb * uW[i];
    if (all(greaterThanEqual(b, vec2(0.0)))) s += texture(tSrc, b).rgb * uW[i];
  }
  outColor = vec4(s, 1.0);
}`;

function compositeFrag(levels: number) {
  const samplers = Array.from({ length: levels + 1 }, (_, k) => `uniform sampler2D tL${k};`).join("\n");
  const sum = Array.from({ length: levels + 1 }, (_, k) => `  c += uW[${k + 1}] * ${k === 0 ? "texture" : "bspline"}(tL${k}, vUv).rgb;`).join("\n");
  return /* glsl */ `
precision highp float;
uniform sampler2D tDiffuse;
${samplers}
uniform vec3 uW[${levels + 2}];
uniform bool uBypass;
in vec2 vUv;
out vec4 outColor;
// cubic B-spline interpolation from 4 bilinear taps
vec4 bspline(sampler2D t, vec2 uv) {
  vec2 size = vec2(textureSize(t, 0));
  vec2 st = uv * size - 0.5;
  vec2 i = floor(st), f = st - i;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (-f3 + 3.0 * f2 - 3.0 * f + 1.0) / 6.0;
  vec2 w1 = (3.0 * f3 - 6.0 * f2 + 4.0) / 6.0;
  vec2 w2 = (-3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 h0 = (i - 0.5 + w1 / g0) / size, h1 = (i + 1.5 + w3 / g1) / size;
  return g0.y * (g0.x * texture(t, h0) + g1.x * texture(t, vec2(h1.x, h0.y)))
       + g1.y * (g0.x * texture(t, vec2(h0.x, h1.y)) + g1.x * texture(t, h1));
}
void main() {
  vec4 f = texture(tDiffuse, vUv);
  if (uBypass) {
    outColor = f;
    return;
  }
  vec3 c = uW[0] * f.rgb;
${sum}
  outColor = vec4(c, f.a);
}`;
}

function gaussTaps(sigma: number): number[] {
  const w = Array.from({ length: TAPS + 1 }, (_, i) => Math.exp((-i * i) / (2 * sigma * sigma)));
  const norm = w[0] + 2 * w.slice(1).reduce((s, v) => s + v, 0);
  return w.map((v) => v / norm);
}

function material(fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: vertex, fragmentShader, uniforms, depthTest: false, depthWrite: false });
}

const target = (w: number, h: number) => new THREE.WebGLRenderTarget(w, h, {
  type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false,
});

export class DiffractionPsfPass extends Pass {
  readonly fit: ReturnType<typeof fitDiffractionPsf>;
  /** Copy color without blur while keeping the compositor's buffer swap for depth. */
  bypass = false;
  private readonly levels: number;
  /** per level: [downsampled (unused at level 0), horizontal pass, result] */
  private chain: THREE.WebGLRenderTarget[][] = [];
  private downMat = material(downFrag, { tSrc: { value: null } });
  private blurMat = material(blurFrag, { tSrc: { value: null }, uStep: { value: new THREE.Vector2() }, uW: { value: gaussTaps(PSF_LEVEL_SIGMA) } });
  private compositeMat: THREE.ShaderMaterial;
  private quad = new FullScreenQuad(this.downMat);
  private level0Taps = gaussTaps(PSF_LEVEL0_SIGMA);
  private levelTaps = gaussTaps(PSF_LEVEL_SIGMA);

  constructor(camera: PsfCamera = SCENE_PSF_CAMERA, levels = PSF_MIP_LEVELS) {
    super();
    this.levels = levels;
    this.fit = fitDiffractionPsf(camera, levels);
    const w = this.fit.weights;
    const uniforms: Record<string, THREE.IUniform> = {
      tDiffuse: { value: null },
      uBypass: { value: false },
      // basis order: identity, level 0 … level K
      uW: { value: w[0].map((_, k) => new THREE.Vector3(w[0][k], w[1][k], w[2][k])) },
    };
    for (let k = 0; k <= levels; k++) uniforms[`tL${k}`] = { value: null };
    this.compositeMat = material(compositeFrag(levels), uniforms);
  }

  setSize(width: number, height: number) {
    for (const lv of this.chain) for (const t of lv) t.dispose();
    this.chain = [];
    let w = Math.max(1, width), h = Math.max(1, height);
    for (let k = 0; k <= this.levels; k++) {
      if (k > 0) { w = Math.max(1, Math.ceil(w / 2)); h = Math.max(1, Math.ceil(h / 2)); }
      this.chain.push(k === 0 ? [target(1, 1), target(w, h), target(w, h)] : [target(w, h), target(w, h), target(w, h)]);
    }
  }

  private draw(renderer: THREE.WebGLRenderer, mat: THREE.ShaderMaterial, dst: THREE.WebGLRenderTarget | null) {
    this.quad.material = mat;
    renderer.setRenderTarget(dst);
    this.quad.render(renderer);
  }

  private blur(renderer: THREE.WebGLRenderer, src: THREE.Texture, tmp: THREE.WebGLRenderTarget, dst: THREE.WebGLRenderTarget, taps: number[]) {
    const u = this.blurMat.uniforms;
    u.uW.value = taps;
    u.tSrc.value = src;
    u.uStep.value.set(1 / dst.width, 0);
    this.draw(renderer, this.blurMat, tmp);
    u.tSrc.value = tmp.texture;
    u.uStep.value.set(0, 1 / dst.height);
    this.draw(renderer, this.blurMat, dst);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    const u = this.compositeMat.uniforms;
    u.tDiffuse.value = readBuffer.texture;
    u.uBypass.value = this.bypass;
    if (!this.chain.length) this.setSize(readBuffer.width, readBuffer.height);
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      if (!this.bypass) {
        this.blur(renderer, readBuffer.texture, this.chain[0][1], this.chain[0][2], this.level0Taps);
        let src: THREE.Texture = readBuffer.texture;
        for (let k = 1; k <= this.levels; k++) {
          const [down, tmp, out] = this.chain[k];
          this.downMat.uniforms.tSrc.value = src;
          this.draw(renderer, this.downMat, down);
          this.blur(renderer, down.texture, tmp, out, this.levelTaps);
          src = down.texture;
        }
        for (let k = 0; k <= this.levels; k++) u[`tL${k}`].value = this.chain[k][2].texture;
      }
      this.draw(renderer, this.compositeMat, this.renderToScreen ? null : writeBuffer);
    } finally {
      renderer.autoClear = autoClear;
    }
  }

  dispose() {
    for (const lv of this.chain) for (const t of lv) t.dispose();
    this.chain = [];
    this.downMat.dispose();
    this.blurMat.dispose();
    this.compositeMat.dispose();
    this.quad.dispose();
  }
}

/**
 * Render a point source through a fresh pass on the GPU and read the result back (A7-style check of
 * the implemented PSF against the analytic one). `at` is the source pixel in a size × size frame;
 * the source has amplitude `amplitude` so the widest levels stay in the half-float normal range.
 * Returns RGBA floats, row-major from the bottom row, divided by the amplitude. Needs float render
 * targets (EXT_color_buffer_float); returns null without them.
 */
export function renderPsfImpulse(renderer: THREE.WebGLRenderer, size = 1024, at: [number, number] = [512, 512], amplitude = 3.0e4): Float32Array | null {
  if (!renderer.extensions.has("EXT_color_buffer_float")) return null;
  const data = new Float32Array(size * size * 4);
  const i = (at[1] * size + at[0]) * 4;
  data[i] = data[i + 1] = data[i + 2] = amplitude;
  const src = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.FloatType);
  src.minFilter = src.magFilter = THREE.LinearFilter;
  src.needsUpdate = true;
  const read = new THREE.WebGLRenderTarget(size, size, { type: THREE.FloatType, depthBuffer: false });
  read.texture.dispose();
  read.texture = src;
  const dst = new THREE.WebGLRenderTarget(size, size, { type: THREE.FloatType, depthBuffer: false });
  const pass = new DiffractionPsfPass();
  pass.setSize(size, size);
  pass.render(renderer, dst, read);
  const out = new Float32Array(size * size * 4);
  renderer.readRenderTargetPixels(dst, 0, 0, size, size, out);
  renderer.setRenderTarget(null);
  for (let k = 0; k < out.length; k++) out[k] /= amplitude;
  pass.dispose(); dst.dispose(); src.dispose();
  return out;
}
