"use client";
/**
 * Roadmap X2-v (step 3): Codex's X4-a predictability horizon in the /fiction/signals HUD.
 * 64 directions of initial phase-space error in the 64 AU Hourglass system, four initial sizes; for
 * each, the time until the perturbed run's separation from the reference first exceeds 0.1 AU (thin
 * bar) and 1 AU (thick bar), fine tolerance, as defined in docs/handoff/x4-predictability.md. Bars span P10–P90 of the 64 first-crossing times, the tick is the median (all from the
 * fixture's summary, hanhaiDisplay.horizonRows). Log time axis 10–100,000 Julian years.
 * The page time t is the cursor; the table counts directions whose 1 AU crossing is ≤ t.
 */
import type { HourglassPredictabilityFixture } from "../../lib/fiction/sim/hourglassPredictability";
import { auLabel, crossedFraction, horizonRows, logScale, logTicks } from "./hanhaiDisplay";
import { useMemo } from "react";

const W = 330, LEFT = 54, RIGHT = 8, ROW = 26, TOP = 4, AXIS = 16;
const T_MIN = 10, T_MAX = 1e5;

export default function PredictabilityHorizon({ fixture, t, replayEnd }: { fixture: HourglassPredictabilityFixture; t: number; replayEnd: number }) {
  const rows = useMemo(() => horizonRows(fixture, "fine"), [fixture]);
  const errors = fixture.initialErrorAu;
  const sx = logScale(T_MIN, T_MAX, LEFT, W - RIGHT);
  const H = TOP + errors.length * ROW + AXIS;
  const tx = sx(Math.max(t, T_MIN));
  return (
    <div className="space-y-1 border-t border-white/10 pt-2" data-testid="horizon-panel">
      <div className="text-slate-300">可预测地平线（X4-a：沙漏系 64 个初始误差方向，偏离参考解的时间）</div>
      <svg width={W} height={H} className="block" data-testid="horizon-svg" data-left={LEFT} data-right={W - RIGHT} data-tmin={T_MIN} data-tmax={T_MAX}>
        {logTicks(T_MIN, T_MAX).map((v) => (
          <g key={v}>
            <line x1={sx(v)} x2={sx(v)} y1={TOP} y2={H - AXIS} stroke="rgba(148,163,184,0.18)" />
            <text x={sx(v)} y={H - 4} textAnchor="middle" fontSize={9} fill="#64748b">{v >= 1000 ? `${v / 1000}k` : v}</text>
          </g>
        ))}
        <line x1={sx(replayEnd)} x2={sx(replayEnd)} y1={TOP} y2={H - AXIS} stroke="#94a3b8" strokeDasharray="2 2" />
        {errors.map((e, i) => {
          const y = TOP + i * ROW + ROW / 2;
          return (
            <g key={e}>
              {i > 0 ? <line x1={4} x2={W - RIGHT} y1={TOP + i * ROW} y2={TOP + i * ROW} stroke="rgba(148,163,184,0.12)" /> : null}
              <text x={LEFT - 5} y={y + 3} textAnchor="end" fontSize={10} fill="#cbd5e1">{auLabel(e)} AU</text>
              {rows.filter((r) => r.initialErrorAu === e).map((r) => {
                const thick = r.thresholdAu === 1, dy = thick ? 3 : -4, h = thick ? 5 : 2.5;
                if (r.p10 === null || r.p90 === null || r.median === null) return null;
                return (
                  <g key={r.thresholdAu} data-testid={`horizon-bar-${i}-${r.thresholdAu}`} data-p10={r.p10} data-p90={r.p90} data-median={r.median}
                    data-x10={sx(r.p10)} data-x90={sx(r.p90)} data-xmed={sx(r.median)}>
                    <rect x={sx(r.p10)} y={y + dy - h / 2} width={Math.max(sx(r.p90) - sx(r.p10), 1)} height={h} rx={1}
                      fill={thick ? "#e2e8f0" : "#94a3b8"} fillOpacity={thick ? 0.85 : 0.7} />
                    <rect x={sx(r.median) - 1} y={y + dy - h / 2 - 2} width={2} height={h + 4} fill="#f0abfc" />
                  </g>
                );
              })}
            </g>
          );
        })}
        <line x1={tx} x2={tx} y1={TOP - 2} y2={H - AXIS} stroke="#f0abfc" strokeOpacity={0.8} data-testid="horizon-cursor" data-x={tx} />
      </svg>
      <div className="text-[11px] text-slate-400">细条 0.1 AU、粗条 1 AU：P10–P90，紫色刻度是中位数；横轴对数（年），虚线是回放终点 {replayEnd} 年。</div>
      <div className="grid grid-cols-4 gap-1 text-center text-[11px]" data-testid="horizon-crossed">
        {errors.map((e) => {
          const r = rows.find((x) => x.initialErrorAu === e && x.thresholdAu === 1)!;
          const k = Math.round(crossedFraction(r, t) * r.crossings.length);
          return (
            <div key={e} className="rounded border border-white/10 px-1 py-0.5" data-error={e} data-crossed={k}>
              <div className="text-slate-400">{auLabel(e)}</div>
              <div className="font-mono tabular-nums">{k}/{r.crossings.length}</div>
            </div>
          );
        })}
      </div>
      <div className="text-[11px] text-slate-500">t 时已偏离 1 AU 的方向数（按各初始误差）。</div>
    </div>
  );
}
