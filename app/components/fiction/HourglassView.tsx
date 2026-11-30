"use client";
/**
 * Roadmap X1-v: /fiction/hourglass — Codex's X1 replays of the fictional Hourglass system (三星 + 旱海
 * + its moon, two Julian years) and the planet-free benchmarks (Burrau, figure-eight).
 *
 * The page only reads the replays (app/lib/fiction: loadHourglassReplay / loadFictionBenchmark /
 * sampleFictionReplay) and draws them (HourglassScenes.tsx); it computes no orbit, light or climate
 * of its own. The node energy error shown in the HUD is read from the replay's own `diagnostics`
 * (Codex, fictionReplayEnergy.ts); a replay without it (the ?data=demo fixture) shows a fallback
 * label. It imports nothing from the real ephemeris or flight code (X0 §6.2, checked in
 * hourglassDisplay.test.ts).
 *
 * The "虚构 · 反事实参数" badge (FictionBadge.tsx) is outside the panel and has no control that hides it.
 *
 * URL: ?scenario=hourglass|burrau|figure-eight, ?view=system|heng|planet, ?data=demo (Codex's
 * 25-node interface fixture instead of the integrated replay).
 */
import Link from "next/link";
import { Canvas } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import ExposureControl from "../ExposureControl";
import FictionBadge from "./FictionBadge";
import ThreeJsPostPipeline from "../../effects/ThreeJsPostPipeline";
import { RelativisticOpticsProvider, useRelativisticOpticsStateRef } from "../../context/RelativisticOpticsContext";
import { exposureToEv } from "../../lib/exposure";
import { loadFictionBenchmark, loadHourglassDemo, loadHourglassReplay, sampleFictionReplay } from "../../lib/fiction/sim/fictionReplay";
import type { FictionReplay } from "../../lib/fiction/sim/fictionReplayContract";
import {
  BENCHMARK_COLORS, BenchmarkScene, CameraProbe, PlanetScene, posOf, SystemScene,
  type CameraCommand, type PlanetDebug,
} from "./HourglassScenes";
import {
  angleDeg, bandMean, barycentre, DAYS_PER_JULIAN_YEAR, formatEra, FREEZING_K, sub,
  temperatureColor, TEMPERATURE_COLD_K, TEMPERATURE_HOT_K,
} from "./hourglassDisplay";

type Scenario = "hourglass" | "burrau" | "figure-eight";
type View = "system" | "heng" | "planet";
const SCENARIOS: { id: Scenario; label: string }[] = [
  { id: "hourglass", label: "沙漏系" },
  { id: "burrau", label: "Burrau 近遇" },
  { id: "figure-eight", label: "8 字解" },
];
const VIEWS: { id: View; label: string }[] = [
  { id: "system", label: "三星全景" },
  { id: "heng", label: "衡附近" },
  { id: "planet", label: "旱海近景" },
];
/** playback rates: Julian years per wall-clock second (Hourglass) or benchmark time units per second */
const HOURGLASS_RATES = [
  { label: "1 时/秒", rate: 1 / (DAYS_PER_JULIAN_YEAR * 24) },
  { label: "1 天/秒", rate: 1 / DAYS_PER_JULIAN_YEAR },
  { label: "10 天/秒", rate: 10 / DAYS_PER_JULIAN_YEAR },
  { label: "60 天/秒", rate: 60 / DAYS_PER_JULIAN_YEAR },
];
const BENCHMARK_RATES = [
  { label: "0.25 单位/秒", rate: 0.25 },
  { label: "1 单位/秒", rate: 1 },
  { label: "4 单位/秒", rate: 4 },
];
const DEFAULT_EV = exposureToEv(0.96);
const PROVENANCE_LABEL = {
  integrated: "积分回放（Codex X1：牛顿点质量五体 + 纬向扩散能量平衡）",
  fixture: "接口假数据（解析圆轨道和占位温度，不是积分结果）",
  benchmark: "科学算例（G = 1 归一化单位，无行星）",
} as const;
const EVENT_LABEL = { "closest-approach": "最近交会", "escape-confirmed": "确认逃逸" } as const;

