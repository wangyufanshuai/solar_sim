"use client";

import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { useEffect, useLayoutEffect, useRef } from "react";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { createVignetteShaderPass } from "./vignetteShaderPass";
import { RelativisticCameraPass } from "./relativisticCameraPass";
import { AutoExposurePass } from "./autoExposurePass";
import { DiffractionPsfPass, PSF_HEADROOM_EV, renderPsfImpulse } from "./diffractionPsfPass";
import { displayOverlays } from "./DisplayOverlay";
import { imageRingEnergies, type fitDiffractionPsf } from "./diffractionPsf";
import { useRelativisticOpticsStateRef } from "../context/RelativisticOpticsContext";
import type { SolarPresentationMode } from "../lib/orbitAtlasPresentation";
import { exposureToEv } from "../lib/exposure";
import type {
  AtlasReferenceGradeCompositeProfile,
  AtlasGlobalColorGradeProfile,
  AtlasSelectedBodyLightingProfile,
} from "../lib/simulationDiagnosticsTypes";

type PassRefs = {
  composer: EffectComposer;
  psfPass: DiffractionPsfPass;
  vignettePass: ShaderPass;
  /** null when the camera is not perspective (then a plain RenderPass is used) */
  relativisticPass: RelativisticCameraPass | null;
  exposurePass: AutoExposurePass;
  overlayPass: DisplayOverlayPass;
};

const OVERLAY_LAYER = 7;

class DisplayOverlayPass extends RenderPass {
  private readonly layers = new Map<THREE.Object3D, number>();
  private warnedOddSwap = false;

  private swapsBefore(composer: EffectComposer): number {
    const index = composer.passes.indexOf(this);
    return composer.passes
      .slice(0, index < 0 ? composer.passes.length : index)
      .filter(pass => pass.enabled && pass.needsSwap).length;
  }

  renderFrame(composer: EffectComposer, cameraHasSceneDepth: boolean) {
    this.enabled = false;
    const roots = cameraHasSceneDepth ? displayOverlays.get(this.scene) : undefined;
    if (!roots?.size) {
      composer.render();
      return;
    }

    const swaps = this.swapsBefore(composer);
    if (swaps % 2 !== 0) {
      if (process.env.NODE_ENV !== "production" && !this.warnedOddSwap) {
        this.warnedOddSwap = true;
        console.warn("[A8] Display overlays are using the main RenderPass because " +
          swaps + " color-buffer swap" + (swaps === 1 ? "" : "s") + " precede the overlay pass.");
      }
      // The overlay objects are still on layer 0 here. The main RenderPass
      // draws them with the scene depth, then the remaining post passes grade
      // the complete frame. This is the safe path when a color pass is off.
      composer.render();
      return;
    }

    const cameraMask = this.camera.layers.mask;
    try {
      this.camera.layers.disable(OVERLAY_LAYER);
      for (const group of roots) {
        group.traverseVisible(object => {
          if (this.layers.has(object)) return;
          this.layers.set(object, object.layers.mask);
          object.layers.set(OVERLAY_LAYER);
        });
      }
      this.enabled = this.layers.size > 0;
      composer.render();
    } finally {
      for (const [object, mask] of this.layers) object.layers.mask = mask;
      this.layers.clear();
      this.camera.layers.mask = cameraMask;
    }
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget, deltaTime: number, maskActive: boolean) {
    const mask = this.camera.layers.mask;
    const background = this.scene.background;
    // The exposure and PSF color passes swap twice. PSF leaves the depth of
    // the original scene buffer intact, so annotations still go behind planets.
    this.clear = false;
    this.camera.layers.set(OVERLAY_LAYER);
    this.scene.background = null;
    try {
      super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    } finally {
      this.scene.background = background;
      this.camera.layers.mask = mask;
    }
  }
}

