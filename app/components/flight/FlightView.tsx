"use client";

/**
 * Roadmap F / C1–C4: the /flight page — canvas, time controls, event list and data provenance.
 * The clock is TDB seconds since J2000; the ephemeris window covers the trajectory ±1 day (R1).
 * C4 adds the craft close-up view, the true-scale / display-magnification switch (with a standing
 * notice while magnified), the demonstration-thrust switch (labelled while on) and the engine readout.
 * F3: a trajectory menu (flightTrajectories.ts, also `?traj=<id>`); each choice remounts the view
 * with its own time span, ephemeris window and provenance sentence.
 * Events (flightEvents.ts): Chinese kind names, ticks on the timeline (events closer than
 * TICK_MERGE of the timeline share one tick) over the burning spans, and an event list that dims
 * passed events and counts down to the next one.
 * C1: the F3 trajectories load when chosen; the scene opens on the provisional ephemeris and
 * switches to DE440 when the kernel has downloaded, been verified and been parsed in the worker.
 * The banner shows each load step (flightEphemeris.ts) and, on failure, why it stayed provisional.
 * C2: with DE440 the Earth and Moon textures turn with the window's PCK00011 orientation; the
 * banner names the source and its measured error against Horizons (subObserverPoint.test.ts).
 * F3 wrap-up: the left panel states which crew module is drawn (the verified NASA mesh, or the
 * placeholder and why, crewModuleModel.ts); timeline ticks are coloured by event kind and carry
 * the labels that fit without overlapping (flightEvents.placeTickLabels); burn spans say their
 * time range and duration on hover.
 * F4-c′: events of imported replays are all derived by the import layer (periapses from the
 * radial-velocity root); the list, the timeline ticks and the scene labels mark them "推导". A
 * replay with companion objects (Starlink) gets a density control — how many companions are drawn,
 * Starlinks first — and a legend naming each one with its colour.
 * F4: imported real-data replays (missionReplays.ts) add a source panel — format, source file and
 * reference, native frame and time system with the conversion used, interpolation, auxiliary-data
 * status and the import layer's notes. Readouts the source does not have (mass, thrust, attitude
 * marked "unavailable") are not shown; a modelled value carries its label. Entries of the same
 * target form a source switch that keeps the current instant when it lies inside the other source.
 * Without a model to draw (craftModel false) the close-up, magnification and demo-thrust controls
 * and the crew-module line are left out.
 * 美 10-a: `craftModel: "sls"` draws the procedural SLS stack (SlsVehicle.tsx), staged and lit from
 * the launch replay's events and thrust (slsStack.ts); its close-up is 250 m away (98 m stack) and
 * it has no demonstration thrust.
 * F4-e: replays with Codex's eclipse fixture (missionReplays.withEclipseEvents) list the penumbra and
 * umbra crossings among the events. The lighting phase over the replay (flightEvents.
 * illuminationSpans: the fixture's phase at the start plus the crossings in order) is drawn as
 * bands on the timeline and read out at the current instant; a replay that starts in shadow says
 * so as its starting state, not as an entry event. A switch shows Earth's shadow cones (schematic).
 * When the fixture does not match the replay, the page says why and shows no eclipse events.
 * P3-v: `?traj=starlink-gp` adds Codex's GP snapshot (gpCloud.ts): a density switch 500 / 2000 /
 * all, the drawn / stale / failed counts (stale and failed objects are not drawn), a legend that
 * names it an SGP4 snapshot replay with the element-epoch range (not live positions), and a readout
 * of the clicked satellite (NORAD number, name, element epoch and its age, spherical altitude).
 * Narrow screens (below Tailwind lg, 1024 px; all narrow rules are max-lg: classes, so the desktop
 * layout is the same DOM boxes as before): the provenance box clamps to two lines with a 说明 button
 * that expands it (scrollable), and short badges keep the standing notices visible (GP snapshot not
 * live, display magnification, demo thrust). The side panel and the event list become one bottom
 * sheet at a time, chosen by the 信息 / 事件 / 视点 tabs in the bottom bar; 信息 and 视点 show
 * different halves of the side panel. Opening a sheet collapses the provenance and vice versa. The
 * sheet sits between the measured heights of the top box and the bottom bar (CSS variables set from
 * ResizeObserver) and scrolls inside. Narrow tap targets are at least 40 px high where the control
 * is ours (the shared ExposureControl keeps its own sizes).
 */
import { Canvas } from "@react-three/fiber";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import * as THREE from "three";
import type { EphemerisEvaluator } from "../../lib/astro/contract";
import { RelativisticOpticsProvider, useRelativisticOpticsStateRef } from "../../context/RelativisticOpticsContext";
import ExposureControl from "../ExposureControl";
import FlightScene, {
  FOCUS_DISTANCE,
  KM_PER_UNIT,
  MAGNIFIED_CRAFT_PX,
  prepareFlight,
  type FlightClock,
  type FlightFocus,
  type FlightStatus,
  type ViewRequest,
} from "./FlightScene";
import { DEMO_ENGINE } from "./spacecraftDisplay";
import { slsStackSource } from "./slsStack";
import { crewModuleDetail, crewModuleText, getCrewModuleState, subscribeCrewModule } from "./crewModuleModel";
import { FLIGHT_TRAJECTORIES, loadTrajectory, trajectoryById, trajectorySpan, type FlightTrajectoryEntry, type LoadedFlightTrajectory } from "./flightTrajectories";
import { hiddenReadouts, type LoadedMissionReplay } from "./missionReplays";
import type { SceneCompanion } from "./FlightScene";

/** companion colours, in density order */
const COMPANION_COLORS = ["#7dd3fc", "#86efac", "#fde68a", "#fca5a5", "#c4b5fd"];
import { interpolateTrajectory } from "./trajectoryMath";
import { fromTdb } from "../../lib/astro/timeScales";
import { tdbTime } from "./calendarLabels";
import { PROVISIONAL_BODIES } from "./provisionalEphemerisService";
import {
  de440FailureText,
  getDe440LoadState,
  PROVISIONAL_BY_REQUEST,
  prepareDe440Ephemeris,
  prepareProvisionalEphemeris,
  subscribeDe440Load,
  type De440LoadState,
  type FlightEphemeris,
} from "./flightEphemeris";
import { timeLabels, type TimeScaleName } from "./timeDisplay";
import { createGpCatalogWorkerService } from "../../lib/flight/gpCatalogWorkerService";
import { GP_DENSITIES, GP_MANIFEST_URL, GpCloudModel, sphericalAltitudeKm, type GpDensity } from "./gpCloud";
import { burnSpans, countdownText, eventProgress, illuminationSpans, PHASE_NAME, phaseAt, placeTickLabels, tickGroup, tickText, timelineMarks, timelineTicks, type IlluminationPhase, type TickGroup } from "./flightEvents";

const SPEEDS = [60, 600, 3600, 6 * 3600, 86400] as const;
const LAUNCH_SPEEDS = [1, 10, ...SPEEDS] as const;
function speedLabel(s: number): string {
  if (s < 60) return `${s} 秒/秒`;
  if (s < 3600) return `${s / 60} 分/秒`;
  if (s < 86400) return `${s / 3600} 时/秒`;
  return `${s / 86400} 天/秒`;
}
const SCALES: readonly TimeScaleName[] = ["UTC", "TT", "TDB"];
const FOCUS_LABEL: Record<FlightFocus, string> = { earth: "地球", moon: "月球", craft: "航天器" };
/** close-up preset: 40 m from the craft, scene units */
const CLOSE_UP_DISTANCE = 0.04 / KM_PER_UNIT;
/** the SLS stack is 98 m tall: its close-up stands further off */
const SLS_CLOSE_UP_DISTANCE = 0.25 / KM_PER_UNIT;
/** events within this fraction of the timeline share one tick */
const TICK_MERGE = 0.006;
/**
 * Half the range thumb width, px: the thumb centre runs from THUMB_HALF_PX to width − THUMB_HALF_PX,
 * so ticks are placed on that inset track (Chromium's default range thumb is 16 px wide).
 */