function Row({ k, v, testid }: { k: string; v: string; testid?: string }) {
  return <div className="flex justify-between gap-3"><span className="text-slate-400">{k}</span><span className="font-mono tabular-nums" data-testid={testid}>{v}</span></div>;
}

function ExposureBridge({ ev }: { ev: number | null }) {
  const optics = useRelativisticOpticsStateRef();
  useEffect(() => { if (optics) Object.assign(optics.current, { exposureAuto: false, exposureEv100: ev, exposureCompensation: 0 }); }, [ev, optics]);
  return null;
}

function readQuery(): { scenario: Scenario; view: View; demo: boolean } {
  const q = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const scenario = (SCENARIOS.find((s) => s.id === q.get("scenario"))?.id ?? "hourglass") as Scenario;
  const view = (VIEWS.find((v) => v.id === q.get("view"))?.id ?? "system") as View;
  return { scenario, view, demo: q.get("data") === "demo" };
}

async function load(scenario: Scenario, demo: boolean): Promise<FictionReplay> {
  if (scenario === "hourglass") return demo ? loadHourglassDemo() : loadHourglassReplay();
  return loadFictionBenchmark(scenario);
}

export default function HourglassView() {
  const initialQuery = useMemo(readQuery, []);
  const [scenario, setScenario] = useState<Scenario>(initialQuery.scenario);
  const [view, setView] = useState<View>(initialQuery.view);
  const demo = initialQuery.demo;
  // the replay is kept with the scenario it belongs to, so a render between a scenario switch and its
  // load never pairs the new scenario with the previous replay
  const [loaded, setLoaded] = useState<{ key: string; replay: FictionReplay } | null>(null);
  const replayKey = `${scenario}:${demo}`;
  const replay = loaded?.key === replayKey ? loaded.replay : null;
  const [error, setError] = useState<string | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [rateIdx, setRateIdx] = useState(1);
  const [showOrbits, setShowOrbits] = useState(true);
  const [overlay, setOverlay] = useState(false);
  const [ev, setEv] = useState<number | null>(null);
  const [autoFit, setAutoFit] = useState(true);
  const [debug, setDebug] = useState<PlanetDebug & { hideHud: boolean }>({ lightsOn: [true, true, true], graticule: true, starDiscs: true, hideHud: false });
  const cache = useRef(new Map<string, FictionReplay>());
  const command = useRef<CameraCommand>(null);
  const cameraProbe = useRef<THREE.PerspectiveCamera | null>(null);
  const lightProbe = useRef<THREE.DirectionalLight[]>([]);

  // load the scenario (cached per key) and reset the clock to its start
  useEffect(() => {
    const key = replayKey;
    let live = true;
    const hit = cache.current.get(key);
    setPlaying(false);
    setT(0);
    if (hit) { setLoaded({ key, replay: hit }); return; }
    load(scenario, demo).then(
      (r) => { if (!live) return; cache.current.set(key, r); setLoaded({ key, replay: r }); },
      (e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { live = false; };
  }, [scenario, demo, replayKey]);

  // keep the URL in step (no navigation)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    q.set("scenario", scenario);
    if (scenario === "hourglass") q.set("view", view); else q.delete("view");
    window.history.replaceState(null, "", `${window.location.pathname}?${q.toString()}`);
  }, [scenario, view]);

  const isBenchmark = scenario !== "hourglass";
  const tEnd = replay ? replay.samples.at(-1)!.elapsedJulianYears : 0;
  const unitYears = replay?.benchmarkUnitScale?.julianYearsPerTimeUnit ?? 1;
  const rates = isBenchmark ? BENCHMARK_RATES.map((r) => ({ ...r, rate: r.rate * unitYears })) : HOURGLASS_RATES;
  const rate = rates[Math.min(rateIdx, rates.length - 1)]!.rate;
  const sample = useMemo(() => (replay ? sampleFictionReplay(replay, Math.min(Math.max(t, 0), tEnd)) : null), [replay, t, tEnd]);
  const planetView = !isBenchmark && view === "planet" && Boolean(sample?.planetEnvironment);

  useEffect(() => {
    if (!playing || !replay) return;
    let raf = 0, last = performance.now();
    const step = (now: number) => {
      const dt = (now - last) / 1000; last = now;
      setT((x) => { const n = x + dt * rate; if (n >= tEnd) { setPlaying(false); return tEnd; } return n; });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, replay, rate, tEnd]);

  const jump = useCallback((x: number) => { setPlaying(false); setT(Math.min(Math.max(x, 0), tEnd)); }, [tEnd]);

  // dev-only hook for scripts/fiction/x1v-hourglass-check.mts
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const w = window as unknown as { __fiction?: unknown };
    w.__fiction = {
      ready: () => Boolean(replay && sample),
      setT: jump, setPlaying, setScenario, setView, setOverlay, setShowOrbits, setAutoFit, setEv,
      setDebug: (d: Partial<typeof debug>) => setDebug((o) => ({ ...o, ...d })),
      setCamera: (c: { dir: [number, number, number]; distance: number }) => { command.current = c; },
      replay: () => replay && { scenarioId: replay.scenarioId, nodes: replay.samples.length, tEnd, events: replay.events ?? [], unitYears },
      state: () => ({
        scenario, view, t, sample,
        lights: lightProbe.current.map((l) => ({ dir: l.position.clone().normalize().toArray(), intensity: l.intensity, color: l.color.toArray() })),
        camera: (() => { const c = cameraProbe.current; return c ? { matrixWorld: [...c.matrixWorld.elements], projectionMatrixInverse: [...c.projectionMatrixInverse.elements], fov: c.fov, aspect: c.aspect, position: c.position.toArray() } : null; })(),
      }),
    };
    return () => { delete w.__fiction; };
  }, [replay, sample, scenario, view, t, tEnd, unitYears, jump, debug]);

  const env = sample?.planetEnvironment ?? null;
  const stars = replay?.bodies.filter((b) => b.kind === "star") ?? [];
  const planet = replay?.bodies.find((b) => b.kind === "planet");
  const nightEv = env && env.lights.length > 1 ? DEFAULT_EV - Math.log2(env.lights[0]!.irradianceWm2 / env.lights[1]!.irradianceWm2) : null;

  return (
    <RelativisticOpticsProvider>
      <div className="relative h-[100dvh] w-screen overflow-hidden bg-black text-slate-200">
        {replay && sample ? (
          <Canvas
            className="absolute inset-0"
            camera={{ fov: 40, near: 1e-4, far: 1e7, position: [0, -10, 5] }}
            gl={{ logarithmicDepthBuffer: true, antialias: true, alpha: false, preserveDrawingBuffer: true }}
            onCreated={({ gl }) => {
              gl.toneMapping = THREE.ACESFilmicToneMapping;
              gl.toneMappingExposure = 0.96;
              gl.outputColorSpace = THREE.SRGBColorSpace;
              gl.setClearColor(0x000000, 1);
            }}
            data-testid="fiction-canvas"
          >
            <CameraProbe probe={cameraProbe} />
            <ExposureBridge ev={planetView ? ev : null} />
            {isBenchmark ? (
              <BenchmarkScene key={scenario} replay={replay} sample={sample} autoFit={autoFit} command={command} />
            ) : planetView ? (
              <PlanetScene key="planet" replay={replay} sample={sample} temperatureOverlay={overlay} debug={debug} command={command} lightProbe={lightProbe} overlayGain={ev === null ? 1 : 2 ** (ev - DEFAULT_EV)} />
            ) : (
              <SystemScene key={view} replay={replay} sample={sample} frame={view === "heng" ? "heng" : "barycentre"} showOrbits={showOrbits} command={command} />
            )}
            <ThreeJsPostPipeline />
          </Canvas>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-slate-400">{error ? <span className="text-red-300">回放加载失败：{error}</span> : "加载虚构回放…"}</div>
        )}

        {/* always on screen, no control hides it (X0 §6) */}
        <FictionBadge note={isBenchmark ? "科学算例，不是真实天体" : "沙漏系不是真实恒星系；参数见 X0 世界观"} />

        {!debug.hideHud && replay && sample ? (
          <button
            type="button"
            aria-controls="hourglass-playback-panel"
            aria-expanded={controlsOpen}
            onClick={() => setControlsOpen((open) => !open)}
            className="absolute inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-20 min-h-10 rounded border border-white/20 bg-black/85 px-3 text-sm text-slate-100 lg:hidden"
            data-testid="fiction-mobile-controls"
          >
            {controlsOpen ? "收起回放控制" : "回放控制"}
          </button>
        ) : null}

        {debug.hideHud || !replay || !sample ? null : (
          <aside
            id="hourglass-playback-panel"
            aria-label="沙漏系回放控制"
            className={[
              "absolute left-3 top-3 z-20 max-h-[calc(100dvh-1.5rem)] w-[22rem] space-y-2 overflow-y-auto rounded border border-white/10 bg-black/75 p-3 text-[12px]",
              "max-lg:right-3 max-lg:top-auto max-lg:bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+3rem)] max-lg:max-h-[min(60dvh,calc(100dvh-9rem))] max-lg:w-auto max-lg:overscroll-contain max-lg:[overflow-wrap:anywhere]",
              "max-lg:[&_button]:min-h-10 max-lg:[&_button]:min-w-10 max-lg:[&_label]:min-h-10 max-lg:[&_label]:min-w-10 max-lg:[&_input[type=range]]:h-10 max-lg:[&_input[type=range]]:min-w-10 max-lg:[&_a]:inline-flex max-lg:[&_a]:min-h-10 max-lg:[&_a]:min-w-10 max-lg:[&_a]:items-center",
              controlsOpen ? "" : "max-lg:hidden",
            ].join(" ")}
            data-testid="fiction-hud"
          >
            <div className="flex items-baseline justify-between">
              <div className="text-[11px] uppercase tracking-[0.2em] text-fuchsia-300/70">Fiction · X1</div>
              <Link href="/flight" className="text-[11px] text-cyan-300/80 hover:underline" data-testid="fiction-to-flight">飞行视图 →</Link>
            </div>
            <div className="flex gap-1" role="group" aria-label="场景">
              {SCENARIOS.map((s) => (
                <button key={s.id} type="button" aria-pressed={scenario === s.id} onClick={() => setScenario(s.id)}
                  className={`rounded border px-2 py-0.5 ${scenario === s.id ? "border-fuchsia-300/70 text-fuchsia-100" : "border-white/20"}`}>{s.label}</button>
              ))}
            </div>
            <div className="text-[11px] text-slate-400" data-testid="fiction-provenance">{PROVENANCE_LABEL[replay.provenance.kind]}</div>
            {!isBenchmark ? (
              <div className="flex gap-1" role="group" aria-label="视图">
                {VIEWS.map((v) => (
                  <button key={v.id} type="button" aria-pressed={view === v.id} onClick={() => setView(v.id)}
                    className={`rounded border px-2 py-0.5 ${view === v.id ? "border-cyan-300/70 text-cyan-100" : "border-white/20"}`}>{v.label}</button>
                ))}
              </div>
            ) : null}

            <div className="space-y-0.5 border-t border-white/10 pt-2" data-testid="fiction-clock">
              {isBenchmark
                ? <Row k="算例时间 t（G = 1 单位）" v={(t / unitYears).toFixed(6)} testid="fiction-benchmark-t" />
                : <Row k="时间" v={formatEra(t)} testid="fiction-era" />}
              <div className="flex items-center gap-2 pt-1">
                <button type="button" onClick={() => { if (t >= tEnd) setT(0); setPlaying((p) => !p); }} className="rounded border border-white/20 px-2 py-0.5" data-testid="fiction-play">{playing ? "暂停" : "播放"}</button>
                <input type="range" min={0} max={tEnd} step="any" value={t} onChange={(e) => jump(Number(e.target.value))} aria-label="时间" className="flex-1" />
              </div>
              <div className="flex flex-wrap gap-1">
                {rates.map((r, i) => (
                  <button key={r.label} type="button" aria-pressed={rateIdx === i} onClick={() => setRateIdx(i)}
                    className={`rounded border px-1.5 py-0.5 text-[11px] ${rateIdx === i ? "border-cyan-300/70 text-cyan-100" : "border-white/15 text-slate-300"}`}>{r.label}</button>
                ))}
              </div>
            </div>

            {isBenchmark ? (
              <BenchmarkPanel replay={replay} sample={sample} unitYears={unitYears} onJump={jump} autoFit={autoFit} setAutoFit={setAutoFit} />
            ) : (
              <>
                <div className="space-y-0.5 border-t border-white/10 pt-2" data-testid="fiction-distances">
                  {planet ? stars.map((s) => (
                    <Row key={s.id} k={`旱海–${s.name}`} v={`${Math.hypot(...sub(posOf(sample, s.id), posOf(sample, planet.id))).toFixed(4)} AU`} />
                  )) : null}
                  {stars.length === 3 ? (
                    <Row k="游瞳–内双星质心" v={`${Math.hypot(...sub(posOf(sample, stars[2]!.id), barycentre(replay.bodies, sample.states, [stars[0]!.id, stars[1]!.id]).pos)).toFixed(3)} AU`} />
                  ) : null}
                </div>
                {env ? (
                  <div className="space-y-0.5 border-t border-white/10 pt-2" data-testid="fiction-lights">
                    <div className="text-slate-300">旱海处的星光（回放给出，按同一时刻的位置）</div>
                    {env.lights.map((l) => {
                      const star = replay.bodies.find((b) => b.id === l.starId)!;
                      return (
                        <div key={l.starId} className="flex justify-between gap-2">
                          <span className="text-slate-400">{star.name}{star.kind === "star" ? ` · ${star.effectiveTemperatureK} K` : ""}</span>
                          <span className="font-mono tabular-nums">{l.irradianceWm2 < 0.1 ? l.irradianceWm2.toExponential(2) : l.irradianceWm2.toFixed(2)} W/m² · 距衡 {angleDeg(l.directionFromPlanet, env.lights[0]!.directionFromPlanet).toFixed(1)}°</span>
                        </div>
                      );
                    })}
                    <Row k="自转" v={`${(env.spinAngleRad / (2 * Math.PI)).toFixed(2)} 圈（31 h，轴倾角固定 18°）`} />
                  </div>
                ) : null}
                {env ? <TemperaturePanel temperatureK={env.temperatureK} latitudeDeg={replay.latitudeDeg} /> : null}
                <div className="space-y-1 border-t border-white/10 pt-2">
                  {view !== "planet" ? (
                    <label className="flex items-center justify-between"><span>瞬时二体椭圆（示意）</span><input type="checkbox" checked={showOrbits} onChange={(e) => setShowOrbits(e.target.checked)} aria-label="瞬时二体椭圆" /></label>
                  ) : (
                    <>
                      <label className="flex items-center justify-between"><span>纬带温度叠加（不受光照）</span><input type="checkbox" checked={overlay} onChange={(e) => setOverlay(e.target.checked)} aria-label="纬带温度叠加" /></label>
                      <label className="flex items-center justify-between"><span>经纬网（经线零点为画面约定）</span><input type="checkbox" checked={debug.graticule} onChange={(e) => setDebug((d) => ({ ...d, graticule: e.target.checked }))} aria-label="经纬网" /></label>
                      <div className="flex flex-wrap items-center gap-1">
                        {stars.map((s, i) => (
                          <label key={s.id} className="flex items-center gap-1 rounded border border-white/15 px-1.5 py-0.5">
                            <input type="checkbox" checked={debug.lightsOn[i] !== false} aria-label={`${s.name}的光`}
                              onChange={(e) => setDebug((d) => { const on = [...d.lightsOn]; on[i] = e.target.checked; return { ...d, lightsOn: on }; })} />
                            {s.name}的光
                          </label>
                        ))}
                      </div>
                      <div className="flex gap-1">
                        <button type="button" aria-pressed={ev === null} onClick={() => setEv(null)} className={`rounded border px-2 py-0.5 ${ev === null ? "border-cyan-300/70 text-cyan-100" : "border-white/20"}`}>日侧曝光</button>
                        {nightEv !== null ? (
                          <button type="button" aria-pressed={ev !== null && Math.abs(ev - nightEv) < 0.05} onClick={() => setEv(nightEv)} className={`rounded border px-2 py-0.5 ${ev !== null && Math.abs(ev - nightEv) < 0.05 ? "border-cyan-300/70 text-cyan-100" : "border-white/20"}`} data-testid="fiction-night-exposure">夜侧曝光（按伴火的光，比日侧亮 {(DEFAULT_EV - nightEv).toFixed(1)} 档）</button>
                        ) : null}
                      </div>
                      <ExposureControl auto={false} ev100={ev} compensation={0} onChange={(p) => { if (p.exposureEv100 !== undefined) setEv(p.exposureEv100); }} />
                    </>
                  )}
                </div>
              </>
            )}

            <div className="border-t border-white/10 pt-2" data-testid="fiction-energy">
              {replay.diagnostics ? (
                <>
                  <Row k="节点能量最大相对误差（回放给出）" v={replay.diagnostics.maxRelativeEnergyError.toExponential(2)} testid="fiction-energy-drift" />
                  <div className="text-[11px] text-slate-500" data-testid="fiction-energy-source">
                    {`牛顿点质量能量在发布节点上的最大 |(E − E₀)/E₀|，由 Codex 生成回放时算出；验证报告 ${replay.diagnostics.reportFile}。`}
                    {isBenchmark
                      ? "近距交会处笛卡尔坐标受 float64 抵消限制（约 1e-9）；积分器自身的误差见 x1-three-body-validation.json。"
                      : "10 万年守恒检查见 x1-hourglass-long-validation.json。"}
                  </div>
                </>
              ) : (
                <Row k="节点能量最大相对误差" v="本数据未提供" testid="fiction-energy-drift" />
              )}
            </div>

            <div className="border-t border-white/10 pt-2 text-[11px] leading-snug text-slate-400" data-testid="fiction-approximations">
              {isBenchmark
                ? "画面只读回放：节点之间三次 Hermite 插值；天体是示意符号，不按比例；轨迹是到当前时刻为止的发布节点。时间换算：1 单位 = 1/(2π) 儒略年，仅用于播放。"
                : "画面只读回放：节点之间三次 Hermite 插值。星光按黑体颜色和黑体光效换算（真实光球不是黑体）；平行光，不画本影、半影和卫星的影子；卫星的光向取旱海处的值（相差 ≤ 0.2°）。地表反照率均匀 0.35，没有地形和云。全景里的星点是示意符号，不按比例；瞬时二体椭圆只作示意，不是积分轨道。背景没有星空：虚构系统没有星表。"}
            </div>
          </aside>
        )}
      </div>
    </RelativisticOpticsProvider>
  );
}

