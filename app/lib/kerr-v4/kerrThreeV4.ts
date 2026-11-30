/**
 * three.js bindings for the Kerr v4 shader: material creation and uniform
 * upload. Kept framework-agnostic (no React) so it can be exercised in a plain
 * three.js test as well as from the R3F component.
 */
import * as THREE from "three";
import { kerrFragmentShaderV4, type KerrRenderSettingsV4, type KerrUniformValuesV4 } from "./kerrShaderV4";
import { KERR_BLOOM_FALLOFF_V4, KERR_BLOOM_STRENGTH_V4, compositeFrag, downFrag, fsVert, upFrag } from "./kerrWebGLRendererV4";
import { KERR_SKY_MILKYWAY_GAIN_V4, KERR_SKY_SLOTS_V4, KERR_SKY_STAR_FLUX_V4, type KerrSkyDataV4 } from "./kerrSkyV4";

const traceVertex = /* glsl */ `
in vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`;

export type KerrTracePassV4 = {
  scene: THREE.Scene;
  camera: THREE.OrthographicCamera;
  material: THREE.RawShaderMaterial;
  dispose: () => void;
};

export function createKerrTracePassV4(): KerrTracePassV4 {
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: traceVertex,
    fragmentShader: kerrFragmentShaderV4.replace(/^#version 300 es\s*/m, ""),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uResolution: { value: new THREE.Vector2(1, 1) },
      uSpin: { value: 0 },
      uRh: { value: 2 },
      uCapture: { value: 2.02 },
      uRIn: { value: 6 },
      uROut: { value: 20 },
      uEscapeR: { value: 600 },
      uStepScale: { value: 0.04 },
      uMaxSteps: { value: 1500 },
      uCamPos: { value: new THREE.Vector3() },
      uU: { value: new THREE.Vector4() },
      uSkyToInfinity: { value: 0 },
      uEF: { value: new THREE.Vector4() },
      uER: { value: new THREE.Vector4() },
      uEU: { value: new THREE.Vector4() },
      uG: { value: new THREE.Matrix4() },
      uTanHalfFov: { value: 0.3 },
      uAspect: { value: 1 },
      uFlux4: { value: new Float32Array(128) },
      uBB: { value: new Float32Array(64 * 3) },
      uBBLogY4: { value: new Float32Array(64) },
      uDiskTMax: { value: 7000 },
      uExposure: { value: 0.6 },
      uStarBrightness: { value: 1 },
      uTime: { value: 0 },
      uDiskDetail: { value: 0.85 },
      uLumGamma: { value: 0.5 },
      uMode: { value: 0 },
      uJitter: { value: new THREE.Vector2() },
      uThin: { value: 0 },
      uThinP: { value: 3 },
      uIscoE: { value: 0.94 },
      uIscoL: { value: 3.46 },
      uSkySource: { value: 0 },
      uStarCells: { value: null },
      uStarCellsN: { value: 1 },
      uMilkyWay: { value: null },
      uMilkyWayGain: { value: 0 },
      uStarFlux: { value: KERR_SKY_STAR_FLUX_V4 },
      uIcrsFromKS: { value: new THREE.Matrix3() },
    },
  });
  const geometry = new THREE.BufferGeometry();
  // itemSize 3 keeps three's bounding-sphere code happy; the shader reads .xy
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  return {
    scene,
    camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    material,
    dispose: () => {
      material.dispose();
      geometry.dispose();
    },
  };
}

/** three.js textures for the real sky (kerrSkyV4.ts); dispose() when done. */
export type KerrThreeSkyV4 = { cells: THREE.DataTexture; milkyWay: THREE.Texture | null; n: number; icrsFromKs: THREE.Matrix3; dispose: () => void };

