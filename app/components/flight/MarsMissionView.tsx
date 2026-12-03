"use client";
/**
 * Roadmap F10-v2: /flight/mars — three panels.
 *
 * 1. "2028 任务": Codex's hypothetical five-leg Earth → Mars design (earth-mars-2028.json) played back
 *    through flightPlayback.ts. Heliocentric view: the camera of /flight/windows (420 px, ±1.75 AU,
 *    ecliptic north up) so the two pages compare frame for frame. Near-Mars view: the insertion-orbit
 *    plane (x towards periapsis), ±20,000 km. State moves between centres in marsMission.ts. The clock
 *    runs in TDB seconds; the event list and the tick strip are the playback events, clicking one seeks.
 * 2. "B 平面": the 2028 design's B-plane point, printed with every digit of Codex's report, beside the
 *    Mars surface's capture circle for the same v∞; and Perseverance's TCM-3 Monte Carlo (Codex, 256
 *    fixed-seed trials, mars2020-navigation-report.json) as a scatter with its sample-covariance 1σ and
 *    95 % ellipses.
 * 3. "毅力号与天问一号": Codex's F8 cruise models against the archived Horizons tracks, as positions on
 *    the heliocentric camera and as the position-difference curve (data/f10-mars.json; the markers and
 *    the curve are the same numbers, see scripts/flight/f10-mars-assets.mts).
 *
 * 4. 美 12-a: under the near-Mars view, a 3D close-up from the craft (MarsArrivalCloseUp.tsx).
 *    美 12-b: Phobos and Deimos on the near-Mars view (marsMoons.ts, fitted mean elements, an
 *    approximation): one orbit centred on the current time, projected on the insertion plane, and the
 *    current position, in neutral ink so the categorical slots stay Earth, craft and Mars.
 *
 * Dev hook: window.__marsViewDebug (clock, tab, view, events, and screen projection of each marker).
 */
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { DE440_GM } from "../../lib/astro/de440Constants";
import { loadEarthMarsPlayback } from "../../lib/flight/flightPlayback";
import missionReport from "../../../docs/handoff/f8-earth-mars-2028-report.json";
import {
  CHI2_2DOF_95, clampTime, craftState, dispersionEllipse, ellipsePoints, formatMissionElapsed, helioXY, impactParameterKm,
  MARS_LEG_LABEL, marsCentredKm, marsTimeline, missionPaths, nearestIndex, orbitPlaneBasis, tdbCalendar, toPlane,
  type EarthMarsPlayback, type MarsCruiseId, type MarsData, type MarsTick, type PlaneBasis, type Vec3,
} from "./marsMission";
import MarsArrivalCloseUp from "./MarsArrivalCloseUp";
import { MARS_MOONS, moonPositionKm } from "./marsMoons";

const SURFACE = "#1a1a19";
const TEXT = { primary: "#f0efec", secondary: "#c3c2b7", muted: "#8f8e86" };
/** categorical slots 1–3 of the reference palette, dark steps, as on /flight/windows: Earth, craft, Mars */
const SERIES = { earth: "#3987e5", craft: "#d95926", mars: "#199e70" };
/** the archived (measured) tracks: primary ink, so the model keeps the craft hue */
const REFERENCE_INK = TEXT.primary;
const SUN = "#e8c46a";
const MU_MARS = DE440_GM[4]! / 1e9;

const TABS = [
  { id: "mission", label: "2028 任务" },
  { id: "bplane", label: "B 平面与修正散布" },
  { id: "cruise", label: "毅力号与天问一号" },
] as const;
type TabId = (typeof TABS)[number]["id"];
type ViewId = "helio" | "mars";
type WindowId = "all" | "departure" | "arrival";

