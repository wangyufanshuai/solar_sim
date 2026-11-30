/**
 * Roadmap A8: exposure in EV100 (model and constants in app/lib/exposure.ts).
 *
 * The pass sits right after the scene render, before the diffraction PSF, and multiplies the linear HDR frame by
 * 2^(EV_ref − EV), where EV_ref = exposureToEv(renderer.toneMappingExposure). OutputPass then applies
 * toneMappingExposure, so the total scene multiplier is evToExposure(EV).
 *
 * Manual: EV is a uniform. Auto, per frame on the GPU (no read-back):
 *   1. meter: the frame is reduced to a 256² target, each texel averaging a 4×4 grid of bilinear
 *      taps over its footprint (an approximation: features much smaller than a footprint are
 *      undersampled). Each texel stores (w·log2 L, w, v·log2 L, v), L = Rec.709 luminance,
 *      w = [L ≥ floor], v = [L ≥ SKY_FLOOR]: pixels darker than the floor are not metered;
 *   2. the mip chain averages all channels; the 1×1 level gives the masked log-average
 *      L̄ = exp2(Σ w log2 L / Σ w) exactly (box mips of a power-of-two target);
 *   3. adapt: L̄ from (r, g), or from (b, a) when fewer than SKY_FALLBACK_FRACTION of the frame
 *      is above the floor (a sky-only view: the physical star sky, ~1e-7 scene units, is then
 *      metered instead of holding the last sunlit EV);
 *      target = clamp(log2(L̄·unit·100/K) − compensation), EV ← target + (EV − target)·e^(−dt/τ),
 *      stored in a 1×1 ping-pong target (snaps on the first frame and when nothing is metered keeps
 *      the previous value);
 *   4. apply: colour × 2^(EV_ref − EV), then each channel is capped at DISPLAY_WHITE / toneMappingExposure.
 *
 * Highlight cap: by default DISPLAY_WHITE / toneMappingExposure. ACES (as in OutputPass) maps 16 to
 * display white, so capping there leaves the tone-mapped pixel unchanged (an approximation: ACES mixes
 * channels, so a pixel with only some channels above the cap can shift slightly in hue). It keeps the
 * physical solar disc (≈ 6e4 scene units, more under relativistic Doppler boosting) from overflowing
 * half float. In the scene pipeline a diffraction PSF follows, which must see the light above display
 * white to form halos; there `capHeadroomEv` raises the cap to 2^capHeadroomEv × display white
 * (PSF_HEADROOM_EV, diffractionPsfPass.ts).
 * The pass therefore always runs, also when the manual EV equals the renderer's.
 */
