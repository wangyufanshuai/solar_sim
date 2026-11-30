"use client";
/**
 * Roadmap F5-v: /flight/windows — the Earth → Mars launch-window C3 heatmap and the refined-transfer
 * preview, both from Codex's F5 outputs (see launchWindowPlot.ts for the colour mapping and the
 * projection, scripts/flight/f5-window-assets.mts for the data).
 *
 * Heatmap: x = departure date (14-day grid), y = flight time (10-day grid), one rectangle per cell;
 * hover shows the cell's values, click selects it. The published grid minimum is ringed. Cells
 * without a Lambert solution would be hatched grey (this grid has none).
 * Preview: the DE440 orbits of Earth and the Mars barycentre (one revolution each from departure),
 * the full-ephemeris refined transfer of the grid minimum, and the three positions at the day chosen
 * on the slider. The grid minimum's refined transfer is precomputed (scripts/flight/f5-window-assets.mts).
 * F5-w: clicking a cell (or the button for the current selection) sends it to Codex's refinement
 * worker (windowRefinement.ts). The panel shows the request's state — queued while the DE440 kernel
 * downloads and is verified, computing (with a cancel button), then the outcome — and a converged
 * result's refined C3 and v∞ next to, never in place of, the screening values. Converged results of
 * the session fill a "精化 C3" column in the table. When the selected cell has a converged worker
 * result, the preview draws that transfer instead; the page loads no planet ephemeris of its own, so
 * for it only the craft path is drawn, its first and last points standing for Earth at departure and
 * Mars at arrival (they agree to the arrival residual shown), and the moving planet dots are left out.
 */
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { de440Manifest, DE440S_METADATA, loadDe440Asset } from "../../lib/astro/de440Asset";
import { createLambertRefinementWorkerService, type LambertRefinementWorkerResult } from "../../lib/flight/lambertRefinementWorkerService";
import { EPHEMERIS_URL } from "./flightEphemeris";
import { CellRefinementController, sameKernel, type RefinementState } from "./windowRefinement";
import {
  C3_MAX, C3_MIN, C3_RAMP, c3Color, c3RampPosition, dateLabel, eclipticXYAu, gridCell, lowestC3Index,
  type GridCell, type LaunchWindowGridData, type TransferData,
} from "./launchWindowPlot";

const SURFACE = "#1a1a19";
const TEXT = { primary: "#f0efec", secondary: "#c3c2b7", muted: "#8f8e86" };
/** categorical slots 1–3 of the reference palette, dark steps: Earth, transfer, Mars */
const SERIES = { earth: "#3987e5", craft: "#d95926", mars: "#199e70" };
const CELL_W = 6, CELL_H = 12, M = { left: 52, top: 10, right: 12, bottom: 34 };
const C3_TICKS = [8, 10, 15, 20, 30, 50, 100];
const WINDOW_TABS = [
  { id: "map", label: "发射窗口" },
  { id: "transfer", label: "转移预览" },
  { id: "table", label: "最低 C3" },
] as const;

