"use client";
/**
 * Roadmap S8 ②: the Cassini tab of /flight/gr. Two line charts against days from the 2002 solar
 * conjunction: the two-way Shapiro delay Δt (μs) and the relative frequency shift y = d(Δt)/dt, each
 * for γ = 1 (general relativity) and γ = 0 (half of it). Every point drawn is a row of the curve
 * fixture app/lib/flight/fixtures/cassini-shapiro-2002.json (Codex, S8 ②; 10-minute nodes from
 * 6 June to 7 July TDB, hourly outside); no point is interpolated or resampled. The vertical marker
 * is the receive time of the minimum solar impact parameter, the dots are the fixture's peak delay
 * and its ten-minute y extrema. The fixture (577 kB) is loaded with a dynamic import when the tab
 * opens, so it is not in the page's first bundle.
 */
import { useEffect, useMemo, useState } from "react";
import type { CassiniShapiroCurve } from "../../lib/flight/cassiniShapiro";
import { linearInverse, linearScale, nearestIndex, px, sci, signed, tdbCalendar, ticks } from "./grS8Charts";

type Curve = CassiniShapiroCurve & {
  readonly conjunction: CassiniShapiroCurve["conjunction"] & { readonly solarElongationDeg: number };
  readonly yExtremaAtTenMinuteNodes: {
    readonly beforeConjunction: { readonly tdbSeconds: number; readonly y: number };
    readonly afterConjunction: { readonly tdbSeconds: number; readonly y: number };
  };
  readonly paper: { readonly doi: string; readonly minimumImpactParameterSolarRadii: number; readonly peakAbsoluteFrequencyShift: number };
  readonly frequencyDifferenceHalfStepS: number;
};

const SURFACE = "#1a1a19";
const TEXT = { primary: "#f0efec", secondary: "#c3c2b7", muted: "#8f8e86" };
/** categorical slots 1–2 (dark steps) of the reference palette, as on the GPS tab */
const SERIES = { g1: "#3987e5", g0: "#d95926" };
const W = 560, H = 250, M = { left: 56, right: 16, top: 30, bottom: 34 };
const PLOT = { x0: M.left, x1: W - M.right, y0: M.top, y1: H - M.bottom };
const DAY = 86_400;

/** column indices of a curve row (CASSINI_SHAPIRO_COLUMNS) */
const C = { day: 0, d1: 2, d0: 3, y1: 4, y0: 5, b: 6, elong: 7 } as const;

const ZOOMS = [
  { id: "all", label: "全程 ±30 天", step: 10 },
  { id: "10", label: "±10 天", half: 10, step: 5 },
  { id: "2", label: "±2 天", half: 2, step: 1 },
] as const;
type ZoomId = (typeof ZOOMS)[number]["id"];

type ChartSpec = {
  id: "delay" | "y";
  label: string;
  yDomain: readonly [number, number];
  yStep: number;
  cols: { g1: number; g0: number };
  /** the value written on a y tick */
  tick: (v: number) => string;
  /** the scale applied to a row value before plotting (y is drawn in units of 10⁻¹⁰) */
  unit: number;
};

const CHARTS: readonly ChartSpec[] = [
  { id: "delay", label: "双程延迟 Δt（μs）", yDomain: [0, 300], yStep: 50, cols: { g1: C.d1, g0: C.d0 }, tick: (v) => String(v), unit: 1 },
  { id: "y", label: "相对频移 y（×10⁻¹⁰）", yDomain: [-5, 5], yStep: 2, cols: { g1: C.y1, g0: C.y0 }, tick: (v) => signed(v, 0), unit: 1e10 },
];

