"use client";
/**
 * Roadmap X5/X6 (Claude queue row 6): /fiction/timeline — one draggable time over the Hanhai era,
 * years 0–32, for Codex's unified timeline (fictionTimeline.ts) and the X6 probe replay
 * (fictionProbeReplay.ts).
 *
 * Every panel reads the same object, timelineReadout(timeline, t) = frameAt(t) plus deliveredAt per
 * site, so the hourglass orbit (AU, FICTION_HOURGLASS), the light-speed wavefronts and probes
 * (light-years, FICTION_INTERSTELLAR), the civilization states with this tick's proposals and rulings,
 * and the probes' two clocks all show one instant. The page computes nothing physical itself: orbit
 * positions are the timeline's Hermite interpolation, wavefront radii are t − t_emit, probe states
 * come from sampleFictionProbeFlight (S6 1g flip worldline).
 *
 * Drawing:
 * - Hourglass: barycentric plan view (x, y) fitted to every body position over the 32 years
 *   (sampled 64 times a year); the faint line is the whole path, the bright one the last four
 *   years. The moon is not drawn (it sits ~0.003 AU from Hanhai, under one pixel). The inset is
 *   centred on 衡 and shows Hanhai over the last year, with an edge arrow toward 伴火.
 * - Interstellar: plan view; each wavefront is the ring where the light sphere meets z = 0
 *   (planeRingRadiusLy); a probe is a dot on the straight segment between its sites.
 * - Track: probe distance from origin against coordinate time (worldlines; dashed = light from
 *   launch; dots = whole proper years, found by bisection), then lanes for emissions, deliveries,
 *   each civilization's rulings and the flights. Curves are chords between samples.
 *
 * Dev hook: window.__fictionTimeline (setDataset, setTime, readout → SHA-256 of readoutText, text, status),
 * driven by scripts/fiction/x5x6-timeline-check.mts.
 */
import Link from "next/link";
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { runFictionAgentGateway } from "../../lib/fiction/sim/fictionAgentGateway";
import { loadFictionNarrativeScenario } from "../../lib/fiction/sim/fictionNarrativeAgents";
import { sampleFictionProbeFlight, type FictionProbeFlight } from "../../lib/fiction/sim/fictionProbe";
import { loadFictionProbeDemo, loadFictionProbeTimeline } from "../../lib/fiction/sim/fictionProbeReplay";
import {
  createFictionTimeline, loadFictionTimeline, loadFictionTimelineOrbitSampler, type FictionTimeline, type FictionTimelineFrame,
} from "../../lib/fiction/sim/fictionTimeline";
import { ACTION_NAMES, MODE_NAMES, SITE_STATE_COLORS } from "./civilizationDisplay";
import FictionBadge from "./FictionBadge";
import { STAR_LINE_COLORS, STAR_NAMES } from "./hanhaiDisplay";
import { SIGNAL_COLORS } from "./signalsDisplay";
import {
  DATASETS, EVENT_KIND_NAMES, INTERSTELLAR_BOUNDS, PHASE_NAMES, PROPULSION_NAMES, SECONDS_PER_JULIAN_YEAR, TRAIL_SAMPLES_PER_YEAR,
  compareWithinUlp, coordinateYearAtProperTime, eventLabel, fmtBeta, fmtResource, fmtSci, fmtSpan, fmtYear, grow, isDatasetId, nextEventTime,
  planProjector, polyline, probeDistanceLy, probeLabel, readoutText, rulingText, rulingsBySite, sampleIndexAt, sampleTrails,
  signalKey, siteLabel, timelineReadout, type LeafDrift, type Readout, type TimelineDatasetId, type Trails,
} from "./timelineDisplay";

type LoadResult = { timeline: FictionTimeline; drift: readonly LeafDrift[] | null };

/** Largest last-place difference accepted between the recorded X6 log and this engine's replay. */
const MAX_ENGINE_ULP = 4;

/**
 * X6 replay. Codex's loadFictionProbeTimeline replays the recorded proposals and requires the
 * recomputed decision log to equal the fixture as JSON text. The fixture was written under Node 24,
 * whose Math.exp is 1 ulp off for two of its arguments; Chromium's is correctly rounded there, so the
 * strict check throws in the browser. Only for that error, the page repeats the same replay
 * (replayFictionAgentDecisionLog's steps: same scenario, fleet and proposals in the recorded order)
 * and accepts it when every non-number is identical and every number is within MAX_ENGINE_ULP; the
 * timeline is then built from this engine's log and the differing fields are listed on the page.
 */
async function loadProbeTimeline(): Promise<LoadResult> {
  try {
    return { timeline: await loadFictionProbeTimeline(), drift: null };
  } catch (error) {
    if (!(error instanceof RangeError) || error.message !== "Decision log differs from the validated replay") throw error;
    const [orbit, demo] = await Promise.all([loadFictionTimelineOrbitSampler(), loadFictionProbeDemo()]);
    const scenario = await loadFictionNarrativeScenario(demo.log.seed, { climateWindow: "narrative" });
    let index = 0;
    const run = runFictionAgentGateway({ ...scenario.options, probeFleet: demo.probeFleet }, scenario.spacecraft, (observation) => {
      const entry = demo.log.entries[index++];
      if (!entry || entry.tick !== observation.tick || entry.timeJulianYears !== observation.timeJulianYears ||
          entry.civilizationId !== observation.civilizationId) throw new RangeError("Decision log order or coverage differs");
      return entry.proposalJson;
    });
    const drift = run.log.seed === demo.log.seed && index === demo.log.entries.length
      ? compareWithinUlp(demo.log.entries, run.log.entries, MAX_ENGINE_ULP) : null;
    if (!drift) throw error;
    return { timeline: createFictionTimeline(orbit, run.replay, run.log), drift };
  }
}

const LOADERS: Record<TimelineDatasetId, () => Promise<LoadResult>> = {
  probes: loadProbeTimeline,
  scripted: async () => ({ timeline: await loadFictionTimeline(), drift: null }),
  recorded: async () => ({ timeline: await loadFictionTimeline({ mode: "recorded-model" }), drift: null }),
};