function Heatmap({ grid, selected, onSelect }: { grid: LaunchWindowGridData; selected: GridCell; onSelect: (c: GridCell) => void }) {
  const nd = grid.departureUtc.length, nt = grid.timeOfFlightDays.length;
  const W = nd * CELL_W, H = nt * CELL_H;
  const [hover, setHover] = useState<GridCell | null>(null);
  const rects = useMemo(() => {
    const out: { x: number; y: number; fill: string | null; i: number }[] = [];
    for (let d = 0; d < nd; d++) for (let t = 0; t < nt; t++) {
      const i = d * nt + t;
      out.push({ x: d * CELL_W, y: H - (t + 1) * CELL_H, fill: c3Color(grid.c3Km2PerSec2[i] ?? null), i });
    }
    return out;
  }, [grid, nd, nt, H]);
  const yearTicks = useMemo(() => {
    const out: { x: number; label: string }[] = [];
    grid.departureUtc.forEach((u, d) => { const prev = grid.departureUtc[d - 1]; if (!prev || prev.slice(0, 4) !== u.slice(0, 4)) out.push({ x: d * CELL_W, label: u.slice(0, 4) }); });
    return out;
  }, [grid]);
  const cellFromEvent = (e: React.MouseEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const d = Math.floor(((e.clientX - r.left) / r.width) * nd), t = nt - 1 - Math.floor(((e.clientY - r.top) / r.height) * nt);
    return d >= 0 && d < nd && t >= 0 && t < nt ? gridCell(grid, d, t) : null;
  };
  const best = gridCell(grid, Math.floor(grid.bestIndex / nt), grid.bestIndex % nt);
  const ring = (c: GridCell, color: string, testid: string) => (
    <rect data-testid={testid} x={c.d * CELL_W - 2} y={H - (c.t + 1) * CELL_H - 2} width={CELL_W + 4} height={CELL_H + 4} fill="none" stroke={color} strokeWidth={2} rx={2} pointerEvents="none" />
  );
  return (
    <div className="relative max-lg:w-max">
      <svg width={W + M.left + M.right} height={H + M.top + M.bottom} data-testid="window-heatmap" role="img" aria-label="地火发射窗口 C3 热力图">
        <defs>
          <pattern id="no-solution" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="4" height="4" fill="#383835" /><line x1="0" y1="0" x2="0" y2="4" stroke="#6b6a64" strokeWidth="1.5" />
          </pattern>
        </defs>
        <g transform={`translate(${M.left},${M.top})`}>
          <g shapeRendering="crispEdges">
            {rects.map((r) => <rect key={r.i} x={r.x} y={r.y} width={CELL_W} height={CELL_H} fill={r.fill ?? "url(#no-solution)"} />)}
          </g>
          {ring(best, TEXT.primary, "window-best")}
          {selected.index !== best.index ? ring(selected, SERIES.craft, "window-selected") : null}
          {/* axes: recessive ticks and labels in text ink */}
          {yearTicks.map((tk) => (
            <g key={tk.label} transform={`translate(${tk.x},${H})`}>
              <line y2={5} stroke={TEXT.muted} />
              <text y={18} fill={TEXT.secondary} fontSize={11} textAnchor="start">{tk.label}</text>
            </g>
          ))}
          {grid.timeOfFlightDays.map((tof, t) => tof % 50 === 0 ? (
            <g key={tof} transform={`translate(0,${H - (t + 0.5) * CELL_H})`}>
              <line x1={-5} stroke={TEXT.muted} />
              <text x={-8} dy="0.32em" fill={TEXT.secondary} fontSize={11} textAnchor="end">{tof}</text>
            </g>
          ) : null)}
          <text x={W / 2} y={H + 31} fill={TEXT.muted} fontSize={11} textAnchor="middle">出发日期（UTC，每 14 天一格）</text>
          <text transform={`translate(${-40},${H / 2}) rotate(-90)`} fill={TEXT.muted} fontSize={11} textAnchor="middle">飞行时间（天）</text>
          {/* hit target over the whole plot */}
          <rect width={W} height={H} fill="transparent" data-testid="window-heatmap-hit"
            onMouseMove={(e) => setHover(cellFromEvent(e))} onMouseLeave={() => setHover(null)}
            onClick={(e) => { const c = cellFromEvent(e); if (c) onSelect(c); }} style={{ cursor: "crosshair" }} />
        </g>
      </svg>
      {hover ? (
        <div className="pointer-events-none absolute z-10 rounded border border-white/15 px-2 py-1 text-[11px] leading-4 max-lg:hidden" data-testid="window-tooltip"
          style={{ left: Math.min(M.left + hover.d * CELL_W + 12, W - 120), top: M.top + H - (hover.t + 1) * CELL_H - 64, background: SURFACE, color: TEXT.primary }}>
          <CellText c={hover} />
        </div>
      ) : null}
    </div>
  );
}