const SCENE = 420, SPAN_AU = 1.75, MARS_SPAN_KM = 20_000;
const helioPx = ([x, y]: readonly [number, number]): [number, number] => [SCENE / 2 + (x / SPAN_AU) * (SCENE / 2), SCENE / 2 - (y / SPAN_AU) * (SCENE / 2)];
const marsPx = ([x, y]: readonly [number, number]): [number, number] => [SCENE / 2 + (x / MARS_SPAN_KM) * (SCENE / 2), SCENE / 2 - (y / MARS_SPAN_KM) * (SCENE / 2)];
const pathD = (pts: readonly (readonly [number, number])[]) => pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`).join("");
const DAY = 86400;

type Report = typeof missionReport;
type NavReport = {
  benchmark: {
    monteCarlo: {
      seed: number; trials: number; maneuver: string; entryHits: number;
      assumptions: { positionSigmaKm: number; velocitySigmaKmPerSec: number; thrustMagnitudeFractionSigma: number; thrustPointingSigmaDegPerAxis: number };
      distributions: Record<string, { p05: number; p50: number; p95: number }>;
      outcomes: { trial: number; deltaBdotTKm: number; deltaBdotRKm: number; entryTimeErrorS: number }[];
    };
  };
};

declare global {
  interface Window {
    __marsViewDebug?: {
      pause(): void; play(): void; setTime(s: number): void; seconds(): number; tab(): TabId; setTab(t: TabId): void;
      view(): ViewId; setView(v: ViewId): void; eventsAt(s: number): string[]; project(id: "craft" | "earth" | "mars" | "phobos" | "deimos"): [number, number] | null;
    };
  }
}

function Toggle<T extends string>({ value, options, onChange, label }: { value: T; options: readonly { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-grid grid-flow-col gap-1">
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)} data-mars-toggle={o.id}
          className={`min-h-8 rounded border px-2 text-[12px] ${value === o.id ? "border-cyan-300/70 bg-cyan-300/15 text-cyan-100" : "border-white/15 text-slate-300 hover:border-white/30"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---------------- 1. the 2028 mission ---------------- */

type Paths = ReturnType<typeof missionPaths>;
function splitAt(leg: Paths["helio"][number], timeS: number) {
  let i = 0;
  while (i < leg.times.length && leg.times[i]! <= timeS) i++;
  return i; // vertices [0, i) are flown
}

function MissionScene({ pb, data, paths, nearPaths, basis, timeS, view, showPaths, svgRef }: {
  pb: EarthMarsPlayback; data: MarsData; paths: Paths["helio"]; nearPaths: Paths["nearMars"]; basis: PlaneBasis;
  timeS: number; view: ViewId; showPaths: boolean; svgRef: React.RefObject<SVGSVGElement | null>;
}) {
  const s = craftState(pb, data, timeS);
  const helio = view === "helio";
  const legs = helio ? paths : nearPaths;
  const px = helio ? helioPx : marsPx;
  const craftXY = helio ? helioPx(helioXY(s.helioPosKm)) : marsPx(toPlane(marsCentredKm(s), basis));
  const target = pb.archive as unknown as { target: { marsRadiusKm: number } };
  const marsR = (target.target.marsRadiusKm / MARS_SPAN_KM) * (SCENE / 2);
  const outside = !helio && Math.hypot(craftXY[0] - SCENE / 2, craftXY[1] - SCENE / 2) > SCENE * 0.7;
  const periapsis = marsPx([pb.archive.insertionElements.periapsisRadiusKm, 0]);
  // hollow markers as on /flight/windows: Earth at departure ignition, Mars at the end of the playback
  const ends = { earth0: craftState(pb, data, pb.startS).earthPosKm, marsEnd: craftState(pb, data, pb.endS).marsPosKm };
  return (
    <svg ref={svgRef} width={SCENE} height={SCENE} viewBox={`0 0 ${SCENE} ${SCENE}`} className="max-lg:h-auto max-lg:max-w-full" role="img"
      aria-label={helio ? "2028 地火任务，日心黄道北极俯视" : "火星近旁，入轨轨道平面"} data-testid="mars-scene" data-view={view} style={{ background: SURFACE, borderRadius: 4 }}>
      <defs><clipPath id="mars-scene-clip"><rect width={SCENE} height={SCENE} /></clipPath></defs>
      <g clipPath="url(#mars-scene-clip)">
        {helio ? (
          <>
            <path d={pathD(data.mission2028.earthOrbit.map((p) => helioPx(helioXY(p))))} fill="none" stroke={SERIES.earth} strokeOpacity={0.45} strokeWidth={1} />
            <path d={pathD(data.mission2028.marsOrbit.map((p) => helioPx(helioXY(p))))} fill="none" stroke={SERIES.mars} strokeOpacity={0.45} strokeWidth={1} />
            <circle cx={SCENE / 2} cy={SCENE / 2} r={5} fill={SUN} />
            <text x={SCENE / 2 + 8} y={SCENE / 2 + 4} fill={TEXT.secondary} fontSize={11}>太阳</text>
          </>
        ) : (
          <>
            <circle cx={SCENE / 2} cy={SCENE / 2} r={marsR} fill={SERIES.mars} fillOpacity={0.35} stroke={SERIES.mars} strokeWidth={1} />
            <text x={SCENE / 2} y={SCENE / 2 + 4} fill={TEXT.secondary} fontSize={11} textAnchor="middle">火星</text>
            <line x1={periapsis[0]} y1={periapsis[1] - 5} x2={periapsis[0]} y2={periapsis[1] + 5} stroke={TEXT.secondary} strokeWidth={1} />
            <text x={periapsis[0] + 5} y={periapsis[1] - 7} fill={TEXT.muted} fontSize={10}>近火点</text>
            {MARS_MOONS.map((m) => {
              const period = (2 * Math.PI) / m.elements[1];
              const orbit = Array.from({ length: 97 }, (_, i) => marsPx(toPlane(moonPositionKm(m, timeS + (i / 96 - 0.5) * period), basis)));
              const [x, y] = marsPx(toPlane(moonPositionKm(m, timeS), basis));
              return (
                <g key={m.id} data-mars-moon={m.id}>
                  <path d={pathD(orbit)} fill="none" stroke={TEXT.muted} strokeOpacity={0.7} strokeWidth={1} strokeDasharray="2 3" />
                  <circle cx={x} cy={y} r={3.5} fill={SURFACE} stroke={TEXT.secondary} strokeWidth={1.5} />
                  <text x={x + 6} y={y - 6} fill={TEXT.secondary} fontSize={10}>{m.label}</text>
                </g>
              );
            })}
          </>
        )}
        {showPaths ? legs.map((leg) => {
          const k = splitAt(leg, timeS);
          const pts = leg.xy.map(px);
          const burn = leg.legId === "mars-capture";
          // the current position joins the flown and the unflown part only on the leg the craft is on
          const onLeg = s.legId === leg.legId && k > 0 && k < pts.length;
          const flown = onLeg ? [...pts.slice(0, k), craftXY] : k >= pts.length ? pts : [];
          const ahead = onLeg ? [craftXY, ...pts.slice(k)] : k === 0 ? pts : [];
          return (
            <g key={leg.legId} data-mars-leg={leg.legId}>
              {ahead.length > 1 ? <path d={pathD(ahead)} fill="none" stroke={SERIES.craft} strokeOpacity={0.35} strokeWidth={burn ? 4 : 2} strokeDasharray={burn ? undefined : "4 3"} /> : null}
              {flown.length > 1 ? <path d={pathD(flown)} fill="none" stroke={SERIES.craft} strokeWidth={burn ? 4 : 2} /> : null}
            </g>
          );
        }) : null}
        {helio ? (
          <>
            {[{ p: ends.earth0, color: SERIES.earth, text: `出发 ${tdbCalendar(pb.startS, false)}`, dy: 14 }, { p: ends.marsEnd, color: SERIES.mars, text: `到达 ${tdbCalendar(pb.endS, false)}`, dy: -8 }].map(({ p, color, text, dy }) => {
              const [x, y] = helioPx(helioXY(p));
              return <g key={text}><circle cx={x} cy={y} r={4} fill={SURFACE} stroke={color} strokeWidth={2} /><text x={x + 8} y={y + dy} fill={TEXT.primary} fontSize={11}>{text}</text></g>;
            })}
            <circle cx={helioPx(helioXY(s.earthPosKm))[0]} cy={helioPx(helioXY(s.earthPosKm))[1]} r={5} fill={SERIES.earth} stroke={SURFACE} strokeWidth={2} data-testid="mars-earth-now" />
            <circle cx={helioPx(helioXY(s.marsPosKm))[0]} cy={helioPx(helioXY(s.marsPosKm))[1]} r={5} fill={SERIES.mars} stroke={SURFACE} strokeWidth={2} data-testid="mars-mars-now" />
          </>
        ) : null}
        <circle cx={craftXY[0]} cy={craftXY[1]} r={5} fill={SERIES.craft} stroke={SURFACE} strokeWidth={2} data-testid="mars-craft-now" />
      </g>
      {outside ? <text x={8} y={SCENE - 10} fill={TEXT.muted} fontSize={11}>航天器在视野外：距火星 {Math.round(Math.hypot(...marsCentredKm(s))).toLocaleString("en-US")} km</text> : null}
      <text x={8} y={16} fill={TEXT.muted} fontSize={10}>{helio ? "日心 ICRF → 黄道北极俯视，±1.75 AU" : "火星系统质心为中心，入轨轨道平面（x 指向近火点），±20,000 km"}</text>
    </svg>
  );
}

const WINDOWS: { id: WindowId; label: string }[] = [
  { id: "all", label: "全程" }, { id: "departure", label: "出发段" }, { id: "arrival", label: "到达段" },
];
function windowSpan(pb: EarthMarsPlayback, w: WindowId): [number, number] {
  const seg = (id: string) => pb.segments.find((g) => g.id === id)!;
  if (w === "departure") return [pb.startS, seg("earth-departure").endS];
  if (w === "arrival") return [seg("mars-approach").startS, pb.endS];
  return [pb.startS, pb.endS];
}
const RATES = [
  { id: "60", label: "1 分/秒" }, { id: "600", label: "10 分/秒" }, { id: "3600", label: "1 时/秒" }, { id: "86400", label: "1 天/秒" }, { id: "864000", label: "10 天/秒" },
] as const;

function MissionPanel({ pb, data, report }: { pb: EarthMarsPlayback; data: MarsData; report: Report }) {
  const basis = useMemo(() => orbitPlaneBasis(pb.archive.insertionElements), [pb]);
  const paths = useMemo(() => missionPaths(pb, data, basis, 1).helio, [pb, data, basis]);
  const nearPaths = useMemo(() => {
    const near = missionPaths(pb, data, basis, 4).nearMars;
    // the near-Mars view keeps vertices within 10 view spans of Mars
    return near.map((leg) => {
      const keep = leg.xy.map((p) => Math.hypot(p[0], p[1]) < 10 * MARS_SPAN_KM);
      return { legId: leg.legId, times: leg.times.filter((_, i) => keep[i]), xy: leg.xy.filter((_, i) => keep[i]) };
    }).filter((leg) => leg.xy.length > 1);
  }, [pb, data, basis]);
  const ticks = useMemo(() => marsTimeline(pb), [pb]);
  const [timeS, setTimeS] = useState(() => {
    const q = new URLSearchParams(window.location.search).get("t");
    return q !== null && Number.isFinite(Number(q)) ? clampTime(pb, Number(q)) : pb.startS + 160 * DAY;
  });
  const [view, setView] = useState<ViewId>(() => (new URLSearchParams(window.location.search).get("view") === "mars" ? "mars" : "helio"));
  const [win, setWin] = useState<WindowId>("all");
  const [playing, setPlaying] = useState(false);
  const [showPaths, setShowPaths] = useState(true);
  const [rate, setRate] = useState<(typeof RATES)[number]["id"]>("86400");
  const svgRef = useRef<SVGSVGElement | null>(null);
  const clock = useRef({ timeS, playing, rate, view });
  clock.current = { timeS, playing, rate, view };
  const [w0, w1] = windowSpan(pb, win);

  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      setTimeS((t) => {
        const next = t + dt * Number(clock.current.rate);
        if (next >= w1) { setPlaying(false); return w1; }
        return next;
      });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, w1]);

  useEffect(() => {
    const prev = window.__marsViewDebug;
    window.__marsViewDebug = {
      ...(prev ?? ({} as NonNullable<Window["__marsViewDebug"]>)),
      pause: () => setPlaying(false), play: () => setPlaying(true),
      setTime: (s) => setTimeS(clampTime(pb, s)), seconds: () => clock.current.timeS,
      view: () => clock.current.view, setView: (v) => setView(v),
      eventsAt: (s) => pb.eventsAt(s).map((e) => (e.source as { kind: string }).kind),
      project: (id) => {
        const el = svgRef.current;
        if (!el) return null;
        const st = craftState(pb, data, clock.current.timeS);
        const helio = clock.current.view === "helio";
        let xy: [number, number];
        if (id === "craft") xy = helio ? helioPx(helioXY(st.helioPosKm)) : marsPx(toPlane(marsCentredKm(st), basis));
        else if (id === "phobos" || id === "deimos") { if (helio) return null; xy = marsPx(toPlane(moonPositionKm(MARS_MOONS.find((m) => m.id === id)!, clock.current.timeS), basis)); }
        else if (!helio) return null;
        else xy = helioPx(helioXY(id === "earth" ? st.earthPosKm : st.marsPosKm));
        const r = el.getBoundingClientRect();
        return [r.left + (xy[0] * r.width) / SCENE, r.top + (xy[1] * r.height) / SCENE];
      },
    };
  }, [pb, data, basis]);

  const s = craftState(pb, data, timeS);
  const radii = (pb.archive as unknown as { target: { earthRadiusKm: number; marsRadiusKm: number } }).target;
  const earthKm = Math.hypot(s.helioPosKm[0] - s.earthPosKm[0], s.helioPosKm[1] - s.earthPosKm[1], s.helioPosKm[2] - s.earthPosKm[2]);
  const marsKm = Math.hypot(...marsCentredKm(s));
  const relSpeed = Math.hypot(...s.relVelKmPerSec);
  const centreName = s.originBodyId === "sun" ? "太阳" : s.originBodyId === "earth" ? "地心" : "火星系统质心";
  const seek = (k: MarsTick) => {
    setPlaying(false);
    setTimeS(k.timeS);
    if (k.timeS < w0 || k.timeS > w1) setWin(k.legId === "earth-departure" ? "departure" : k.legId === "cruise" ? "all" : "arrival");
    setView(k.legId === "mars-capture" || k.legId === "mars-orbit" ? "mars" : "helio");
  };
  const current = [...ticks].reverse().find((k) => k.timeS <= timeS + 1e-6);
  const burns = report.burns, el = pb.archive.insertionElements;
  return (
    <section className="flex flex-wrap items-start gap-5 max-lg:block" data-testid="mars-mission-panel">
      <div>
        <div className="mb-1.5 flex items-center gap-2">
          <Toggle label="视图" value={view} onChange={setView} options={[{ id: "helio", label: "日心" }, { id: "mars", label: "近火" }]} />
          <label className="flex items-center gap-1 text-[11px]" style={{ color: TEXT.secondary }}>
            <input type="checkbox" checked={showPaths} onChange={(e) => setShowPaths(e.target.checked)} /> 轨迹线
          </label>
        </div>
        <MissionScene pb={pb} data={data} paths={paths} nearPaths={nearPaths} basis={basis} timeS={timeS} view={view} showPaths={showPaths} svgRef={svgRef} />
        <div className="mt-1 flex max-w-[420px] flex-wrap gap-3 text-[11px]" style={{ color: TEXT.secondary }}>
          <span><span style={{ color: SERIES.earth }}>●</span> 地球</span>
          <span><span style={{ color: SERIES.craft }}>●</span> 航天器（实线已飞过，虚线未到；粗线为捕获点火）</span>
          <span><span style={{ color: SERIES.mars }}>●</span> 火星系统质心</span>
          {view === "mars" ? <span><span style={{ color: TEXT.secondary }}>○</span> 火卫一、火卫二（拟合平均根数加 J2 进动，近似；捕获窗口内对 Horizons 误差 ≤ 6.2 km）</span> : null}
        </div>
        {view === "mars" ? <MarsArrivalCloseUp pb={pb} data={data} timeS={timeS} /> : null}
      </div>
      <div className="w-[340px] space-y-2.5 max-lg:mt-3 max-lg:w-full">
        <div className="space-y-0.5 font-mono text-[11px]" data-testid="mars-readout">
          <div>TDB {tdbCalendar(timeS)} · 出发点火后 {formatMissionElapsed(timeS - pb.startS)}</div>
          <div>阶段：{MARS_LEG_LABEL[s.legId] ?? s.legId}（状态以{centreName}为中心）</div>
          <div>距地心 {Math.round(earthKm).toLocaleString("en-US")} km · 高度 {Math.round(earthKm - radii.earthRadiusKm).toLocaleString("en-US")} km</div>
          <div>距火星质心 {Math.round(marsKm).toLocaleString("en-US")} km · 高度 {Math.round(marsKm - radii.marsRadiusKm).toLocaleString("en-US")} km</div>
          <div>相对{centreName}速度 {relSpeed.toFixed(3)} km/s</div>
          <div>质量 {s.massKg.toFixed(2)} kg · 推力 {(s.thrustN / 1000).toFixed(2)} kN</div>
        </div>
        <div className="space-y-1" data-testid="mars-events">
          <div style={{ color: TEXT.secondary }}>事件（取自回放事件表，点击跳转）</div>
          <ol className="space-y-0.5">
            {ticks.map((k) => {
              const passed = k.timeS <= timeS + 1e-6;
              return (
                <li key={k.id}>
                  <button type="button" data-mars-event={k.kind} data-time-s={k.timeS} onClick={() => seek(k)}
                    className={`flex w-full items-baseline justify-between gap-2 rounded px-1.5 py-0.5 text-left ${k === current ? "bg-white/10" : "hover:bg-white/5"}`}
                    style={{ color: passed ? TEXT.primary : TEXT.muted }}>
                    <span>{k.label}</span>
                    <span className="shrink-0 font-mono text-[11px]">{tdbCalendar(k.timeS).slice(0, 16)}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
        <div className="space-y-0.5 border-t border-white/10 pt-2 text-[11px]" style={{ color: TEXT.secondary }} data-testid="mars-burns">
          <div>出发点火 {burns.departure.durationS} s · 理想 Δv {burns.departure.idealDeltaVKmPerSec.toFixed(4)} km/s · 推进剂 {burns.departure.propellantKg.toFixed(1)} kg · C3 {report.departureC3Km2PerSec2.toFixed(4)} km²/s²</div>
          <div>捕获点火 {burns.capture.durationS.toFixed(3)} s · 理想 Δv {burns.capture.idealDeltaVKmPerSec.toFixed(4)} km/s · 推进剂 {burns.capture.propellantKg.toFixed(1)} kg · 点火后 {report.massAfterCaptureKg.toFixed(3)} kg</div>
          <div>入轨：近火点高度 {(el.periapsisRadiusKm - radii.marsRadiusKm).toFixed(3)} km · 远火点高度 {(el.apoapsisRadiusKm - radii.marsRadiusKm).toFixed(3)} km · 倾角 {el.inclinationDeg.toFixed(3)}°（ICRF）· 周期 {(el.periodS / 3600).toFixed(4)} h</div>
          <div style={{ color: TEXT.muted }}>Codex F8 积分，DE440s 星历；与 CSPICE + SciPy 独立复算全程最大差 5.393 m（见 f8-earth-mars-2028.md）。</div>
        </div>
      </div>
      <div className="mt-3 w-full rounded border border-white/10 px-3 py-2" data-testid="mars-timebar">
        <div className="relative mb-1 h-3" aria-hidden data-testid="mars-event-strip">
          <div className="absolute inset-x-0 top-1/2 h-px bg-white/15" />
          {ticks.filter((k) => k.timeS >= w0 && k.timeS <= w1).map((k) => (
            <div key={k.id} title={k.label} className="absolute top-0 h-3 w-px" data-mars-tick={k.kind}
              style={{ left: `${(100 * (k.timeS - w0)) / (w1 - w0)}%`, background: k.timeS <= timeS + 1e-6 ? SERIES.craft : TEXT.muted }} />
          ))}
          <div className="absolute top-0 h-3 w-0.5" style={{ left: `${(100 * (Math.min(w1, Math.max(w0, timeS)) - w0)) / (w1 - w0)}%`, background: TEXT.primary }} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => { if (timeS >= w1) setTimeS(w0); setPlaying((p) => !p); }} className="min-h-8 rounded border border-white/20 px-2 hover:bg-white/10" data-testid="mars-play">{playing ? "暂停" : "播放"}</button>
          <input type="range" min={w0} max={w1} step={1} value={Math.min(w1, Math.max(w0, timeS))} onChange={(e) => { setPlaying(false); setTimeS(Number(e.target.value)); }} aria-label="任务时间" className="min-w-40 flex-1" />
          <Toggle label="时间轴范围" value={win} onChange={(v) => { setWin(v); const [a, b] = windowSpan(pb, v); if (timeS < a || timeS > b) setTimeS(a); }} options={WINDOWS} />
          <label className="flex items-center gap-1 text-[11px]" style={{ color: TEXT.secondary }}>速度
            <select value={rate} onChange={(e) => setRate(e.target.value as typeof rate)} className="rounded border border-white/20 bg-black px-1 py-0.5">
              {RATES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          </label>
        </div>
      </div>
    </section>
  );
}

/* ---------------- 2. B plane ---------------- */

const BP = 360, BP_M = 34;
function axisPx(span: number) {
  const half = (BP - 2 * BP_M) / 2, c = BP / 2;
  return { x: (v: number) => c + (v / span) * half, y: (v: number) => c + (v / span) * half, k: half / span, c };
}

function BPlaneChart({ pb }: { pb: EarthMarsPlayback }) {
  const b = pb.archive.bPlane;
  const radii = (pb.archive as unknown as { target: { marsRadiusKm: number } }).target;
  const span = 8000, a = axisPx(span);
  const surfaceB = impactParameterKm(radii.marsRadiusKm, MU_MARS, b.excessSpeedKmPerSec);
  const ticks = [-8000, -4000, 0, 4000, 8000];
  const vsTarget = (missionReport as Report).bPlaneVsTarget;
  return (
    <div data-testid="mars-bplane">
      <div className="mb-1" style={{ color: TEXT.secondary }}>2028 设计的火星 B 平面（B 平面估计历元 TDB {tdbCalendar(b.tdb.secondsSinceJ2000)}）</div>
      <svg width={BP} height={BP} viewBox={`0 0 ${BP} ${BP}`} role="img" aria-label="2028 设计的 B 平面" style={{ background: SURFACE, borderRadius: 4 }} data-testid="mars-bplane-svg">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={a.x(v)} x2={a.x(v)} y1={BP_M} y2={BP - BP_M} stroke={TEXT.muted} strokeOpacity={v === 0 ? 0.6 : 0.18} />
            <line y1={a.y(v)} y2={a.y(v)} x1={BP_M} x2={BP - BP_M} stroke={TEXT.muted} strokeOpacity={v === 0 ? 0.6 : 0.18} />
            <text x={a.x(v)} y={BP - BP_M + 14} fill={TEXT.muted} fontSize={10} textAnchor="middle">{v / 1000}</text>
            <text x={BP_M - 5} y={a.y(v) + 3} fill={TEXT.muted} fontSize={10} textAnchor="end">{v / 1000}</text>
          </g>
        ))}
        <circle cx={a.c} cy={a.c} r={surfaceB * a.k} fill={SERIES.mars} fillOpacity={0.3} stroke={SERIES.mars} />
        <text x={a.c} y={a.c + 4} fill={TEXT.secondary} fontSize={10} textAnchor="middle">撞击火星表面</text>
        <circle cx={a.x(b.bDotTKm)} cy={a.y(b.bDotRKm)} r={5} fill={SERIES.craft} stroke={SURFACE} strokeWidth={2} data-testid="mars-bplane-point" />
        <text x={a.x(b.bDotTKm) - 8} y={a.y(b.bDotRKm) - 9} fill={TEXT.primary} fontSize={11} textAnchor="end">B</text>
        <text x={BP - BP_M} y={BP - 6} fill={TEXT.secondary} fontSize={10} textAnchor="end">B·T（千 km）→</text>
        <text x={6} y={BP_M - 12} fill={TEXT.secondary} fontSize={10}>↓ B·R（千 km）</text>
      </svg>
      <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono text-[11px]" data-testid="mars-bplane-values">
        <dt style={{ color: TEXT.secondary }}>B·T</dt><dd data-mars-bplane="bDotTKm" data-value={String(b.bDotTKm)}>{String(b.bDotTKm)} km</dd>
        <dt style={{ color: TEXT.secondary }}>B·R</dt><dd data-mars-bplane="bDotRKm" data-value={String(b.bDotRKm)}>{String(b.bDotRKm)} km</dd>
        <dt style={{ color: TEXT.secondary }}>v∞</dt><dd data-mars-bplane="excessSpeedKmPerSec" data-value={String(b.excessSpeedKmPerSec)}>{String(b.excessSpeedKmPerSec)} km/s</dd>
        <dt style={{ color: TEXT.secondary }}>圆锥近火点</dt><dd data-mars-bplane="periapsisRadiusKm" data-value={String(b.periapsisRadiusKm)}>{String(b.periapsisRadiusKm)} km</dd>
        <dt style={{ color: TEXT.secondary }}>到近火点</dt><dd data-mars-bplane="secondsToPeriapsis" data-value={String(b.secondsToPeriapsis)}>{String(b.secondsToPeriapsis)} s</dd>
      </dl>
      <div className="mt-1 max-w-[360px] text-[11px] leading-5" style={{ color: TEXT.muted }}>
        数值逐位取自 Codex 报告 f8-earth-mars-2028-report.json，未取整。与目标差 B·T {vsTarget.bDotTKm.toExponential(3)} km、B·R {vsTarget.bDotRKm.toExponential(3)} km。
        绿色圆是同一 v∞ 下近火点恰为火星赤道半径 {radii.marsRadiusKm} km 的 B 半径 {surfaceB.toFixed(1)} km（b = r√(1 + 2μ/(r v∞²))，μ 取火星系统 GM），圆内的 B 会撞上火星。
      </div>
    </div>
  );
}