const PLANET_COLOR = "#60a5fa";
const PROBE_COLOR: Record<string, string> = { "fiction:probe/pulse": "#f87171", "fiction:probe/sail": "#a3e635" };
const probeColor = (id: string) => PROBE_COLOR[id] ?? "#e2e8f0";
const ACCEPT = "#4ade80", REJECT = "#f87171";
const GRID = "rgba(148,163,184,0.14)";
const DEFAULT_T = 22;

type Loaded = {
  readonly id: TimelineDatasetId;
  readonly timeline: FictionTimeline;
  readonly trails: Trails;
  readonly signalColor: ReadonlyMap<string, string>;
  readonly loadMs: number;
  /** numeric fields where this engine's X6 replay differs from the recorded log (null: strict check passed) */
  readonly drift: readonly LeafDrift[] | null;
};

type DebugHook = {
  status: "loading" | "ready" | "error";
  dataset: TimelineDatasetId;
  time: number;
  setDataset(id: TimelineDatasetId): Promise<void>;
  setTime(t: number): Promise<void>;
  readout(): Promise<{ sha256: string; length: number }>;
  /** the hashed text itself, fetched only when a digest differs */
  text(): string;
  loadMs: number | null;
  drift: readonly LeafDrift[] | null;
};
declare global {
  interface Window { __fictionTimeline?: DebugHook }
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const nextPaint = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

// ---------------------------------------------------------------- hourglass system

const SYS_W = 560, SYS_H = 330, INSET = 230;

const SystemPanel = memo(function SystemPanel({ loaded, frame }: { loaded: Loaded; frame: FictionTimelineFrame }) {
  const { timeline, trails } = loaded;
  const plan = useMemo(() => planProjector(grow(trails.systemBounds, 4), SYS_W, SYS_H, 18), [trails]);
  const drawn = useMemo(() => timeline.bodies.filter((b) => b.kind === "star" || b.kind === "planet"), [timeline]);
  const fullPaths = useMemo(() => drawn.filter((b) => b.kind === "star")
    .map((b) => ({ id: b.id, d: polyline(trails.xy.get(b.id)!, 0, trails.times.length - 1, plan) })), [drawn, trails, plan]);
  const t = frame.elapsedJulianYears;
  const k = sampleIndexAt(trails, t);
  const pos = new Map<string, readonly number[]>(frame.orbit.states.map((s) => [s.id, s.posAu]));
  const host = pos.get(trails.hostId)!, planet = pos.get(trails.planetId)!;
  const R = trails.planetRelMaxAu * 1.2;
  const inset = useMemo(() => planProjector({ minX: -R, minY: -R, maxX: R, maxY: R }, INSET, INSET, 10), [R]);
  const rel: [number, number] = [planet[0] - host[0], planet[1] - host[1]];
  const companion = timeline.bodies.find((b) => b.kind === "star" && b.id !== trails.hostId)!;
  const cPos = pos.get(companion.id)!;
  const toC = [cPos[0] - host[0], cPos[1] - host[1]], cDist = Math.hypot(toC[0]!, toC[1]!);
  const edge = (INSET / 2 - 16) / Math.max(Math.hypot(toC[0]!, toC[1]!), 1e-12);
  const lights = frame.orbit.planetEnvironment?.lights ?? [];
  const tenAu = 10 * plan.scale, halfAu = 0.5 * inset.scale;
  return (
    <section className="rounded border border-slate-700/70 bg-slate-950/80 p-2" data-testid="system-panel">
      <h2 className="mb-1 text-[13px] font-semibold text-slate-200">沙漏系 · 质心系俯视（AU）</h2>
      <div className="flex flex-wrap gap-2">
        <svg viewBox={`0 0 ${SYS_W} ${SYS_H}`} className="min-w-0 flex-[1_1_420px]" data-testid="system-svg" role="img" aria-label="沙漏系三星与旱海的位置">
          <rect width={SYS_W} height={SYS_H} fill="#020617" />
          {fullPaths.map((p) => <path key={p.id} d={p.d} fill="none" stroke={STAR_LINE_COLORS[p.id] ?? "#e2e8f0"} strokeOpacity={0.16} strokeWidth={1} />)}
          {drawn.filter((b) => b.kind === "star").map((b) => (
            <path key={b.id} d={polyline(trails.xy.get(b.id)!, k - 4 * TRAIL_SAMPLES_PER_YEAR, k, plan, pos.get(b.id) as readonly [number, number])}
              fill="none" stroke={STAR_LINE_COLORS[b.id] ?? "#e2e8f0"} strokeOpacity={0.75} strokeWidth={1.5} />
          ))}
          {drawn.map((b) => {
            const p = pos.get(b.id)!;
            const star = b.kind === "star";
            const r = star ? ({ "fiction:star/heng": 6, "fiction:star/banhuo": 5 } as Record<string, number>)[b.id] ?? 4 : 3;
            return (
              <g key={b.id}>
                <circle cx={plan.x(p[0])} cy={plan.y(p[1])} r={r} fill={star ? STAR_LINE_COLORS[b.id] : PLANET_COLOR}
                  stroke="#020617" strokeWidth={star ? 2 : 1.5} data-body={b.id} />
                <text x={plan.x(p[0]) + (star ? 9 : 6)} y={plan.y(p[1]) + (star ? -7 : 13)} fontSize={12} fill="#cbd5e1">{star ? STAR_NAMES[b.id] ?? b.name : b.name}</text>
              </g>
            );
          })}
          <g transform={`translate(${SYS_W - 18 - tenAu} ${SYS_H - 16})`}>
            <line x1={0} x2={tenAu} y1={0} y2={0} stroke="#94a3b8" strokeWidth={1.5} />
            <text x={tenAu / 2} y={-5} fontSize={11} fill="#94a3b8" textAnchor="middle">10 AU</text>
          </g>
        </svg>
        <div className="flex w-[230px] flex-none flex-col gap-1">
          <svg viewBox={`0 0 ${INSET} ${INSET}`} className="w-full" data-testid="inset-svg" role="img" aria-label="以衡为中心的旱海位置">
            <rect width={INSET} height={INSET} fill="#020617" stroke="#334155" />
            <path d={polyline(trails.planetRel, k - TRAIL_SAMPLES_PER_YEAR, k, inset, rel)} fill="none" stroke={PLANET_COLOR} strokeOpacity={0.6} strokeWidth={1.25} />
            <circle cx={inset.x(0)} cy={inset.y(0)} r={6} fill={STAR_LINE_COLORS[trails.hostId]} />
            <circle cx={inset.x(rel[0])} cy={inset.y(rel[1])} r={4} fill={PLANET_COLOR} stroke="#020617" strokeWidth={1.5} data-body-inset={trails.planetId} />
            <g transform={`translate(${INSET / 2 + toC[0]! * edge} ${INSET / 2 - toC[1]! * edge}) rotate(${(-Math.atan2(toC[1]!, toC[0]!) * 180) / Math.PI})`}>
              <path d="M0 0 L-9 -5 L-9 5 Z" fill={STAR_LINE_COLORS[companion.id]} />
            </g>
            <text x={8} y={16} fontSize={11} fill="#94a3b8">以{STAR_NAMES[trails.hostId]}为中心 · 近一年</text>
            <text x={8} y={INSET - 8} fontSize={11} fill="#94a3b8">▶ {STAR_NAMES[companion.id]}方向 {cDist.toFixed(2)} AU</text>
            <g transform={`translate(${INSET - 10 - halfAu} ${INSET - 24})`}>
              <line x1={0} x2={halfAu} y1={0} y2={0} stroke="#94a3b8" strokeWidth={1.5} />
              <text x={halfAu / 2} y={-4} fontSize={10} fill="#94a3b8" textAnchor="middle">0.5 AU</text>
            </g>
          </svg>
          <dl className="grid grid-cols-[auto_1fr] gap-x-2 text-[12px] text-slate-300" data-testid="system-readout">
            <dt className="text-slate-500">旱海–{STAR_NAMES[trails.hostId]}</dt><dd className="tabular-nums">{Math.hypot(...(planet.map((v, i) => v - host[i]!) as [number, number, number])).toFixed(4)} AU</dd>
            {lights.map((l) => (
              <Fragment key={l.starId}><dt className="text-slate-500">{STAR_NAMES[l.starId]}照度</dt><dd className="tabular-nums">{fmtSci(l.irradianceWm2, "W/m²")}</dd></Fragment>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
});

// ---------------------------------------------------------------- interstellar map

const MAP_W = 600, MAP_H = 260;

const InterstellarPanel = memo(function InterstellarPanel({ loaded, readout }: { loaded: Loaded; readout: Readout }) {
  const { timeline, signalColor } = loaded;
  const plan = useMemo(() => planProjector(INTERSTELLAR_BOUNDS, MAP_W, MAP_H, 14), []);
  const { frame } = readout;
  const states = new Map(frame.snapshot.states.map((s) => [s.id, s] as const));
  const ly = plan.scale;
  return (
    <section className="rounded border border-slate-700/70 bg-slate-950/80 p-2" data-testid="interstellar-panel">
      <h2 className="mb-1 text-[13px] font-semibold text-slate-200">星际 · 静止虚构系俯视（光年）</h2>
      <svg viewBox={`0 0 ${MAP_W} ${MAP_H}`} className="w-full" data-testid="interstellar-svg" role="img" aria-label="站点、信号波前与探测器">
        <defs><clipPath id="map-clip"><rect width={MAP_W} height={MAP_H} /></clipPath></defs>
        <rect width={MAP_W} height={MAP_H} fill="#020617" />
        <g clipPath="url(#map-clip)">
          {Array.from({ length: 14 }, (_, i) => i - 1).map((x) => <line key={"gx" + x} x1={plan.x(x)} x2={plan.x(x)} y1={0} y2={MAP_H} stroke={GRID} />)}
          {Array.from({ length: 6 }, (_, i) => i - 1).map((y) => <line key={"gy" + y} y1={plan.y(y)} y2={plan.y(y)} x1={0} x2={MAP_W} stroke={GRID} />)}
          {frame.wavefronts.map((w, i) => w.planeRingRadiusLy === null ? null : (
            <g key={w.signalId}>
              <circle cx={plan.x(w.centerLy[0])} cy={plan.y(w.centerLy[1])} r={w.planeRingRadiusLy * ly} fill={signalColor.get(w.signalId)}
                fillOpacity={0.04} stroke={signalColor.get(w.signalId)} strokeOpacity={0.8} strokeWidth={1.25} data-wavefront={w.signalId} />
              {/* rings emitted from the same site in the same round coincide; stack their labels */}
              <text x={plan.x(w.centerLy[0]) + (plan.x(w.centerLy[0]) > MAP_W - 120 ? -4 : 4)}
                y={plan.y(w.centerLy[1]) - w.planeRingRadiusLy * ly + 13 + 13 * frame.wavefronts.slice(0, i).filter((o) => o.planeRingRadiusLy !== null
                  && o.centerLy[0] === w.centerLy[0] && o.centerLy[1] === w.centerLy[1] && Math.abs(o.planeRingRadiusLy - w.planeRingRadiusLy!) * ly < 6).length}
                textAnchor={plan.x(w.centerLy[0]) > MAP_W - 120 ? "end" : "start"} fontSize={11} fill={signalColor.get(w.signalId)}>{signalKey(w.signalId)}</text>
            </g>
          ))}
          {timeline.probeFlights.map((f) => {
            const s = frame.probes.find((p) => p.probeId === f.probeId);
            const o = f.origin.positionLy, d = f.destination.positionLy;
            return (
              <g key={f.probeId}>
                <line x1={plan.x(o[0])} y1={plan.y(o[1])} x2={plan.x(d[0])} y2={plan.y(d[1])} stroke={probeColor(f.probeId)} strokeOpacity={0.45} strokeDasharray="4 4" />
                {s && <line x1={plan.x(o[0])} y1={plan.y(o[1])} x2={plan.x(s.positionLy[0])} y2={plan.y(s.positionLy[1])} stroke={probeColor(f.probeId)} strokeWidth={2} />}
              </g>
            );
          })}
          {timeline.sites.map((site) => {
            const st = states.get(site.id);
            const color = st ? (st.action === "broadcast" ? SITE_STATE_COLORS.broadcast : SITE_STATE_COLORS[st.mode]) : "#e2e8f0";
            const below = site.positionLy[1] < 1;
            return (
              <g key={site.id}>
                <circle cx={plan.x(site.positionLy[0])} cy={plan.y(site.positionLy[1])} r={7} fill={color} stroke="#020617" strokeWidth={2} data-site={site.id} />
                <text x={plan.x(site.positionLy[0])} y={plan.y(site.positionLy[1]) + (below ? 22 : -12)} fontSize={12} fill="#e2e8f0" textAnchor="middle">{siteLabel(site.id)}</text>
              </g>
            );
          })}
          {frame.probes.map((s) => (
            <g key={s.probeId}>
              <circle cx={plan.x(s.positionLy[0])} cy={plan.y(s.positionLy[1])} r={5} fill={probeColor(s.probeId)} stroke="#020617" strokeWidth={1.5} data-probe={s.probeId} />
              {s.phase !== "arrived" && (
                <text x={plan.x(s.positionLy[0]) + (plan.x(s.positionLy[0]) > MAP_W - 120 ? -9 : 8)} y={plan.y(s.positionLy[1]) + (s.probeId.endsWith("pulse") ? -8 : 4)}
                  textAnchor={plan.x(s.positionLy[0]) > MAP_W - 120 ? "end" : "start"} fontSize={11} fill={probeColor(s.probeId)}>
                  β {s.beta.toFixed(3)} · {PHASE_NAMES[s.phase]}
                </text>
              )}
            </g>
          ))}
        </g>
        <g transform={`translate(${MAP_W - 16 - ly} ${MAP_H - 12})`}>
          <line x1={0} x2={ly} y1={0} y2={0} stroke="#94a3b8" strokeWidth={1.5} />
          <text x={ly / 2} y={-5} fontSize={11} fill="#94a3b8" textAnchor="middle">1 光年</text>
        </g>
      </svg>
      <p className="mt-1 text-[11px] text-slate-500">波前是光球与 z = 0 平面的交圆，半径 = 当前时刻 − 发出时刻（光年/年）。状态色：白 活跃 · 黄 本回合广播 · 灰 静默。</p>
    </section>
  );
});

// ---------------------------------------------------------------- civilizations

const CivilizationPanel = memo(function CivilizationPanel({ loaded, readout }: { loaded: Loaded; readout: Readout }) {
  const { frame, delivered } = readout;
  const { snapshot, decisions } = frame;
  return (
    <section className="rounded border border-slate-700/70 bg-slate-950/80 p-2" data-testid="civilization-panel">
      <h2 className="mb-1 flex items-baseline gap-2 text-[13px] font-semibold text-slate-200">
        文明 · 第 {snapshot.tick} 回合
        <span className="text-[11px] font-normal text-slate-500">回合始于{fmtYear(snapshot.timeJulianYears)} · 状态哈希 {snapshot.stateHashAfter}</span>
      </h2>
      <div className="grid gap-2 md:grid-cols-3">
        {loaded.timeline.sites.map((site) => {
          const st = snapshot.states.find((s) => s.id === site.id);
          const ruling = decisions.find((d) => d.civilizationId === site.id);
          const got = delivered[site.id] ?? [];
          if (!st) return null;
          return (
            <article key={site.id} className="rounded border border-slate-800 bg-slate-900/60 p-2 text-[12px] text-slate-300" data-civ={site.id}>
              <header className="mb-1 flex items-center gap-2">
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: st.action === "broadcast" ? SITE_STATE_COLORS.broadcast : SITE_STATE_COLORS[st.mode] }} />
                <span className="font-semibold text-slate-100">{siteLabel(site.id)}</span>
                <span className="text-slate-500">{MODE_NAMES[st.mode]}{st.action ? ` · ${ACTION_NAMES[st.action]}` : ""}</span>
              </header>
              <dl className="grid grid-cols-[auto_1fr] gap-x-2 tabular-nums">
                <dt className="text-slate-500">能量</dt><dd data-field="energy">{fmtResource(st.energy)}</dd>
                <dt className="text-slate-500">水</dt><dd data-field="water">{fmtResource(st.water)}</dd>
                <dt className="text-slate-500">已收信号</dt><dd data-field="delivered">{got.length ? got.map(signalKey).join("、") : "—"}</dd>
                {st.climate && <><dt className="text-slate-500">纬带温度</dt><dd>{st.climate.temperatureK.toFixed(2)} K（第 {st.latitudeBandIndex} 带）</dd></>}
              </dl>
              {ruling && (
                <div className="mt-1 border-t border-slate-800 pt-1">
                  <div className="flex items-start gap-1" data-field="ruling">
                    <span style={{ color: ruling.outcome === "accepted" ? ACCEPT : REJECT }}>{ruling.outcome === "accepted" ? "✓" : "✗"}</span>
                    <span>{rulingText(ruling)}</span>
                  </div>
                  {ruling.launchedProbe && <div className="text-slate-400">发射 {probeLabel(ruling.launchedProbe.probeId)} → {siteLabel(ruling.launchedProbe.destination.id)}</div>}
                  {ruling.proposalJson && (
                    <details className="mt-0.5 text-[11px] text-slate-500">
                      <summary className="cursor-pointer">提议原文</summary>
                      <code className="block break-all">{ruling.proposalJson}</code>
                    </details>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
});

// ---------------------------------------------------------------- probes

function ProbeCard({ flight, sample }: { flight: FictionProbeFlight; sample: FictionTimelineFrame["probes"][number] | undefined }) {
  const color = probeColor(flight.probeId);
  return (
    <article className="rounded border border-slate-800 bg-slate-900/60 p-2 text-[12px] text-slate-300" data-probe-card={flight.probeId}>
      <header className="mb-1 flex items-center gap-2">
        <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: color }} />
        <span className="font-semibold text-slate-100">{probeLabel(flight.probeId)}</span>
        <span className="text-slate-500">{PROPULSION_NAMES[flight.propulsion]} · {siteLabel(flight.origin.id)} → {siteLabel(flight.destination.id)} · {flight.distanceLy} 光年</span>
      </header>
      <dl className="grid grid-cols-[auto_1fr_auto_1fr] gap-x-2 tabular-nums">
        {sample ? (
          <>
            <dt className="text-slate-500">阶段</dt><dd data-field="phase">{PHASE_NAMES[sample.phase]}</dd>
            <dt className="text-slate-500">β</dt><dd data-field="beta">{fmtBeta(sample.beta)}</dd>
            <dt className="text-slate-500">坐标时</dt><dd data-field="coordinate">{fmtSpan(sample.coordinateTimeS)}</dd>
            <dt className="text-slate-500">固有时</dt><dd data-field="proper">{fmtSpan(sample.properTimeS)}</dd>
            <dt className="text-slate-500">已行</dt><dd data-field="distance">{probeDistanceLy(flight, sample.positionLy).toFixed(4)} 光年</dd>
            <dt className="text-slate-500">质量</dt><dd data-field="mass">{fmtSci(sample.massKg, "kg")}</dd>
          </>
        ) : (
          <><dt className="text-slate-500">状态</dt><dd className="col-span-3">将于{fmtYear(flight.launchAtJulianYears)}发射</dd></>
        )}
      </dl>
      <dl className="mt-1 grid grid-cols-[auto_1fr_auto_1fr] gap-x-2 border-t border-slate-800 pt-1 tabular-nums text-slate-400">
        <dt className="text-slate-500">发射</dt><dd>{fmtYear(flight.launchAtJulianYears)}</dd>
        <dt className="text-slate-500">抵达</dt><dd>{fmtYear(flight.arrivalAtJulianYears)}</dd>
        <dt className="text-slate-500">全程坐标时</dt><dd>{fmtSpan(flight.coordinateDurationS)}</dd>
        <dt className="text-slate-500">全程固有时</dt><dd>{fmtSpan(flight.properDurationS)}</dd>
        <dt className="text-slate-500">峰值 β</dt><dd>{fmtBeta(flight.peakBeta)}</dd>
        <dt className="text-slate-500">c·Δ快度</dt><dd>{fmtSci(flight.deltaVRapidityMPerSec, "m/s")}</dd>
        {flight.propulsion === "nuclear-pulse" ? (
          <>
            <dt className="text-slate-500">初/末质量</dt><dd>{fmtSci(flight.loadedMassKg, "kg")} → {fmtSci(flight.arrivalMassKg, "kg")}</dd>
            <dt className="text-slate-500">有效排气</dt><dd>{(flight.effectiveExhaustVelocityMPerSec / 299792458).toFixed(4)} c</dd>
          </>
        ) : (
          <>
            <dt className="text-slate-500">发射光束</dt><dd>{fmtSci(flight.launchBeamEnergyJ, "J")}</dd>
            <dt className="text-slate-500">制动光束</dt><dd>{fmtSci(flight.brakeBeamEnergyJ, "J")}</dd>
            <dt className="text-slate-500">发射峰值功率</dt><dd>{fmtSci(flight.launchBeamPeakPowerW, "W")}</dd>
            <dt className="text-slate-500">制动光束发出</dt><dd>{fmtYear(flight.firstBrakeEmissionJulianYears)}（事先约定）</dd>
          </>
        )}
      </dl>
    </article>
  );
}

const ProbePanel = memo(function ProbePanel({ loaded, frame }: { loaded: Loaded; frame: FictionTimelineFrame }) {
  const flights = loaded.timeline.probeFlights;
  return (
    <section className="rounded border border-slate-700/70 bg-slate-950/80 p-2" data-testid="probe-panel">
      <h2 className="mb-1 text-[13px] font-semibold text-slate-200">探测器 · 双钟（S6 1g 世界线，中点翻转）</h2>
      {flights.length ? (
        <div className="grid gap-2 md:grid-cols-2">
          {flights.map((f) => <ProbeCard key={f.probeId} flight={f} sample={frame.probes.find((p) => p.probeId === f.probeId)} />)}
        </div>
      ) : (
        <p className="text-[12px] text-slate-500">这个数据集没有探测器航次。探测器只出现在“X6 探测器航次”数据集里。</p>
      )}
    </section>
  );
});

// ---------------------------------------------------------------- time track

const TRACK_W = 1200, LABEL_W = 112, RIGHT = 16;
const WORLD_H = 120, LANE_H = 18;

type Worldline = { probeId: string; d: string; light: string; ticks: { x: number; y: number; k: number }[] };

function useTrackGeometry(loaded: Loaded) {
  return useMemo(() => {
    const { timeline } = loaded;
    const { startJulianYears: t0, endJulianYears: t1 } = timeline.window;
    const x = (t: number) => LABEL_W + ((t - t0) / (t1 - t0)) * (TRACK_W - LABEL_W - RIGHT);
    const maxD = Math.max(1, ...timeline.probeFlights.map((f) => f.distanceLy));
    const top = 8, bottom = WORLD_H - 18;
    const y = (d: number) => bottom - (d / maxD) * (bottom - top);
    const worldlines: Worldline[] = timeline.probeFlights.map((f) => {
      const n = 256, pts: string[] = [];
      for (let i = 0; i <= n; i++) {
        const t = f.launchAtJulianYears + (i / n) * (f.arrivalAtJulianYears - f.launchAtJulianYears);
        const s = sampleFictionProbeFlight(f, t)!;
        pts.push(`${i ? "L" : "M"}${x(t).toFixed(2)} ${y(probeDistanceLy(f, s.positionLy)).toFixed(2)}`);
      }
      pts.push(`L${x(t1).toFixed(2)} ${y(f.distanceLy).toFixed(2)}`);
      const lightEnd = Math.min(t1, f.launchAtJulianYears + f.distanceLy);
      const light = `M${x(f.launchAtJulianYears)} ${y(0)}L${x(lightEnd)} ${y(lightEnd - f.launchAtJulianYears)}`;
      const ticks: Worldline["ticks"] = [];
      for (let k = 1; k * SECONDS_PER_JULIAN_YEAR < f.properDurationS; k++) {
        const t = coordinateYearAtProperTime(f, k * SECONDS_PER_JULIAN_YEAR, (tt) => sampleFictionProbeFlight(f, tt));
        const s = sampleFictionProbeFlight(f, t)!;
        ticks.push({ x: x(t), y: y(probeDistanceLy(f, s.positionLy)), k });
      }
      return { probeId: f.probeId, d: pts.join(""), light, ticks };
    });
    const sites = timeline.sites.map((s) => s.id);
    const lanes = ["信号发出", "信号送达", ...sites.map((id) => siteLabel(id) + " 裁决"), ...(timeline.probeFlights.length ? ["探测器航次"] : [])];
    const worldH = timeline.probeFlights.length ? WORLD_H : 0;
    const height = worldH + lanes.length * LANE_H + 26;
    return { x, y, t0, t1, maxD, worldlines, lanes, worldH, height, sites, rulings: rulingsBySite(timeline.events, sites) };
  }, [loaded]);
}

const TrackStatic = memo(function TrackStatic({ loaded, geo }: { loaded: Loaded; geo: ReturnType<typeof useTrackGeometry> }) {
  const { timeline, signalColor } = loaded;
  const { x, y, worldH, lanes, worldlines, maxD, t0, t1, rulings, sites } = geo;
  const laneY = (i: number) => worldH + i * LANE_H + LANE_H / 2;
  const emissions = timeline.events.filter((e) => e.kind === "signal-emitted");
  const deliveries = timeline.events.filter((e) => e.kind === "signal-delivered");
  return (
    <g>
      {Array.from({ length: Math.floor((t1 - t0) / 2) + 1 }, (_, i) => t0 + 2 * i).map((t) => (
        <g key={t}>
          <line x1={x(t)} x2={x(t)} y1={0} y2={geo.height - 20} stroke={GRID} />
          <text x={x(t)} y={geo.height - 6} fontSize={11} fill="#94a3b8" textAnchor="middle">{t}</text>
        </g>
      ))}
      <text x={8} y={geo.height - 6} fontSize={11} fill="#64748b">纪元后（年）</text>
      {worldH > 0 && (
        <g>
          <text x={8} y={16} fontSize={11} fill="#94a3b8">离出发站</text>
          <text x={8} y={30} fontSize={11} fill="#94a3b8">（光年）</text>
          {[0, maxD / 2, maxD].map((d) => <text key={d} x={LABEL_W - 6} y={y(d) + 4} fontSize={10} fill="#64748b" textAnchor="end">{+d.toFixed(2)}</text>)}
          <line x1={LABEL_W} x2={TRACK_W - RIGHT} y1={y(0)} y2={y(0)} stroke={GRID} />
          {worldlines.map((w) => (
            <g key={w.probeId}>
              <path d={w.light} stroke="#e2e8f0" strokeOpacity={0.35} strokeDasharray="3 3" fill="none" />
              <path d={w.d} stroke={probeColor(w.probeId)} strokeWidth={2} fill="none" data-worldline={w.probeId} />
              {w.ticks.map((tk) => <circle key={tk.k} cx={tk.x} cy={tk.y} r={2.5} fill="#020617" stroke={probeColor(w.probeId)} strokeWidth={1.25}><title>固有时 {tk.k} 年</title></circle>)}
            </g>
          ))}
          <text x={LABEL_W + 8} y={16} fontSize={10} fill="#64748b">虚线：发射时刻发出的光 · 空心圆：每过 1 年固有时</text>
        </g>
      )}
      {lanes.map((name, i) => (
        <g key={name}>
          <line x1={LABEL_W} x2={TRACK_W - RIGHT} y1={laneY(i)} y2={laneY(i)} stroke={GRID} />
          <text x={8} y={laneY(i) + 4} fontSize={11} fill="#94a3b8">{name}</text>
        </g>
      ))}
      {emissions.map((e) => e.kind === "signal-emitted" && (
        <circle key={e.id} cx={x(e.elapsedJulianYears)} cy={laneY(0)} r={4.5} fill={signalColor.get(e.source.id)}><title>{eventLabel(e)} · {fmtYear(e.elapsedJulianYears)}</title></circle>
      ))}
      {deliveries.map((e) => e.kind === "signal-delivered" && (
        <path key={e.id} d={`M${x(e.elapsedJulianYears)} ${laneY(1) - 5}l4.5 9h-9z`} fill={signalColor.get(e.source.signalId)}><title>{eventLabel(e)} · {fmtYear(e.elapsedJulianYears)}</title></path>
      ))}
      {sites.map((id, si) => (rulings.get(id) ?? []).map((r) => {
        const cx = x(r.timeJulianYears), cy = laneY(2 + si);
        return r.outcome === "accepted"
          ? <circle key={r.tick} cx={cx} cy={cy} r={3.5} fill={ACCEPT} fillOpacity={r.proposalJson ? 1 : 0.35}><title>{fmtYear(r.timeJulianYears)} · {rulingText(r)}</title></circle>
          : <path key={r.tick} d={`M${cx - 4} ${cy - 4}l8 8m0 -8l-8 8`} stroke={REJECT} strokeWidth={2}><title>{fmtYear(r.timeJulianYears)} · {rulingText(r)}</title></path>;
      }))}
      {timeline.probeFlights.map((f, i) => {
        const cy = laneY(lanes.length - 1) + (i - (timeline.probeFlights.length - 1) / 2) * 6;
        return (
          <g key={f.probeId}>
            <line x1={x(f.launchAtJulianYears)} x2={x(f.arrivalAtJulianYears)} y1={cy} y2={cy} stroke={probeColor(f.probeId)} strokeWidth={4} strokeLinecap="round">
              <title>{probeLabel(f.probeId)} · {fmtYear(f.launchAtJulianYears)} → {fmtYear(f.arrivalAtJulianYears)}</title>
            </line>
          </g>
        );
      })}
    </g>
  );
});

function Track({ loaded, t, onSeek, frame }: { loaded: Loaded; t: number; onSeek: (t: number) => void; frame: FictionTimelineFrame }) {
  const geo = useTrackGeometry(loaded);
  const svg = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);
  const seekAt = useCallback((clientX: number) => {
    const r = svg.current!.getBoundingClientRect();
    const vx = ((clientX - r.left) / r.width) * TRACK_W;
    const u = (vx - LABEL_W) / (TRACK_W - LABEL_W - RIGHT);
    onSeek(Math.min(geo.t1, Math.max(geo.t0, geo.t0 + u * (geo.t1 - geo.t0))));
  }, [geo, onSeek]);
  const down = (e: ReactPointerEvent<SVGSVGElement>) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); seekAt(e.clientX); };
  const move = (e: ReactPointerEvent<SVGSVGElement>) => { if (dragging.current) seekAt(e.clientX); };
  const up = () => { dragging.current = false; };
  const cx = geo.x(t);
  return (
    <svg ref={svg} viewBox={`0 0 ${TRACK_W} ${geo.height}`} className="w-full cursor-ew-resize touch-none select-none" data-testid="track-svg"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} role="slider" aria-label="时间轴"
      aria-valuemin={geo.t0} aria-valuemax={geo.t1} aria-valuenow={t}>
      <rect width={TRACK_W} height={geo.height} fill="#020617" />
      <TrackStatic loaded={loaded} geo={geo} />
      {geo.worldH > 0 && frame.probes.map((s) => {
        const f = loaded.timeline.probeFlights.find((g) => g.probeId === s.probeId)!;
        return <circle key={s.probeId} cx={cx} cy={geo.y(probeDistanceLy(f, s.positionLy))} r={4.5} fill={probeColor(s.probeId)} stroke="#020617" strokeWidth={1.5} data-worldline-cursor={s.probeId} />;
      })}
      <line x1={cx} x2={cx} y1={0} y2={geo.height - 20} stroke="#f8fafc" strokeWidth={1.25} data-testid="track-cursor" />
    </svg>
  );
}

// ---------------------------------------------------------------- events

const EventList = memo(function EventList({ loaded, cursor, onSeek }: { loaded: Loaded; cursor: number; onSeek: (t: number) => void }) {
  const box = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(`[data-index="${Math.max(0, cursor - 1)}"]`);
    if (el && box.current) box.current.scrollTop = Math.max(0, el.offsetTop - box.current.clientHeight / 2);
  }, [cursor]);
  return (
    <section className="rounded border border-slate-700/70 bg-slate-950/80 p-2" data-testid="event-panel">
      <h2 className="mb-1 text-[13px] font-semibold text-slate-200">事件流 <span className="text-[11px] font-normal text-slate-500">截至此刻 {cursor} / {loaded.timeline.events.length} · 点击跳到该时刻</span></h2>
      <ol ref={box} className="relative max-h-[230px] overflow-y-auto text-[12px]" data-testid="event-list">
        {loaded.timeline.events.map((e, i) => (
          <li key={e.id} data-index={i}>
            <button type="button" onClick={() => onSeek(e.elapsedJulianYears)}
              className={`grid w-full grid-cols-[88px_72px_1fr] gap-2 rounded px-1 text-left hover:bg-slate-800 ${i === cursor - 1 ? "bg-slate-800/80 text-slate-50" : i < cursor ? "text-slate-300" : "text-slate-600"}`}>
              <span className="tabular-nums">{fmtYear(e.elapsedJulianYears)}</span>
              <span>{EVENT_KIND_NAMES[e.kind]}</span>
              <span className="truncate">{eventLabel(e)}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
});

// ---------------------------------------------------------------- page

export default function TimelineView() {
  const [dataset, setDataset] = useState<TimelineDatasetId>("probes");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [t, setT] = useState(DEFAULT_T);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const seq = useRef(0);
  const cache = useRef(new Map<TimelineDatasetId, Loaded>());
  const pendingT = useRef<number | null>(null);

  const load = useCallback(async (id: TimelineDatasetId) => {
    const my = ++seq.current;
    setDataset(id);
    const hit = cache.current.get(id);
    if (hit) { setLoaded(hit); return; }
    setLoaded(null);
    setError(null);
    try {
      const t0 = performance.now();
      const { timeline, drift } = await LOADERS[id]();
      const trails = sampleTrails(timeline);
      const emissionIds = timeline.events.flatMap((e) => e.kind === "signal-emitted" ? [e.source.id] : []);
      const signalColor = new Map(emissionIds.map((sid, i) => [sid, SIGNAL_COLORS[i % SIGNAL_COLORS.length]!]));
      const next: Loaded = { id, timeline, trails, signalColor, loadMs: performance.now() - t0, drift };
      cache.current.set(id, next);
      if (my === seq.current) setLoaded(next);
    } catch (e) {
      if (my === seq.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const d = q.get("dataset"), qt = Number(q.get("t"));
    if (q.has("t") && Number.isFinite(qt)) pendingT.current = qt;
    void load(isDatasetId(d) ? d : "probes");
  }, [load]);

  const window_ = loaded?.timeline.window;
  const clampT = useCallback((v: number) => window_ ? Math.min(window_.endJulianYears, Math.max(window_.startJulianYears, v)) : v, [window_]);
  useEffect(() => {
    if (loaded && pendingT.current !== null) { setT(clampT(pendingT.current)); pendingT.current = null; }
  }, [loaded, clampT]);

  const readout = useMemo(() => loaded ? timelineReadout(loaded.timeline, clampT(t)) : null, [loaded, t, clampT]);
  const seek = useCallback((v: number) => { setPlaying(false); setT(clampT(v)); }, [clampT]);

  useEffect(() => {
    if (!playing || !window_) return;
    let raf = 0, last = performance.now();
    const step = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setT((v) => {
        const n = v + dt * speed;
        if (n >= window_.endJulianYears) { setPlaying(false); return window_.endJulianYears; }
        return n;
      });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, window_]);

  const jump = useCallback((dir: 1 | -1) => {
    if (!loaded) return;
    const n = nextEventTime(loaded.timeline.events, t, dir);
    if (n !== null) seek(n);
  }, [loaded, t, seek]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowRight") { e.preventDefault(); jump(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); jump(-1); }
      else if (e.key === " ") { e.preventDefault(); setPlaying((p) => !p); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [jump]);

  // Dev hook for the check script; it reads the same readout object the panels draw.
  const latest = useRef({ loaded, readout, dataset, t });
  latest.current = { loaded, readout, dataset, t };
  useEffect(() => {
    const hook: DebugHook = {
      status: "loading", dataset: "probes", time: DEFAULT_T, loadMs: null, drift: null,
      async setDataset(id) { await load(id); for (let i = 0; i < 600 && latest.current.loaded?.id !== id; i++) await nextPaint(); await nextPaint(); },
      async setTime(v) { setPlaying(false); setT(v); for (let i = 0; i < 60 && latest.current.t !== v; i++) await nextPaint(); await nextPaint(); },
      async readout() {
        const r = latest.current.readout;
        if (!r) throw new Error("timeline not loaded");
        const text = readoutText(r);
        return { sha256: await sha256Hex(text), length: text.length };
      },
      text() {
        const r = latest.current.readout;
        if (!r) throw new Error("timeline not loaded");
        return readoutText(r);
      },
    };
    window.__fictionTimeline = hook;
    return () => { if (window.__fictionTimeline === hook) delete window.__fictionTimeline; };
  }, [load]);
  useEffect(() => {
    const hook = window.__fictionTimeline;
    if (!hook) return;
    hook.status = error ? "error" : loaded && loaded.id === dataset ? "ready" : "loading";
    hook.dataset = dataset;
    hook.time = t;
    hook.loadMs = loaded?.loadMs ?? null;
    hook.drift = loaded?.drift ?? null;
  }, [loaded, dataset, error, t]);

  const meta = DATASETS.find((d) => d.id === dataset)!;
  const status = error ? "error" : loaded ? "ready" : "loading";
  return (
    <div className="relative h-[100dvh] bg-black">
    <FictionBadge note={`统一时间线 · ${meta.note}`} />
    <main className="h-full overflow-y-auto px-3 pb-6 pt-3 text-slate-200" data-status={status} data-dataset={dataset} data-testid="timeline-main">
      <header className="mb-2 flex min-h-[52px] flex-wrap items-center gap-x-4 gap-y-1 pr-64">
        <h1 className="text-[17px] font-semibold text-slate-50">旱海纪元统一时间线</h1>
        <label className="flex items-center gap-1 text-[13px] text-slate-400">
          数据集
          <select className="rounded border border-slate-600 bg-slate-900 px-1 py-0.5 text-slate-100" value={dataset}
            onChange={(e) => void load(e.target.value as TimelineDatasetId)} data-testid="dataset-select">
            {DATASETS.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </label>
        <nav className="flex gap-3 text-[12px] text-cyan-300/80">
          <Link href="/fiction/hourglass" prefetch={false} className="hover:underline">沙漏系 →</Link>
          <Link href="/fiction/signals" prefetch={false} className="hover:underline">光速信号 →</Link>
          <Link href="/fiction/agents" prefetch={false} className="hover:underline">决策回放 →</Link>
        </nav>
        {loaded && <span className="text-[11px] text-slate-500">种子 {loaded.timeline.seed} · 载入 {loaded.loadMs.toFixed(0)} ms · 窗口第 {loaded.timeline.window.startJulianYears}–{loaded.timeline.window.endJulianYears} 年</span>}
      </header>

      {error && <p className="rounded border border-red-500/50 bg-red-950/40 p-2 text-[13px] text-red-200">载入失败：{error}</p>}
      {!loaded && !error && <p className="p-8 text-center text-[13px] text-slate-400">载入时间线…</p>}

      {loaded && readout && (
        <div className="flex flex-col gap-2">
          {loaded.drift && (
            <p className="rounded border border-amber-500/40 bg-amber-950/30 px-2 py-1 text-[12px] text-amber-100" data-testid="engine-drift">
              本机重放与录制日志的离散结果完全相同；{loaded.drift.length} 个数值在末位不同（最多 {Math.max(0, ...loaded.drift.map((d) => d.ulp))} ulp）：
              {loaded.drift.map((d) => `${d.path.split(".").slice(-1)[0]} ${d.recorded} → ${d.recomputed}`).join("；")}。
              原因是录制所用 Node 的 Math.exp 与本浏览器在末位不同；页面显示本机的重算值。
            </p>
          )}
          <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded border border-slate-700/70 bg-slate-950/95 px-2 py-1.5 text-[13px]" data-testid="controls">
            <button type="button" className="rounded border border-slate-600 px-2 hover:bg-slate-800" onClick={() => jump(-1)} title="上一个事件（←）">⏮</button>
            <button type="button" className="w-9 rounded border border-slate-600 px-2 hover:bg-slate-800" onClick={() => {
              if (!playing && t >= loaded.timeline.window.endJulianYears) setT(loaded.timeline.window.startJulianYears);
              setPlaying((p) => !p);
            }} title="播放 / 暂停（空格）" data-testid="play">{playing ? "⏸" : "▶"}</button>
            <button type="button" className="rounded border border-slate-600 px-2 hover:bg-slate-800" onClick={() => jump(1)} title="下一个事件（→）">⏭</button>
            <select className="rounded border border-slate-600 bg-slate-900 px-1" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="播放速度">
              {[0.25, 0.5, 1, 2, 4].map((s) => <option key={s} value={s}>{s} 年/秒</option>)}
            </select>
            <input type="range" className="min-w-[160px] flex-1 accent-sky-400" min={loaded.timeline.window.startJulianYears} max={loaded.timeline.window.endJulianYears}
              step={0.001} value={clampT(t)} onChange={(e) => seek(Number(e.target.value))} aria-label="时刻" data-testid="time-slider" />
            <span className="w-[112px] text-right font-semibold tabular-nums text-slate-50" data-testid="time-label">{fmtYear(readout.frame.elapsedJulianYears)}</span>
          </div>
          <div className="grid gap-2 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
            <SystemPanel loaded={loaded} frame={readout.frame} />
            <InterstellarPanel loaded={loaded} readout={readout} />
          </div>
          <section className="rounded border border-slate-700/70 bg-slate-950/80 p-2" data-testid="track-panel">
            <h2 className="mb-1 text-[13px] font-semibold text-slate-200">时间轴 <span className="text-[11px] font-normal text-slate-500">在轴上按住拖动 · ←/→ 跳到上一个/下一个事件 · 空格播放</span></h2>
            <Track loaded={loaded} t={readout.frame.elapsedJulianYears} onSeek={seek} frame={readout.frame} />
          </section>
          <ProbePanel loaded={loaded} frame={readout.frame} />
          <div className="grid gap-2 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
            <CivilizationPanel loaded={loaded} readout={readout} />
            <EventList loaded={loaded} cursor={readout.frame.eventCursor} onSeek={seek} />
          </div>
          <p className="text-[11px] leading-relaxed text-slate-500">
            所有面板读的是同一个时刻的 frameAt：沙漏系轨道在档案节点之间做 Hermite 插值；文明状态取该时刻之前最近一个已执行回合；波前半径随光速连续增长；
            探测器取 S6 平直时空 1g 世界线（中点翻转、静止抵达），不含引力、目标运动与转向时间。三处的单位不同：沙漏系用 AU，星际图用光年。
          </p>
        </div>
      )}
    </main>
    </div>
  );
}