function CellText({ c }: { c: GridCell }) {
  return (
    <>
      <div>出发 {dateLabel(c.departureUtc)} → 到达 {dateLabel(c.arrivalUtc)}（{c.timeOfFlightDays} 天）</div>
      {c.c3 === null ? <div>无解：{c.status}{c.reason ? `（${c.reason}）` : ""}</div> : (
        <div style={{ color: TEXT.secondary }}>C3 {c.c3.toFixed(3)} km²/s² · 出发 v∞ {c.departureVInf!.toFixed(3)} · 到达 v∞ {c.arrivalVInf!.toFixed(3)} km/s</div>
      )}
    </>
  );
}

function ColorBar() {
  const W = 260, H = 10;
  const pos = (c3: number) => c3RampPosition(c3) * W;
  return (
    <div className="text-[11px]" style={{ color: TEXT.secondary }} data-testid="window-colorbar">
      <div className="mb-1">C3（km²/s²，对数刻度）：越亮代价越低；≥ {C3_MAX} 同为最暗</div>
      <svg width={W + 20} height={H + 18}>
        <defs>
          <linearGradient id="c3-ramp">{C3_RAMP.map((c, i) => <stop key={c} offset={i / (C3_RAMP.length - 1)} stopColor={c} />)}</linearGradient>
        </defs>
        <g transform="translate(6,0)">
          <rect width={W} height={H} fill="url(#c3-ramp)" rx={2} />
          {C3_TICKS.map((c) => (
            <g key={c} transform={`translate(${pos(c)},${H})`}>
              <line y2={4} stroke={TEXT.muted} />
              <text y={15} fill={TEXT.secondary} fontSize={10} textAnchor="middle">{c === C3_MAX ? `≥${c}` : c}</text>
            </g>
          ))}
        </g>
      </svg>
      <div className="mt-1 flex items-center gap-1"><svg width={14} height={10}><rect width={14} height={10} fill="url(#no-solution)" /></svg> 无 Lambert 解（不是低代价）</div>
    </div>
  );
}

const PREVIEW = 420, SPAN_AU = 1.75;
const toPx = ([x, y]: [number, number]): [number, number] => [PREVIEW / 2 + (x / SPAN_AU) * (PREVIEW / 2), PREVIEW / 2 - (y / SPAN_AU) * (PREVIEW / 2)];
const path = (pts: number[][]) => pts.map((p, i) => { const [x, y] = toPx(eclipticXYAu(p)); return `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`; }).join("");

/** a transfer the preview can draw; planet positions at the craft epochs only when the page has them */
type PreviewTransfer = Pick<TransferData, "departureUtc" | "arrivalUtc" | "craft" | "earthOrbit" | "marsOrbit"> & {
  earthAtCraftEpochs: number[][] | null; marsAtCraftEpochs: number[][] | null;
};

const DAY_S = 86400;
/** a worker result as a preview: daily samples (and the last one), the static Earth / Mars orbits */
function workerTransfer(r: LambertRefinementWorkerResult, cell: GridCell, base: TransferData): PreviewTransfer | null {
  const samples = r.result?.trajectory.samples;
  if (!samples?.length) return null;
  const t0 = samples[0]!.tdb.secondsSinceJ2000;
  const kept = samples.filter((s, i) => i === samples.length - 1 || Math.round(s.tdb.secondsSinceJ2000 - t0) % DAY_S === 0);
  return {
    departureUtc: cell.departureUtc, arrivalUtc: cell.arrivalUtc,
    craft: { tdb: kept.map((s) => s.tdb.secondsSinceJ2000), posKm: kept.map((s) => [...s.pos]) },
    earthAtCraftEpochs: null, marsAtCraftEpochs: null, earthOrbit: base.earthOrbit, marsOrbit: base.marsOrbit,
  };
}

