"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { SOLAR_SYSTEM_BODIES } from "../data/planetsJ2000";
import { dispatchCameraFocusBody } from "../lib/camera-bridge";

/**
 * 美 9 real-device check: what Earth's single-scattering atmosphere shell (AtmosphereShell.tsx)
 * costs per frame. Active only with `?bench=atmosphere` in the URL (works in production builds,
 * no dev mode needed); otherwise renders nothing and registers no frame callback.
 *
 * Two scenes, measured one after the other:
 * A. "focus": Earth focused through the app's own camera-focus event (mode "lock"; re-sent every
 *    5 s while the shell covers < 0.5 % of the canvas, e.g. while the opening shot holds the
 *    camera), measured once the coverage has stopped changing. This is the closest framing the
 *    main scene allows (minFocusDistance), so the shell covers only a few % of the canvas.
 * B. "launch": the launch scene, entered by clicking the app's own buttons
 *    (`[data-atlas-launch-entry]`, then `[data-atlas-launch-action="ignite"]`, 5 s countdown).
 *    The camera sits inside the shell there, so the shader runs on every pixel. Measured from
 *    6 s after ignition (the scene is moving: the rocket climbs during the run).
 * Each scene: four 12 s segments with every "earth-atmosphere" mesh visible / hidden alternately
 * (on, off, on, off), so slow drifts (thermal throttling, battery saver, the climbing rocket)
 * affect both states alike; the first 1 s of each segment is discarded.
 *
 * Frame time = performance.now() difference between consecutive useFrame calls: the whole frame
 * as the browser paces it, so it cannot go below the display refresh interval; when both states
 * sit at that floor the shell is not the limiting cost. Where the existing GPU timer
 * (EXT_disjoint_timer_query_webgl2, atlasWebglContextMetricsM5.ts) works, its rolling p50 is read
 * from `data-atlas-render-gpu-frame-p50-ms` at the end of each segment.
 * Shell coverage is approximate: the largest shell's projected disc πr² over the canvas area, r
 * from the angular radius asin(R/d) and the vertical field of view (off-screen parts are not
 * clipped); 100 % with the camera inside a shell.
 *
 * The result is shown in an on-screen panel (meant to be screenshotted) and stored in
 * `window.__atlasAtmosphereBench`.
 */

const STARTUP_MS = 6_000;
const FOCUS_RETRY_MS = 5_000;
const FOCUS_GIVE_UP_MS = 40_000;
const STABLE_MS = 1_500;
const FOCUSED_COVERAGE = 0.005;
const LAUNCH_STEP_MS = 1_500;
const LAUNCH_GIVE_UP_MS = 30_000;
const LAUNCH_SETTLE_MS = 6_000;
const SETTLE_MS = 2_000;
const SEGMENT_MS = 12_000;
const DISCARD_MS = 1_000;
const SEGMENTS = 4;

type SceneKey = "focus" | "launch";
type StateStats = { frames: number; p50: number; p95: number; gpuP50: number | null };
type SceneResult = { on: StateStats; off: StateStats; deltaP50Ms: number; coverage: number } | { skipped: string };
export type AtmosphereBenchResult = {
  focus: SceneResult;
  launch: SceneResult;
  canvasPx: [number, number];
  dpr: number;
  gpu: string;
  userAgent: string;
  touched: boolean;
};

type Phase = "startup" | "focus" | "launch-open" | "launch-ignite" | "launch-wait" | "settle" | "measure" | "done";
type Bucket = { on: number[]; off: number[]; gpuOn: number[]; gpuOff: number[]; coverage: number };

function benchRequested(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("bench") === "atmosphere";
}

export default function AtmosphereBench() {
  const [active] = useState(benchRequested);
  return active ? <AtmosphereBenchRunner /> : null;
}

function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

function stats(samples: number[], gpu: number[]): StateStats {
  const s = [...samples].sort((a, b) => a - b);
  return { frames: s.length, p50: percentile(s, 0.5), p95: percentile(s, 0.95), gpuP50: gpu.length ? gpu.reduce((a, b) => a + b, 0) / gpu.length : null };
}

function rendererName(gl: THREE.WebGLRenderer): string {
  const ctx = gl.getContext();
  const ext = ctx.getExtension("WEBGL_debug_renderer_info");
  return String(ext ? ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER));
}