const THUMB_HALF_PX = 8;
/** F4-e: lighting phase colours, readout text and timeline band */
const PHASE_TEXT: Record<IlluminationPhase, string> = { sunlit: "text-amber-100", penumbra: "text-slate-300", umbra: "text-indigo-200", antumbra: "text-slate-300" };
const PHASE_BAND: Record<IlluminationPhase, string> = { sunlit: "", penumbra: "bg-slate-400/60", umbra: "bg-indigo-300/80", antumbra: "bg-slate-400/60" };
/** tick and tick-label colours by event group (flightEvents.tickGroup) */
const TICK_BG: Record<TickGroup, string> = { engine: "bg-amber-300", apsis: "bg-cyan-300", staging: "bg-violet-300", boundary: "bg-emerald-300", shadow: "bg-slate-400" };
const TICK_TEXT: Record<TickGroup, string> = { engine: "text-amber-200", apsis: "text-cyan-200", staging: "text-violet-200", boundary: "text-emerald-200", shadow: "text-slate-300" };
const onTrack = (f: number) => `calc(${THUMB_HALF_PX}px + ${f} * (100% - ${2 * THUMB_HALF_PX}px))`;
const ENGINE_SOURCE_LABEL = { trajectory: "轨迹数据", demo: "演示值", none: "" } as const;

/** narrow layout (< lg): the bottom sheets; 信息 and 视点 are the two halves of the side panel */
type NarrowSheet = "info" | "events" | "view";
const SHEET_LABEL: Record<NarrowSheet, string> = { info: "信息", events: "事件", view: "视点" };
/**
 * narrow layout: a side panel becomes a full-width sheet above the bottom bar, no taller than the room
 * between the top box and the bottom bar (and at most 55 % of the screen, so the scene stays in view);
 * more opaque than the desktop panels, since scene labels pass under it
 */
const SHEET_CLASS =
  "max-lg:inset-x-2 max-lg:top-auto max-lg:w-auto max-lg:overscroll-contain max-lg:bg-black/85 max-lg:bottom-[calc(var(--flight-bottom-h,9rem)_+_0.5rem)] max-lg:max-h-[min(55dvh,calc(100dvh_-_var(--flight-top-h,5rem)_-_var(--flight-bottom-h,9rem)_-_0.5rem))]";
/** narrow layout: rows that toggle a checkbox are at least 40 px high */
const TOGGLE_ROW = "flex cursor-pointer items-center justify-between max-lg:min-h-10";

function ExposurePanel() {
  const optics = useRelativisticOpticsStateRef();
  const [exp, setExp] = useState({ exposureAuto: false, exposureEv100: null as number | null, exposureCompensation: 0 });
  useEffect(() => {
    if (optics) Object.assign(optics.current, exp);
  }, [exp, optics]);
  return (
    <ExposureControl
      auto={exp.exposureAuto}
      ev100={exp.exposureEv100}
      compensation={exp.exposureCompensation}
      onChange={(p) => setExp((e) => ({ ...e, ...p }))}
    />
  );
}

const DAY_S = 86400;

const mb = (bytes: number) => (bytes / 1e6).toFixed(1);

/** banner clause for the DE440 load while the page still shows the provisional ephemeris */
function de440Progress(state: De440LoadState): string {
  switch (state.phase) {
    case "idle": return "DE440 等待加载";
    case "downloading": return `DE440 下载中 ${mb(state.loadedBytes)} / ${mb(state.totalBytes)} MB，完成后自动切换`;
    case "verifying": return "DE440 校验中（字节数与 SHA-256）";
    case "starting": return "DE440 启动后台线程";
    case "ready": return "DE440 已校验，后台线程解析内核并准备本轨迹的星历窗口";
    case "failed": return `DE440 未加载：${de440FailureText(state.reason)}`;
  }
}

/** the selected trajectory; `?traj=<id>` picks the initial one */
export default function FlightView() {
  const query = useSearchParams();
  const entry = trajectoryById(query.get("traj"));
  const forceProvisional = query.get("ephemeris") === "provisional";
  // F4 source switch: the instant to reopen at (TDB s), kept only if inside the new trajectory
  const [carryTdb, setCarryTdb] = useState<number | null>(null);
  const select = (next: string, keepTdb: number | null = null) => {
    setCarryTdb(keepTdb);
    const url = new URL(window.location.href);
    url.searchParams.set("traj", next);
    window.history.replaceState(null, "", url);
  };
  const [loaded, setLoaded] = useState<{ id: string; data: LoadedFlightTrajectory } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setLoadError(null);
    loadTrajectory(entry).then(
      (data) => { if (live) setLoaded({ id: entry.id, data }); },
      (e: unknown) => { if (live) setLoadError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { live = false; };
  }, [entry]);
  if (!loaded || loaded.id !== entry.id) {
    return (
      <div className="flex h-[100dvh] w-screen items-center justify-center bg-black text-[13px] text-slate-300" data-testid="flight-trajectory-loading">
        {loadError ? <span className="text-red-300">轨迹 {entry.title} 加载失败：{loadError}</span> : <span>正在加载轨迹：{entry.title}…</span>}
      </div>
    );
  }
  return (
    <FlightTrajectoryView
      key={`${entry.id}:${forceProvisional}`}
      entry={entry}
      data={loaded.data}
      carryTdb={carryTdb}
      onSelect={select}
      forceProvisional={forceProvisional}
    />
  );
}

const FORMAT_LABEL = { OEM: "CCSDS OEM", TLE: "TLE（SGP4 推算）" } as const;
const STATUS_LABEL = { measured: "实测", modeled: "模型值", unavailable: "源数据没有，不显示" } as const;
/** importInfo.interpolation from the import layer: the guarded mode is a 4-point degree-7 Hermite that falls back to cubic at declared boundaries or uneven spacing */
const INTERPOLATION_LABEL = {
  "cubic-Hermite-in-source-frame": "源坐标系三次 Hermite",
  "guarded-Hermite-7-in-source-frame": "源坐标系 4 点 7 次 Hermite（跨边界或间距不均时退回三次）",
} as const;

/** F4: where an imported replay came from and how it was converted */
function SourcePanel({ mission, entry, onSwitch, className = "" }: { mission: LoadedMissionReplay; entry: FlightTrajectoryEntry; onSwitch: (id: string) => void; className?: string }) {
  const info = mission.importInfo;
  const alternatives = FLIGHT_TRAJECTORIES.filter((e) => e.target !== undefined && e.target === entry.target);
  return (
    <div className={`space-y-0.5 text-[11px] leading-5 ${className}`} data-testid="flight-source">
      <div className="text-slate-400">数据来源</div>
      {alternatives.length > 1 ? (
        <div className="flex gap-1 pb-1" role="group" aria-label="数据源">
          {alternatives.map((e) => (
            <button key={e.id} type="button" aria-pressed={e.id === entry.id} onClick={() => e.id !== entry.id && onSwitch(e.id)}
              className={`rounded border px-2 py-0.5 max-lg:min-h-10 ${e.id === entry.id ? "border-cyan-300/60 text-cyan-100" : "border-white/15 text-slate-300"}`}>
              {e.sourceLabel ?? e.title}
            </button>
          ))}
        </div>
      ) : null}
      <div data-testid="flight-source-format">格式 {FORMAT_LABEL[mission.format]}</div>
      <div className="break-words text-slate-300" title={mission.fixturePath}>{info.sourceReference}</div>
      <div data-testid="flight-source-frame">坐标 {info.nativeFrame} → ICRF（{info.frameModel}）</div>
      <div data-testid="flight-source-time">时间 {info.nativeTimeSystem} → TDB（F1 时间尺度）</div>
      <div data-testid="flight-source-interpolation">插值 {INTERPOLATION_LABEL[info.interpolation]} · 采样 {mission.traj.samples.length}</div>
      <div data-testid="flight-source-ancillary">
        质量 {STATUS_LABEL[info.ancillary.mass]} · 推力 {STATUS_LABEL[info.ancillary.thrust]} · 姿态 {STATUS_LABEL[info.ancillary.attitude]}
      </div>
      <div className="text-slate-400">{info.ancillaryDescription}</div>
      {mission.crossCheck ? (
        <div className="text-emerald-200/90" data-testid="flight-source-crosscheck">
          与 {mission.crossCheck.againstFormat} 在其 {mission.crossCheck.epochs} 个源历元逐点比较：最大 {mission.crossCheck.maxKm.toFixed(2)} km，均方根 {mission.crossCheck.rmsKm.toFixed(2)} km（两个来源之差，不是任一来源的误差）
        </div>
      ) : null}
      {info.notes.map((n, i) => <div key={i} className="text-slate-500">{n}</div>)}
    </div>
  );
}