function TransferPreview({ tr }: { tr: PreviewTransfer }) {
  const last = tr.craft.tdb.length - 1;
  const [k, setK] = useState(last);
  const craftPath = useMemo(() => path(tr.craft.posKm), [tr]);
  const flown = useMemo(() => path(tr.craft.posKm.slice(0, k + 1)), [tr, k]);
  const at = (p: number[]) => toPx(eclipticXYAu(p));
  const dot = (p: number[], color: string, r: number, hollow = false, testid?: string) => {
    const [x, y] = at(p);
    return <circle data-testid={testid} cx={x} cy={y} r={r} fill={hollow ? SURFACE : color} stroke={hollow ? color : SURFACE} strokeWidth={2} />;
  };
  const label = (p: number[], text: string, dx: number, dy: number) => { const [x, y] = at(p); return <text x={x + dx} y={y + dy} fill={TEXT.primary} fontSize={11}>{text}</text>; };
  // without planet positions the path's own end points stand for Earth at departure and Mars at arrival
  const earth0 = tr.earthAtCraftEpochs?.[0] ?? tr.craft.posKm[0]!, marsEnd = tr.marsAtCraftEpochs?.[last] ?? tr.craft.posKm[last]!;
  // elapsed TDB seconds rounded to whole seconds before the UTC label (the TDB−UTC periodic term is < 2 ms)
  const dayUtc = new Date(Date.parse(tr.departureUtc) + Math.round(tr.craft.tdb[k]! - tr.craft.tdb[0]!) * 1000).toISOString();
  return (
    <div>
      <svg width={PREVIEW} height={PREVIEW} viewBox={`0 0 ${PREVIEW} ${PREVIEW}`} className="max-lg:h-auto max-lg:max-w-full" data-testid="window-transfer" role="img" aria-label="精化地火转移，黄道北极俯视" style={{ background: SURFACE, borderRadius: 4 }}>
        <path d={path(tr.earthOrbit)} fill="none" stroke={SERIES.earth} strokeOpacity={0.45} strokeWidth={1} />
        <path d={path(tr.marsOrbit)} fill="none" stroke={SERIES.mars} strokeOpacity={0.45} strokeWidth={1} />
        <path d={craftPath} fill="none" stroke={SERIES.craft} strokeOpacity={0.35} strokeWidth={2} strokeDasharray="4 3" />
        <path d={flown} fill="none" stroke={SERIES.craft} strokeWidth={2} data-testid="window-transfer-path" />
        <circle cx={PREVIEW / 2} cy={PREVIEW / 2} r={5} fill="#e8c46a" />
        <text x={PREVIEW / 2 + 8} y={PREVIEW / 2 + 4} fill={TEXT.secondary} fontSize={11}>太阳</text>
        {dot(earth0, SERIES.earth, 4, true)}
        {dot(marsEnd, SERIES.mars, 4, true)}
        {label(earth0, `出发 ${dateLabel(tr.departureUtc)}`, 8, 14)}
        {label(marsEnd, `到达 ${dateLabel(tr.arrivalUtc)}`, 8, -8)}
        {tr.earthAtCraftEpochs ? dot(tr.earthAtCraftEpochs[k]!, SERIES.earth, 5, false, "window-earth-now") : null}
        {tr.marsAtCraftEpochs ? dot(tr.marsAtCraftEpochs[k]!, SERIES.mars, 5, false, "window-mars-now") : null}
        {dot(tr.craft.posKm[k]!, SERIES.craft, 5, false, "window-craft-now")}
      </svg>
      <div className="mt-1 flex flex-wrap gap-3 text-[11px]" style={{ color: TEXT.secondary }}>
        <span><span style={{ color: SERIES.earth }}>●</span> 地球</span>
        <span><span style={{ color: SERIES.craft }}>●</span> 精化转移（虚线：未到达部分）</span>
        <span><span style={{ color: SERIES.mars }}>●</span> 火星系统质心</span>
        <span>空心：出发时地球、到达时火星</span>
        {tr.earthAtCraftEpochs ? null : <span data-testid="window-no-planets">此转移只画航天器：页面不加载行星星历，所以不画移动的行星点；空心点是转移路径的首末点</span>}
      </div>
      <label className="mt-2 flex items-center gap-2 text-[11px]" style={{ color: TEXT.secondary }}>
        <span className="w-44 font-mono" data-testid="window-day">第 {Math.round((tr.craft.tdb[k]! - tr.craft.tdb[0]!) / 86400)} 天 · {dateLabel(dayUtc)}</span>
        <input type="range" min={0} max={last} step={1} value={k} onChange={(e) => setK(Number(e.target.value))} aria-label="转移时间" className="flex-1 max-lg:h-10 max-lg:min-w-0" />
      </label>
    </div>
  );
}