function Chart({ curve, spec, domain, step, hover, setHover }: {
  curve: Curve; spec: ChartSpec; domain: readonly [number, number]; step: number; hover: number | null; setHover: (i: number | null) => void;
}) {
  const rows = curve.samples;
  const X = useMemo(() => linearScale(domain[0], domain[1], PLOT.x0, PLOT.x1), [domain]);
  const Y = useMemo(() => linearScale(spec.yDomain[0], spec.yDomain[1], PLOT.y1, PLOT.y0), [spec]);
  const days = useMemo(() => rows.map((r) => r[C.day]), [rows]);
  // the rows inside the domain plus one on each side, so the line reaches the plot edge (clipped there)
  const [first, last] = useMemo(() => {
    let a = nearestIndex(days, domain[0]), b = nearestIndex(days, domain[1]);
    if (days[a]! > domain[0] && a > 0) a--;
    if (days[b]! < domain[1] && b < days.length - 1) b++;
    return [a, b];
  }, [days, domain]);
  const lines = useMemo(() => (["g1", "g0"] as const).map((k) => {
    const col = spec.cols[k];
    const pts: string[] = [];
    for (let i = first; i <= last; i++) pts.push(`${X(rows[i]![C.day])},${Y(rows[i]![col] * spec.unit)}`);
    return { k, points: pts.join(" ") };
  }), [rows, first, last, spec, X, Y]);
  const conjX = X(0);
  const toDay = linearInverse(domain[0], domain[1], PLOT.x0, PLOT.x1);
  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const svg = e.currentTarget.ownerSVGElement!;
    const box = svg.getBoundingClientRect();
    const sx = ((e.clientX - box.left) / box.width) * W;
    setHover(nearestIndex(days, toDay(Math.min(PLOT.x1, Math.max(PLOT.x0, sx)))));
  };
  const win = curve.experimentWindowTdbSeconds.map((s) => (s - curve.conjunction.tdbSeconds) / DAY);
  const wx0 = Math.max(PLOT.x0, X(win[0]!)), wx1 = Math.min(PLOT.x1, X(win[1]!));
  const clipId = `cassini-clip-${spec.id}`;
  const h = hover != null ? rows[hover] : undefined;
  const peakDay = (curve.peakDelay.tdbSeconds - curve.conjunction.tdbSeconds) / DAY;
  const ext = curve.yExtremaAtTenMinuteNodes;
  const extDay = (s: number) => (s - curve.conjunction.tdbSeconds) / DAY;

  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="max-lg:h-auto max-lg:w-full" role="img" data-testid={`gr-cassini-${spec.id}`}
      data-domain={domain.join(",")} aria-label={`卡西尼号 2002 年合日 ${spec.label}，γ = 1 与 γ = 0`} style={{ background: SURFACE, borderRadius: 4, touchAction: "none" }}>
      <defs><clipPath id={clipId}><rect x={PLOT.x0} y={PLOT.y0 - 1} width={PLOT.x1 - PLOT.x0} height={PLOT.y1 - PLOT.y0 + 2} /></clipPath></defs>
      {wx1 > wx0 && <rect x={wx0} y={PLOT.y0} width={px(wx1 - wx0)} height={PLOT.y1 - PLOT.y0} fill="#f0efec" fillOpacity={0.035} />}
      {ticks(spec.yDomain[0], spec.yDomain[1], spec.yStep).map((t) => (
        <g key={t}>
          <line x1={PLOT.x0} x2={PLOT.x1} y1={Y(t)} y2={Y(t)} stroke={t === 0 ? TEXT.muted : "#2c2c2a"} strokeWidth={1} data-tick-y={t} />
          <text x={PLOT.x0 - 6} y={Y(t) + 4} textAnchor="end" fontSize={10} fill={TEXT.muted}>{spec.tick(t)}</text>
        </g>
      ))}
      {ticks(domain[0], domain[1], step).map((t) => (
        <g key={t}>
          <line x1={X(t)} x2={X(t)} y1={PLOT.y1} y2={PLOT.y1 + 4} stroke={TEXT.muted} strokeWidth={1} data-tick-x={t} />
          <text x={X(t)} y={PLOT.y1 + 15} textAnchor="middle" fontSize={10} fill={TEXT.muted}>{signed(t, 0)}</text>
        </g>
      ))}
      <text x={(PLOT.x0 + PLOT.x1) / 2} y={H - 4} textAnchor="middle" fontSize={10} fill={TEXT.muted}>距合日（天，地心接收时刻，TDB）</text>
      <text x={PLOT.x0} y={12} fontSize={11} fill={TEXT.secondary}>{spec.label}</text>
      {wx1 > wx0 && spec.id === "delay" && (
        <text x={wx0 + 4} y={PLOT.y1 - 6} fontSize={10} fill={TEXT.muted}>论文观测期 6 月 6 日 – 7 月 7 日</text>
      )}
      <line x1={conjX} x2={conjX} y1={PLOT.y0 - 6} y2={PLOT.y1} stroke={TEXT.secondary} strokeWidth={1} strokeDasharray="3 3" data-testid={`gr-cassini-conj-${spec.id}`} />
      {spec.id === "delay" && (
        <text x={conjX} y={PLOT.y0 - 10} textAnchor="middle" fontSize={10} fill={TEXT.secondary} data-testid="gr-cassini-conj-label">
          b 最小 {curve.conjunction.minimumImpactParameterSolarRadii.toFixed(7)} R☉ · {curve.conjunction.calendarTdb.replace("T", " ")}
        </text>
      )}
      <g clipPath={`url(#${clipId})`}>
        {lines.map(({ k, points }) => (
          <polyline key={k} points={points} fill="none" stroke={SERIES[k]} strokeWidth={2} strokeLinejoin="round"
            data-series={`${spec.id}-${k}`} data-first-index={first} />
        ))}
      </g>
      {spec.id === "delay" && (
        <g data-testid="gr-cassini-peak">
          <circle cx={X(peakDay)} cy={Y(curve.peakDelay.gamma1Us)} r={4.5} fill={SERIES.g1} stroke={SURFACE} strokeWidth={2} />
          <circle cx={X(peakDay)} cy={Y(curve.peakDelay.gamma0Us)} r={4.5} fill={SERIES.g0} stroke={SURFACE} strokeWidth={2} />
          <text x={X(peakDay) + 9} y={Y(curve.peakDelay.gamma1Us) - 6} fontSize={11} fill={TEXT.primary}>
            峰值 <tspan data-testid="gr-cassini-peak-label">{curve.peakDelay.gamma1Us.toFixed(4)} μs</tspan>
          </text>
          <text x={X(peakDay) + 9} y={Y(curve.peakDelay.gamma0Us) - 6} fontSize={11} fill={TEXT.secondary}>
            <tspan data-testid="gr-cassini-peak0-label">{curve.peakDelay.gamma0Us.toFixed(4)} μs</tspan>
          </text>
        </g>
      )}
      {spec.id === "y" && (
        <g data-testid="gr-cassini-y-extrema">
          <circle cx={X(extDay(ext.beforeConjunction.tdbSeconds))} cy={Y(ext.beforeConjunction.y * 1e10)} r={4.5} fill={SERIES.g1} stroke={SURFACE} strokeWidth={2} />
          <circle cx={X(extDay(ext.afterConjunction.tdbSeconds))} cy={Y(ext.afterConjunction.y * 1e10)} r={4.5} fill={SERIES.g1} stroke={SURFACE} strokeWidth={2} />
          <text x={X(extDay(ext.beforeConjunction.tdbSeconds)) - 9} y={Y(ext.beforeConjunction.y * 1e10) + 4} textAnchor="end" fontSize={11} fill={TEXT.primary}>{sci(ext.beforeConjunction.y, 5)}</text>
          <text x={X(extDay(ext.afterConjunction.tdbSeconds)) + 9} y={Y(ext.afterConjunction.y * 1e10) + 4} fontSize={11} fill={TEXT.primary}>{sci(ext.afterConjunction.y, 5)}</text>
        </g>
      )}
      {h && h[C.day] >= domain[0] && h[C.day] <= domain[1] && (
        <g pointerEvents="none">
          <line x1={X(h[C.day])} x2={X(h[C.day])} y1={PLOT.y0} y2={PLOT.y1} stroke={TEXT.secondary} strokeWidth={1} />
          {(["g1", "g0"] as const).map((k) => (
            <circle key={k} cx={X(h[C.day])} cy={Y(h[spec.cols[k]] * spec.unit)} r={4} fill={SERIES[k]} stroke={SURFACE} strokeWidth={2} />
          ))}
        </g>
      )}
      <rect x={PLOT.x0} y={PLOT.y0} width={PLOT.x1 - PLOT.x0} height={PLOT.y1 - PLOT.y0} fill="transparent"
        onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} />
    </svg>
  );
}