function readGpuP50(): number | null {
  const v = document.querySelector("[data-atlas-render-gpu-frame-p50-ms]")?.getAttribute("data-atlas-render-gpu-frame-p50-ms");
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function clickFirst(selector: string): boolean {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return false;
  el.click();
  return true;
}

const _centre = new THREE.Vector3();
const _scale = new THREE.Vector3();
const emptyBucket = (): Bucket => ({ on: [], off: [], gpuOn: [], gpuOff: [], coverage: 0 });

function AtmosphereBenchRunner() {
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const run = useRef({
    phase: "startup" as Phase,
    scene: "focus" as SceneKey,
    phaseStart: 0, // set when the panel mounts
    lastAction: 0,
    lastFrame: 0,
    segment: 0,
    stableSince: 0,
    lastCoverage: 0,
    buckets: { focus: emptyBucket(), launch: emptyBucket() } as Record<SceneKey, Bucket>,
    skipped: {} as Partial<Record<SceneKey, string>>,
    touched: false,
    lastPanel: 0,
  });

  function atmosphereMeshes(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    scene.traverse((o) => { if (o.name === "earth-atmosphere") out.push(o as THREE.Mesh); });
    return out;
  }
  function setAtmosphereVisible(v: boolean) { for (const m of atmosphereMeshes()) m.visible = v; }

  function shellCoverage(camera: THREE.Camera, width: number, height: number): number {
    const cam = camera as THREE.PerspectiveCamera;
    if (!cam.isPerspectiveCamera) return 0;
    let best = 0;
    for (const mesh of atmosphereMeshes()) {
      mesh.getWorldPosition(_centre);
      mesh.getWorldScale(_scale);
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      const r = (mesh.geometry.boundingSphere?.radius ?? 0) * _scale.x;
      const d = cam.position.distanceTo(_centre);
      if (d <= r) return 1;
      const rPx = (Math.tan(Math.asin(r / d)) / Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)) * (height / 2);
      best = Math.max(best, Math.min(1, (Math.PI * rPx * rPx) / (width * height)));
    }
    return best;
  }

  useEffect(() => {
    const panel = document.createElement("div");
    panel.setAttribute("data-atlas-atmosphere-bench", "");
    Object.assign(panel.style, {
      position: "fixed", left: "8px", top: "8px", zIndex: "2147483647", maxWidth: "min(94vw, 460px)",
      padding: "10px 12px", background: "rgba(0,0,0,0.85)", color: "#e8e8e8", font: "13px/1.5 ui-monospace, monospace",
      border: "1px solid #555", borderRadius: "6px", whiteSpace: "pre-wrap", pointerEvents: "none",
    } satisfies Partial<CSSStyleDeclaration>);
    panel.textContent = "大气开销测试：等待场景加载…";
    run.current.phaseStart = performance.now();
    document.body.appendChild(panel);
    panelRef.current = panel;
    // only real user input counts as touching (the bench's own clicks are synthetic)
    const touched = (e: Event) => { if (e.isTrusted && run.current.phase !== "startup" && run.current.phase !== "done") run.current.touched = true; };
    window.addEventListener("pointerdown", touched);
    return () => { window.removeEventListener("pointerdown", touched); panel.remove(); setAtmosphereVisible(true); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function sceneResult(key: SceneKey): SceneResult {
    const r = run.current;
    if (r.skipped[key]) return { skipped: r.skipped[key]! };
    const b = r.buckets[key];
    const on = stats(b.on, b.gpuOn);
    const off = stats(b.off, b.gpuOff);
    return { on, off, deltaP50Ms: on.p50 - off.p50, coverage: b.coverage };
  }

  function finish(width: number, height: number) {
    const r = run.current;
    setAtmosphereVisible(true);
    const result: AtmosphereBenchResult = {
      focus: sceneResult("focus"), launch: sceneResult("launch"), canvasPx: [width, height], dpr: gl.getPixelRatio(),
      gpu: rendererName(gl), userAgent: navigator.userAgent, touched: r.touched,
    };
    (window as unknown as { __atlasAtmosphereBench?: AtmosphereBenchResult }).__atlasAtmosphereBench = result;
    const f = (x: number | null) => (x != null && Number.isFinite(x) ? x.toFixed(2) : "—");
    const block = (title: string, s: SceneResult): string[] => {
      if ("skipped" in s) return [`【${title}】未测：${s.skipped}`];
      const refresh = s.off.p50 > 0 ? 1000 / s.off.p50 : NaN;
      const vsync = [30, 60, 90, 120, 144, 165, 180, 240].some((hz) => Math.abs(refresh - hz) / hz < 0.04);
      const verdict = Math.abs(s.deltaP50Ms) < 0.3 && vsync
        ? `开/关都在刷新上限（约 ${Math.round(refresh)} Hz），大气不是瓶颈`
        : `大气使每帧多 ${f(s.deltaP50Ms)} ms`;
      return [
        `【${title}】大气约占画面 ${(s.coverage * 100).toFixed(0)}%`,
        `  ${verdict}`,
        `           开大气    关大气`,
        `  帧 p50  ${f(s.on.p50).padStart(7)}  ${f(s.off.p50).padStart(7)} ms`,
        `  帧 p95  ${f(s.on.p95).padStart(7)}  ${f(s.off.p95).padStart(7)} ms`,
        `  GPU     ${(s.on.gpuP50 == null ? "不可用" : f(s.on.gpuP50)).padStart(7)}  ${(s.off.gpuP50 == null ? "不可用" : f(s.off.gpuP50)).padStart(7)} ms`,
        `  帧数    ${String(s.on.frames).padStart(7)}  ${String(s.off.frames).padStart(7)}`,
      ];
    };
    const lines = [
      "大气开销测试 · 完成（请截图）",
      ...block("地球对焦", result.focus),
      ...block("发射场景", result.launch),
      `画布 ${width}×${height}，DPR ${gl.getPixelRatio().toFixed(2)}`,
      `GPU：${result.gpu}`,
      `浏览器：${navigator.userAgent}`,
      ...(r.touched ? ["注意：测试中触碰过屏幕，结果仅供参考"] : []),
    ];
    if (panelRef.current) panelRef.current.textContent = lines.join("\n");
  }

  useFrame(({ camera, size }) => {
    const r = run.current;
    const now = performance.now();
    const dt = r.lastFrame ? now - r.lastFrame : 0;
    r.lastFrame = now;
    const elapsed = now - r.phaseStart;
    const go = (phase: Phase) => { r.phase = phase; r.phaseStart = now; r.lastAction = 0; };
    const panel = panelRef.current;
    const showPanel = (text: string) => { if (panel && now - r.lastPanel > 250) { panel.textContent = text; r.lastPanel = now; } };
    const sceneName = r.scene === "focus" ? "1/2 地球对焦" : "2/2 发射场景";

    switch (r.phase) {
      case "startup":
        showPanel("大气开销测试：等待场景加载…（全程约 2.5 分钟，请勿触碰屏幕）");
        if (elapsed > STARTUP_MS && atmosphereMeshes().length > 0) go("focus");
        return;
      case "focus": {
        const cov = shellCoverage(camera, size.width, size.height);
        if (cov < FOCUSED_COVERAGE && now - r.lastAction > FOCUS_RETRY_MS) {
          dispatchCameraFocusBody(SOLAR_SYSTEM_BODIES.findIndex((b) => b.id === "earth"), { mode: "lock" });
          r.lastAction = now;
        }
        showPanel(`大气开销测试 ${sceneName}：镜头对准地球…`);
        // the focus transition is over when the coverage stops changing
        if (Math.abs(cov - r.lastCoverage) > 0.001 * Math.max(cov, 0.01)) r.stableSince = now;
        r.lastCoverage = cov;
        if ((cov >= FOCUSED_COVERAGE && now - r.stableSince > STABLE_MS) || elapsed > FOCUS_GIVE_UP_MS) go("settle");
        return;
      }
      case "launch-open":
        showPanel(`大气开销测试 ${sceneName}：打开发射控制…`);
        if (now - r.lastAction > LAUNCH_STEP_MS) {
          r.lastAction = now;
          if (document.querySelector('[data-atlas-launch-action="ignite"]')) go("launch-ignite");
          else clickFirst("[data-atlas-launch-entry]");
        }
        if (elapsed > LAUNCH_GIVE_UP_MS) { r.skipped.launch = "找不到发射按钮"; go("done"); finish(size.width, size.height); }
        return;
      case "launch-ignite":
        showPanel(`大气开销测试 ${sceneName}：点火…`);
        if (clickFirst('[data-atlas-launch-action="ignite"]')) go("launch-wait");
        else if (elapsed > LAUNCH_GIVE_UP_MS) { r.skipped.launch = "找不到点火按钮"; go("done"); finish(size.width, size.height); }
        return;
      case "launch-wait":
        showPanel(`大气开销测试 ${sceneName}：倒计时与升空…`);
        // 5 s countdown, then the launch scene mounts its own atmosphere shell around the camera
        if (elapsed > LAUNCH_SETTLE_MS + 5_000) {
          if (shellCoverage(camera, size.width, size.height) > 0) { go("measure"); r.segment = 0; setAtmosphereVisible(true); }
          else if (elapsed > LAUNCH_GIVE_UP_MS) { r.skipped.launch = "发射场景没有出现"; go("done"); finish(size.width, size.height); }
        }
        return;
      case "settle":
        showPanel(`大气开销测试 ${sceneName}：即将开始`);
        if (elapsed > SETTLE_MS) { go("measure"); r.segment = 0; setAtmosphereVisible(true); }
        return;
      case "measure": {
        const b = r.buckets[r.scene];
        const on = r.segment % 2 === 0;
        if (elapsed > DISCARD_MS && dt > 0) (on ? b.on : b.off).push(dt);
        if (elapsed >= SEGMENT_MS) {
          const g = readGpuP50();
          if (g != null) (on ? b.gpuOn : b.gpuOff).push(g);
          // coverage with the shell shown (hidden meshes still have their transforms)
          b.coverage = Math.max(b.coverage, shellCoverage(camera, size.width, size.height));
          r.segment += 1;
          r.phaseStart = now;
          if (r.segment >= SEGMENTS) {
            setAtmosphereVisible(true);
            if (r.scene === "focus") { r.scene = "launch"; go("launch-open"); }
            else { go("done"); finish(size.width, size.height); }
            return;
          }
          setAtmosphereVisible(r.segment % 2 === 0);
        }
        showPanel(`大气开销测试 ${sceneName}：第 ${r.segment + 1}/${SEGMENTS} 段 · 大气${on ? "开" : "关"} · 剩 ${Math.ceil((SEGMENT_MS - elapsed) / 1000)} s\n请勿触碰屏幕`);
        return;
      }
      default:
        return;
    }
  });

  return null;
}