const fmt = (x: number, d = 3) => x.toFixed(d);

function RefinementStatus({ state, cell, onRefine, onCancel }: { state: RefinementState; cell: GridCell; onRefine: () => void; onCancel: () => void }) {
  const live = state.phase === "queued" || state.phase === "computing";
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => tick((n) => n + 1), 200);
    return () => window.clearInterval(id);
  }, [live]);
  const mine = state.phase !== "idle" && state.cellIndex === cell.index;
  const button = (text: string, onClick: () => void, testid: string) => (
    <button type="button" onClick={onClick} data-testid={testid} className="ml-2 rounded border border-white/20 px-1.5 hover:bg-white/10 max-lg:my-1 max-lg:min-h-10 max-lg:min-w-10">{text}</button>
  );
  const seconds = (since: number) => ((performance.now() - since) / 1000).toFixed(1);
  let body: React.ReactNode = null;
  if (!mine) body = <>精化：点任意格点即开始（首次需下载并校验 DE440，{(DE440S_METADATA.byteLength / 1e6).toFixed(1)} MB）{button("精化此格点", onRefine, "window-refine")}</>;
  else if (state.phase === "queued") body = <>排队：下载并校验 DE440、启动 worker… {seconds(state.since)} s{button("取消", onCancel, "window-refine-cancel")}</>;
  else if (state.phase === "computing") body = <>计算中（worker：DOP853 日心积分 + 射击修正）… {seconds(state.since)} s{button("取消", onCancel, "window-refine-cancel")}</>;
  else if (state.phase === "cancelled") body = <>已取消，结果不会显示{button("重新计算", onRefine, "window-refine")}</>;
  else if (state.phase === "failed") body = <span className="text-red-300">精化失败：{state.message}{button("重试", onRefine, "window-refine")}</span>;
  else if (state.phase === "done") {
    const r = state.result, res = r.result;
    if (r.status === "converged" && res) {
      body = (
        <>
          <div>精化 C3 <span style={{ color: TEXT.primary }} data-testid="window-refined-c3">{fmt(res.refinedDepartureC3Km2PerSec2)}</span> km²/s²（初筛 {cell.c3 !== null ? fmt(cell.c3) : "—"}）· 出发 v∞ {fmt(res.departureVInfKmPerSec)} · 到达 v∞ {fmt(res.arrivalVInfKmPerSec)} km/s</div>
          <div>到达残差 {(res.arrivalPositionErrorKm * 1000).toFixed(2)} m · 修正 {res.correctionIterations} 次 · {r.cacheHit ? "缓存" : `${(state.elapsedMs / 1000).toFixed(1)} s`} · {r.kernelRevision}</div>
        </>
      );
    } else if (r.status === "not-converged") body = <>未收敛：{r.message ?? ""}{res ? `，到达残差 ${fmt(res.arrivalPositionErrorKm, 1)} km` : ""}；只有收敛结果才画精化转移</>;
    else if (r.status === "no-lambert-solution") body = <>无 Lambert 解：{r.message ?? ""}</>;
    else body = <span className="text-red-300">精化出错：{r.message ?? ""}</span>;
  }
  return (
    <div className="mt-1 border-t border-white/10 pt-1" style={{ color: TEXT.secondary }} data-testid="window-refine-state"
      data-phase={mine ? state.phase : "idle"} data-status={mine && state.phase === "done" ? state.result.status : ""}>
      {body}
    </div>
  );
}