function DispersionChart({ nav }: { nav: NavReport }) {
  const mc = nav.benchmark.monteCarlo;
  const pts = useMemo(() => mc.outcomes.map((o) => [o.deltaBdotTKm, o.deltaBdotRKm] as [number, number]), [mc]);
  const e95 = useMemo(() => dispersionEllipse(pts, CHI2_2DOF_95), [pts]);
  const e1 = useMemo(() => dispersionEllipse(pts, 1), [pts]);
  const span = 10, a = axisPx(span);
  const [hover, setHover] = useState<number | null>(null);
  const ticks = [-10, -5, 0, 5, 10];
  const d = mc.distributions;
  const toPx = (p: readonly [number, number]): [number, number] => [a.x(p[0]), a.y(p[1])];
  const onMove = (ev: React.MouseEvent<SVGSVGElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    const x = ((ev.clientX - r.left) * BP) / r.width, y = ((ev.clientY - r.top) * BP) / r.height;
    let best = -1, bd = 64;
    pts.forEach((p, i) => { const [px, py] = toPx(p); const dd = (px - x) ** 2 + (py - y) ** 2; if (dd < bd) { bd = dd; best = i; } });
    setHover(best >= 0 ? best : null);
  };
  const h = hover !== null ? mc.outcomes[hover]! : null;
  return (
    <div data-testid="mars-dispersion">
      <div className="mb-1" style={{ color: TEXT.secondary }}>毅力号 {mc.maneuver} 后的 B 平面散布（{mc.trials} 条，种子 {mc.seed}，相对名义预测）</div>
      <svg width={BP} height={BP} viewBox={`0 0 ${BP} ${BP}`} role="img" aria-label="TCM-3 蒙特卡洛 B 平面散布" style={{ background: SURFACE, borderRadius: 4 }}
        onMouseMove={onMove} onMouseLeave={() => setHover(null)} data-testid="mars-dispersion-svg">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={a.x(v)} x2={a.x(v)} y1={BP_M} y2={BP - BP_M} stroke={TEXT.muted} strokeOpacity={v === 0 ? 0.6 : 0.18} />
            <line y1={a.y(v)} y2={a.y(v)} x1={BP_M} x2={BP - BP_M} stroke={TEXT.muted} strokeOpacity={v === 0 ? 0.6 : 0.18} />
            <text x={a.x(v)} y={BP - BP_M + 14} fill={TEXT.muted} fontSize={10} textAnchor="middle">{v}</text>
            <text x={BP_M - 5} y={a.y(v) + 3} fill={TEXT.muted} fontSize={10} textAnchor="end">{v}</text>
          </g>
        ))}
        {pts.map((p, i) => { const [x, y] = toPx(p); return <circle key={i} cx={x} cy={y} r={i === hover ? 4 : 2.5} fill={SERIES.craft} fillOpacity={0.85} stroke={i === hover ? TEXT.primary : "none"} />; })}
        <path d={pathD(ellipsePoints(e1).map(toPx))} fill="none" stroke={TEXT.secondary} strokeWidth={1.5} strokeDasharray="4 3" data-testid="mars-ellipse-1s" />
        <path d={pathD(ellipsePoints(e95).map(toPx))} fill="none" stroke={TEXT.primary} strokeWidth={2} data-testid="mars-ellipse-95" />
        <text x={BP - BP_M} y={BP - 6} fill={TEXT.secondary} fontSize={10} textAnchor="end">ΔB·T（km）→</text>
        <text x={6} y={BP_M - 12} fill={TEXT.secondary} fontSize={10}>↓ ΔB·R（km）</text>
        {h ? <text x={BP_M + 4} y={BP_M + 12} fill={TEXT.primary} fontSize={11} data-testid="mars-dispersion-tip">第 {h.trial} 条：ΔB·T {h.deltaBdotTKm.toFixed(3)}，ΔB·R {h.deltaBdotRKm.toFixed(3)} km，入口时刻 {h.entryTimeErrorS.toFixed(2)} s</text> : null}
      </svg>
      <div className="mt-1 flex flex-wrap gap-3 text-[11px]" style={{ color: TEXT.secondary }}>
        <span><span style={{ color: SERIES.craft }}>●</span> 单条样本</span>
        <span><span style={{ color: TEXT.primary }}>━</span> 95 % 椭圆（χ²₂ = 5.991）</span>
        <span><span style={{ color: TEXT.secondary }}>┅</span> 1σ 椭圆</span>
      </div>
      <div className="mt-1 max-w-[360px] space-y-0.5 font-mono text-[11px]" data-testid="mars-dispersion-values">
        <div>均值 ({e95.mean[0].toFixed(3)}, {e95.mean[1].toFixed(3)}) km · σ_T {e95.sigma[0].toFixed(3)} · σ_R {e95.sigma[1].toFixed(3)} km · ρ {e95.correlation.toFixed(3)}</div>
        <div>95 % 椭圆半轴 {e95.semiAxes[0].toFixed(3)} / {e95.semiAxes[1].toFixed(3)} km，内含 {(e95.insideFraction * 100).toFixed(2)} % 样本；1σ 椭圆内含 {(e1.insideFraction * 100).toFixed(2)} %（高斯为 39.35 %）</div>
        <div>报告 P05–P95：B·T {d.deltaBdotTKm!.p05.toFixed(3)} 至 {d.deltaBdotTKm!.p95.toFixed(3)} km · B·R {d.deltaBdotRKm!.p05.toFixed(3)} 至 {d.deltaBdotRKm!.p95.toFixed(3)} km · 入口时刻 {d.entryTimeErrorS!.p05.toFixed(2)} 至 {d.entryTimeErrorS!.p95.toFixed(2)} s</div>
      </div>
      <div className="mt-1 max-w-[360px] text-[11px] leading-5" style={{ color: TEXT.muted }}>
        假设（Codex）：前态位置 σ {mc.assumptions.positionSigmaKm} km/轴、速度 σ {Number((mc.assumptions.velocitySigmaKmPerSec * 1e6).toPrecision(6))} mm/s/轴，推力大小 σ {Number((mc.assumptions.thrustMagnitudeFractionSigma * 100).toPrecision(6))} %、指向 σ {mc.assumptions.thrustPointingSigmaDegPerAxis}°/轴，独立高斯。
        椭圆取这 256 条的样本协方差，不是 JPL 飞行导航的 3σ 椭圆。{mc.entryHits}/{mc.trials} 条穿过入口球面。
      </div>
    </div>
  );
}