export function createKerrThreeSkyV4(data: KerrSkyDataV4): KerrThreeSkyV4 {
  const cells = new THREE.DataTexture(data.cells as Float32Array<ArrayBuffer>, 6 * data.n, data.n * KERR_SKY_SLOTS_V4, THREE.RGBAFormat, THREE.FloatType);
  cells.minFilter = THREE.NearestFilter;
  cells.magFilter = THREE.NearestFilter;
  cells.needsUpdate = true;
  let milkyWay: THREE.Texture | null = null;
  if (data.milkyWayImage) {
    milkyWay = new THREE.Texture(data.milkyWayImage as HTMLImageElement);
    // linear values (sqrt(L / L_ref)), not sRGB; default flipY puts image row 0 (dec +90) at v = 1
    milkyWay.colorSpace = THREE.NoColorSpace;
    milkyWay.wrapS = THREE.RepeatWrapping;
    milkyWay.minFilter = THREE.LinearMipmapLinearFilter;
    milkyWay.generateMipmaps = true;
    milkyWay.needsUpdate = true;
  }
  const m = data.icrsFromKs;
  const icrsFromKs = new THREE.Matrix3().set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]);
  return { cells, milkyWay, n: data.n, icrsFromKs, dispose: () => { cells.dispose(); milkyWay?.dispose(); } };
}

export function applyKerrUniformsV4(
  material: THREE.RawShaderMaterial,
  values: KerrUniformValuesV4,
  settings: KerrRenderSettingsV4,
  width: number,
  height: number,
  mode: 0 | 1 | 2,
  time: number,
  jitter: [number, number] = [0, 0],
  sky: KerrThreeSkyV4 | null = null,
) {
  const u = material.uniforms;
  u.uSkySource.value = sky ? 1 : 0;
  if (sky) {
    u.uStarCells.value = sky.cells;
    u.uStarCellsN.value = sky.n;
    u.uMilkyWay.value = sky.milkyWay;
    u.uMilkyWayGain.value = sky.milkyWay ? KERR_SKY_MILKYWAY_GAIN_V4 : 0;
    u.uIcrsFromKS.value.copy(sky.icrsFromKs);
  }
  const f = values.frame;
  u.uResolution.value.set(width, height);
  u.uSpin.value = f.spin;
  u.uRh.value = values.rh;
  u.uCapture.value = values.capture;
  u.uRIn.value = values.flux.rIn;
  u.uROut.value = values.flux.rOut;
  u.uEscapeR.value = values.escapeR;
  u.uStepScale.value = settings.stepScale;
  u.uMaxSteps.value = settings.maxSteps;
  u.uCamPos.value.set(f.position[0], f.position[1], f.position[2]);
  u.uU.value.fromArray(f.u);
  u.uSkyToInfinity.value = f.observer === "infall" || f.observer === "geodesic" ? 1 : 0;
  u.uEF.value.fromArray(f.eForward);
  u.uER.value.fromArray(f.eRight);
  u.uEU.value.fromArray(f.eUp);
  // Matrix4.set takes row-major arguments; the metric is symmetric anyway
  const g = f.metric;
  u.uG.value.set(g[0][0], g[0][1], g[0][2], g[0][3], g[1][0], g[1][1], g[1][2], g[1][3], g[2][0], g[2][1], g[2][2], g[2][3], g[3][0], g[3][1], g[3][2], g[3][3]);
  u.uTanHalfFov.value = f.tanHalfFovY;
  u.uAspect.value = f.aspect;
  u.uFlux4.value = values.flux.values;
  u.uBB.value = values.bb;
  u.uBBLogY4.value = values.bbLogY;
  u.uDiskTMax.value = settings.diskTMax;
  u.uExposure.value = settings.exposure;
  u.uStarBrightness.value = settings.starBrightness;
  u.uTime.value = time;
  u.uDiskDetail.value = mode === 1 ? 0 : settings.diskDetail;
  u.uLumGamma.value = settings.luminanceGamma;
  u.uMode.value = mode;
  u.uJitter.value.set(mode === 1 ? 0 : jitter[0], mode === 1 ? 0 : jitter[1]);
  u.uThin.value = settings.emission === "thin230" ? 1 : 0;
  u.uThinP.value = settings.thinProfileP ?? 3;
  u.uIscoE.value = values.iscoE;
  u.uIscoL.value = values.iscoL;
}

// --- cinematic post chain in three.js (same GLSL as KerrCinematicPipelineV4) ---