const utcShort = (iso: string) => iso.replace("T", " ").slice(0, 16);

/** P3-v: GP catalogue controls and readouts (see the header) */
function GpPanel({ model, tdb, visible, onVisible, className = "" }: { model: GpCloudModel; tdb: number; visible: boolean; onVisible: (v: boolean) => void; className?: string }) {
  const st = useSyncExternalStore(model.subscribe, model.getStatus, model.getStatus);
  if (st.phase === "loading") return <div className={`text-[11px] text-slate-400 ${className}`} data-testid="flight-gp" data-phase="loading">星链 GP 目录加载中（下载并校验快照、启动 worker）…</div>;
  if (st.phase === "failed") return <div className={`text-[11px] text-red-300 ${className}`} data-testid="flight-gp" data-phase="failed">星链 GP 目录未加载：{st.message}</div>;
  const row = st.selected === null ? -1 : model.rowOf(st.selected);
  const obj = st.selected === null ? null : model.objects[st.selected]!;
  const ageDays = obj ? (tdb - obj.epochTdb.secondsSinceJ2000) / 86400 : 0;
  return (
    <div className={`space-y-1 text-[11px] leading-5 ${className}`} data-testid="flight-gp" data-phase="ready">
      <div className="text-slate-400">星链 GP 目录</div>
      <div className="text-amber-100/90" data-testid="flight-gp-legend">
        SGP4 快照回放 · 根数历元 {utcShort(st.epochFirstUtc)} – {utcShort(st.epochLastUtc)} UTC；CelesTrak {utcShort(st.manifest.retrievedAt)} 取得（{st.manifest.revision}），不是实时位置
      </div>
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="目录密度">
        <span className="mr-1">密度</span>
        {GP_DENSITIES.map((d) => (
          <button key={String(d)} type="button" aria-pressed={st.density === d} data-testid={`flight-gp-density-${d}`}
            onClick={() => model.setDensity(d as GpDensity)}
            className={`rounded border px-1.5 max-lg:min-h-10 max-lg:px-2.5 ${st.density === d ? "border-cyan-300/60 text-cyan-100" : "border-white/15 text-slate-300"}`}>
            {d === "all" ? `全部 ${st.objects.toLocaleString("en-US")}` : d}
          </button>
        ))}
      </div>
      <div data-testid="flight-gp-counts" data-drawn={st.drawn} data-stale={st.stale} data-failed={st.failed} data-requested={st.requested}>
        画出 {st.drawn.toLocaleString("en-US")} / 请求 {st.requested.toLocaleString("en-US")} 颗 · 过期 {st.stale} · 传播失败 {st.failed}（这两类只计数，不画）
      </div>
      <div className="text-slate-400">
        worker 往返 {st.roundTripMs === null ? "…" : `${st.roundTripMs.toFixed(1)} ms（其中 SGP4 ${st.computeMs?.toFixed(1) ?? "…"} ms）`}；暂停时点位就是该时刻的 SGP4 状态，播放时按各星速度直线外推到时钟（近似）
      </div>
      <label className={TOGGLE_ROW}>
        <span>目录卫星点</span>
        <input type="checkbox" checked={visible} onChange={(e) => onVisible(e.target.checked)} aria-label="星链目录点" />
      </label>
      {obj ? (
        <div className="rounded border border-yellow-300/30 px-1.5 py-1 text-yellow-100" data-testid="flight-gp-selected" data-norad={obj.catalogId}>
          <div>NORAD {obj.catalogId} · {obj.name}</div>
          <div>根数历元 {utcShort(obj.epochUtc)} UTC（距当前 {ageDays >= 0 ? "+" : "−"}{Math.abs(ageDays).toFixed(2)} 天）</div>
          {row >= 0
            ? <div data-testid="flight-gp-altitude">高度 {sphericalAltitudeKm(model.positionAt(row, tdb)).toFixed(1)} km（地心距 − 6378.137 km，球面近似）</div>
            : <div className="text-slate-400">当前密度下没有画出这颗星</div>}
        </div>
      ) : <div className="text-slate-500">点画面上的任一颗星查看编号、根数历元和高度；点空白处取消。</div>}
    </div>
  );
}