/* ---------------- 3. measured cruises ---------------- */

const CRUISE_LABEL: Record<MarsCruiseId, string> = { mars2020: "毅力号（Mars 2020）", "tianwen-1": "天问一号" };
const DIFF_W = 520, DIFF_H = 220, DM = { left: 56, right: 12, top: 12, bottom: 30 };

function CruisePanel({ data }: { data: MarsData }) {
  const [id, setId] = useState<MarsCruiseId>(() => (new URLSearchParams(window.location.search).get("mission") === "tianwen-1" ? "tianwen-1" : "mars2020"));
  const c = data.cruises[id];
  const [k, setK] = useState(() => Math.floor(c.referenceTdbS.length / 2));
  const kk = Math.min(k, c.referenceTdbS.length - 1);
  const big = Math.max(...c.positionDifferenceKm) > 1e6;
  const unit = big ? 1e6 : 1e3, unitLabel = big ? "百万 km" : "千 km";
  const yMax = Math.max(...c.positionDifferenceKm) * 1.08 / unit;
  const days = (t: number) => (t - c.launchTdbS) / DAY;
  const xMax = days(c.targetTdbS);
  const sx = (d: number) => DM.left + (d / xMax) * (DIFF_W - DM.left - DM.right);
  const sy = (v: number) => DIFF_H - DM.bottom - (v / yMax) * (DIFF_H - DM.top - DM.bottom);
  const diffPath = useMemo(() => pathD(c.differenceTdbS.map((t, i) => [sx(days(t)), sy(c.positionDifferenceKm[i]! / unit)])), [c, unit, yMax, xMax]); // eslint-disable-line react-hooks/exhaustive-deps
  const yTicks = niceTicks(yMax);
  const xTicks = Array.from({ length: Math.floor(xMax / 50) + 1 }, (_, i) => i * 50);
  const tK = c.referenceTdbS[kk]!;
  const diffK = Math.hypot(c.modelPosKm[kk]![0] - c.referencePosKm[kk]![0], c.modelPosKm[kk]![1] - c.referencePosKm[kk]![1], c.modelPosKm[kk]![2] - c.referencePosKm[kk]![2]);
  const onMove = (ev: React.MouseEvent<SVGSVGElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    const x = ((ev.clientX - r.left) * DIFF_W) / r.width;
    const d = ((x - DM.left) / (DIFF_W - DM.left - DM.right)) * xMax;
    setK(nearestIndex(c.referenceTdbS, c.launchTdbS + d * DAY));
  };
  const at = (p: Vec3) => helioPx(helioXY(p));
  const cmp = c.comparison;
  return (
    <section className="space-y-2" data-testid="mars-cruise-panel" data-mission={id}>
      <Toggle label="任务" value={id} onChange={(v) => { setId(v); setK(Math.floor(data.cruises[v].referenceTdbS.length / 2)); }}
        options={[{ id: "mars2020", label: CRUISE_LABEL.mars2020 }, { id: "tianwen-1", label: CRUISE_LABEL["tianwen-1"] }]} />
      <div className="flex flex-wrap items-start gap-5 max-lg:block">
        <div>
          <svg width={SCENE} height={SCENE} viewBox={`0 0 ${SCENE} ${SCENE}`} className="max-lg:h-auto max-lg:max-w-full" role="img" aria-label={`${CRUISE_LABEL[id]} 模型与实测轨迹`} style={{ background: SURFACE, borderRadius: 4 }} data-testid="mars-cruise-scene">
            <path d={pathD(c.earthOrbit.map(at))} fill="none" stroke={SERIES.earth} strokeOpacity={0.45} />
            <path d={pathD(c.marsOrbit.map(at))} fill="none" stroke={SERIES.mars} strokeOpacity={0.45} />
            <circle cx={SCENE / 2} cy={SCENE / 2} r={5} fill={SUN} />
            <path d={pathD([c.modelLaunchPosKm, ...c.modelPosKm, c.modelTargetPosKm].map(at))} fill="none" stroke={SERIES.craft} strokeWidth={2} />
            <path d={pathD(c.referencePosKm.map(at))} fill="none" stroke={REFERENCE_INK} strokeWidth={1.5} strokeDasharray="5 3" />
            <line x1={at(c.modelPosKm[kk]!)[0]} y1={at(c.modelPosKm[kk]!)[1]} x2={at(c.referencePosKm[kk]!)[0]} y2={at(c.referencePosKm[kk]!)[1]} stroke={TEXT.secondary} />
            <circle cx={at(c.earthPosKm[kk]!)[0]} cy={at(c.earthPosKm[kk]!)[1]} r={5} fill={SERIES.earth} stroke={SURFACE} strokeWidth={2} />
            <circle cx={at(c.marsPosKm[kk]!)[0]} cy={at(c.marsPosKm[kk]!)[1]} r={5} fill={SERIES.mars} stroke={SURFACE} strokeWidth={2} />
            <circle cx={at(c.referencePosKm[kk]!)[0]} cy={at(c.referencePosKm[kk]!)[1]} r={4} fill={REFERENCE_INK} stroke={SURFACE} strokeWidth={2} data-testid="mars-cruise-reference-now" />
            <circle cx={at(c.modelPosKm[kk]!)[0]} cy={at(c.modelPosKm[kk]!)[1]} r={5} fill={SERIES.craft} stroke={SURFACE} strokeWidth={2} data-testid="mars-cruise-model-now" />
            <text x={8} y={16} fill={TEXT.muted} fontSize={10}>日心 ICRF → 黄道北极俯视，±1.75 AU</text>
          </svg>
          <div className="mt-1 flex max-w-[420px] flex-wrap gap-3 text-[11px]" style={{ color: TEXT.secondary }}>
            <span><span style={{ color: SERIES.craft }}>━</span> 模型（Codex F8）</span>
            <span><span style={{ color: REFERENCE_INK }}>┅</span> 实测档案（JPL Horizons）</span>
            <span><span style={{ color: SERIES.earth }}>●</span> 地球</span>
            <span><span style={{ color: SERIES.mars }}>●</span> 火星系统质心</span>
          </div>
        </div>
        <div className="max-lg:mt-3">
          <div className="mb-1" style={{ color: TEXT.secondary }}>位置差 |模型 − 实测|（{unitLabel}），横轴为发射后天数；悬停查看</div>
          <svg width={DIFF_W} height={DIFF_H} viewBox={`0 0 ${DIFF_W} ${DIFF_H}`} className="max-lg:h-auto max-lg:max-w-full" role="img" aria-label="位置差曲线" style={{ background: SURFACE, borderRadius: 4 }} onMouseMove={onMove} data-testid="mars-cruise-diff">
            {yTicks.map((v) => (
              <g key={v}>
                <line x1={DM.left} x2={DIFF_W - DM.right} y1={sy(v)} y2={sy(v)} stroke={TEXT.muted} strokeOpacity={0.18} />
                <text x={DM.left - 6} y={sy(v) + 3} fill={TEXT.muted} fontSize={10} textAnchor="end">{v}</text>
              </g>
            ))}
            {xTicks.map((d) => <text key={d} x={sx(d)} y={DIFF_H - DM.bottom + 14} fill={TEXT.muted} fontSize={10} textAnchor="middle">{d}</text>)}
            <text x={DIFF_W - DM.right} y={DIFF_H - 4} fill={TEXT.secondary} fontSize={10} textAnchor="end">发射后天数 →</text>
            {c.revisionDayEndTdbS !== null ? (
              <g>
                <line x1={sx(days(c.revisionDayEndTdbS))} x2={sx(days(c.revisionDayEndTdbS))} y1={DM.top} y2={DIFF_H - DM.bottom} stroke={TEXT.secondary} strokeDasharray="3 3" />
                <text x={sx(days(c.revisionDayEndTdbS)) + 4} y={DM.top + 10} fill={TEXT.secondary} fontSize={10}>档案修订日，此后为外推</text>
              </g>
            ) : null}
            <line x1={DM.left} x2={DIFF_W - DM.right} y1={sy(cmp.positionP95Km / unit)} y2={sy(cmp.positionP95Km / unit)} stroke={TEXT.muted} strokeDasharray="2 3" />
            <text x={DIFF_W - DM.right - 2} y={sy(cmp.positionP95Km / unit) - 3} fill={TEXT.muted} fontSize={10} textAnchor="end">P95</text>
            <path d={diffPath} fill="none" stroke={SERIES.craft} strokeWidth={2} />
            <line x1={sx(days(tK))} x2={sx(days(tK))} y1={DM.top} y2={DIFF_H - DM.bottom} stroke={TEXT.primary} strokeOpacity={0.5} />
            <circle cx={sx(days(tK))} cy={sy(diffK / unit)} r={4} fill={SERIES.craft} stroke={SURFACE} strokeWidth={2} />
          </svg>
          <input type="range" min={0} max={c.referenceTdbS.length - 1} step={1} value={kk} onChange={(e) => setK(Number(e.target.value))} aria-label="巡航日" className="mt-1 w-[520px] max-lg:w-full" />
          <div className="space-y-0.5 font-mono text-[11px]" data-testid="mars-cruise-readout">
            <div>TDB {tdbCalendar(tK, false)} · 发射后第 {days(tK).toFixed(1)} 天 · 位置差 {Math.round(diffK).toLocaleString("en-US")} km</div>
            <div>全程 P50 {Math.round(cmp.positionP50Km).toLocaleString("en-US")} · P95 {Math.round(cmp.positionP95Km).toLocaleString("en-US")} · 最大 {Math.round(cmp.largestPositionDifference.km).toLocaleString("en-US")} km（{cmp.referenceRows} 个小时节点）</div>
            {cmp.inboundApproach?.modelMinusArchiveS != null ? <div>到 100,000 km 球面：模型比档案早 {Math.abs(cmp.inboundApproach.modelMinusArchiveS).toFixed(1)} s</div> : null}
            {cmp.entryInterfaceComparison ? <div>到入口球面：模型比公开入口时刻早 {Math.abs(cmp.entryInterfaceComparison.modelMinusPublishedEntryS).toFixed(1)} s</div> : null}
          </div>
          <div className="mt-1 max-w-[520px] text-[11px] leading-5" style={{ color: TEXT.muted }} data-testid="mars-cruise-note">
            {id === "mars2020"
              ? "实测档案为 JPL 导航跟踪拟合（Horizons，修订 2021-02-18）。模型是从公开发射历元出发、瞄准公开入口时刻火星系统质心的全星历精化转移，不含实际执行的三次轨道修正，也不瞄准真实入口点，所以全程差约 5 万 km。"
              : "实测档案为业余地面跟踪拟合，2020-11-05 修订之后是外推，不是实测。模型瞄准公开捕获时刻的火星系统质心，不含实际修正，所以差到数百万 km；这条曲线主要说明模型与档案的口径不同，不能当作天问一号的导航精度。"}
            {" "}数据：Codex F8，{c.source.file}（sha256 {c.source.sha256.slice(0, 12)}…，仓库外），本页用每 24 h 的档案节点和每 6 h 的差值行。
          </div>
        </div>
      </div>
    </section>
  );
}

