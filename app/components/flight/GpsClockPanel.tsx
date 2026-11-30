"use client";
/**
 * Roadmap S8 ③: the GPS tab of /flight/gr. A line chart of the orbit-averaged rate of a clock in a
 * circular orbit relative to a clock on the geoid, against orbit radius, from F6's gpsGeoidClockRate
 * (via grPanelValues.ts), with its two parts (gravity, motion) and the reference orbits marked. Hover
 * shows the three values at the cursor radius. The GPS row of the table is the F6 value (+38.575 µs/day).
 */
import { useMemo, useState } from "react";
import { GPS_REFERENCE_ORBITS, gpsBreakEvenRadiusM, gpsBudget } from "./grPanelValues";

const SURFACE = "#1a1a19";
const TEXT = { primary: "#f0efec", secondary: "#c3c2b7", muted: "#8f8e86" };
/** categorical slots 1–3 (dark steps) of the reference palette, as on /flight/windows */
const SERIES = { net: "#3987e5", gravity: "#d95926", motion: "#199e70" };
const W = 560, H = 380, M = { left: 52, right: 16, top: 14, bottom: 40 };
const R_MIN = 6_378_137, R_MAX = 45_000_000;
const Y_MIN = -40, Y_MAX = 66;
const px = (v: number) => Math.round(v * 100) / 100;
const X = (r: number) => px(M.left + ((r - R_MIN) / (R_MAX - R_MIN)) * (W - M.left - M.right));
const Y = (v: number) => px(M.top + ((Y_MAX - v) / (Y_MAX - Y_MIN)) * (H - M.top - M.bottom));
/** where each reference-orbit label sits relative to its marker, clear of the curves */
const LABEL_AT: Record<string, { dx: number; dy: number; anchor: "start" | "middle" | "end" }> = {
  iss: { dx: 9, dy: 4, anchor: "start" }, gps: { dx: 0, dy: 18, anchor: "middle" },
  galileo: { dx: 0, dy: 18, anchor: "middle" }, geo: { dx: 0, dy: 18, anchor: "middle" },
};
const fmtSigned = (v: number, d: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(d)}`;

export default function GpsClockPanel() {
  const [hoverR, setHoverR] = useState<number | null>(null);
  const curves = useMemo(() => {
    const out = { net: [] as string[], gravity: [] as string[], motion: [] as string[] };
    for (let i = 0; i <= 200; i++) {
      const r = R_MIN + (i / 200) * (R_MAX - R_MIN);
      const b = gpsBudget(r);
      out.net.push(`${X(r)},${Y(b.netUsPerDay)}`);
      out.gravity.push(`${X(r)},${Y(Math.min(Y_MAX, b.gravityUsPerDay))}`);
      out.motion.push(`${X(r)},${Y(Math.max(Y_MIN, b.motionUsPerDay))}`);
    }
    return out;
  }, []);
  const breakEven = gpsBreakEvenRadiusM();
  const gps = gpsBudget(26_561_750);
  const hover = hoverR != null ? gpsBudget(hoverR) : null;
  const yTicks = [-40, -20, 0, 20, 40, 60];
  const xTicks = [10_000_000, 20_000_000, 30_000_000, 40_000_000];
  const onMove = (e: React.MouseEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const f = (e.clientX - box.left) / box.width;
    setHoverR(R_MIN + Math.min(1, Math.max(0, f)) * (R_MAX - R_MIN));
  };

  return (
    <section className="flex flex-wrap items-start gap-6 max-lg:block" data-testid="gr-gps">
      <div className="max-lg:mb-4">
        <div className="mb-1 flex flex-wrap gap-4 text-[11px]" style={{ color: TEXT.secondary }} data-testid="gr-gps-legend">
          {([["net", "净效应"], ["gravity", "引力（钟变快）"], ["motion", "运动（钟变慢）"]] as const).map(([k, label]) => (
            <span key={k} className="flex items-center gap-1"><svg width={16} height={12}><line x1={1} y1={6} x2={15} y2={6} stroke={SERIES[k]} strokeWidth={2} /></svg>{label}</span>
          ))}
        </div>
        <div className="relative">
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="max-lg:h-auto max-lg:w-full" role="img" data-testid="gr-gps-chart"
            aria-label="圆轨道上的钟相对大地水准面上的钟每天快多少微秒，随轨道半径变化" style={{ background: SURFACE, borderRadius: 4 }}>
            {yTicks.map((t) => (
              <g key={t}>
                <line x1={M.left} x2={W - M.right} y1={Y(t)} y2={Y(t)} stroke={t === 0 ? TEXT.muted : "#2c2c2a"} strokeWidth={1} />
                <text x={M.left - 6} y={Y(t) + 4} textAnchor="end" fontSize={10} fill={TEXT.muted}>{t}</text>
              </g>
            ))}
            {xTicks.map((t) => <text key={t} x={X(t)} y={H - M.bottom + 14} textAnchor="middle" fontSize={10} fill={TEXT.muted}>{t / 1e6 * 1000}</text>)}
            <text x={(W + M.left) / 2} y={H - 8} textAnchor="middle" fontSize={11} fill={TEXT.secondary}>轨道半径（km，从地心起）</text>
            <text x={12} y={(H - M.bottom) / 2} fontSize={11} fill={TEXT.secondary} transform={`rotate(-90 12 ${(H - M.bottom) / 2})`} textAnchor="middle">µs / 天</text>
            <line x1={X(breakEven)} x2={X(breakEven)} y1={M.top} y2={H - M.bottom} stroke={TEXT.muted} strokeDasharray="3 3" />
            <text x={X(breakEven) + 4} y={M.top + 10} fontSize={10} fill={TEXT.muted}>{(breakEven / 1000).toFixed(0)} km：快慢抵消</text>
            {(["gravity", "motion", "net"] as const).map((k) => (
              <polyline key={k} points={curves[k].join(" ")} fill="none" stroke={SERIES[k]} strokeWidth={2} strokeLinejoin="round" />
            ))}
            {GPS_REFERENCE_ORBITS.map((o) => {
              const v = gpsBudget(o.radiusM).netUsPerDay;
              const at = LABEL_AT[o.id];
              return (
                <g key={o.id}>
                  <circle cx={X(o.radiusM)} cy={Y(v)} r={4.5} fill={SERIES.net} stroke={SURFACE} strokeWidth={2} />
                  <text x={X(o.radiusM) + at.dx} y={Y(v) + at.dy} textAnchor={at.anchor} fontSize={10} fill={TEXT.secondary}>{o.label}</text>
                </g>
              );
            })}
            {hover && (
              <line x1={X(hover.radiusM)} x2={X(hover.radiusM)} y1={M.top} y2={H - M.bottom} stroke={TEXT.secondary} strokeWidth={1} />
            )}
            <rect x={M.left} y={M.top} width={W - M.left - M.right} height={H - M.top - M.bottom} fill="transparent"
              onMouseMove={onMove} onMouseLeave={() => setHoverR(null)} />
          </svg>
          {hover && (
            <div className="pointer-events-none absolute rounded border border-white/15 px-2 py-1 font-mono text-[11px] leading-4" data-testid="gr-gps-tooltip"
              style={{ left: Math.min(X(hover.radiusM) + 10, W - 170), top: 20, background: "#262624", color: TEXT.primary }}>
              <div>r = {(hover.radiusM / 1000).toFixed(0)} km</div>
              <div>净 {fmtSigned(hover.netUsPerDay, 2)} µs/天</div>
              <div style={{ color: TEXT.secondary }}>引力 {fmtSigned(hover.gravityUsPerDay, 2)} · 运动 {fmtSigned(hover.motionUsPerDay, 2)}</div>
            </div>
          )}
        </div>
      </div>
      <div className="max-w-[560px] text-[12px] leading-5" style={{ color: TEXT.secondary }}>
        <div className="mb-2 grid grid-cols-[auto_1fr] gap-x-3" data-testid="gr-gps-readout">
          <span>GPS 星上钟（a = 26 561.75 km）</span><span className="font-mono" style={{ color: TEXT.primary }}>{fmtSigned(gps.netUsPerDay, 3)} µs / 天</span>
          <span>其中引力</span><span className="font-mono" style={{ color: TEXT.primary }}>{fmtSigned(gps.gravityUsPerDay, 3)} µs / 天</span>
          <span>其中运动</span><span className="font-mono" style={{ color: TEXT.primary }}>{fmtSigned(gps.motionUsPerDay, 3)} µs / 天</span>
          <span>相对频率</span><span className="font-mono" style={{ color: TEXT.primary }}>{gps.fractionalRate.toExponential(4)}</span>
          <span>出厂频率预调</span><span className="font-mono" style={{ color: TEXT.primary }}>10.23 MHz → {(10.23e6 * (1 - gps.fractionalRate)).toFixed(5)} Hz</span>
          <span>不改正时一天的测距误差</span><span className="font-mono" style={{ color: TEXT.primary }}>{gps.rangeKmPerDay.toFixed(2)} km</span>
        </div>
        <table className="mb-2 w-full border-collapse font-mono text-[11px]" data-testid="gr-gps-table">
          <thead><tr className="text-left" style={{ color: TEXT.muted }}><th className="pr-2 font-normal">轨道</th><th className="pr-2 text-right font-normal">半径</th><th className="text-right font-normal">净钟差</th></tr></thead>
          <tbody>
            {GPS_REFERENCE_ORBITS.map((o) => (
              <tr key={o.id} className="border-t border-white/5">
                <td className="pr-2">{o.label}</td><td className="pr-2 text-right">{(o.radiusM / 1000).toFixed(0)} km</td>
                <td className="text-right" style={{ color: TEXT.primary }}>{fmtSigned(gpsBudget(o.radiusM).netUsPerDay, 3)} µs/天</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="space-y-1 text-[11px]" style={{ color: TEXT.muted }}>
          <p>Δf/f = −(3/2)GM⊕/(a c²) + W₀/c²（Ashby & Nelson 式 2.5，弱场、圆轨道平均）。W₀/c² = 6.969290134×10⁻¹⁰ 是大地水准面上的钟的引力势加自转项。引力部分 = −GM⊕/(a c²) + W₀/c²，运动部分 = −GM⊕/(2a c²)，两者相加即上式。这是 F6 的 gpsGeoidClockRate，数值未改动（grPanelValues.test.ts）。</p>
          <p>未计入：轨道偏心率引起的周期项（接收机另行改正）、Sagnac 效应、地球扁率 J₂。各参考轨道半径取近似值。</p>
        </div>
      </div>
    </section>
  );
}