export default function LaunchWindowView() {
  const [data, setData] = useState<{ grid: LaunchWindowGridData; transfer: TransferData } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<GridCell | null>(null);
  const [narrowTab, setNarrowTab] = useState<(typeof WINDOW_TABS)[number]["id"]>("map");
  const scrollRef = useRef<HTMLDivElement>(null);
  // F5-w: one refinement controller per page; the kernel and the worker are built on the first request
  const [refineState, setRefineState] = useState<RefinementState>({ phase: "idle" });
  const [refined, setRefined] = useState<ReadonlyMap<number, LambertRefinementWorkerResult>>(new Map());
  const controller = useRef<CellRefinementController | null>(null);
  const gridRevision = useRef<string | null>(null);
  useEffect(() => {
    const c = new CellRefinementController(
      async () => {
        const manifest = de440Manifest(EPHEMERIS_URL);
        if (!sameKernel(gridRevision.current, manifest)) throw new Error(`网格内核 ${gridRevision.current} 与 DE440 资产 ${manifest.revision} 不一致`);
        // the grid's name for the kernel, as Codex's interface asks (f5-refinement-worker.md)
        return createLambertRefinementWorkerService(await loadDe440Asset(manifest), gridRevision.current!);
      },
      (s) => { setRefineState(s); setRefined(new Map(c.refined)); },
    );
    controller.current = c;
    const w = window as unknown as { __windowRefinement?: unknown };
    // F5-w check: controller state and the session's converged results
    w.__windowRefinement = { state: () => c.state, refined: () => [...c.refined.values()] };
    return () => { c.dispose(); delete w.__windowRefinement; };
  }, []);
  useEffect(() => {
    Promise.all([import("./data/f5-launch-windows.json"), import("./data/f5-earth-mars-transfer.json")])
      .then(([g, t]) => {
        const grid = g.default as unknown as LaunchWindowGridData;
        gridRevision.current = grid.kernelRevision;
        setData({ grid, transfer: t.default as unknown as TransferData });
        setSelected(gridCell(grid, Math.floor(grid.bestIndex / grid.timeOfFlightDays.length), grid.bestIndex % grid.timeOfFlightDays.length));
      })
      .catch((e: unknown) => setError(String(e)));
  }, []);
  const lowest = useMemo(() => {
    if (!data) return [];
    const g = data.grid, nt = g.timeOfFlightDays.length;
    return g.c3Km2PerSec2.map((c, i) => ({ c, i })).filter((x) => x.c !== null).sort((a, b) => a.c! - b.c!).slice(0, 12)
      .map((x) => gridCell(g, Math.floor(x.i / nt), x.i % nt));
  }, [data]);
  if (error) return <div className="p-6 text-sm text-red-300">数据加载失败：{error}</div>;
  if (!data || !selected) return <div className="flex h-[100dvh] items-center justify-center bg-black text-sm text-slate-400">加载发射窗口…</div>;
  const { grid, transfer } = data;
  const isBest = selected.index === grid.bestIndex;
  const pick = (c: GridCell) => { setSelected(c); void controller.current?.request(c); };
  const own = refined.get(selected.index);
  const ownPreview = own ? workerTransfer(own, selected, transfer) : null;
  const shown = ownPreview ? own?.result ?? null : null;
  const computedBest = lowestC3Index(grid);
  return (
    <main className="min-h-[100dvh] bg-black p-5 text-[12px] max-lg:flex max-lg:h-[100dvh] max-lg:flex-col max-lg:overflow-hidden max-lg:p-0" style={{ color: TEXT.primary }}>
      <div ref={scrollRef} className="max-lg:min-h-0 max-lg:flex-1 max-lg:overflow-y-auto max-lg:overscroll-contain max-lg:p-3 lg:contents" data-window-scroll>
        <div className="mb-3 flex items-baseline gap-4 max-lg:items-center max-lg:justify-between max-lg:gap-2" data-testid="window-header">
          <h1 className="text-[15px]">地球 → 火星发射窗口（F5 · Lambert C3 初筛与全星历精化）</h1>
          <Link href="/flight" className="text-cyan-300 hover:underline max-lg:inline-flex max-lg:min-h-10 max-lg:shrink-0 max-lg:items-center">← 返回飞行视图</Link>
        </div>
        <p className={`mb-3 max-w-5xl leading-5 ${narrowTab === "map" ? "" : "max-lg:hidden"}`} style={{ color: TEXT.secondary }} data-testid="window-provenance">
          数据：Codex F5 网格（{grid.source}，{grid.sourceGeneratedAt.slice(0, 10)}），{grid.ephemerisSource} {grid.kernelRevision}，ICRF 日心零圈 Lambert，
          出发天体 {grid.target.departure}，到达 {grid.target.arrival}（de440s 不含火星本体中心，用火星系统质心）。{grid.summary.departureDates} 个出发日 × {grid.summary.timeOfFlightDays} 个飞行时间 = {grid.summary.cells} 格，
          有解 {grid.summary.validCells}，无解 {grid.summary.failedCells}。这是圆锥曲线初筛：不含停泊轨道、发射场、有限推力、深空修正和火星捕获，
          最低值不能直接当作火箭任务的可执行 C3。公开参考值（JPL 任务示例 {grid.publicReference.jplC3Km2PerSec2}、NASA 低能约 {grid.publicReference.nasaLowEnergyApproxKm2PerSec2} km²/s²）年份和约束都不同，只作数量级对照。
        </p>
        <div className="flex flex-wrap items-start gap-6 max-lg:block">
          <section id="window-map-panel" className={narrowTab === "map" ? undefined : "max-lg:hidden"}>
            <div className="max-lg:overflow-x-auto max-lg:overscroll-x-contain lg:contents" data-testid="window-chart-scroll" data-window-horizontal-scroll>
              <Heatmap grid={grid} selected={selected} onSelect={pick} />
            </div>
            <div className="mt-2 flex flex-wrap items-start gap-8 max-lg:flex-col max-lg:gap-3">
              <ColorBar />
              <div className="min-w-80 leading-5 max-lg:w-full max-lg:min-w-0 max-lg:[overflow-wrap:anywhere]" data-testid="window-selected-text">
                <div className="mb-2 grid grid-cols-2 gap-2 lg:hidden">
                  <label className="min-w-0">
                    出发日期（UTC）
                    <select value={selected.d} onChange={(e) => pick(gridCell(grid, Number(e.currentTarget.value), selected.t))} className="block min-h-10 w-full rounded border border-white/20 bg-black px-2">
                      {grid.departureUtc.map((date, index) => <option key={date} value={index}>{date.slice(0, 10)}</option>)}
                    </select>
                  </label>
                  <label className="min-w-0">
                    飞行时间（天）
                    <select value={selected.t} onChange={(e) => pick(gridCell(grid, selected.d, Number(e.currentTarget.value)))} className="block min-h-10 w-full rounded border border-white/20 bg-black px-2">
                      {grid.timeOfFlightDays.map((days, index) => <option key={days} value={index}>{days}</option>)}
                    </select>
                  </label>
                </div>
                <div style={{ color: TEXT.muted }}>{isBest ? "已选：网格最低 C3（白框）" : "已选格点（橙框）· 白框为网格最低 C3"}</div>
                <CellText c={selected} />
                <RefinementStatus state={refineState} cell={selected} onRefine={() => pick(selected)} onCancel={() => controller.current?.cancel()} />
                {computedBest !== grid.bestIndex ? <div className="text-red-300">注意：数据里的最优格点与逐格最小值不一致</div> : null}
              </div>
            </div>
          </section>
          <section id="window-transfer-panel" className={`max-w-[440px] ${narrowTab === "transfer" ? "" : "max-lg:hidden"}`}>
            <div className="mb-1" style={{ color: TEXT.secondary }} data-testid="window-preview-title">
              {ownPreview ? `所选格点的全星历精化转移（worker 本次计算，${dateLabel(selected.departureUtc)} 出发、${selected.timeOfFlightDays} 天）` : "最优格点的全星历精化转移（预先计算）"}（黄道北极俯视，1 格 = 实际比例）
            </div>
            {ownPreview ? <TransferPreview key={`w${selected.index}`} tr={ownPreview} /> : <TransferPreview key="best" tr={transfer} />}
            <div className="mt-2 space-y-0.5 leading-5" style={{ color: TEXT.secondary }} data-testid="window-refinement">
              {(() => {
                const t = shown ?? transfer;
                return (
                  <>
                    <div>DOP853 日心积分，太阳中心引力加 DE440 地球、火星系统质心第三体；有限差分射击 {t.correctionIterations} 次收敛。</div>
                    <div>到达位置残差 {t.arrivalPositionErrorKm.toFixed(4)} km（对 DE440 火星系统质心）· 出发速度相对 Lambert 修正 {t.departureCorrectionKmPerSec.toFixed(4)} km/s · 到达 v∞ {t.arrivalVInfKmPerSec.toFixed(4)} km/s</div>
                    <div>地球 {(t.thirdBodyExclusionRadiiM.earth! / 1e9).toFixed(3)}、火星 {(t.thirdBodyExclusionRadiiM["mars-barycenter"]! / 1e9).toFixed(3)} 百万 km 内不计该行星直接引力（拼接圆锥近似），近行星段不是任务级轨道。</div>
                  </>
                );
              })()}
              {isBest || ownPreview ? null : <div className="text-amber-200" data-testid="window-not-refined">所选格点还没有精化结果；右图仍是最优格点的预先精化转移。</div>}
            </div>
          </section>
        </div>
        <details id="window-table-panel" className={`mt-4 max-w-3xl ${narrowTab === "table" ? "" : "max-lg:hidden"}`} data-testid="window-table">
          <summary className="cursor-pointer max-lg:min-h-10 max-lg:leading-10" style={{ color: TEXT.secondary }}>表格：C3 最低的 12 个格点</summary>
          <div className="max-lg:overflow-x-auto max-lg:overscroll-x-contain lg:contents" data-window-horizontal-scroll>
            <table className="mt-2 w-full text-left font-mono text-[11px] max-lg:min-w-[520px] max-lg:[&_th]:pr-3 max-lg:[&_td]:h-10 max-lg:[&_td]:pr-3">
              <thead style={{ color: TEXT.muted }}><tr><th>出发</th><th>到达</th><th>飞行（天）</th><th>C3（km²/s²）</th><th>出发 v∞</th><th>到达 v∞（km/s）</th><th>精化 C3</th></tr></thead>
              <tbody>
                {lowest.map((c) => (
                  <tr key={c.index} className="cursor-pointer hover:bg-white/5" onClick={() => pick(c)}>
                    <td>{dateLabel(c.departureUtc)}</td><td>{dateLabel(c.arrivalUtc)}</td><td>{c.timeOfFlightDays}</td>
                    <td>{c.c3!.toFixed(3)}</td><td>{c.departureVInf!.toFixed(3)}</td><td>{c.arrivalVInf!.toFixed(3)}</td>
                    <td data-testid="window-table-refined">{refined.get(c.index)?.result ? refined.get(c.index)!.result!.refinedDepartureC3Km2PerSec2.toFixed(3) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <p className={`mt-3 ${narrowTab === "map" ? "" : "max-lg:hidden"}`} style={{ color: TEXT.muted }}>色标范围 {C3_MIN}–{C3_MAX} km²/s²；格点数值逐个复制自网格文件，没有重算或取整；精化结果只出现在格点说明、右图和表格的“精化 C3”列，不改热力图。</p>
      </div>
      <nav aria-label="发射窗口面板" className="grid shrink-0 grid-cols-3 border-t border-white/10 bg-black pb-[env(safe-area-inset-bottom)] lg:hidden" data-testid="window-narrow-tabs">
        {WINDOW_TABS.map(({ id, label }) => (
          <button
            key={id} type="button" aria-pressed={narrowTab === id} aria-controls={`window-${id}-panel`}
            data-testid={`window-narrow-${id}`} className="min-h-11 aria-pressed:bg-white/10 aria-pressed:text-cyan-200"
            onClick={() => {
              scrollRef.current?.scrollTo({ top: 0 });
              setNarrowTab(id);
            }}
          >
            {label}
          </button>
        ))}
      </nav>
    </main>
  );
}