function niceTicks(max: number): number[] {
  const raw = max / 4, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
  const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * mag;
  return Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => Number((i * step).toPrecision(6)));
}

/* ---------------- page ---------------- */

export default function MarsMissionView() {
  const [pb, setPb] = useState<EarthMarsPlayback | null>(null);
  const [data, setData] = useState<MarsData | null>(null);
  const [nav, setNav] = useState<NavReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>("mission");
  const tabRef = useRef(tab);
  tabRef.current = tab;
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("tab");
    if (q === "bplane" || q === "cruise") setTab(q);
    Promise.all([loadEarthMarsPlayback(), import("./data/f10-mars.json"), import("../../../docs/handoff/mars2020-navigation-report.json")])
      .then(([p, d, n]) => { setPb(p); setData(d.default as unknown as MarsData); setNav(n.default as unknown as NavReport); })
      .catch((e: unknown) => setError(String(e)));
  }, []);
  useEffect(() => {
    const prev = window.__marsViewDebug;
    window.__marsViewDebug = { ...(prev ?? ({} as NonNullable<Window["__marsViewDebug"]>)), tab: () => tabRef.current, setTab: (t) => setTab(t) };
    return () => { delete window.__marsViewDebug; };
  }, []);
  if (error) return <div className="p-6 text-sm text-red-300">数据加载失败：{error}</div>;
  if (!pb || !data || !nav) return <div className="flex h-[100dvh] items-center justify-center bg-black text-sm text-slate-400">加载火星任务…</div>;
  return (
    <main className="min-h-[100dvh] bg-black p-5 text-[12px] max-lg:p-3" style={{ color: TEXT.primary }} data-testid="mars-view">
      <div className="mb-2 flex items-baseline gap-4 max-lg:justify-between" data-testid="mars-header">
        <h1 className="text-[15px] leading-6">火星任务（F10）</h1>
        <Link href="/flight" className="text-cyan-300 hover:underline">← 返回飞行视图</Link>
        <Link href="/flight/windows" className="text-cyan-300/80 hover:underline">发射窗口 →</Link>
      </div>
      <p className="mb-3 max-w-5xl leading-5" style={{ color: TEXT.secondary }}>
        2028 任务是 <b style={{ color: TEXT.primary }}>假想的任务设计</b>，不是实际或计划中的飞行任务：10 t 航天器从 300 km 地球停泊轨道出发（有限推力），日心巡航约 315 天，
        火星接近、捕获点火进入 250 × 10,000 km 环火轨道（高度）。Codex F8 用 DE440s 星历积分（ICRF，TDB）。毅力号、天问一号一栏是 Codex 的巡航模型与 JPL Horizons 档案的对照。
      </p>
      <div className="mb-3"><Toggle label="面板" value={tab} onChange={setTab} options={TABS} /></div>
      {tab === "mission" ? <MissionPanel pb={pb} data={data} report={missionReport} /> : null}
      {tab === "bplane" ? (
        <section className="flex flex-wrap items-start gap-6" data-testid="mars-bplane-panel">
          <BPlaneChart pb={pb} />
          <DispersionChart nav={nav} />
        </section>
      ) : null}
      {tab === "cruise" ? <CruisePanel data={data} /> : null}
    </main>
  );
}