export default function CassiniShapiroPanel() {
  const [curve, setCurve] = useState<Curve | null>(null);
  const [zoom, setZoom] = useState<ZoomId>("all");
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    import("../../lib/flight/fixtures/cassini-shapiro-2002.json").then((m) => { if (live) setCurve(m.default as unknown as Curve); });
    return () => { live = false; };
  }, []);
  const z = ZOOMS.find((q) => q.id === zoom)!;
  const domain = useMemo<readonly [number, number]>(() => {
    if (!curve) return [-1, 1];
    if ("half" in z) return [-z.half, z.half];
    const s = curve.samples;
    return [s[0]![C.day], s[s.length - 1]![C.day]];
  }, [curve, z]);
  const button = (active: boolean) => `rounded border px-2 py-0.5 max-lg:min-h-10 ${active ? "border-cyan-300/70 bg-cyan-300/10" : "border-white/20 hover:bg-white/10"}`;

  if (!curve) return <section data-testid="gr-cassini" className="text-[12px]" style={{ color: TEXT.muted }}>载入卡西尼曲线…</section>;
  const conj = curve.conjunction;
  const ext = curve.yExtremaAtTenMinuteNodes;
  const yPeak = Math.max(Math.abs(ext.beforeConjunction.y), Math.abs(ext.afterConjunction.y));
  const h = hover != null ? curve.samples[hover] : undefined;
  const hTdb = h ? conj.tdbSeconds + h[C.day] * DAY : 0;

  return (
    <section className="flex flex-wrap items-start gap-6 max-lg:block" data-testid="gr-cassini">
      <div className="max-lg:mb-4">
        <div className="mb-2 flex flex-wrap items-center gap-4 text-[11px]" style={{ color: TEXT.secondary }} data-testid="gr-cassini-legend">
          <span className="flex items-center gap-1"><svg width={16} height={12}><line x1={1} y1={6} x2={15} y2={6} stroke={SERIES.g1} strokeWidth={2} /></svg>广义相对论 γ = 1</span>
          <span className="flex items-center gap-1"><svg width={16} height={12}><line x1={1} y1={6} x2={15} y2={6} stroke={SERIES.g0} strokeWidth={2} /></svg>γ = 0（一半）</span>
          <span className="flex items-center gap-1"><svg width={16} height={12}><line x1={8} y1={0} x2={8} y2={12} stroke={TEXT.secondary} strokeDasharray="3 3" /></svg>碰撞参数最小的时刻</span>
          <span className="ml-auto flex gap-1" role="group" aria-label="时间范围">
            {ZOOMS.map((q) => (
              <button key={q.id} type="button" className={button(q.id === zoom)} onClick={() => setZoom(q.id)} data-testid={`gr-cassini-zoom-${q.id}`}>{q.label}</button>
            ))}
          </span>
        </div>
        <div className="relative space-y-2">
          {CHARTS.map((spec) => (
            <Chart key={spec.id} curve={curve} spec={spec} domain={domain} step={z.step} hover={hover} setHover={setHover} />
          ))}
          {h && (
            <div className="pointer-events-none absolute rounded border border-white/15 px-2 py-1 font-mono text-[11px] leading-4" data-testid="gr-cassini-tooltip"
              style={{ left: Math.min(linearScale(domain[0], domain[1], PLOT.x0, PLOT.x1)(h[C.day]) + 12, W - 230), top: H - 10, background: "#262624", color: TEXT.primary }}>
              <div>{tdbCalendar(hTdb).slice(0, 16)} TDB（{signed(h[C.day], 3)} 天）</div>
              <div>Δt <span style={{ color: SERIES.g1 }}>●</span> {h[C.d1].toFixed(3)} · <span style={{ color: SERIES.g0 }}>●</span> {h[C.d0].toFixed(3)} μs</div>
              <div>y <span style={{ color: SERIES.g1 }}>●</span> {sci(h[C.y1], 3)} · <span style={{ color: SERIES.g0 }}>●</span> {sci(h[C.y0], 3)}</div>
              <div style={{ color: TEXT.secondary }}>b = {h[C.b].toFixed(3)} R☉ · 离日角 {h[C.elong].toFixed(3)}°</div>
            </div>
          )}
        </div>
      </div>
      <div className="max-w-[560px] text-[12px] leading-5" style={{ color: TEXT.secondary }}>
        <div className="mb-2 grid grid-cols-[auto_1fr] gap-x-3" data-testid="gr-cassini-readout">
          <span>最小碰撞参数</span><span className="font-mono" style={{ color: TEXT.primary }}>{conj.minimumImpactParameterSolarRadii.toFixed(7)} R☉</span>
          <span>该时刻（地心接收）</span><span className="font-mono" style={{ color: TEXT.primary }}>{conj.calendarTdb.replace("T", " ")}</span>
          <span>离日角</span><span className="font-mono" style={{ color: TEXT.primary }}>{conj.solarElongationDeg.toFixed(7)}°</span>
          <span>延迟峰值 γ = 1</span><span className="font-mono" style={{ color: TEXT.primary }} data-testid="gr-cassini-peak-readout">{curve.peakDelay.gamma1Us.toFixed(4)} μs</span>
          <span>延迟峰值 γ = 0</span><span className="font-mono" style={{ color: TEXT.primary }}>{curve.peakDelay.gamma0Us.toFixed(4)} μs</span>
          <span>峰值时刻</span><span className="font-mono" style={{ color: TEXT.primary }}>{tdbCalendar(curve.peakDelay.tdbSeconds)} TDB</span>
          <span>频移极值（10 分钟节点）</span><span className="font-mono" style={{ color: TEXT.primary }}>{sci(ext.beforeConjunction.y, 5)} / {sci(ext.afterConjunction.y, 5)}</span>
          <span>论文频移峰值</span><span className="font-mono" style={{ color: TEXT.primary }}>约 {sci(curve.paper.peakAbsoluteFrequencyShift, 0).slice(1)}，本模型为其 {(100 * yPeak / curve.paper.peakAbsoluteFrequencyShift).toFixed(1)}%</span>
          <span>曲线节点</span><span className="font-mono" style={{ color: TEXT.primary }}>{curve.samples.length} 个</span>
        </div>
        <div className="space-y-1 text-[11px]" style={{ color: TEXT.muted }}>
          <p>每一段（上行、下行）Δt = (1 + γ)·GM☉/c³ · ln[(r₁ + r₂ + R)/(r₁ + r₂ − R)]，r₁、r₂ 为两端到日心距离，R 为两端距离，各取迟滞端点、太阳固定在该段中点时刻；双程为两段之和。y = d(Δt)/dt，±{curve.frequencyDifferenceHalfStepS} s 中心差分，符号与论文一致。曲线由 cassiniShapiro.ts 生成，与独立直线积分的最大相对差 3.8×10⁻¹²（validate-cassini-shapiro.mts）。</p>
          <p>近似：地心台站、真空中的球对称太阳单极、转发器瞬时转发。未计入地面站自转与站心偏移、转发器延迟、木星和土星的引力延迟、太阳 J₂、二阶后牛顿项与日冕等离子体（论文用多频链路消去）。频移峰值只到论文的约 70%，各项近似对这一差值的贡献尚未分解。</p>
          <p>卡西尼轨迹：NASA NAIF PDS 重建 SPK 041014R；地球、太阳：DE440s。论文：Bertotti, Iess &amp; Tortora 2003，<a className="text-cyan-300 hover:underline" href={`https://doi.org/${curve.paper.doi}`} target="_blank" rel="noreferrer">doi:{curve.paper.doi}</a>。</p>
        </div>
      </div>
    </section>
  );
}
