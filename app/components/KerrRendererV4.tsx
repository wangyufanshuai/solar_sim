"use client";

/**
 * R3F wrapper for the Kerr v4 per-pixel ray tracer (app/lib/kerr-v4).
 *
 * Replaces the 2D heuristic in KerrRayTraceRendererV3 for the black-hole view:
 * every pixel integrates a Kerr null geodesic from the current three.js camera,
 * so orbiting the camera, changing spin or inclination all change the image
 * physically. The same shader is scored against the float64 reference in
 * app/lib/kerr-v4/validation (see README there).
 *
 * Coordinates: the hole sits at `center` (scene units) with its spin along
 * scene +Y (default) or +Z (`spinAxis="z"`). `sceneUnitsPerM` sets the scale
 * (how many scene units one gravitational radius M occupies). For +Y, three
 * (x, y, z) maps to Kerr–Schild (x, −z, y), a proper rotation; for +Z the
 * axes coincide.
 *
 * Cost control: the trace is rendered into an offscreen HDR target at
 * `resolutionScale` and only re-traced when the camera, spin or settings
 * change (or every frame when `animateDisk` is on). Once the view has been
 * unchanged for `settleMs`, traces at `stillResolutionScale` replace it, one per
 * frame, each with a different sub-pixel jitter, averaged into a running mean
 * (`stillSamples` samples of temporal supersampling). Measured on an RTX 4060
 * Laptop GPU (scripts/kerr-v4/benchmark.mts): 1920x1080 per-pixel trace 43 ms,
 * 960x540 trace 11.6 ms.
 *
 * Display, "linear-hdr" (default, roadmap A8 余项): the trace is drawn as linear radiance in the
 * scene luminance unit (kerrSceneRadiance.ts: blackbody luminance relative to 6500 K × L_v(6500 K),
 * seen through an ND 5.1 filter), and the scene's post pipeline does the rest exactly as for the Sun
 * and planets: EV exposure, diffraction PSF, ACES and sRGB (app/effects/ThreeJsPostPipeline.tsx).
 *
 * Display, "tonemapped" (for hosts without that pipeline): HDR trace + bloom mip chain + ACES, the
 * same shaders and constants as the standalone demo's KerrCinematicPipelineV4, applied once: host
 * tone mapping is switched off while mounted (see the A8 note below).
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { aimLikeStatic, buildCameraFrame, clampKsRadius, equatorialPose, orbitCamera, type KerrCameraInput, type KerrObserver } from "../lib/kerr-v4/kerrCameraV4";
import { geodesicCamera, geodesicStartVelocity, integrateObserver, observerAtPacked, packedSample, packWorldline, OBSERVER_SAMPLE_STRIDE, type GeodesicStart, type PackedWorldline } from "../lib/kerr-v4/kerrGeodesicObserver";
import type { GeodesicJob, GeodesicJobResult } from "../lib/kerr-v4/kerrGeodesicObserver.worker";
import { acquireAtlasResource } from "../lib/atlasResourceLifecycle";
import { DEFAULT_KERR_GEODESIC_VIEW, GEODESIC_ORBITS, setKerrGeodesicReadout, type KerrGeodesicView } from "../lib/kerr-v4/kerrGeodesicView";
import { KERR_V4_CINEMATIC, prepareKerrUniformsV4, type KerrRenderSettingsV4 } from "../lib/kerr-v4/kerrShaderV4";
import { applyKerrUniformsV4, createKerrPostChainV4, createKerrThreeSkyV4, createKerrTracePassV4, type KerrPostChainV4, type KerrThreeSkyV4 } from "../lib/kerr-v4/kerrThreeV4";
import { loadKerrSkyV4 } from "../lib/kerr-v4/kerrSkyV4";
import { icrsFromKsInScene } from "../lib/skyFrame";
import { KERR_BLOOM_FALLOFF_V4, kerrJitterV4 } from "../lib/kerr-v4/kerrWebGLRendererV4";

const KERR_SCENE_BLOOM_STRENGTH_V4 = 0.06;
import { dot4, ksMetricLower, ksRadius, outerHorizon, type Vec3 } from "../lib/kerr-v4/kerrMetricKS";
import { isAtlasDevMode } from "../lib/atlasDevMode";
import { KERR_SCENE_RADIANCE_SCALE } from "../lib/kerr-v4/kerrSceneRadiance";

const hdrVertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const hdrFragment = /* glsl */ `
uniform sampler2D uTrace;
uniform float uScale; // trace units → scene luminance units (KERR_SCENE_RADIANCE_SCALE)
varying vec2 vUv;
void main() { gl_FragColor = vec4(texture2D(uTrace, vUv).rgb * uScale, 1.0); }
`;