import * as THREE from "three";
import { FullScreenQuad, Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { EV_MAX, EV_MIN, METER_K, SCENE_LUMINANCE_UNIT, exposureToEv } from "../lib/exposure";

const METER_SIZE = 256;
const METER_LEVELS = Math.log2(METER_SIZE);
/** exposed linear value that ACES (three.js fit, after its 1/0.6 pre-scale) maps to display white */
export const DISPLAY_WHITE = 16;
/** largest cap: below the half-float maximum of later targets */
const HALF_FLOAT_SAFE = 6.0e4;
/** meter input cap (half-float maximum; Doppler-boosted pixels may already be +Inf) */
const METER_CAP = 65504;
/** second meter mask: anything not exactly black (empty texels of the sky texture decode to 0) */
const SKY_FLOOR = 1e-14;
/** below this metered fraction of the frame the sky mask is used */
export const SKY_FALLBACK_FRACTION = 1e-4;

const vertex = /* glsl */ `
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const meterFrag = /* glsl */ `
precision highp float;
uniform sampler2D tDiffuse;
uniform vec2 uFootprint; // one meter texel in source uv
uniform float uFloor;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec4 s = vec4(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    vec2 uv = vUv + (vec2(float(i), float(j)) - 1.5) * 0.25 * uFootprint;
    float L = min(dot(texture(tDiffuse, uv).rgb, vec3(0.2126, 0.7152, 0.0722)), ${METER_CAP.toFixed(1)});
    float lg = log2(max(L, 1e-30));
    float w = L >= uFloor ? 1.0 : 0.0;
    float v = L >= ${SKY_FLOOR.toExponential()} ? 1.0 : 0.0;
    s += vec4(w * lg, w, v * lg, v);
  }
  outColor = s / 16.0;
}`;

const adaptFrag = /* glsl */ `
precision highp float;
uniform sampler2D tMeter;
uniform sampler2D tPrev;
uniform float uLevel, uUnit, uK, uComp, uMin, uMax, uDt, uTau, uReset;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec4 mm = textureLod(tMeter, vec2(0.5), uLevel);
  vec2 m = mm.y >= ${SKY_FALLBACK_FRACTION.toExponential()} ? mm.rg : mm.ba;
  vec4 prev = texture(tPrev, vec2(0.5));
  bool metered = m.y > 1e-6;
  float target = metered ? clamp(m.x / m.y + log2(uUnit * 100.0 / uK) - uComp, uMin, uMax) : prev.r;
  bool snap = uReset > 0.5 || prev.g < 0.5;
  float ev = snap ? target : target + (prev.r - target) * exp(-uDt / uTau);
  // r: adapted EV, g: valid, b: this frame's target EV, a: metered fraction of the frame
  outColor = vec4(ev, metered || !snap ? 1.0 : 0.0, target, m.y);
}`;

const applyFrag = /* glsl */ `
precision highp float;
uniform sampler2D tDiffuse;
uniform sampler2D tEv;
uniform float uAuto, uEv, uEvRef, uCap;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec4 c = texture(tDiffuse, vUv);
  float ev = uAuto > 0.5 ? texture(tEv, vec2(0.5)).r : uEv;
  outColor = vec4(min(c.rgb * exp2(uEvRef - ev), vec3(uCap)), c.a);
}`;

function material(fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: vertex, fragmentShader, uniforms, depthTest: false, depthWrite: false });
}

export class AutoExposurePass extends Pass {
  auto = false;
  /** manual EV100 (ignored in auto mode) */
  ev100 = exposureToEv(1);
  /** auto mode: EV of compensation (+1 = twice as bright) */
  compensation = 0;
  /** auto mode: adaptation time constant in seconds */
  tau = 0.6;
  /**
   * auto mode: pixels below this scene luminance are not metered while at least
   * SKY_FALLBACK_FRACTION of the frame is above it. 0.05 scene units ≈ 1.9e3 cd/m², so sunlit
   * bodies and the Sun drive the meter and the physical sky (~1e-7) does not. Measured in the
   * overview: 0.05 → EV 14.3 (2.8 % of pixels), against the sunny-16 default of 15.0.
   */
  floor = 0.05;
  /** highlight cap = DISPLAY_WHITE · 2^capHeadroomEv / toneMappingExposure, at most HALF_FLOAT_SAFE */
  capHeadroomEv = 0;
  private meterTarget = new THREE.WebGLRenderTarget(METER_SIZE, METER_SIZE, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false,
  });
  /** 1×1 adapted-EV ping-pong; float when the context can render to it, else half float */
  private evTargets: THREE.WebGLRenderTarget[] = [];
  private evIndex = 0;
  private reset = true;
  private meterMat = material(meterFrag, { tDiffuse: { value: null }, uFootprint: { value: new THREE.Vector2(1 / METER_SIZE, 1 / METER_SIZE) }, uFloor: { value: 1e-4 } });
  private adaptMat = material(adaptFrag, {
    tMeter: { value: null }, tPrev: { value: null }, uLevel: { value: METER_LEVELS }, uUnit: { value: SCENE_LUMINANCE_UNIT }, uK: { value: METER_K },
    uComp: { value: 0 }, uMin: { value: EV_MIN }, uMax: { value: EV_MAX }, uDt: { value: 0 }, uTau: { value: 0.6 }, uReset: { value: 1 },
  });
  private applyMat = material(applyFrag, { tDiffuse: { value: null }, tEv: { value: null }, uAuto: { value: 0 }, uEv: { value: 0 }, uEvRef: { value: 0 }, uCap: { value: DISPLAY_WHITE } });
  private quad = new FullScreenQuad(this.meterMat);
  private readBack = new Float32Array(4);

  /** restart adaptation from the next metered value (e.g. after switching auto on) */
  snap() { this.reset = true; }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, deltaTime: number) {
    const evRef = exposureToEv(renderer.toneMappingExposure);
    if (!this.evTargets.length) {
      const type = renderer.extensions.has("EXT_color_buffer_float") ? THREE.FloatType : THREE.HalfFloatType;
      this.evTargets = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, {
        type, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
      }));
    }
    if (this.auto) {
      this.meterMat.uniforms.tDiffuse.value = readBuffer.texture;
      this.meterMat.uniforms.uFloor.value = this.floor;
      this.quad.material = this.meterMat;
      renderer.setRenderTarget(this.meterTarget);
      this.quad.render(renderer); // mipmaps are regenerated when the target is unbound

      const prev = this.evTargets[this.evIndex], next = this.evTargets[1 - this.evIndex];
      const u = this.adaptMat.uniforms;
      u.tMeter.value = this.meterTarget.texture;
      u.tPrev.value = prev.texture;
      u.uComp.value = this.compensation;
      u.uDt.value = Math.min(deltaTime, 0.25);
      u.uTau.value = this.tau;
      u.uReset.value = this.reset ? 1 : 0;
      this.quad.material = this.adaptMat;
      renderer.setRenderTarget(next);
      this.quad.render(renderer);
      this.evIndex = 1 - this.evIndex;
      this.reset = false;
    } else {
      this.reset = true;
    }
    const a = this.applyMat.uniforms;
    a.tDiffuse.value = readBuffer.texture;
    a.tEv.value = this.evTargets[this.evIndex].texture;
    a.uAuto.value = this.auto ? 1 : 0;
    a.uEv.value = this.ev100;
    a.uEvRef.value = evRef;
    a.uCap.value = Math.min(HALF_FLOAT_SAFE, (DISPLAY_WHITE * 2 ** this.capHeadroomEv) / Math.max(renderer.toneMappingExposure, 1e-6));
    this.quad.material = this.applyMat;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  /** read the adaptation state (stalls the GPU; for tests and the HUD read-out, not every frame) */
  readState(renderer: THREE.WebGLRenderer): { ev: number; targetEv: number; meteredFraction: number } | null {
    const t = this.evTargets[this.evIndex];
    if (!this.auto || !t || t.texture.type !== THREE.FloatType) return null;
    renderer.readRenderTargetPixels(t, 0, 0, 1, 1, this.readBack);
    return { ev: this.readBack[0], targetEv: this.readBack[2], meteredFraction: this.readBack[3] };
  }

  dispose() {
    this.meterTarget.dispose();
    for (const t of this.evTargets) t.dispose();
    this.meterMat.dispose();
    this.adaptMat.dispose();
    this.applyMat.dispose();
    this.quad.dispose();
  }
}