const stripVersion = (src: string) => src.replace(/^#version 300 es\s*/m, "");

/**
 * HDR accumulation, bloom mip chain and composite for the R3F renderer: the
 * three.js counterpart of KerrCinematicPipelineV4 (same shaders, falloff and
 * strength). `accumulate()` traces one (possibly jittered) sample into the HDR
 * target as a running mean; `bloom()` rebuilds the glare chain from it; the
 * returned `composite` material tone-maps HDR + bloom (ACES, sRGB) for display.
 * Set `composite.uniforms.uDisplayLinear` to 1 when the host renderer's output
 * pass does the sRGB encode, so the frame is not encoded twice.
 */
export type KerrPostChainV4 = {
  hdr: THREE.WebGLRenderTarget;
  composite: THREE.RawShaderMaterial;
  resize: (w: number, h: number) => void;
  accumulate: (gl: THREE.WebGLRenderer, trace: KerrTracePassV4, sample: number) => void;
  bloom: (gl: THREE.WebGLRenderer) => void;
  dispose: () => void;
};

export function createKerrPostChainV4(levels = 6, falloff = KERR_BLOOM_FALLOFF_V4, strength = KERR_BLOOM_STRENGTH_V4): KerrPostChainV4 {
  const makeTarget = (w: number, h: number) =>
    new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });
  const quad = new THREE.BufferGeometry();
  quad.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mat = (frag: string, uniforms: Record<string, THREE.IUniform>, blending?: Partial<THREE.ShaderMaterialParameters>) =>
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: stripVersion(fsVert),
      fragmentShader: stripVersion(frag),
      uniforms,
      depthTest: false,
      depthWrite: false,
      ...blending,
    });
  const down = mat(downFrag, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
  const up = mat(
    upFrag,
    { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() } },
    {
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.ConstantAlphaFactor,
      blendDst: THREE.OneFactor,
      blendAlpha: falloff,
    },
  );
  const composite = mat(compositeFrag, { uHdr: { value: null }, uBloom: { value: null }, uBloomStrength: { value: strength }, uDisplayLinear: { value: 0 } });
  const mesh = new THREE.Mesh(quad, down);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  let targets: THREE.WebGLRenderTarget[] = [];
  const chain: KerrPostChainV4 = {
    hdr: makeTarget(1, 1),
    composite,
    resize(w, h) {
      if (chain.hdr.width === w && chain.hdr.height === h && targets.length) return;
      chain.hdr.dispose();
      for (const t of targets) t.dispose();
      chain.hdr = makeTarget(w, h);
      targets = [];
      let cw = w, ch = h;
      for (let i = 1; i <= levels; i++) {
        cw = Math.max(1, cw >> 1);
        ch = Math.max(1, ch >> 1);
        targets.push(makeTarget(cw, ch));
      }
      composite.uniforms.uHdr.value = chain.hdr.texture;
      composite.uniforms.uBloom.value = targets[0].texture;
    },
    accumulate(gl, trace, sample) {
      const m = trace.material;
      if (sample > 0) {
        // running mean: dst = dst·n/(n+1) + src/(n+1)
        m.transparent = true;
        m.blending = THREE.CustomBlending;
        m.blendEquation = THREE.AddEquation;
        m.blendSrc = THREE.ConstantAlphaFactor;
        m.blendDst = THREE.OneMinusConstantAlphaFactor;
        m.blendAlpha = 1 / (sample + 1);
      } else {
        m.transparent = false;
        m.blending = THREE.NoBlending;
      }
      const previous = gl.getRenderTarget();
      const autoClear = gl.autoClear;
      gl.autoClear = sample === 0;
      gl.setRenderTarget(chain.hdr);
      gl.render(trace.scene, trace.camera);
      gl.autoClear = autoClear;
      gl.setRenderTarget(previous);
    },
    bloom(gl) {
      const previous = gl.getRenderTarget();
      const autoClear = gl.autoClear;
      let src = chain.hdr;
      mesh.material = down;
      gl.autoClear = true;
      for (const t of targets) {
        down.uniforms.uSrc.value = src.texture;
        down.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
        gl.setRenderTarget(t);
        gl.render(scene, camera);
        src = t;
      }
      mesh.material = up;
      gl.autoClear = false;
      for (let i = targets.length - 1; i > 0; i--) {
        up.uniforms.uSrc.value = targets[i].texture;
        up.uniforms.uTexel.value.set(1 / targets[i].width, 1 / targets[i].height);
        gl.setRenderTarget(targets[i - 1]);
        gl.render(scene, camera);
      }
      gl.autoClear = autoClear;
      gl.setRenderTarget(previous);
    },
    dispose() {
      chain.hdr.dispose();
      for (const t of targets) t.dispose();
      down.dispose();
      up.dispose();
      composite.dispose();
      quad.dispose();
    },
  };
  return chain;
}
