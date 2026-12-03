"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { DeepSpaceEvent, Flyby, NodeTable } from "../../lib/flight/deepSpaceData";
import { labelToCalendar } from "./calendarLabels";
import {
  activeFlyby, AU_KM, bodyNameCn, centredFrame, closeUpHalfExtentKm, eclipticXY, encounterTrack, flybyState, flybyWindow,
  nodesBefore, sampleAt, tableEndS, tableStartS, tableTimes, toScreen, type Matrix3, type PlotFrame,
} from "./deepSpaceDisplay";

export type DeepSpaceMissionId = "voyager-1" | "voyager-2" | "new-horizons";

/** F9: the selected craft's frozen Horizons samples, cut on the server (app/flight/deep-space/page.tsx). */
export type DeepSpaceViewData = {
  mission: DeepSpaceMissionId;
  eclipticFromIcrf: Matrix3;
  approximation: { trajectory: string; limitations: readonly string[] };
  craft: { launchTdbS: number; patchedConicEndTdbS: number | null; heliocentric: NodeTable };
  planets: { id: string; kind: "body-center" | "system-barycenter"; heliocentric: NodeTable }[];
  flybys: (Pick<Flyby, "id" | "body" | "bodyRadiusKm" | "closestApproachTdb" | "closestApproachKm" | "altitudeKm"
    | "relativeSpeedKmPerSec" | "published" | "differenceFromPublished" | "heliocentricSpeedKmPerSec" | "bodyCentered">
    & { nBody: { maxKm: number; atClosestApproachKm: number } | null })[];
  /** Moons drawn in a planet-centred close-up; `table` is in that planet's frame. */
  satellites: { id: string; flybyIds: string[]; radiusKm: number | null; table: NodeTable }[];
  events: DeepSpaceEvent[];
};
type ViewFlyby = DeepSpaceViewData["flybys"][number];