export type KerrRendererV4Props = {
  spin: number;
  center?: [number, number, number];
  sceneUnitsPerM?: number;
  settings?: Partial<KerrRenderSettingsV4>;
  /** fraction of the canvas resolution traced while the view changes */
  resolutionScale?: number;
  /** fraction traced once the view has settled (1 = native resolution) */
  stillResolutionScale?: number;
  /** jittered still traces averaged once the view has settled (1 = no supersampling) */
  stillSamples?: number;
  /** milliseconds without change before the still trace */
  settleMs?: number;
  /** re-trace every frame with Keplerian disk rotation */
  animateDisk?: boolean;
  /** scene axis along which the hole spins (the disk lies in the perpendicular plane) */
  spinAxis?: "y" | "z";
  /**
   * "linear-hdr" (default) draws scene-unit radiance for the scene's EV / PSF / tone-mapping pipeline;
   * "tonemapped" draws final sRGB (own bloom + ACES) for hosts without that pipeline
   */
  output?: "tonemapped" | "linear-hdr";
  /**
   * "real": catalogue stars + NASA SVS Milky Way in their true directions, taking the scene
   * as the J2000 ecliptic frame (app/lib/skyFrame.ts); falls back to procedural if the
   * assets fail to load. "procedural": the catalogue-free starfield.
   */
  sky?: "real" | "procedural";
  /**
   * "static" (default): the observer is at rest at the three.js camera. "circular" (S7): the
   * observer moves on the equatorial circular geodesic. The camera pose is rotated rigidly
   * about the hole onto the equatorial plane (same distance, azimuth and view of the hole;
   * BL r raised to at least rOut + 2 so the camera is outside the disk), and pointed so the
   * centre pixel sees what a static camera's centre pixel would. Aberration and the Doppler
   * shift of starlight across the rest of the frame are the moving observer's. "infall" (S7):
   * the observer falling freely from rest at infinity (E = 1, L = 0) passes the three.js camera
   * with the same coordinate aim; it may come down to BL r = r₊ + 0.1 M, inside the ergosphere.
   * Starlight is coloured relative to infinity (D = 1/k_t), so the fall's gravitational blueshift
   * is included. "geodesic" (S7): free fall on a general timelike geodesic (`geodesic.orbit`: E, L,
   * Carter Q) that starts where the falling camera would be, moving inwards, and is followed in
   * proper time to `geodesic.tauPermille` ‰ of the integrated worldline (geodesicInput below).
   */
  observer?: KerrObserver;
  /** "geodesic" only: orbit preset, position along the worldline, camera orientation */
  geodesic?: KerrGeodesicView;
};

type GeodesicCache = { key: string; w: PackedWorldline | null; error?: string };

/**
 * Camera input for the geodesic observer. The worldline is integrated once per start point (pose
 * position, spin, orbit) with a reference tetrad (towards the hole, +z up) and cached. The camera's
 * own initial legs are a fixed rotation R of the reference legs, R_ji = g(e_j, c_i), and parallel
 * transport is linear and preserves g, so the camera legs at τ are R applied to the transported
 * reference legs. Rotating the camera therefore never re-integrates. The integration (0.1–0.7 s)
 * runs in a Worker (`request`); until its worldline arrives the start event (τ = 0) is shown,
 * which needs only the start velocity.
 */