function TemperaturePanel({ temperatureK, latitudeDeg }: { temperatureK: readonly number[]; latitudeDeg: readonly number[] }) {
  const min = Math.min(...temperatureK), max = Math.max(...temperatureK);
  const iMin = temperatureK.indexOf(min), iMax = temperatureK.indexOf(max);
  const swatch = (k: number) => `rgb(${temperatureColor(k).join(",")})`;
  return (
    <div className="space-y-0.5 border-t border-white/10 pt-2" data-testid="fiction-temperature">
      <div className="text-slate-300">纬带温度（{temperatureK.length} 个纬带）</div>
      <Row k="最低" v={`${min.toFixed(1)} K（纬度 ${latitudeDeg[iMin]!.toFixed(1)}°）`} testid="fiction-tmin" />
      <Row k="最高" v={`${max.toFixed(1)} K（纬度 ${latitudeDeg[iMax]!.toFixed(1)}°）`} testid="fiction-tmax" />
      <Row k="全球平均" v={`${bandMean(temperatureK).toFixed(1)} K`} testid="fiction-tmean" />
      <div className="flex items-center gap-1 pt-0.5 text-[10px] text-slate-400">
        <span>{TEMPERATURE_COLD_K} K</span>
        <span className="h-2 flex-1 rounded-sm" style={{ background: `linear-gradient(to right, ${swatch(TEMPERATURE_COLD_K)}, ${swatch(FREEZING_K)}, ${swatch(TEMPERATURE_HOT_K)})` }} />
        <span>{TEMPERATURE_HOT_K} K</span>
      </div>
      <div className="text-center text-[10px] text-slate-500">灰色 = 273.15 K（冰点）</div>
    </div>
  );
}