const MISSIONS: { id: DeepSpaceMissionId; label: string }[] = [
  { id: "voyager-1", label: "旅行者 1 号" },
  { id: "voyager-2", label: "旅行者 2 号" },
  { id: "new-horizons", label: "新视野号" },
];
const VOYAGER_NOTICE = {
  title: "飞越段是 Horizons 的拼接圆锥曲线",
  body: "旅行者 1 号到 1981-01-01、旅行者 2 号到 1989-08-29 为止的轨迹，是任务设计时按交会事件拼接的圆锥曲线，精度只是“大致”；之后才是 2022 年按跟踪数据重新拟合的段。所以飞越的验收对照 NASA 公布的最近距离和时刻，N 体对照只作参考。",
};
const NOTICES: Record<DeepSpaceMissionId, { title: string; body: string }> = {
  "voyager-1": VOYAGER_NOTICE,
  "voyager-2": VOYAGER_NOTICE,
  "new-horizons": {
    title: "冥卫一用 NAIF PLU058，阿罗科斯只标中心",
    body: "新视野号轨迹是 Horizons 的 NH_merged 几何状态档案。冥王星近景里的冥卫一取 PLU058 的冥卫一相对冥王星状态，与 Horizons 现用的 plu060 相差最大 16.9 km、均方根 11.9 km。阿罗科斯形状不规则，只画中心，不给高度。",
  },
};
const SIZE = 640;
const BOX = { left: 16, right: 624, top: 16, bottom: 624 };
const CRAFT = "#67e8f9";
const BODY_COLORS: Record<string, string> = {
  earth: "#60a5fa", jupiter: "#fb923c", saturn: "#facc15", uranus: "#5eead4", neptune: "#818cf8", titan: "#fdba74",
  pluto: "#e7d3c1", charon: "#a8a29e", arrokoth: "#f87171",
};
const PANEL = "min-w-0 rounded-xl border border-white/10 bg-white/[0.025]";
const BUTTON = "min-h-11 rounded border border-white/20 px-3 text-sm text-slate-300 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:opacity-40";
const pad = (value: number) => String(value).padStart(2, "0");
const num = (value: number, digits = 0) => value.toLocaleString("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const signed = (value: number, digits: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${num(Math.abs(value), digits)}`;
const points = (list: readonly (readonly [number, number])[]) => list.map(([x, y]) => `${x},${y}`).join(" ");

/** Calendar labels use the TDB scale's own J2000 noon, without a UTC conversion. */
function calendar(seconds: number, withSeconds = true): string {
  const p = labelToCalendar(seconds);
  const time = withSeconds ? `${pad(p.hour)}:${pad(p.minute)}:${pad(Math.floor(p.second))}` : `${pad(p.hour)}:${pad(p.minute)}`;
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${time} TDB`;
}

function eventLabel(event: DeepSpaceEvent): string {
  if (event.kind === "launch") return "发射";
  if (event.kind === "segment-change") return "跟踪数据拟合段开始";
  return `${bodyNameCn(event.label)}最近点`;
}

function offsetLabel(seconds: number): string {
  const sign = seconds < 0 ? "−" : "+";
  const total = Math.round(Math.abs(seconds) / 60);
  return `T${sign}${Math.floor(total / 1440)} 天 ${pad(Math.floor(total / 60) % 24)}:${pad(total % 60)}`;
}

const norm = (v: readonly number[]) => Math.hypot(v[0]!, v[1]!, v[2]!);

export default function DeepSpaceView({ data }: { data: DeepSpaceViewData }) {
  const { craft, eclipticFromIcrf: m } = data;
  const cruise = craft.heliocentric;
  const cruiseStart = tableStartS(cruise), cruiseEnd = tableEndS(cruise), lastDay = cruise.nodes.length - 1;
  const [t, setT] = useState(cruiseStart);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  // One equal-scale ecliptic frame per mission, from every plotted craft and planet node; the clock never changes it.
  const panorama = useMemo(() => {
    let reach = 0;
    for (const table of [cruise, ...data.planets.map((p) => p.heliocentric)]) {
      for (const node of table.nodes) reach = Math.max(reach, Math.hypot(...eclipticXY(m, node)));
    }
    const frame = centredFrame(reach * 1.06, BOX);
    const reachAu = reach / AU_KM;
    const ringStep = reachAu > 20 ? 10 : reachAu > 8 ? 2 : 1;
    const rings = Array.from({ length: Math.floor(reachAu / ringStep) }, (_, i) => (i + 1) * ringStep);
    const project = (table: NodeTable) => tableTimes(table).map((p) => ({ t: p.t, xy: toScreen(frame, eclipticXY(m, p.node)) }));
    return { frame, rings, craftTrack: project(cruise), planetTracks: data.planets.map((p) => ({ id: p.id, track: project(p.heliocentric) })) };
  }, [cruise, data.planets, m]);

  const craftState = sampleAt(cruise, t);
  const craftXY = craftState ? toScreen(panorama.frame, eclipticXY(m, craftState)) : null;
  const split = nodesBefore(panorama.craftTrack, t);
  const past = panorama.craftTrack.slice(0, split).map((p) => p.xy);
  const future = panorama.craftTrack.slice(split).map((p) => p.xy);
  if (craftXY) { past.push(craftXY); future.unshift(craftXY); }
  const endState = craft.patchedConicEndTdbS === null ? null : sampleAt(cruise, craft.patchedConicEndTdbS);
  const endXY = endState ? toScreen(panorama.frame, eclipticXY(m, endState)) : null;
  const day = Math.max(0, Math.min(lastDay, Math.floor((t - cruiseStart) / cruise.stepS)));
  const segment = t < cruiseStart ? "档案覆盖前：发射只作历史事件标出"
    : t > cruiseEnd ? "档案覆盖后"
    : data.mission === "new-horizons" ? "Horizons NH_merged 重建轨迹"
    : craft.patchedConicEndTdbS !== null && t < craft.patchedConicEndTdbS ? "拼接圆锥曲线段（任务设计轨迹）"
    : "跟踪数据拟合段（2022 重新拟合，DE440）";
  const notice = NOTICES[data.mission];

  const flyby = activeFlyby(data.flybys, t);

  return (
    <main className="h-[100dvh] w-full overflow-y-auto bg-black text-slate-200" data-testid="deep-space-view" data-ready={ready} data-mission={data.mission}>
      <div className="mx-auto w-full max-w-7xl space-y-5 p-4 sm:p-6">
        <header className="space-y-3">
          <Link href="/flight" className="inline-flex min-h-11 items-center text-sm text-cyan-300 hover:underline">← 飞行图谱</Link>
          <div className="text-xs tracking-[0.2em] text-cyan-300/70">Orbit Atlas · F9</div>
          <h1 className="text-2xl font-medium tracking-tight sm:text-3xl">深空飞越 · {MISSIONS.find((x) => x.id === data.mission)!.label}</h1>
          <nav className="flex flex-wrap gap-2" aria-label="任务选择">
            {MISSIONS.map((mission) => (
              <Link key={mission.id} href={`/flight/deep-space?mission=${mission.id}`} aria-current={mission.id === data.mission ? "page" : undefined}
                data-testid={`ds-mission-${mission.id}`}
                className={`${BUTTON} inline-flex items-center ${mission.id === data.mission ? "border-cyan-300/60 bg-cyan-300/10 text-cyan-100" : ""}`}>{mission.label}</Link>
            ))}
          </nav>
          <p className="max-w-3xl text-sm leading-6 text-slate-400">
            NASA/JPL Horizons 的日心轨迹，投影到黄道面俯视。拖动日期或点事件跳转；时钟进入某次飞越前后约 5 天时，右侧近景换成以该天体为中心的视图。
          </p>
          <div className="grid gap-3 text-sm leading-6 sm:grid-cols-2">
            <div className="min-w-0 rounded-lg border border-amber-300/30 bg-amber-300/5 p-3" data-testid="ds-mission-note">
              <div className="font-medium text-amber-200">{notice.title}</div>
              <p className="text-slate-400">{notice.body}</p>
            </div>
            <div className="min-w-0 rounded-lg border border-cyan-300/25 bg-cyan-300/5 p-3" data-testid="ds-source">
              <div className="font-medium text-cyan-200">NASA/JPL Horizons · 冻结夹具</div>
              <p className="text-slate-400">日心巡航每日一个状态；飞越用天体中心的逐小时表，最近点前后 3 小时内用逐分钟表。日期之间用三次 Hermite 插值，页面不积分轨道。外行星{data.mission === "new-horizons" ? "和冥王星" : ""}的日心位置是系统质心。</p>
              <a href="https://ssd.jpl.nasa.gov/horizons/" className="inline-flex min-h-11 items-center text-cyan-200 hover:underline" target="_blank" rel="noreferrer">Horizons 来源说明 ↗</a>
            </div>
          </div>
        </header>

        <div className="grid items-start gap-5 lg:grid-cols-2">
          <section className={`${PANEL} p-3 sm:p-4`} aria-labelledby="ds-panorama-title">
            <h2 id="ds-panorama-title" className="text-base font-medium">日心全景 · 黄道面俯视</h2>
            <div className="my-3 flex flex-wrap gap-x-5 gap-y-2 text-xs leading-5 text-slate-400">
              <span><span style={{ color: CRAFT }}>━</span> 已飞过</span>
              <span><span style={{ color: CRAFT, opacity: 0.35 }}>━</span> 尚未飞到</span>
              {craft.patchedConicEndTdbS !== null ? <span><span className="text-amber-200">◇</span> 拼接段止</span> : null}
              <span>行星圆点不按比例</span>
            </div>
            <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="block h-auto w-full max-w-full" role="img"
              aria-label="黄道面日心全景，太阳在中心，含航天器轨迹、行星轨迹和当前位置"
              data-testid="ds-panorama" data-scale={panorama.frame.scale} data-origin-x={panorama.frame.originX} data-origin-y={panorama.frame.originY}>
              <rect x={BOX.left} y={BOX.top} width={BOX.right - BOX.left} height={BOX.bottom - BOX.top} fill="#020617" stroke="#334155" />
              <g fill="none" stroke="#1e293b">
                {panorama.rings.map((au) => <circle key={au} cx={panorama.frame.originX} cy={panorama.frame.originY} r={au * AU_KM * panorama.frame.scale} />)}
              </g>
              <g fontSize="15" fill="#64748b">
                {panorama.rings.map((au) => <text key={au} x={panorama.frame.originX + au * AU_KM * panorama.frame.scale * Math.SQRT1_2 + 4}
                  y={panorama.frame.originY - au * AU_KM * panorama.frame.scale * Math.SQRT1_2 - 4}>{au} au</text>)}
              </g>
              {panorama.planetTracks.map(({ id, track }) => <polyline key={id} points={points(track.map((p) => p.xy))} fill="none"
                stroke={BODY_COLORS[id] ?? "#94a3b8"} strokeOpacity="0.28" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
              <polyline points={points(future)} fill="none" stroke={CRAFT} strokeOpacity="0.3" strokeWidth="1.5" vectorEffect="non-scaling-stroke" data-testid="ds-track-future" />
              <polyline points={points(past)} fill="none" stroke={CRAFT} strokeWidth="2" vectorEffect="non-scaling-stroke" data-testid="ds-track-past" />
              <circle cx={panorama.frame.originX} cy={panorama.frame.originY} r="6" fill="#fde68a" />
              {endXY ? <g data-testid="ds-patched-end-marker" data-tdb-seconds={craft.patchedConicEndTdbS ?? undefined}>
                <path d={`M ${endXY[0]} ${endXY[1] - 8} L ${endXY[0] + 8} ${endXY[1]} L ${endXY[0]} ${endXY[1] + 8} L ${endXY[0] - 8} ${endXY[1]} Z`}
                  fill="none" stroke="#fcd34d" strokeWidth="2" />
              </g> : null}
              <g fontSize="17" fill="#cbd5e1">
                {data.planets.map((planet) => {
                  const state = sampleAt(planet.heliocentric, t);
                  if (!state) return null;
                  const [px, py] = toScreen(panorama.frame, eclipticXY(m, state));
                  return <g key={planet.id}>
                    <circle cx={px} cy={py} r="5" fill={BODY_COLORS[planet.id] ?? "#94a3b8"} data-testid="ds-planet-marker" data-body={planet.id} />
                    <text x={px + 8} y={py - 8}>{bodyNameCn(planet.id)}</text>
                  </g>;
                })}
              </g>
              {craftXY ? <circle cx={craftXY[0]} cy={craftXY[1]} r="6" fill="#020617" stroke={CRAFT} strokeWidth="3" data-testid="ds-craft-marker" /> : null}
            </svg>

            <div className="mt-4 border-t border-white/10 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="ds-date" className="text-sm text-slate-400">日期 · TDB</label>
                <span className="text-xs text-slate-400">第 {day + 1} / {cruise.nodes.length} 日</span>
              </div>
              <output htmlFor="ds-date" className="mt-2 block break-words font-mono text-sm text-cyan-100" data-testid="ds-cursor" data-tdb-seconds={t}>{calendar(t)}</output>
              <input id="ds-date" type="range" min={0} max={lastDay} step={1} value={day} aria-valuetext={calendar(t)}
                onChange={(e) => setT(cruiseStart + Number(e.target.value) * cruise.stepS)}
                className="mt-1 block h-11 w-full min-w-0 accent-cyan-300" data-testid="ds-date-slider" />
              <div className="flex flex-wrap gap-2">
                <button type="button" className={BUTTON} onClick={() => setT(cruiseStart + Math.max(0, day - 1) * cruise.stepS)} disabled={t <= cruiseStart} aria-label="前一日">←</button>
                <button type="button" className={BUTTON} onClick={() => setT(cruiseStart + Math.min(lastDay, day + 1) * cruise.stepS)} disabled={day === lastDay} aria-label="后一日">→</button>
              </div>
            </div>
          </section>

          <CloseUp data={data} flyby={flyby} t={t} setT={setT} />
        </div>

        <div className="grid items-start gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
          <div className="min-w-0 space-y-5">
            <section className={`${PANEL} space-y-3 p-4`} aria-labelledby="ds-hud-title" data-testid="ds-hud">
              <h2 id="ds-hud-title" className="font-medium">此刻</h2>
              <dl className="space-y-2 text-sm leading-6">
                <div><dt className="text-slate-400">轨迹段</dt><dd data-testid="ds-segment">{segment}</dd></div>
                <div><dt className="text-slate-400">距太阳</dt><dd className="font-mono text-cyan-100">{craftState ? `${num(norm(craftState) / AU_KM, 3)} au · ${num(norm(craftState))} km` : "—"}</dd></div>
                <div><dt className="text-slate-400">日心速度</dt><dd className="font-mono text-cyan-100">{craftState ? `${num(norm(craftState.slice(3)), 3)} km/s` : "—"}</dd></div>
              </dl>
            </section>
            <section className={`${PANEL} space-y-2 p-4`} aria-labelledby="ds-events-title">
              <h2 id="ds-events-title" className="font-medium">事件</h2>
              <ul className="space-y-1">
                {data.events.map((event) => (
                  <li key={event.id}>
                    <button type="button" onClick={() => setT(event.tdb.secondsSinceJ2000)} aria-current={event.tdb.secondsSinceJ2000 === t ? "true" : undefined}
                      data-testid="ds-event" data-event-id={event.id}
                      className={`${BUTTON} flex w-full flex-col items-start py-1.5 text-left ${event.tdb.secondsSinceJ2000 === t ? "border-cyan-300/60 bg-cyan-300/10" : ""}`}>
                      <span className="text-slate-200">{eventLabel(event)}</span>
                      <span className="font-mono text-xs text-slate-400">{calendar(event.tdb.secondsSinceJ2000, false)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="text-xs leading-5 text-slate-500">发射早于档案的第一个日心状态，跳到发射时只显示行星，不画航天器。</p>
            </section>
          </div>

          <section className="min-w-0 space-y-3" aria-labelledby="ds-flybys-title">
            <h2 id="ds-flybys-title" className="font-medium">飞越：Horizons 与公布值</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {data.flybys.map((f) => <FlybyCard key={f.id} flyby={f} active={flyby?.id === f.id} onJump={() => setT(f.closestApproachTdb.secondsSinceJ2000)} />)}
            </div>
            <p className="text-xs leading-5 text-slate-500">
              差值为 Horizons 减公布值，公布 UTC 先换算到 TDB 再相减。{data.flybys.some((f) => f.nBody) ? "N 体一栏：从最近点前 30 天的 Horizons 状态出发、只计太阳和九个行星系统点质量传播到后 30 天，与 Horizons 的日心位置差；飞越段 Horizons 本身是拼接圆锥曲线，所以它只说明两者差多少，不是精度。" : ""}
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}

function FlybyCard({ flyby: f, active, onJump }: { flyby: ViewFlyby; active: boolean; onJump: () => void }) {
  return (
    <article className={`${PANEL} space-y-2 p-4 ${active ? "border-cyan-300/50" : ""}`} data-testid="ds-flyby-card" data-flyby={f.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{bodyNameCn(f.body)}</h3>
        <button type="button" className={BUTTON} onClick={onJump} data-testid="ds-flyby-jump" data-flyby={f.id}>跳到最近点</button>
      </div>
      <p className="font-mono text-xs text-slate-400">{calendar(f.closestApproachTdb.secondsSinceJ2000)}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm leading-6">
        <dt className="text-slate-400">中心距</dt><dd className="break-words font-mono text-cyan-100">{num(f.closestApproachKm, 1)} km</dd>
        <dt className="text-slate-400">高度</dt><dd className="break-words font-mono">{f.altitudeKm === null ? "—" : `${num(f.altitudeKm, 1)} km`}</dd>
        <dt className="text-slate-400">相对速度</dt><dd className="font-mono">{num(f.relativeSpeedKmPerSec, 3)} km/s</dd>
        <dt className="text-slate-400">公布</dt><dd className="break-words font-mono text-amber-100">{num(f.published.distanceKm, 1)} km<br />{f.published.utc.replace("T", " ").replace("Z", " UTC")}</dd>
        <dt className="text-slate-400">差值</dt><dd className="break-words font-mono">{signed(f.differenceFromPublished.distanceKm, 1)} km · {signed(f.differenceFromPublished.timeS, 1)} s</dd>
        <dt className="text-slate-400">日心速度</dt><dd className="break-words font-mono">{num(f.heliocentricSpeedKmPerSec.before, 2)} → {num(f.heliocentricSpeedKmPerSec.after, 2)} km/s<span className="text-xs text-slate-500">（±{f.heliocentricSpeedKmPerSec.atDays} 天）</span></dd>
        {f.nBody ? <><dt className="text-slate-400">N 体</dt><dd className="break-words font-mono text-slate-400">最近点 {num(f.nBody.atClosestApproachKm)} km · 窗口最大 {num(f.nBody.maxKm)} km</dd></> : null}
      </dl>
      <a href={f.published.source} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-xs text-amber-200 hover:underline">公布值来源 ↗</a>
    </article>
  );
}

function CloseUp({ data, flyby, t, setT }: { data: DeepSpaceViewData; flyby: ViewFlyby | null; t: number; setT: (t: number) => void }) {
  const m = data.eclipticFromIcrf;
  const satellites = useMemo(() => flyby ? data.satellites.filter((s) => s.flybyIds.includes(flyby.id)) : [], [flyby, data.satellites]);
  // Frame per flyby (independent of the clock): body at the centre, closest approach and any drawn moon inside.
  const view = useMemo(() => {
    if (!flyby) return null;
    const [w0, w1] = flybyWindow(flyby);
    const moonTracks = satellites.map((s) => ({ s, track: tableTimes(s.table).filter((p) => p.t >= w0 && p.t <= w1) }));
    const moonReach = Math.max(0, ...moonTracks.flatMap(({ track }) => track.map((p) => Math.hypot(...eclipticXY(m, p.node)))));
    const frame: PlotFrame = centredFrame(closeUpHalfExtentKm(flyby, moonReach), BOX);
    const track = encounterTrack(flyby).map((p) => ({ t: p.t, xy: toScreen(frame, eclipticXY(m, p.node)) }));
    return { frame, track, moonTracks: moonTracks.map(({ s, track: mt }) => ({ s, xy: mt.map((p) => toScreen(frame, eclipticXY(m, p.node))) })) };
  }, [flyby, satellites, m]);

  if (!flyby || !view) {
    return (
      <section className={`${PANEL} space-y-3 p-3 sm:p-4`} aria-labelledby="ds-closeup-title" data-testid="ds-closeup-idle">
        <h2 id="ds-closeup-title" className="text-base font-medium">飞越近景</h2>
        <p className="text-sm leading-6 text-slate-400">时钟进入飞越前后约 5 天（行星中心逐小时表的覆盖）时，这里显示以该天体为中心的近景。也可以直接跳到最近点：</p>
        <div className="flex flex-wrap gap-2">
          {data.flybys.map((f) => <button key={f.id} type="button" className={BUTTON} onClick={() => setT(f.closestApproachTdb.secondsSinceJ2000)}>{bodyNameCn(f.body)}</button>)}
        </div>
      </section>
    );
  }
  const { frame } = view;
  const ca = flyby.closestApproachTdb.secondsSinceJ2000;
  const [w0, w1] = flybyWindow(flyby);
  const state = flybyState(flyby, t);
  const craftXY = state ? toScreen(frame, eclipticXY(m, state)) : null;
  const split = nodesBefore(view.track, t);
  const past = view.track.slice(0, split).map((p) => p.xy);
  const future = view.track.slice(split).map((p) => p.xy);
  if (craftXY) { past.push(craftXY); future.unshift(craftXY); }
  const caState = flybyState(flyby, ca);
  const caXY = caState ? toScreen(frame, eclipticXY(m, caState)) : null;
  const radiusPx = (flyby.bodyRadiusKm ?? 0) * frame.scale;
  const minMin = Math.ceil((w0 - ca) / 60), maxMin = Math.floor((w1 - ca) / 60);
  const offsetMin = Math.max(minMin, Math.min(maxMin, Math.round((t - ca) / 60)));
  const distanceKm = state ? norm(state) : null;
  const name = bodyNameCn(flyby.body);
  const clipId = `ds-closeup-clip-${flyby.id}`;

  return (
    <section className={`${PANEL} p-3 sm:p-4`} aria-labelledby="ds-closeup-title">
      <h2 id="ds-closeup-title" className="text-base font-medium">飞越近景 · 以{name}为中心</h2>
      <div className="my-3 flex flex-wrap gap-x-5 gap-y-2 text-xs leading-5 text-slate-400">
        <span>黄道面投影，{flyby.bodyRadiusKm === null ? `${name}是不规则天体，只标中心` : `${name}按半径 ${num(flyby.bodyRadiusKm, flyby.bodyRadiusKm % 1 ? 1 : 0)} km 画球体（投影圆盘，无贴图）`}</span>
        <span><span className="text-white">✕</span> 最近点</span>
      </div>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="block h-auto w-full max-w-full" role="img"
        aria-label={`以${name}为中心的飞越近景，含航天器轨迹、最近点和当前位置`}
        data-testid="ds-closeup" data-flyby={flyby.id} data-scale={frame.scale} data-origin-x={frame.originX} data-origin-y={frame.originY}>
        <defs><clipPath id={clipId}><rect x={BOX.left} y={BOX.top} width={BOX.right - BOX.left} height={BOX.bottom - BOX.top} /></clipPath></defs>
        <rect x={BOX.left} y={BOX.top} width={BOX.right - BOX.left} height={BOX.bottom - BOX.top} fill="#020617" stroke="#334155" />
        <g clipPath={`url(#${clipId})`}>
          {view.moonTracks.map(({ s, xy }) => <polyline key={s.id} points={points(xy)} fill="none" stroke={BODY_COLORS[s.id] ?? "#94a3b8"} strokeOpacity="0.35" vectorEffect="non-scaling-stroke" />)}
          <circle cx={frame.originX} cy={frame.originY} r={Math.max(1.5, radiusPx)} fill={BODY_COLORS[flyby.body] ?? "#94a3b8"} fillOpacity="0.85" data-testid="ds-closeup-body" data-radius-px={radiusPx} />
          <polyline points={points(future)} fill="none" stroke={CRAFT} strokeOpacity="0.3" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          <polyline points={points(past)} fill="none" stroke={CRAFT} strokeWidth="2" vectorEffect="non-scaling-stroke" data-testid="ds-closeup-track-past" />
          {caXY ? <g data-testid="ds-closeup-ca-marker" stroke="#f8fafc" strokeWidth="2">
            <line x1={caXY[0] - 7} y1={caXY[1] - 7} x2={caXY[0] + 7} y2={caXY[1] + 7} />
            <line x1={caXY[0] - 7} y1={caXY[1] + 7} x2={caXY[0] + 7} y2={caXY[1] - 7} />
          </g> : null}
          {satellites.map((s) => {
            const moon = sampleAt(s.table, t);
            if (!moon) return null;
            const [sx, sy] = toScreen(frame, eclipticXY(m, moon));
            return <g key={s.id}>
              <circle cx={sx} cy={sy} r={Math.max(3, (s.radiusKm ?? 0) * frame.scale)} fill={BODY_COLORS[s.id] ?? "#94a3b8"} data-testid="ds-closeup-satellite-marker" data-body={s.id} />
              <text x={sx + 8} y={sy - 8} fontSize="17" fill="#cbd5e1">{bodyNameCn(s.id)}</text>
            </g>;
          })}
          {craftXY ? <circle cx={craftXY[0]} cy={craftXY[1]} r="6" fill="#020617" stroke={CRAFT} strokeWidth="3" data-testid="ds-closeup-craft-marker" /> : null}
        </g>
        <text x={BOX.left + 10} y={BOX.bottom - 12} fontSize="16" fill="#64748b">视野宽 {num((BOX.right - BOX.left) / frame.scale)} km</text>
      </svg>
      <div className="mt-4 border-t border-white/10 pt-4">
        <label htmlFor="ds-encounter" className="text-sm text-slate-400">距最近点</label>
        <output htmlFor="ds-encounter" className="mt-1 block font-mono text-sm text-cyan-100" data-testid="ds-encounter-offset">{offsetLabel(t - ca)}</output>
        <input id="ds-encounter" type="range" min={minMin} max={maxMin} step={1} value={offsetMin} aria-valuetext={offsetLabel(t - ca)}
          onChange={(e) => setT(ca + Number(e.target.value) * 60)} className="mt-1 block h-11 w-full min-w-0 accent-cyan-300" data-testid="ds-encounter-slider" />
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm leading-6">
          <dt className="text-slate-400">距{name}中心</dt><dd className="font-mono text-cyan-100" data-testid="ds-closeup-distance">{distanceKm === null ? "—" : `${num(distanceKm, 1)} km`}</dd>
          <dt className="text-slate-400">高度</dt><dd className="font-mono">{distanceKm === null || flyby.bodyRadiusKm === null ? "—" : `${num(distanceKm - flyby.bodyRadiusKm, 1)} km`}</dd>
          <dt className="text-slate-400">离黄道面</dt><dd className="font-mono" data-testid="ds-closeup-out-of-plane">{state ? `${num(m[2][0] * state[0] + m[2][1] * state[1] + m[2][2] * state[2], 1)} km` : "—"}</dd>
          <dt className="text-slate-400">相对速度</dt><dd className="font-mono">{state ? `${num(norm(state.slice(3)), 3)} km/s` : "—"}</dd>
        </dl>
        <p className="mt-2 text-xs leading-5 text-slate-500">轨迹在最近点前后 3 小时内取逐分钟节点，其余取逐小时节点。滑块按分钟移动。“离黄道面”是投影丢掉的法向分量（黄道 z，北为正）。</p>
      </div>
    </section>
  );
}