export default function ThreeJsPostPipeline({
  visualEnhance = false,
  presentationMode = "sandbox",
  selectedBodyLightingProfile = "overview",
  cinematicPostFxProfile,
  referenceGradeCompositeProfile,
  globalColorGradeProfile,
}: {
  visualEnhance?: boolean;
  presentationMode?: SolarPresentationMode;
  selectedBodyLightingProfile?: AtlasSelectedBodyLightingProfile;
  cinematicPostFxProfile?: string;
  referenceGradeCompositeProfile?: AtlasReferenceGradeCompositeProfile;
  globalColorGradeProfile?: AtlasGlobalColorGradeProfile;
}) {
  const { gl, scene, camera, size } = useThree();
  const refs = useRef<PassRefs | null>(null);
  const exposureEvOverride = useRef<number | null>(null); // dev hook __atlasExposureV1({ ev })
  const opticsRef = useRelativisticOpticsStateRef();

  useLayoutEffect(() => {
    // A8: 32-bit float buffers where the GPU can render to and filter them. The physical night sky
    // is ~1e-7 scene units, below the half-float normal range (6.1e-5), and would flush to zero.
    const floatOk = gl.extensions.has("EXT_color_buffer_float") && gl.extensions.has("OES_texture_float_linear");
    const hdrType = floatOk ? THREE.FloatType : THREE.HalfFloatType;
    const composer = new EffectComposer(gl, new THREE.WebGLRenderTarget(Math.max(1, size.width), Math.max(1, size.height), { type: hdrType }));
    // A10: identical to RenderPass at β = 0; renders through a cube map when β > 0
    const relativisticPass = camera instanceof THREE.PerspectiveCamera ? new RelativisticCameraPass(scene, camera) : null;
    if (relativisticPass && /Mobi|Android/i.test(navigator.userAgent)) relativisticPass.faceSizeCap = 512;
    if (relativisticPass) relativisticPass.textureType = hdrType;
    const renderPass = relativisticPass ?? new RenderPass(scene, camera);
    // A8 余项: the camera's diffraction PSF (Airy approximation, diffractionPsf.ts) instead of a threshold
    // bloom; halos come from light above display white spread by the PSF.
    const psfPass = new DiffractionPsfPass();
    const overlayPass = new DisplayOverlayPass(scene, camera);
    const vignettePass = createVignetteShaderPass(0.58, 1.08);
    const outputPass = new OutputPass();
    // A8: EV exposure ahead of the PSF; clipped PSF_HEADROOM_EV above display white, not at it
    const exposurePass = new AutoExposurePass();
    exposurePass.capHeadroomEv = PSF_HEADROOM_EV;

    composer.addPass(renderPass);
    composer.addPass(exposurePass);
    composer.addPass(psfPass);
    composer.addPass(overlayPass);
    composer.addPass(vignettePass);
    composer.addPass(outputPass);

    // Match the renderer's pixel ratio; at 1 the composited frame was upscaled on HiDPI screens.
    composer.setPixelRatio(gl.getPixelRatio());
    composer.setSize(size.width, size.height);

    refs.current = { composer, psfPass, vignettePass, relativisticPass, exposurePass, overlayPass };
    if (process.env.NODE_ENV !== "production") {
      // dev-only measurement hook (visual-physics suite, screenshots): adapted EV state
      // { ev } pins a manual EV100 over the camera optics (美 7-b eclipse captures), { ev: null } releases it
      (window as unknown as { __atlasExposureV1?: (o?: { floor?: number; ev?: number | null }) => unknown }).__atlasExposureV1 = (o) => {
        if (o?.floor !== undefined) exposurePass.floor = o.floor;
        if (o?.ev !== undefined) { exposureEvOverride.current = o.ev; if (o.ev !== null) { exposurePass.auto = false; exposurePass.ev100 = o.ev; } }
        return {
        auto: exposurePass.auto, manualEv: exposurePass.ev100, floor: exposurePass.floor, state: exposurePass.readState(gl),
      }; };
      // dev-only (S6 arrival photometry): the linear scene radiance of the next frame, as rendered into
      // the HDR buffer before exposure, PSF and tone mapping. rect = [x, y, w, h] in buffer pixels,
      // y from the bottom (GL); resolves with RGBA floats, row-major from the bottom row.
      const exposureRender = exposurePass.render.bind(exposurePass);
      let linearRequest: { rect: [number, number, number, number]; resolve: (r: unknown) => void } | null = null;
      exposurePass.render = (renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, deltaTime: number) => {
        if (linearRequest) {
          const { rect, resolve } = linearRequest;
          linearRequest = null;
          const out = new Float32Array(rect[2] * rect[3] * 4);
          if (readBuffer.texture.type === THREE.FloatType) renderer.readRenderTargetPixels(readBuffer, rect[0], rect[1], rect[2], rect[3], out);
          resolve({ rect, width: readBuffer.width, height: readBuffer.height, float: readBuffer.texture.type === THREE.FloatType, data: Array.from(out) });
        }
        exposureRender(renderer, writeBuffer, readBuffer, deltaTime);
      };
      (window as unknown as { __atlasLinearV1?: (rect: [number, number, number, number]) => Promise<unknown> }).__atlasLinearV1 = (rect) =>
        new Promise((resolve) => { linearRequest = { rect, resolve }; });
      // dev-only: the fitted PSF weights and a point source rendered through the PSF pass on this GPU.
      // { enabled: false } bypasses the pass, for checks that measure shading geometry (X1-v terminator
      // fit) rather than the camera optics; the PSF spreads lit pixels across the terminator.
      (window as unknown as { __atlasPsfV1?: (o?: { size?: number; at?: [number, number]; enabled?: boolean; passEnabled?: boolean }) => unknown }).__atlasPsfV1 = (o) => {
        if (o?.enabled !== undefined) { psfPass.bypass = !o.enabled; return { enabled: !psfPass.bypass }; }
        if (o?.passEnabled !== undefined) { psfPass.enabled = o.passEnabled; return { passEnabled: psfPass.enabled }; }
        const size = o?.size ?? 1024, at = o?.at ?? [size / 2, size / 2];
        const img = renderPsfImpulse(gl, size, at);
        const fit = psfPass.fit as ReturnType<typeof fitDiffractionPsf>;
        return {
          size, at, sigmas: fit.sigmas, weights: fit.weights, bandCentreF: fit.bandCentreF,
          channels: fit.report.map((r, c) => ({ radii: r.radii, target: r.target, model: r.model, measured: img ? imageRingEnergies(img, size, at, c, r.radii) : null })),
        };
      };
    }

    return () => {
      psfPass.dispose();
      vignettePass.dispose();
      outputPass.dispose();
      relativisticPass?.dispose();
      exposurePass.dispose();
      overlayPass.dispose();
      composer.dispose();
      refs.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, scene, camera]);

  useEffect(() => {
    const v = refs.current?.vignettePass;
    if (!v) return;
    const cinematicCloseup =
      selectedBodyLightingProfile !== "overview" &&
      cinematicPostFxProfile === "aces-vignette-restrained-bloom";
    const referenceGradeCloseup = referenceGradeCompositeProfile === "selected-body-subject-matte";
    const v55GlobalColor = globalColorGradeProfile === "filmic-cool-space-warm-planet-protection";
    const gasGiantCloseup = selectedBodyLightingProfile === "gas-giant-closeup";
    // the PSF has no per-profile strength: it is the camera's, the same in every view
    if (v.uniforms.darkness && v.uniforms.offset) {
      v.uniforms.darkness.value =
        v55GlobalColor
          ? cinematicCloseup ? presentationMode === "orbit-atlas" ? 0.48 : 0.56 : presentationMode === "orbit-atlas" ? 0.38 : 0.52
          : cinematicCloseup
          ? referenceGradeCloseup ? presentationMode === "orbit-atlas" ? 0.44 : 0.52 : presentationMode === "orbit-atlas" ? 0.38 : 0.5
          : presentationMode === "orbit-atlas" ? 0.34 : visualEnhance ? 0.52 : 0.58;
      v.uniforms.offset.value =
        v55GlobalColor
          ? cinematicCloseup ? gasGiantCloseup ? 0.96 : 0.98 : presentationMode === "orbit-atlas" ? 0.98 : 1.04
          : cinematicCloseup
          ? referenceGradeCloseup ? gasGiantCloseup ? 0.98 : 1.0 : gasGiantCloseup ? 1.02 : 1.04
          : presentationMode === "orbit-atlas" ? 1.0 : visualEnhance ? 0.98 : 1.08;
    }
  }, [cinematicPostFxProfile, globalColorGradeProfile, presentationMode, referenceGradeCompositeProfile, selectedBodyLightingProfile, visualEnhance]);

  useEffect(() => {
    const c = refs.current?.composer;
    if (!c) return;
    c.setPixelRatio(gl.getPixelRatio());
    c.setSize(size.width, size.height);
  }, [gl, size.width, size.height, size]);

  useFrame(() => {
    const composer = refs.current?.composer;
    if (!composer) return;
    const rp = refs.current?.relativisticPass;
    const optics = opticsRef?.current;
    if (rp) {
      rp.beta = optics?.cameraBeta ?? 0;
      rp.doppler = optics?.cameraDoppler ?? true;
      const v = optics?.cameraVelocityDirection;
      if (rp.beta > 0) { if (v) rp.direction.set(v[0], v[1], v[2]); else camera.getWorldDirection(rp.direction); }
    }
    const ep = refs.current!.exposurePass;
    if (exposureEvOverride.current !== null) {
      ep.auto = false;
      ep.ev100 = exposureEvOverride.current;
    } else if (optics) {
      if (optics.exposureAuto && !ep.auto) ep.snap();
      ep.auto = optics.exposureAuto;
      ep.ev100 = optics.exposureEv100 ?? exposureToEv(gl.toneMappingExposure);
      ep.compensation = optics.exposureCompensation;
    }
    // The aberration cube map supplies no screen-space scene depth.
    refs.current!.overlayPass.renderFrame(composer, !(rp && rp.beta > 0));
  }, 1);

  return null;
}