function geodesicInput(
  base: KerrCameraInput,
  view: KerrGeodesicView,
  cache: { current: GeodesicCache | null },
  request: (job: GeodesicJob) => void,
): { input: KerrCameraInput; readout: string } {
  const spin = base.spin;
  const start = clampKsRadius(spin, base.position, outerHorizon(spin) + 0.1);
  const r = ksRadius(spin, start[0], start[1], start[2]);
  const theta = Math.acos(Math.max(-1, Math.min(1, start[2] / r)));
  const phi = Math.atan2(start[1], start[0]) - Math.atan2(spin, r);
  const gs: GeodesicStart = { ...GEODESIC_ORBITS[view.orbit], r, theta, phi, radialSign: -1, polarSign: 1 };
  const key = [spin, view.orbit, ...start].map((v) => (typeof v === "number" ? v.toFixed(6) : v)).join("|");
  const hole = (x: Vec3) => ({ forward: [-x[0], -x[1], -x[2]] as Vec3, up: [0, 0, 1] as Vec3 });
  let u0: number[];
  try {
    u0 = cache.current?.key === key && cache.current.w ? packedSample(cache.current.w, 0).u : geodesicStartVelocity(spin, gs).u;
  } catch {
    // Θ < 0: this orbit never reaches the camera's latitude; show the closed-form falling observer instead
    return {
      input: { ...base, position: start, observer: "infall" },
      readout: "No orbit with these constants passes through this point: move the camera closer to the disk plane. Showing the straight-in fall.",
    };
  }
  // asked for at τ = 0 as well, so the worldline is usually ready by the time the slider moves
  if (cache.current?.key !== key) request({ key, spin, start: gs, rMax: 1.2 * r + 1 });
  const ready = cache.current?.key === key ? cache.current : null;
  if (view.tauPermille <= 0 || !ready?.w) {
    const aim = view.look === "hole" ? hole(start) : { forward: base.forward, up: base.up };
    const waiting = ready?.error ? `integration failed: ${ready.error}` : "integrating the worldline…";
    return {
      input: { ...base, ...aim, position: start, observer: "geodesic", velocity: u0 },
      readout: view.tauPermille > 0 ? `start, r ${r.toFixed(1)} M · ${waiting}` : `start, τ 0 · r ${r.toFixed(1)} M`,
    };
  }
  const w = ready.w;
  const S0 = packedSample(w, 0);
  const end = w.data[(w.count - 1) * OBSERVER_SAMPLE_STRIDE];
  const s = observerAtPacked(w, (Math.min(view.tauPermille, 1000) / 1000) * end);
  const rNow = ksRadius(spin, s.x[0], s.x[1], s.x[2]);
  const readout = `τ ${s.tau.toFixed(1)} of ${end.toFixed(1)} M · r ${rNow.toFixed(2)} M · ${w.end === "horizon" ? "ends 0.1 M above r₊" : w.end === "escape" ? "turns back outward" : "stopped"}`;
  if (view.look === "hole") return { input: geodesicCamera(spin, s, "hole", base.fovY, base.aspect), readout };
  const g0 = ksMetricLower(spin, start[0], start[1], start[2]);
  const f0 = buildCameraFrame({ ...base, position: start, observer: "geodesic", velocity: S0.u });
  const legs = [f0.eForward, f0.eRight, f0.eUp].map((e) => {
    const R = S0.e.map((c) => dot4(g0, e, c));
    return [0, 1, 2, 3].map((m) => R[0] * s.e[0][m] + R[1] * s.e[1][m] + R[2] * s.e[2][m]);
  });
  return {
    input: { ...base, position: s.x, observer: "geodesic", velocity: s.u, tetrad: { eForward: legs[0], eRight: legs[1], eUp: legs[2] } },
    readout,
  };
}

function toKS(v: THREE.Vector3, spinAxis: "y" | "z"): [number, number, number] {
  return spinAxis === "z" ? [v.x, v.y, v.z] : [v.x, -v.z, v.y];
}