function FlightTrajectoryView({ entry, data, carryTdb, onSelect, forceProvisional }: {
  entry: FlightTrajectoryEntry;
  data: LoadedFlightTrajectory;
  carryTdb: number | null;
  onSelect: (id: string, keepTdb?: number | null) => void;
  forceProvisional: boolean;
}) {
  const { traj, mission, launch } = data;
  const span = trajectorySpan(traj);
  const { t0: T0, t1: T1 } = span;
  const initialTdb = launch ? T0 : span.start;
  const start = carryTdb !== null && carryTdb >= T0 && carryTdb <= T1 ? carryTdb : initialTdb;
  const hidden = hiddenReadouts(mission?.importInfo);
  const hasModel = entry.craftModel !== false;
  const sls = useMemo(() => (entry.craftModel === "sls" && launch ? slsStackSource(launch) : null), [entry.craftModel, launch]);
  const closeUp = sls ? SLS_CLOSE_UP_DISTANCE : CLOSE_UP_DISTANCE;
  const [ephemerisInfo, setEphemerisInfo] = useState<FlightEphemeris | null>(null);
  const ephemeris: EphemerisEvaluator | null = ephemerisInfo?.evaluator ?? null;
  const [ephemerisError, setEphemerisError] = useState<string | null>(null);
  // why this trajectory's DE440 window is not shown (load failure or window outside the kernel)
  const [de440Error, setDe440Error] = useState<string | null>(null);
  const de440Load = useSyncExternalStore(subscribeDe440Load, getDe440LoadState, getDe440LoadState);
  useEffect(() => {
    let live = true;
    const request = { start: tdbTime(T0 - DAY_S), end: tdbTime(T1 + DAY_S), bodyIds: [...PROVISIONAL_BODIES], frame: "ECLIPJ2000" as const, center: { bodyId: "earth" } };
    // provisional first, so the scene opens at once; DE440 replaces it when ready
    prepareProvisionalEphemeris(request, forceProvisional ? PROVISIONAL_BY_REQUEST : null).then(
      (info) => { if (live) setEphemerisInfo((cur) => (cur?.de440 ? cur : info)); },
      (e: unknown) => { if (live) setEphemerisError(String(e)); },
    );
    if (!forceProvisional) {
      prepareDe440Ephemeris(request).then(
        (info) => { if (live) setEphemerisInfo(info); },
        (e: unknown) => { if (live) setDe440Error(e instanceof Error ? e.message : String(e)); },
      );
    }
    return () => { live = false; };
  }, [T0, T1, forceProvisional]);
  const displayEvents = launch?.events ?? traj.events;
  const flight = useMemo(() => {
    if (!ephemeris) return null;
    const thrustAt = launch ? (tdb: number) => launch.telemetryAt(tdb).thrustN : undefined;
    return prepareFlight(traj, ephemeris, displayEvents, thrustAt);
  }, [ephemeris, traj, displayEvents, launch]);
  const t0 = T0, t1 = T1;
  const marks = useMemo(() => timelineMarks({ events: displayEvents }, T0, T1), [displayEvents, T0, T1]);
  const ticks = useMemo(() => timelineTicks(marks, TICK_MERGE), [marks]);
  const spans = useMemo(() => launch?.burnSpans ?? burnSpans(traj), [traj, launch]);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [trackPx, setTrackPx] = useState(0);
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTrackPx(Math.max(0, el.clientWidth - 2 * THUMB_HALF_PX)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const derivedEvents = mission?.eventBasis === "derived";
  // F4-e: lighting phase over the replay, from Codex's eclipse fixture (start phase + crossings)
  const eclipse = mission?.eclipse && "initialPhase" in mission.eclipse ? mission.eclipse : null;
  const eclipseMismatch = mission?.eclipse && "mismatch" in mission.eclipse ? mission.eclipse.mismatch : null;
  const lit = useMemo(() => (eclipse ? illuminationSpans(eclipse.initialPhase, marks, T0, T1) : null), [eclipse, marks, T0, T1]);
  const [showShadow, setShowShadow] = useState(eclipse !== null);
  const tickName = useCallback((tk: (typeof ticks)[number]) => derivedEvents ? `${tickText(tk)}（推导）` : tickText(tk), [derivedEvents]);
  const tickLabels = useMemo(() => placeTickLabels(ticks.map((tk) => ({ fraction: tk.fraction, text: tickName(tk) })), trackPx), [ticks, trackPx, tickName]);
  const clockRef = useRef<FlightClock>({ tdb: start, playing: false, speed: entry.speed, t0, t1 });
  const [focus, setFocusState] = useState<FlightFocus>("earth");
  const [view, setView] = useState<ViewRequest>({ distance: FOCUS_DISTANCE.earth, id: 0 });
  const focusRef = useRef<FlightFocus>(focus);
  focusRef.current = focus;
  const setFocus = (f: FlightFocus, distance = FOCUS_DISTANCE[f]) => {
    setFocusState(f);
    setView((v) => ({ distance, id: v.id + 1 }));
  };
  const crewModule = useSyncExternalStore(subscribeCrewModule, getCrewModuleState, getCrewModuleState);
  const [demoThrust, setDemoThrust] = useState(false);
  const [magnify, setMagnify] = useState(false);
  const [showCraftMarker, setShowCraftMarker] = useState(true);
  const statusRef = useRef<FlightStatus | null>(null);
  const [status, setStatus] = useState<FlightStatus | null>(null);
  const [showEvents, setShowEvents] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);
  const allCompanions = mission?.companions ?? [];
  const [companionCount, setCompanionCount] = useState(allCompanions.length);
  const [showCompanionPaths, setShowCompanionPaths] = useState(true);
  // P3-v: the GP catalogue model lives as long as this trajectory view
  const [gpCloud, setGpCloud] = useState<GpCloudModel | null>(null);
  const [showGp, setShowGp] = useState(true);
  useEffect(() => {
    if (!mission?.gpCatalog) return;
    const model = new GpCloudModel(() => createGpCatalogWorkerService(GP_MANIFEST_URL));
    setGpCloud(model);
    void model.start();
    return () => { model.dispose(); setGpCloud(null); };
  }, [mission]);
  const companions = useMemo<SceneCompanion[]>(
    () => allCompanions.slice(0, companionCount).map((c, i) => ({ ...c, color: COMPANION_COLORS[i % COMPANION_COLORS.length]! })),
    [allCompanions, companionCount],
  );
  const [scale, setScale] = useState<TimeScaleName>("UTC");
  // UI mirror of the clock, refreshed at 10 Hz; the scene reads clockRef directly every frame
  const [ui, setUi] = useState({ tdb: clockRef.current.tdb, playing: false, speed: clockRef.current.speed });
  useEffect(() => {
    const id = window.setInterval(() => {
      const c = clockRef.current;
      setUi((u) => (u.tdb === c.tdb && u.playing === c.playing && u.speed === c.speed ? u : { tdb: c.tdb, playing: c.playing, speed: c.speed }));
      const st = statusRef.current;
      setStatus((p) =>
        st && (!p || p.engine.thrustN !== st.engine.thrustN || p.engine.source !== st.engine.source || Math.abs(p.magnification - st.magnification) > p.magnification * 0.01)
          ? { ...st } : p);
    }, 100);
    return () => window.clearInterval(id);
  }, []);
  const setClock = (patch: Partial<FlightClock>) => {
    Object.assign(clockRef.current, patch);
    const c = clockRef.current;
    setUi({ tdb: c.tdb, playing: c.playing, speed: c.speed });
  };

  const state = interpolateTrajectory(traj, ui.tdb, flight?.linear);
  const launchTelemetry = launch?.telemetryAt(ui.tdb);
  const massKg = launchTelemetry?.massKg ?? state.massKg;
  const massIsModeled = launch !== undefined || mission?.importInfo.ancillary.mass === "modeled";
  const rKm = Math.hypot(...state.pos), vKmS = Math.hypot(...state.vel);
  const inconsistent = flight ? flight.consistency.filter((c) => !c.consistent) : [];
  const elapsed = (tdb: number) => launch ? `T+${(tdb - t0).toFixed(1)} s` : `T+${((tdb - t0) / 3600).toFixed(2)} h`;
  // C2: every time string on the page comes from this one readout
  const labels = timeLabels(fromTdb(tdbTime(ui.tdb)));
  const ephWindow = ephemeris?.window;
  const progress = eventProgress(marks, ui.tdb);
  const jump = (tdb: number) => setClock({ tdb, playing: false });

  // narrow layout (see the header): one sheet at a time, or the expanded provenance
  const [sheet, setSheet] = useState<NarrowSheet | null>(null);
  const [provenanceOpen, setProvenanceOpen] = useState(false);
  const toggleSheet = (s: NarrowSheet) => { setSheet((cur) => (cur === s ? null : s)); setProvenanceOpen(false); };
  const toggleProvenance = () => { setProvenanceOpen((o) => !o); setSheet(null); };
  const half = (s: NarrowSheet) => (sheet === s ? "" : "max-lg:hidden");
  const topRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const [insets, setInsets] = useState({ top: 0, bottom: 0 });
  useEffect(() => {
    const top = topRef.current, bottom = bottomRef.current;
    if (!top || !bottom) return;
    const ro = new ResizeObserver(() => setInsets({ top: top.offsetHeight, bottom: bottom.offsetHeight }));
    ro.observe(top);
    ro.observe(bottom);
    return () => ro.disconnect();
  }, []);
  // 信息 and 视点 share the side panel: start each at its top
  useEffect(() => { if (panelRef.current) panelRef.current.scrollTop = 0; }, [sheet]);
  const insetVars = { "--flight-top-h": `${insets.top}px`, "--flight-bottom-h": `${insets.bottom}px` } as CSSProperties;

  return (
    <RelativisticOpticsProvider>
      <div className="relative h-[100dvh] w-screen overflow-hidden bg-black text-slate-200" style={insetVars}>
        {/* the Canvas mounts only with its scene: the evaluator arrives asynchronously from prepareWindow */}
        {flight ? (
        <Canvas
          className="absolute inset-0"
          camera={{ fov: 45, near: 1e-3, far: 1e7, up: [0, 0, 1], position: [18, -22, 9] }}
          gl={{ logarithmicDepthBuffer: true, antialias: true, alpha: false, preserveDrawingBuffer: true }}
          onCreated={({ gl }) => {
            gl.toneMapping = THREE.ACESFilmicToneMapping;
            gl.toneMappingExposure = 0.96;
            gl.outputColorSpace = THREE.SRGBColorSpace;
            gl.setClearColor(0x000000, 1);
          }}
        >
          <FlightScene
            flight={flight}
            clockRef={clockRef}
            focus={focus}
            focusRef={focusRef}
            view={view}
            showEvents={showEvents}
            showMarkers={showMarkers}
            barycenterProxies={ephemerisInfo?.de440 ?? false}
            earthRadiusKm={launch?.earthRadiusKm}
            showCraftMarker={showCraftMarker}
            showCraftModel={hasModel}
            sls={sls}
            demoThrust={demoThrust && hasModel && !sls}
            magnify={magnify}
            statusRef={statusRef}
            craftLabel={`${traj.craftId}（位置标记）`}
            onSelectEvent={(tdb) => setClock({ tdb, playing: false })}
            companions={companions}
            showCompanionPaths={showCompanionPaths}
            derivedEvents={derivedEvents}
            showShadow={showShadow}
            gpCloud={gpCloud}
            showGp={showGp}
          />
        </Canvas>
        ) : null}

        {/* lg:px-[280px] keeps the box between the side panels from 1024 px up; at ≥ 1328 px the max-w-3xl box is centred exactly as before */}
        <div ref={topRef} className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center p-3 max-lg:p-2 lg:px-[280px]">
          <div
            className={`pointer-events-auto max-w-3xl rounded border border-amber-300/30 bg-black/70 px-3 py-2 text-[12px] leading-5 text-amber-100 max-lg:flex max-lg:w-full max-lg:flex-wrap max-lg:items-start max-lg:gap-x-2 ${provenanceOpen ? "max-lg:max-h-[calc(100dvh_-_var(--flight-bottom-h,9rem)_-_1rem)] max-lg:overflow-y-auto max-lg:overscroll-contain" : ""}`}
            data-testid="flight-provenance"
          >
            <span className={provenanceOpen ? "max-lg:min-w-0 max-lg:flex-1" : "max-lg:line-clamp-2 max-lg:min-w-0 max-lg:flex-1"} data-clamp-toggle={provenanceOpen ? undefined : ""} id="flight-provenance-text">
            轨迹：<span className="font-mono">{traj.provenance.source}</span>（{entry.description}）
            星历：<span className="font-mono" data-testid="flight-ephemeris-source">{ephWindow ? `${ephWindow.source} · ${ephWindow.revision}` : "加载中"}</span>
            {ephemerisInfo?.de440
              ? `（F2 DE440s：日、水、金、地、月为天体中心，Horizons 对照误差 ≤ 1.31 m；火星至海王星只有系统质心，标记按质心画。${
                  ephWindow?.orientationSource === "PCK00011-text"
                    ? `地球、月球朝向 ${ephWindow.orientationRevision ?? "PCK00011"}（IAU 自转模型；月面星下点对 Horizons ≤ 0.007°，地球不含 UT1 与岁差章动，≤ 0.08°）`
                    : "天体自转朝向仍用临时模型"
                }）。`
              : ephemerisInfo
                ? (
                  <>
                    （低精度临时星历，行星角误差 ≤ 10′；
                    <span
                      data-testid="flight-de440-state"
                      data-phase={forceProvisional ? "skipped" : de440Error ? "failed" : de440Load.phase}
                      className={de440Error ? "text-red-300" : undefined}
                      title={de440Error ?? undefined}
                    >
                      {forceProvisional
                        ? `${PROVISIONAL_BY_REQUEST}，不加载 DE440`
                        : de440Error
                          ? `DE440 未加载：${de440FailureText(de440Error)}；继续使用临时星历`
                          : de440Progress(de440Load)}
                    </span>
                    ）。
                  </>
                )
                : "。"}
            {ephemerisError ? <span className="text-red-300"> 星历加载失败：{ephemerisError}</span> : null}
            {magnify ? (
              <span className="text-fuchsia-200" data-testid="flight-magnify-notice">
                {" "}显示放大：航天器占位模型按屏幕约 {MAGNIFIED_CRAFT_PX} px 放大（当前 ×{status ? Math.round(status.magnification).toLocaleString("zh-CN") : "…"}），不是真实比例；轨迹和位置仍是真实比例。
              </span>
            ) : null}
            {demoThrust ? (
              <span className="text-orange-200" data-testid="flight-demo-thrust-notice">
                {" "}演示推力：轨迹没有推力数据，燃烧事件区间内的尾焰用演示值 {DEMO_ENGINE.thrustN / 1000} kN、Isp {DEMO_ENGINE.ispS} s（Orion 服务舱主发动机量级），不影响轨迹。
              </span>
            ) : null}
            {flight && flight.thrustMismatchDeg !== null && flight.thrustMismatchDeg > 1 ? (
              <span className="text-sky-200" data-testid="flight-attitude-notice">
                {" "}推力偏离名义轴：轨迹的姿态让机体名义推力轴 [{flight.thrustAxisBody.map((x) => +x.toFixed(3)).join(", ")}] 与推力方向最多相差 {flight.thrustMismatchDeg.toFixed(1)}°（可能是发动机摆动，也可能是姿态有误）；模型按轨迹姿态摆放，尾焰按推力的反方向从喷管画出。
              </span>
            ) : null}
            {inconsistent.length > 0 ? (
              <span className="text-slate-300">
                {" "}采样不自洽的 {inconsistent.length}/{flight?.consistency.length} 段按直线绘制（灰色），未做平滑（契约审核 B4）。
              </span>
            ) : null}
            </span>
            <button
              type="button"
              onClick={toggleProvenance}
              aria-expanded={provenanceOpen}
              aria-controls="flight-provenance-text"
              className="min-h-10 shrink-0 rounded border border-amber-300/40 px-2.5 text-[12px] text-amber-100 lg:hidden"
              data-testid="flight-provenance-toggle"
            >
              {provenanceOpen ? "收起" : "说明"}
            </button>
            {mission?.gpCatalog || magnify || demoThrust ? (
              <div className="flex basis-full flex-wrap gap-1 pt-1 text-[11px] leading-4 lg:hidden" data-testid="flight-narrow-badges">
                {mission?.gpCatalog ? <span className="rounded border border-amber-300/40 px-1">星链点：SGP4 快照回放，不是实时位置</span> : null}
                {magnify ? <span className="rounded border border-fuchsia-300/40 px-1 text-fuchsia-200">显示放大 ×{status ? Math.round(status.magnification).toLocaleString("zh-CN") : "…"}，不是真实比例</span> : null}
                {demoThrust ? <span className="rounded border border-orange-300/40 px-1 text-orange-200">演示推力（非任务数据）</span> : null}
              </div>
            ) : null}
          </div>
        </div>

        <aside
          ref={panelRef}
          id="flight-sheet-panel"
          className={`absolute left-3 top-24 z-20 max-h-[calc(100dvh-10rem)] w-64 space-y-3 overflow-y-auto rounded border border-white/10 bg-black/70 p-3 text-[12px] ${SHEET_CLASS} ${sheet === "info" || sheet === "view" ? "" : "max-lg:hidden"}`}
        >
          <div data-narrow-tab="info" className={half("info")}>
            <div className="space-y-1">
              <div className="text-[11px] uppercase tracking-[0.2em] text-cyan-300/70">Flight · C4</div>
              <span className="flex flex-wrap gap-x-3 gap-y-1">
                <Link href="/flight/windows" className="whitespace-nowrap text-[11px] text-cyan-300/80 hover:underline max-lg:inline-flex max-lg:min-h-10 max-lg:items-center" data-testid="flight-windows-link">地火窗口 →</Link>
                <Link href="/flight/relativistic" className="whitespace-nowrap text-[11px] text-cyan-300/80 hover:underline max-lg:inline-flex max-lg:min-h-10 max-lg:items-center" data-testid="flight-relativistic-link">近光速 →</Link>
                <Link href="/flight/gr" className="whitespace-nowrap text-[11px] text-cyan-300/80 hover:underline max-lg:inline-flex max-lg:min-h-10 max-lg:items-center" data-testid="flight-gr-link">广义相对论 →</Link>
                <Link href="/flight/earth-moon" className="whitespace-nowrap text-[11px] text-cyan-300/80 hover:underline max-lg:inline-flex max-lg:min-h-10 max-lg:items-center" data-testid="flight-earth-moon-link">地月三体 →</Link>
                <Link href="/flight/mars" className="whitespace-nowrap text-[11px] text-cyan-300/80 hover:underline max-lg:inline-flex max-lg:min-h-10 max-lg:items-center" data-testid="flight-mars-link">火星任务 →</Link>
                <Link href="/flight/mission" className="whitespace-nowrap text-[11px] text-cyan-300/80 hover:underline max-lg:inline-flex max-lg:min-h-10 max-lg:items-center" data-testid="flight-mission-link">任务工作台 →</Link>
                <Link href="/flight/jwst" className="whitespace-nowrap text-[11px] text-cyan-300/80 hover:underline max-lg:inline-flex max-lg:min-h-10 max-lg:items-center" data-testid="flight-jwst-link">JWST 晕轨道 →</Link>
                <Link href="/flight/deep-space" className="whitespace-nowrap text-[11px] text-cyan-300/80 hover:underline max-lg:inline-flex max-lg:min-h-10 max-lg:items-center" data-testid="flight-deep-space-link">旅行者飞越 →</Link>
              </span>
            </div>
            <select value={entry.id} onChange={(e) => onSelect(e.target.value)} className="mt-1 w-full rounded border border-white/20 bg-black px-1 py-0.5 max-lg:h-10" aria-label="轨迹">
              {FLIGHT_TRAJECTORIES.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
            </select>
            <div className="mt-1 font-mono">{traj.craftId}</div>
            {launch ? (
              <div className="mt-1 space-y-0.5 text-amber-200/90" data-testid="flight-launch-summary">
                <div className="text-slate-300">初始入轨 {elapsed(launch.insertionTdbS)} · 高度 {launch.insertion.altitudeKm.toFixed(1)} km</div>
                <div className="flex flex-wrap gap-x-3 text-[11px] text-cyan-300">
                  <button type="button" className="hover:underline max-lg:min-h-10" onClick={() => jump(launch.insertionTdbS)}>跳到初始入轨</button>
                  <Link href="/flight/earth-moon?mission=artemis" prefetch={false} className="inline-flex items-center hover:underline max-lg:min-h-10">Orion 执飞 →</Link>
                </div>
                <details className="text-[11px] text-slate-300">
                  <summary className="cursor-pointer max-lg:py-2">入轨对照 · NASA 飞后报告</summary>
                  <table className="w-full text-left tabular-nums">
                    <thead><tr><th>读数</th><th>模型</th><th>NASA</th></tr></thead>
                    <tbody>
                      <tr><th className="font-normal">速度 km/s</th><td>{launch.insertion.speedKmPerSec.toFixed(6)}</td><td>{launch.publishedInsertion.speedKmPerSec.toFixed(6)}</td></tr>
                      <tr><th className="font-normal">近地点 km</th><td>{launch.insertion.perigeeAltitudeKm.toFixed(3)}</td><td>{launch.publishedInsertion.perigeeAltitudeKm.toFixed(3)}</td></tr>
                      <tr><th className="font-normal">远地点 km</th><td>{launch.insertion.apogeeAltitudeKm.toFixed(3)}</td><td>{launch.publishedInsertion.apogeeAltitudeKm.toFixed(3)}</td></tr>
                    </tbody>
                  </table>
                </details>
              </div>
            ) : null}
            <div className="text-slate-400">数据原点 地心 · 渲染原点 {FOCUS_LABEL[focus]}（浮点原点）· 坐标 J2000 黄道 · 1 单位 = {KM_PER_UNIT} km（真实比例）</div>
            {sls ? (
              <div className="mt-1 text-slate-400" data-testid="flight-crew-module">SLS Block 1 程序化整箭（公开尺寸取整，示意形状）· 分级与尾焰按任务事件和模型推力 · 分离部件不再绘制</div>
            ) : hasModel ? (
              <div className={crewModule.phase === "fallback" ? "mt-1 text-amber-200/80" : "mt-1 text-slate-400"} data-testid="flight-crew-module" title={crewModuleDetail(crewModule)}>{crewModuleText(crewModule)}</div>
            ) : (
              <div className="mt-1 text-slate-400" data-testid="flight-crew-module">不画航天器模型（占位模型是 Orion，不是该目标），只画位置标记</div>
            )}
          </div>
          <div className={`font-mono text-[11px] leading-5 ${half("info")}`} data-testid="flight-state" data-narrow-tab="info">
            {SCALES.map((sc) => (
              <div key={sc} className={sc === scale ? "text-cyan-100" : "text-slate-400"} data-testid={`flight-time-${sc}`}>{labels[sc]}</div>
            ))}
            <div className="text-slate-400">{labels.taiMinusUtc} · {labels.tdbMinusTt}</div>
            <div>{elapsed(ui.tdb)}</div>
            {launch ? <div className="text-amber-200" data-testid="flight-launch-phase">{launch.phaseAt(ui.tdb)}</div> : null}
            <div>|r| {Math.round(rKm).toLocaleString("zh-CN")} km · 高度 {Math.round(rKm - (launch?.earthRadiusKm ?? 6371)).toLocaleString("zh-CN")} km</div>
            <div data-testid="flight-speed-mass">
              |v| {vKmS.toFixed(3)} km/s
              {hidden.mass ? null : ` · 质量 ${Math.round(massKg).toLocaleString("zh-CN")} kg${massIsModeled ? "（模型值）" : ""}`}
            </div>
            {state.linear ? <div className="text-slate-400">当前段采样不自洽，直线插值</div> : null}
            <div data-testid="flight-next-event">
              {progress.next ? `下一事件 ${progress.next.name} · ${countdownText(progress.next.tdb - ui.tdb)}` : "之后没有事件"}
            </div>
            {lit ? (() => {
              const now = phaseAt(lit.spans, ui.tdb);
              return (
                <div data-testid="flight-illumination" data-phase={now ?? ""}>
                  照明 <span className={PHASE_TEXT[now ?? "sunlit"]}>{now ? PHASE_NAME[now] : "—"}</span>（推导·有限日盘）
                  {lit.spans[0] && lit.spans[0].phase !== "sunlit" && ui.tdb <= lit.spans[0].end ? (
                    <div className="text-slate-400" data-testid="flight-illumination-initial">回放开始时已在{PHASE_NAME[lit.spans[0].phase]}中（起点状态，不是进入事件）</div>
                  ) : null}
                  {lit.consistent ? null : <div className="text-red-300">进出影顺序与起点状态不一致</div>}
                </div>
              );
            })() : null}
            {hidden.thrust ? null : <div data-testid="flight-engine">
              {launchTelemetry ? `推力 ${(launchTelemetry.thrustN / 1000).toFixed(1)} kN（模型值）` : status && status.engine.source !== "none"
                ? `推力 ${(status.engine.thrustN / 1000).toFixed(1)} kN · Isp ${status.engine.ispS !== null ? `${Math.round(status.engine.ispS)} s` : "未知"}${status.engine.massFlowKgS !== null ? ` · ṁ ${status.engine.massFlowKgS.toFixed(2)} kg/s` : ""}（${ENGINE_SOURCE_LABEL[status.engine.source]}）`
                : "推力 0（滑行）"}
            </div>}
          </div>
          <div data-narrow-tab="view" className={half("view")}>
            <div className="mb-1 text-slate-400">视点</div>
            <div className="flex gap-1">
              {(["earth", "moon", "craft"] as const).map((f) => (
                <button key={f} type="button" onClick={() => setFocus(f)} className={`rounded border px-2 py-0.5 max-lg:min-h-10 max-lg:px-3 ${focus === f && view.distance === FOCUS_DISTANCE[f] ? "border-cyan-300/60 text-cyan-100" : "border-white/15 text-slate-300"}`}>
                  {FOCUS_LABEL[f]}
                </button>
              ))}
              {hasModel ? <button type="button" onClick={() => setFocus("craft", closeUp)} className={`rounded border px-2 py-0.5 max-lg:min-h-10 max-lg:px-3 ${focus === "craft" && view.distance === closeUp ? "border-cyan-300/60 text-cyan-100" : "border-white/15 text-slate-300"}`}>
                近景
              </button> : null}
            </div>
          </div>
          <label className={`${TOGGLE_ROW} ${half("view")}`} data-narrow-tab="view">
            <span>事件标注</span>
            <input type="checkbox" checked={showEvents} onChange={(e) => setShowEvents(e.target.checked)} aria-label="事件标注" />
          </label>
          <div className={`text-[11px] leading-5 text-slate-400 ${half("view")}`} data-narrow-tab="view">
            <span className="text-cyan-300">━</span> 滑行 <span className="ml-2 text-orange-300">━</span> 燃烧 <span className="ml-2 text-slate-400">━</span> 不自洽段
            <div>亮：已飞过 · 暗：未飞过</div>
          </div>
          {hasModel ? (
            <>
              <label className={`${TOGGLE_ROW} ${half("view")}`} data-narrow-tab="view">
                <span>显示放大（非真实比例）</span>
                <input type="checkbox" checked={magnify} onChange={(e) => setMagnify(e.target.checked)} aria-label="显示放大" />
              </label>
              {sls ? null : <label className={`${TOGGLE_ROW} ${half("view")}`} data-narrow-tab="view">
                <span>演示推力（非任务数据）</span>
                <input type="checkbox" checked={demoThrust} onChange={(e) => setDemoThrust(e.target.checked)} aria-label="演示推力" />
              </label>}
            </>
          ) : null}
          {eclipse ? (
            <div className={`space-y-1 text-[11px] leading-5 ${half("view")}`} data-testid="flight-eclipse" data-narrow-tab="view">
              <label className={`${TOGGLE_ROW} text-[12px]`}>
                <span>地球影锥（示意）</span>
                <input type="checkbox" checked={showShadow} onChange={(e) => setShowShadow(e.target.checked)} aria-label="地球影锥" />
              </label>
              <div>
                <span className="inline-block h-1.5 w-3 rounded-sm bg-indigo-300/80 align-middle" /> 本影
                <span className="ml-2 inline-block h-1.5 w-3 rounded-sm bg-slate-400/60 align-middle" /> 半影（时间轴与影锥）
              </div>
              <div className="text-slate-500" title={eclipse.fixturePath}>
                进出影事件来自 Codex 推导：球形地球 {eclipse.model.occulterRadiusKm} km、太阳 {eclipse.model.sunRadiusKm} km 有限日盘，{eclipse.ephemerisRevision}，几何光线（不计光行时与大气折射）；对 CSPICE 最大差 {(eclipse.maxCspiceErrorS * 1e3).toFixed(2)} ms。影锥按同一模型画，随页面星历转向，只作示意。
              </div>
            </div>
          ) : eclipseMismatch ? (
            <div className={`text-[11px] leading-5 text-amber-200/80 ${half("view")}`} data-testid="flight-eclipse-mismatch" data-narrow-tab="view">进出影事件未加载：{eclipseMismatch}</div>
          ) : null}
          <label className={`${TOGGLE_ROW} ${half("view")}`} data-narrow-tab="view">
            <span>航天器位置标记</span>
            <input type="checkbox" checked={showCraftMarker} onChange={(e) => setShowCraftMarker(e.target.checked)} aria-label="航天器位置标记" />
          </label>
          <label className={`${TOGGLE_ROW} ${half("view")}`} data-narrow-tab="view">
            <span>太阳与行星标记</span>
            <input type="checkbox" checked={showMarkers} onChange={(e) => setShowMarkers(e.target.checked)} aria-label="太阳与行星标记" />
          </label>
          {allCompanions.length ? (
            <div className={`space-y-1 text-[11px] leading-5 ${half("view")}`} data-testid="flight-companions" data-narrow-tab="view">
              <label className="flex items-center justify-between gap-2 max-lg:min-h-10">
                <span>同屏卫星 {companionCount} / {allCompanions.length}</span>
                <input type="range" min={0} max={allCompanions.length} step={1} value={companionCount}
                  onChange={(e) => setCompanionCount(Number(e.target.value))} aria-label="同屏卫星数量" className="w-24" />
              </label>
              <label className={TOGGLE_ROW}>
                <span>同屏卫星轨道线</span>
                <input type="checkbox" checked={showCompanionPaths} onChange={(e) => setShowCompanionPaths(e.target.checked)} aria-label="同屏卫星轨道线" />
              </label>
              <ul className="text-slate-300">
                {companions.map((c) => <li key={c.id}><span style={{ color: c.color }}>●</span> {c.label}</li>)}
              </ul>
              <div className="text-slate-500">与主星同一 TLE 目录、同一时刻用 SGP4 推算；仓库只有目录节选，完整星链目录不在页面里。</div>
            </div>
          ) : null}
          {gpCloud ? <div data-narrow-tab="view" className={half("view")}><GpPanel model={gpCloud} tdb={ui.tdb} visible={showGp} onVisible={setShowGp} /></div> : null}
          {mission ? <div data-narrow-tab="info" className={half("info")}><SourcePanel mission={mission} entry={entry} onSwitch={(next) => onSelect(next, clockRef.current.tdb)} /></div> : null}
          <div data-narrow-tab="view" className={half("view")}><ExposurePanel /></div>
          <details className={`text-[11px] leading-5 text-slate-400 ${half("info")}`} data-testid="flight-debug" data-narrow-tab="info">
            <summary className="cursor-pointer text-slate-300 max-lg:py-2">调试信息</summary>
            <div className="mt-1 space-y-0.5 font-mono">
              <div>数据坐标系 {traj.frame} → 显示 ECLIPJ2000</div>
              <div>原点 {typeof traj.origin === "string" ? traj.origin : traj.origin.bodyId}</div>
              <div>来源 {traj.provenance.source}{traj.provenance.errorVsRefKm !== undefined ? ` · 参考误差 ${traj.provenance.errorVsRefKm} km` : ""}</div>
              <div>采样 {traj.samples.length} · 事件 {displayEvents.length}</div>
              <div>{labels.jdTdb}</div>
              <div>时间换算 F1（app/lib/astro/timeScales，对 SOFA 样例 UTC 往返 &lt; 1 µs）</div>
              <div>星历 {ephWindow ? `${ephWindow.source} · ${ephWindow.revision}` : "加载中"}</div>
              {ephWindow ? <div>星历窗口 TDB {ephWindow.start.secondsSinceJ2000.toFixed(0)}–{ephWindow.end.secondsSinceJ2000.toFixed(0)} s</div> : null}
              <div>
                {ephemerisInfo?.de440
                  ? `日月行星位置 DE440s；地球与月球朝向 ${ephWindow?.orientationSource === "PCK00011-text" ? `${ephWindow.orientationRevision ?? "PCK00011"} 文本模型` : "临时近似"}`
                  : "日月行星位置、地球与月球朝向 临时近似（月球无天平动）"}
              </div>
            </div>
          </details>
        </aside>

        <aside
          id="flight-sheet-events"
          data-narrow-tab="events"
          className={`absolute right-3 top-24 z-20 max-h-[60vh] w-60 overflow-y-auto rounded border border-white/10 bg-black/70 p-3 text-[12px] ${SHEET_CLASS} ${sheet === "events" ? "" : "max-lg:hidden"}`}
        >
          <div className="mb-1 text-slate-400">事件（点击跳转）</div>
          <ul className="space-y-1" data-testid="flight-event-list">
            {marks.map((m) => {
              const passed = progress.last !== null && m.tdb <= progress.last.tdb;
              const isNext = progress.next !== null && m.tdb === progress.next.tdb;
              return (
                <li key={m.index}>
                  <button
                    type="button"
                    onClick={() => jump(m.tdb)}
                    title={launch ? m.label ?? undefined : undefined}
                    aria-current={progress.last?.index === m.index ? "step" : undefined}
                    className={`w-full rounded border px-1 text-left hover:bg-white/10 max-lg:min-h-10 max-lg:py-1 ${isNext ? "border-amber-300/50" : "border-transparent"} ${passed ? "opacity-55" : ""}`}
                  >
                    <div className="text-amber-100">{m.name}{derivedEvents ? <span className="ml-1 rounded border border-amber-300/40 px-0.5 text-[10px] text-amber-200" data-testid="flight-event-derived">推导</span> : null}{m.label && !launch ? <span className="ml-1 text-[10px] text-slate-400">{m.label}</span> : null}</div>
                    <div className="font-mono text-[10px] text-slate-400">
                      {elapsed(m.tdb)}{launch ? "" : ` · ${m.kind}`}{isNext ? ` · ${countdownText(m.tdb - ui.tdb)}` : ""}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        {/* narrow: row 1 play / speed / time scale, row 2 the timeline, row 3 the time and the sheet tabs (tabs on the right, clear of the dev-mode badge) */}
        <div ref={bottomRef} className="absolute inset-x-0 bottom-0 z-20 flex items-center gap-3 bg-black/70 px-4 py-3 text-[12px] max-lg:flex-wrap max-lg:gap-x-2 max-lg:gap-y-1.5 max-lg:px-3 max-lg:py-2">
          <button type="button" onClick={() => setClock({ playing: !ui.playing, tdb: ui.tdb >= t1 ? t0 : ui.tdb })} className="w-16 rounded border border-white/20 px-2 py-1 max-lg:h-10 max-lg:w-14">
            {ui.playing ? "暂停" : "播放"}
          </button>
          <select value={ui.speed} onChange={(e) => setClock({ speed: Number(e.target.value) })} className="rounded border border-white/20 bg-black px-1 py-1 max-lg:h-10" aria-label="播放速度">
            {(launch ? LAUNCH_SPEEDS : SPEEDS).map((s) => <option key={s} value={s}>{speedLabel(s)}</option>)}
          </select>
          <div className="relative flex-1 pt-7 max-lg:order-1 max-lg:basis-full" ref={trackRef}>
            {/* timeline marks: event labels that fit, burning spans (orange) and event ticks coloured by kind */}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-7" data-testid="flight-timeline-marks">
              <div className="absolute top-0 h-3" style={{ left: THUMB_HALF_PX, right: THUMB_HALF_PX }}>
                {tickLabels.map((left, i) => left === null ? null : (
                  <span
                    key={i}
                    className={`absolute top-0 whitespace-nowrap text-[10px] leading-3 ${TICK_TEXT[tickGroup(ticks[i]!)]}`}
                    style={{ left }}
                    data-testid="flight-tick-label"
                  >
                    {tickName(ticks[i]!)}
                  </span>
                ))}
              </div>
              {lit?.spans.filter((sp) => sp.phase !== "sunlit").map((sp, i) => {
                const f0 = Math.max(0, (sp.start - t0) / (t1 - t0)), f1 = Math.min(1, (sp.end - t0) / (t1 - t0));
                return (
                  <div
                    key={`lit-${i}`}
                    className={`absolute bottom-1 h-1 ${PHASE_BAND[sp.phase]}`}
                    style={{ left: onTrack(f0), width: `max(1px, calc(${f1 - f0} * (100% - ${2 * THUMB_HALF_PX}px)))` }}
                    title={`${PHASE_NAME[sp.phase]} T+${((sp.start - t0) / 3600).toFixed(2)}–${((sp.end - t0) / 3600).toFixed(2)} h（${Math.round(sp.end - sp.start)} s，推导·有限日盘）`}
                    data-testid="flight-shadow-band"
                    data-phase={sp.phase}
                  />
                );
              })}
              {spans.map((b, i) => {
                const f0 = Math.max(0, (b.start - t0) / (t1 - t0)), f1 = Math.min(1, (b.end - t0) / (t1 - t0));
                return (
                  <div
                    key={i}
                    className="absolute bottom-0 h-1 rounded-sm bg-orange-400/70"
                    style={{ left: onTrack(f0), width: `max(2px, calc(${f1 - f0} * (100% - ${2 * THUMB_HALF_PX}px)))` }}
                    title={`燃烧 T+${((b.start - t0) / 3600).toFixed(2)}–${((b.end - t0) / 3600).toFixed(2)} h（${Math.round(b.end - b.start)} s）`}
                  />
                );
              })}
              {ticks.map((tk, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => jump(tk.marks[0]!.tdb)}
                  className="pointer-events-auto absolute bottom-0 h-4 w-2 -translate-x-1/2"
                  style={{ left: onTrack(tk.fraction) }}
                  title={`${tickName(tk)}（${elapsed(tk.marks[0]!.tdb)}）`}
                  aria-label={`跳到 ${tickName(tk)}`}
                >
                  <span className={`mx-auto block h-4 ${progress.next && tk.marks.some((m) => m.index === progress.next!.index) ? "w-0.5" : "w-px opacity-70"} ${TICK_BG[tickGroup(tk)]}`} />
                </button>
              ))}
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={1e-5}
              value={(ui.tdb - t0) / (t1 - t0)}
              onChange={(e) => setClock({ tdb: t0 + Number(e.target.value) * (t1 - t0) })}
              className="w-full"
              aria-label="时间"
            />
          </div>
          <div className="flex overflow-hidden rounded border border-white/20" role="group" aria-label="时间尺度">
            {SCALES.map((sc) => (
              <button key={sc} type="button" onClick={() => setScale(sc)} aria-pressed={sc === scale} className={`px-2 py-1 font-mono text-[11px] max-lg:min-h-10 max-lg:px-3 ${sc === scale ? "bg-cyan-400/20 text-cyan-100" : "text-slate-400"}`}>
                {sc}
              </button>
            ))}
          </div>
          <span className="w-56 text-right font-mono text-[11px] max-lg:order-2 max-lg:w-auto max-lg:min-w-0 max-lg:flex-1 max-lg:text-left" data-testid="flight-timeline-label">{labels[scale]}</span>
          <div className="flex gap-1 max-lg:order-3 lg:hidden" role="group" aria-label="面板" data-testid="flight-narrow-tabs">
            {(["info", "events", "view"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => toggleSheet(s)}
                aria-pressed={sheet === s}
                aria-controls={s === "events" ? "flight-sheet-events" : "flight-sheet-panel"}
                className={`h-10 rounded border px-3 ${sheet === s ? "border-cyan-300/60 bg-cyan-400/20 text-cyan-100" : "border-white/20 text-slate-300"}`}
                data-testid={`flight-narrow-tab-${s}`}
              >
                {SHEET_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
      </div>
    </RelativisticOpticsProvider>
  );
}