function BenchmarkPanel({
  replay, sample, unitYears, onJump, autoFit, setAutoFit,
}: {
  replay: FictionReplay; sample: NonNullable<ReturnType<typeof sampleFictionReplay>>; unitYears: number;
  onJump: (t: number) => void; autoFit: boolean; setAutoFit: (v: boolean) => void;
}) {
  const ids = replay.bodies.map((b) => b.id);
  const pairs = [[0, 1], [0, 2], [1, 2]] as const;
  return (
    <>
      <div className="space-y-0.5 border-t border-white/10 pt-2" data-testid="fiction-pairs">
        {replay.bodies.map((b, i) => (
          <div key={b.id} className="flex items-center gap-1.5"><span className="inline-block h-2 w-2 rounded-full" style={{ background: BENCHMARK_COLORS[i % 3] }} /><span className="text-slate-300">{b.name}</span></div>
        ))}
        {pairs.map(([i, j]) => (
          <Row key={`${i}${j}`} k={`距离 ${i + 1}–${j + 1}`} v={Math.hypot(...sub(posOf(sample, ids[i]!), posOf(sample, ids[j]!))).toPrecision(6)} testid={`fiction-d${i + 1}${j + 1}`} />
        ))}
      </div>
      {replay.events?.length ? (
        <div className="space-y-1 border-t border-white/10 pt-2" data-testid="fiction-events">
          <div className="text-slate-300">事件（Codex 回放给出）</div>
          {replay.events.map((e) => (
            <button key={`${e.kind}${e.benchmarkTime}`} type="button" onClick={() => onJump(e.elapsedJulianYears)}
              className="flex w-full justify-between rounded border border-white/15 px-2 py-0.5 text-left hover:border-cyan-300/60" data-testid={`fiction-event-${e.kind}`}>
              <span>{EVENT_LABEL[e.kind]} · 天体 {e.bodyIds.map((id) => ids.indexOf(id) + 1).join("–")}</span>
              <span className="font-mono tabular-nums">t = {e.benchmarkTime.toFixed(6)}</span>
            </button>
          ))}
          {replay.events.some((e) => e.kind === "escape-confirmed") ? (() => {
            const esc = replay.events!.find((e) => e.kind === "escape-confirmed")!;
            const k = ids.indexOf(esc.bodyIds[0]!);
            const others = ids.filter((_, i) => i !== k);
            const c = barycentre(replay.bodies, sample.states, others);
            return <Row k={`天体 ${k + 1} 距另两体质心`} v={Math.hypot(...sub(posOf(sample, ids[k]!), c.pos)).toPrecision(6)} testid="fiction-escaper-distance" />;
          })() : null}
        </div>
      ) : null}
      <label className="flex items-center justify-between border-t border-white/10 pt-2"><span>镜头自动框住三体</span><input type="checkbox" checked={autoFit} onChange={(e) => setAutoFit(e.target.checked)} aria-label="镜头自动框住三体" /></label>
      <div className="text-[11px] text-slate-500">{(replay.samples.at(-1)!.elapsedJulianYears / unitYears).toFixed(0)} 个单位，{replay.samples.length} 个节点；1 单位 = {(unitYears * DAYS_PER_JULIAN_YEAR).toFixed(2)} 天（播放换算）</div>
    </>
  );
}