export function KerrRendererV4({
  spin,
  center = [0, 0, 0],
  sceneUnitsPerM = 1,
  settings,
  resolutionScale = 0.5,
  stillResolutionScale = 1,
  stillSamples = 8,
  settleMs = 250,
  animateDisk = false,
  spinAxis = "y",
  output = "linear-hdr",
  sky = "real",
  observer = "static",
  geodesic = DEFAULT_KERR_GEODESIC_VIEW,
}: KerrRendererV4Props) {
  const gl = useThree((s) => s.gl);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  // In the linear path the trace is written at uExposure = 1 (relative blackbody luminance); the
  // exposure is then the scene's EV, not the preset's display exposure.
  const merged = useMemo(
    () => ({ ...KERR_V4_CINEMATIC, ...settings, ...(output === "linear-hdr" ? { exposure: 1 } : {}) }),
    [settings, output],
  );

  // Interactive tracing stays at CSS-pixel density so the measured frame times
  // (README) hold on HiDPI screens; the one-off still frame may use up to 1.5x.
  const interactiveDpr = Math.min(dpr, 1);
  const stillDpr = Math.min(dpr, 1.5);
  const width = Math.max(64, Math.floor(size.width * interactiveDpr * resolutionScale));
  const height = Math.max(64, Math.floor(size.height * interactiveDpr * resolutionScale));
  const stillScale = Math.max(resolutionScale, stillResolutionScale);
  const stillWidth = Math.max(64, Math.floor(size.width * stillDpr * stillScale));
  const stillHeight = Math.max(64, Math.floor(size.height * stillDpr * stillScale));

  const trace = useMemo(() => createKerrTracePassV4(), []);
  // separate chains so switching between interactive and still traces never reallocates
  // Bloom weight 0.06 instead of the demo's 0.22: in the scene the disk fills most of the frame,
  // and at 0.22 the summed mip chain veiled the dim receding side (A8 measurement, still frame:
  // 0.22 → disk luminance 1.67× the bloom-free value, Doppler contrast 2.86 vs 3.79 bloom-free;
  // 0.06 → 1.17×, 3.45).
  const interactive = useMemo(() => createKerrPostChainV4(6, KERR_BLOOM_FALLOFF_V4, KERR_SCENE_BLOOM_STRENGTH_V4), []);
  const still = useMemo(() => createKerrPostChainV4(6, KERR_BLOOM_FALLOFF_V4, KERR_SCENE_BLOOM_STRENGTH_V4), []);
  useEffect(() => interactive.resize(width, height), [interactive, width, height]);
  useEffect(() => still.resize(stillWidth, stillHeight), [still, stillWidth, stillHeight]);

  const hdrDisplay = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: hdrVertex,
        fragmentShader: hdrFragment,
        uniforms: { uTrace: { value: null }, uScale: { value: KERR_SCENE_RADIANCE_SCALE } },
        depthTest: false,
        depthWrite: false,
        toneMapped: true,
      }),
    [],
  );
  const meshRef = useRef<THREE.Mesh>(null);
  const skyRef = useRef<KerrThreeSkyV4 | null>(null);
  const [skyVersion, setSkyVersion] = useState(0);
  useEffect(() => {
    if (sky !== "real") return;
    let cancelled = false;
    loadKerrSkyV4(icrsFromKsInScene(spinAxis), "/")
      .then((data) => {
        if (cancelled) return;
        skyRef.current = createKerrThreeSkyV4(data);
        document.documentElement.dataset.kerrSky = "real";
        setSkyVersion((v) => v + 1); // re-trace with the real sky
      })
      .catch(() => { document.documentElement.dataset.kerrSky = "procedural"; });
    return () => {
      cancelled = true;
      skyRef.current?.dispose();
      skyRef.current = null;
    };
  }, [sky, spinAxis]);

  useEffect(
    () => () => {
      trace.dispose();
      interactive.dispose();
      still.dispose();
      hdrDisplay.dispose();
    },
    [trace, interactive, still, hdrDisplay],
  );

  // Dev-only measurement probe (scripts/a8-kerr-exposure.mts): re-traces the current
  // camera at w×h into float targets and returns the diagnostic output (uMode 1:
  // status, r_emit, g) and the linear HDR radiance the display pipeline starts from
  // (uMode 2, exposure applied, no jitter; in the linear path multiply by sceneScale for scene
  // units), plus the renderer's tone-mapping state.
  useEffect(() => {
    if (!isAtlasDevMode()) return;
    const w = window as unknown as { __kerrProbeV4?: (w: number, h: number) => unknown };
    w.__kerrProbeV4 = (pw: number, ph: number) => {
      const input = lastInput.current;
      if (!input) return null;
      const target = new THREE.WebGLRenderTarget(pw, ph, { type: THREE.FloatType, depthBuffer: false, stencilBuffer: false });
      const read = (mode: 1 | 2) => {
        const values = prepareKerrUniformsV4({ ...input, aspect: pw / ph }, merged);
        applyKerrUniformsV4(trace.material, values, merged, pw, ph, mode, 0, [0, 0], skyRef.current);
        trace.material.transparent = false;
        trace.material.blending = THREE.NoBlending;
        const previous = gl.getRenderTarget();
        gl.setRenderTarget(target);
        gl.render(trace.scene, trace.camera);
        const out = new Float32Array(pw * ph * 4);
        gl.readRenderTargetPixels(target, 0, 0, pw, ph, out);
        gl.setRenderTarget(previous);
        return Array.from(out);
      };
      const diag = read(1);
      const hdr = read(2);
      target.dispose();
      lastKey.current = ""; // force the display trace to be redone with its own settings
      return { width: pw, height: ph, diag, hdr, settings: merged, input, output, sceneScale: output === "linear-hdr" ? KERR_SCENE_RADIANCE_SCALE : 1, toneMapping: gl.toneMapping, toneMappingExposure: gl.toneMappingExposure };
    };
    return () => { delete w.__kerrProbeV4; };
  }, [gl, merged, output, trace]);

  // Single display transform (A8). The composite applies the Kerr ACES fit; the scene's post
  // pipeline (OutputPass) would otherwise apply three's ACES and the sRGB encode on top, so the
  // disk went through two tone maps (measured: 4.6× too bright, Doppler contrast 1.35 instead of
  // 3.8; scripts/a8-kerr-exposure.mts). While this renderer is mounted the host tone mapping is
  // off; when drawn into a render target (the composer) the composite outputs display-linear
  // values and the output pass only encodes sRGB, when drawn straight to the screen it encodes
  // sRGB itself.
  useEffect(() => {
    if (output !== "tonemapped") return;
    const previous = gl.toneMapping;
    gl.toneMapping = THREE.NoToneMapping;
    return () => { gl.toneMapping = previous; };
  }, [gl, output]);
  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    mesh.onBeforeRender = (renderer) => {
      const linear = renderer.getRenderTarget() !== null ? 1 : 0;
      interactive.composite.uniforms.uDisplayLinear.value = linear;
      still.composite.uniforms.uDisplayLinear.value = linear;
    };
    return () => { mesh.onBeforeRender = () => {}; };
  }, [interactive, still]);

  const lastKey = useRef("");
  const lastChange = useRef(0);
  const stillSample = useRef(Number.POSITIVE_INFINITY);
  const lastInput = useRef<KerrCameraInput | null>(null);
  const tmp = useMemo(() => ({ pos: new THREE.Vector3(), dir: new THREE.Vector3(), up: new THREE.Vector3() }), []);
  const geoCache = useRef<GeodesicCache | null>(null);
  // Worker for the geodesic worldline, created on first use. One job in flight; a newer pose
  // replaces the waiting job (`next`), so dragging the camera never builds a queue.
  const geoWorker = useRef<{ worker: Worker; busy: boolean; next: GeodesicJob | null; release: () => void } | null>(null);
  const geoWanted = useRef("");
  const geoWorkerFailed = useRef(false);
  const requestGeodesic = useCallback((job: GeodesicJob) => {
    if (geoWanted.current === job.key) return;
    geoWanted.current = job.key;
    if (geoWorkerFailed.current || typeof Worker === "undefined") {
      // no Worker: integrate here, blocking this frame (the previous behaviour)
      geoCache.current = { key: job.key, w: packWorldline(integrateObserver(job.spin, job.start, { rMax: job.rMax })) };
      return;
    }
    let ctl = geoWorker.current;
    if (!ctl) {
      const worker = new Worker(new URL("../lib/kerr-v4/kerrGeodesicObserver.worker.ts", import.meta.url), { type: "module", name: "orbit-atlas-kerr-geodesic-observer" });
      const created = { worker, busy: false, next: null as GeodesicJob | null, release: acquireAtlasResource("worker", "kerr", "kerr-geodesic-observer", { owner: "kerr-renderer-v4" }) };
      worker.onmessage = (event: MessageEvent<GeodesicJobResult>) => {
        const out = event.data;
        if (out.key === geoWanted.current) {
          geoCache.current = "worldline" in out ? { key: out.key, w: out.worldline } : { key: out.key, w: null, error: out.error };
          lastKey.current = ""; // re-trace with the worldline
        }
        created.busy = false;
        if (created.next) {
          const next = created.next;
          created.next = null;
          created.busy = true;
          worker.postMessage(next);
        }
      };
      worker.onerror = () => {
        // e.g. the worker script failed to load: fall back to integrating on the main thread
        worker.terminate();
        created.release();
        geoWorker.current = null;
        geoWorkerFailed.current = true;
        geoWanted.current = "";
        lastKey.current = "";
      };
      geoWorker.current = ctl = created;
    }
    if (ctl.busy) ctl.next = job;
    else {
      ctl.busy = true;
      ctl.worker.postMessage(job);
    }
  }, []);
  useEffect(() => () => {
    geoWorker.current?.worker.terminate();
    geoWorker.current?.release();
    geoWorker.current = null;
  }, []);

  useFrame((state) => {
    const cam = state.camera as THREE.PerspectiveCamera;
    tmp.pos.copy(cam.position).sub(new THREE.Vector3(...center)).divideScalar(sceneUnitsPerM);
    cam.getWorldDirection(tmp.dir);
    tmp.up.set(0, 1, 0).applyQuaternion(cam.quaternion);
    const time = animateDisk ? state.clock.elapsedTime * 20 : 0;
    const key = [tmp.pos.toArray(), tmp.dir.toArray(), tmp.up.toArray(), spin, spinAxis, cam.fov, observer, observer === "geodesic" ? [geodesic.orbit, geodesic.tauPermille, geodesic.look] : [], width, height, stillWidth, stillHeight, JSON.stringify(merged), animateDisk ? time : 0, skyVersion]
      .flat()
      .map((v) => (typeof v === "number" ? v.toFixed(5) : v))
      .join("|");
    const traceInto = (chain: KerrPostChainV4, input: KerrCameraInput, w: number, h: number, sample: number) => {
      const values = prepareKerrUniformsV4({ ...input, aspect: w / h }, merged);
      applyKerrUniformsV4(trace.material, values, merged, w, h, 2, time, kerrJitterV4(sample), skyRef.current);
      chain.accumulate(gl, trace, sample);
      const mesh = meshRef.current;
      if (output === "tonemapped") {
        chain.bloom(gl);
        if (mesh) mesh.material = chain.composite;
      } else {
        hdrDisplay.uniforms.uTrace.value = chain.hdr.texture;
        if (mesh) mesh.material = hdrDisplay;
      }
    };
    if (key === lastKey.current) {
      const settled = performance.now() - lastChange.current >= settleMs;
      if (settled && !animateDisk && lastInput.current && stillSample.current < stillSamples) {
        try {
          traceInto(still, lastInput.current, stillWidth, stillHeight, stillSample.current);
          stillSample.current += 1;
        } catch {
          stillSample.current = Number.POSITIVE_INFINITY; // keep the interactive trace
        }
      }
      return;
    }

    // static and orbiting observers need to be outside the ergosphere; keep a safety margin
    const rMin = outerHorizon(spin) + 4;
    if (observer !== "infall" && observer !== "geodesic" && tmp.pos.length() < rMin) tmp.pos.setLength(rMin);
    let input: KerrCameraInput = {
      spin,
      position: toKS(tmp.pos, spinAxis),
      forward: toKS(tmp.dir, spinAxis),
      up: toKS(tmp.up, spinAxis),
      fovY: THREE.MathUtils.degToRad(cam.fov ?? 45),
      aspect: width / height,
    };
    if (observer === "infall") {
      // the infalling observer exists down to the horizon; it is kept at BL r ≥ r₊ + 0.1 M because
      // rays are counted as captured at r₊ + 0.02 M. It looks along the same coordinate direction
      // as the static camera would, so the difference between the two is the observer's motion.
      input = { ...input, position: clampKsRadius(spin, input.position, outerHorizon(spin) + 0.1), observer: "infall" };
    }
    if (observer === "circular") {
      const pose = equatorialPose(spin, input.position, input.forward, input.up, merged.rOut + 2);
      input = { ...input, position: pose.position, up: pose.up, forward: aimLikeStatic(spin, pose.position, pose.forward), observer: "circular" };
    }
    if (observer === "geodesic") {
      const geo = geodesicInput(input, geodesic, geoCache, requestGeodesic);
      input = geo.input;
      setKerrGeodesicReadout(geo.readout);
    }
    try {
      traceInto(interactive, input, width, height, 0);
    } catch {
      return;
    }
    lastKey.current = key;
    lastInput.current = input;
    lastChange.current = performance.now();
    stillSample.current = stillScale <= resolutionScale && stillSamples <= 1 ? Number.POSITIVE_INFINITY : 0;
  }, -1);

  return (
    <mesh ref={meshRef} frustumCulled={false} renderOrder={-1000} material={output === "tonemapped" ? interactive.composite : hdrDisplay}>
      <planeGeometry args={[2, 2]} />
    </mesh>
  );
}

/** Convenience: camera input for a fixed orbit pose, e.g. for stills or tests. */
export { orbitCamera };
