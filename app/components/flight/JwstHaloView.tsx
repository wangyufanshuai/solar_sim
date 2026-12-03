"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { JwstHaloData } from "../../lib/flight/jwstHaloData";
import { labelToCalendar } from "./calendarLabels";

/** F9: only the frozen, epoch-aligned comparison rows cross the server/client boundary. */
export type JwstHaloViewData = {
  model: Pick<JwstHaloData["model"], "l2PositionKm" | "periodS" | "jacobiConstant">;
  reference: Pick<JwstHaloData["reference"], "startTdb" | "stepS">;
  comparison: JwstHaloData["comparison"];
};

type Projection = "XY" | "XZ";
const WIDTH = 640, HEIGHT = 440;
const BOX = { left: 70, right: 616, top: 34, bottom: 380 };
const ERROR_HEIGHT = 230;
const ERROR_BOX = { left: 70, right: 616, top: 24, bottom: 174 };
const MODEL = "#67e8f9", REFERENCE = "#fbbf24";
const PANEL = "min-w-0 rounded-xl border border-white/10 bg-white/[0.025]";
const BUTTON = "min-h-11 rounded border border-white/20 px-3 text-sm text-slate-300 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:opacity-40";
const km = (value: number) => value.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pad = (value: number) => String(value).padStart(2, "0");

/** Calendar labels use the TDB scale's own J2000 noon, without a UTC conversion. */
function calendar(seconds: number): string {
  const p = labelToCalendar(seconds);
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)} TDB`;
}

export default function JwstHaloView({ data }: { data: JwstHaloViewData }) {
  const { model, comparison, reference } = data;
  const rows = comparison.nodes, last = rows.length - 1;
  const fitEnd = comparison.phaseFitNodeCount - 1;
  const [index, setIndex] = useState(0);
  const [projection, setProjection] = useState<Projection>("XY");
  const [showReference, setShowReference] = useState(true);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const axis = projection === "XY" ? 1 : 2;
  const row = rows[index]!;
  const epoch = (i: number) => reference.startTdb.secondsSinceJ2000 + i * reference.stepS;
  const date = calendar(epoch(index));
  const select = (i: number) => setIndex(Math.max(0, Math.min(last, Math.round(i))));

  // Both projections, both trajectories, L2 and EMB determine this one equal-scale frame.
  // Hiding a line or moving the cursor never changes it. No orbit propagation is performed here.
  const frame = useMemo(() => {
    let minX = Math.min(0, model.l2PositionKm[0]), maxX = Math.max(0, model.l2PositionKm[0]);
    let transverse = Math.max(Math.abs(model.l2PositionKm[1]), Math.abs(model.l2PositionKm[2]));
    for (const r of rows) {
      minX = Math.min(minX, r[0], r[3]);
      maxX = Math.max(maxX, r[0], r[3]);
      transverse = Math.max(transverse, Math.abs(r[1]), Math.abs(r[2]), Math.abs(r[4]), Math.abs(r[5]));
    }
    const scale = Math.min((BOX.right - BOX.left) / ((maxX - minX) * 1.14),
      (BOX.bottom - BOX.top) / (2 * transverse * 1.14));
    const originX = (BOX.left + BOX.right) / 2 - ((minX + maxX) / 2) * scale;
    const originY = (BOX.top + BOX.bottom) / 2;
    return { scale, originX, originY };
  }, [model.l2PositionKm, rows]);
  const x = (value: number) => frame.originX + value * frame.scale;
  const y = (value: number) => frame.originY - value * frame.scale;
  const tracks = useMemo(() => {
    const project = (offset: 0 | 3) => rows.map((r) =>
      `${frame.originX + r[offset]! * frame.scale},${frame.originY - r[offset + axis]! * frame.scale}`).join(" ");
    return { model: project(0), reference: project(3) };
  }, [rows, frame, axis]);
  const residual = useMemo(() => {
    const ceiling = Math.ceil(Math.max(...rows.map((r) => r[6])) / 50_000) * 50_000;
    const px = (i: number) => ERROR_BOX.left + i / (rows.length - 1) * (ERROR_BOX.right - ERROR_BOX.left);
    const py = (value: number) => ERROR_BOX.bottom - value / ceiling * (ERROR_BOX.bottom - ERROR_BOX.top);
    return { ceiling, points: rows.map((r, i) => `${px(i)},${py(r[6])}`).join(" ") };
  }, [rows]);
  const errorX = (i: number) => ERROR_BOX.left + i / last * (ERROR_BOX.right - ERROR_BOX.left);
  const errorY = (value: number) => ERROR_BOX.bottom - value / residual.ceiling * (ERROR_BOX.bottom - ERROR_BOX.top);
  const fitBoundaryX = errorX(comparison.phaseFitNodeCount - 0.5);
  const xTicks = Array.from({ length: 5 }, (_, i) => BOX.left + (BOX.right - BOX.left) * i / 4);
  const yTicks = Array.from({ length: 5 }, (_, i) => BOX.top + (BOX.bottom - BOX.top) * i / 4);

  return (
    <main className="h-[100dvh] w-full overflow-y-auto bg-black text-slate-200" data-testid="jwst-view" data-ready={ready}>
      <div className="mx-auto w-full max-w-7xl space-y-5 p-4 sm:p-6">
        <header className="space-y-3">
          <Link href="/flight" className="inline-flex min-h-11 items-center text-sm text-cyan-300 hover:underline">← 飞行图谱</Link>
          <div className="text-xs tracking-[0.2em] text-cyan-300/70">Orbit Atlas · F9</div>
          <h1 className="text-2xl font-medium tracking-tight sm:text-3xl">JWST · 日地 L2 晕轨道</h1>
          <p className="max-w-3xl text-sm leading-6 text-slate-400">
            同一历元的理想晕轨道与 JWST 历史轨迹。拖动日期，比较两条轨迹上的逐日位置；下图显示整个覆盖期的三维位置差。
          </p>
          <div className="grid gap-3 text-sm leading-6 sm:grid-cols-2">
            <div className="min-w-0 rounded-lg border border-cyan-300/25 bg-cyan-300/5 p-3" data-testid="jwst-approximation">
              <div className="font-medium text-cyan-200">圆型 CR3BP 近似</div>
              <p className="text-slate-400">太阳与地月系统的圆型限制性三体模型；地月合为一个质量点，长度尺度固定为 1 au。忽略太阳辐射压与轨道维持机动。</p>
            </div>
            <div className="min-w-0 rounded-lg border border-amber-300/25 bg-amber-300/5 p-3" data-testid="jwst-source">
              <div className="font-medium text-amber-200">NASA/JPL Horizons（重建星历）</div>
              <p className="text-slate-400">JWST 历史重建轨迹（FDF 跟踪重建段），2026-12-01 取得；每日一个几何状态，时间尺度 TDB。</p>
              <a href="https://ssd.jpl.nasa.gov/horizons/" className="inline-flex min-h-11 items-center text-amber-200 hover:underline" target="_blank" rel="noreferrer">Horizons 来源说明 ↗</a>
            </div>
          </div>
        </header>

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 space-y-5">
            <section className={`${PANEL} p-3 sm:p-4`} aria-labelledby="jwst-orbit-title">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="jwst-orbit-title" className="text-base font-medium">日地共转系 · 等比例投影</h2>
                <div className="flex gap-2" role="group" aria-label="轨迹投影">
                  {(["XY", "XZ"] as const).map((p) => (
                    <button key={p} type="button" aria-pressed={projection === p} onClick={() => setProjection(p)}
                      data-testid={`jwst-projection-${p}`} className={`${BUTTON} ${projection === p ? "border-cyan-300/60 bg-cyan-300/10 text-cyan-100" : ""}`}>{p}</button>
                  ))}
                </div>
              </div>
              <div className="my-3 flex flex-wrap gap-x-5 gap-y-2 text-xs leading-5">
                <span className="text-cyan-200">━ ● 圆型 CR3BP 近似</span>
                <span className="text-amber-200">┄ ○ Horizons 重建轨迹</span>
                <span className="text-slate-400">位置标记 = 当前所选日</span>
              </div>
              <div data-testid="jwst-evidence-frame">
                <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="block h-auto w-full max-w-full" role="img"
                  aria-label={`${projection} 等比例轨迹投影，原点为地月质心，含 L2 和所选日的两个位置标记`}
                  data-testid="jwst-orbit-plot" data-projection={projection} data-scale={frame.scale}
                  data-origin-x={frame.originX} data-origin-y={frame.originY}>
                  <rect x={BOX.left} y={BOX.top} width={BOX.right - BOX.left} height={BOX.bottom - BOX.top} fill="#020617" stroke="#334155" />
                  <g fontSize="18" fill="#94a3b8" fontFamily="monospace">
                    {xTicks.map((px, i) => <g key={i}>
                      <line x1={px} x2={px} y1={BOX.top} y2={BOX.bottom} stroke="#1e293b" />
                      <text x={px} y={BOX.bottom + 28} textAnchor="middle">{((px - frame.originX) / frame.scale / 1e6).toFixed(2)}</text>
                    </g>)}
                    {yTicks.map((py, i) => <g key={i}>
                      <line x1={BOX.left} x2={BOX.right} y1={py} y2={py} stroke="#1e293b" />
                      <text x={BOX.left - 9} y={py + 6} textAnchor="end">{((frame.originY - py) / frame.scale / 1e6).toFixed(2)}</text>
                    </g>)}
                    <text x={BOX.left} y="23">{projection === "XY" ? "y" : "z"}（10⁶ km）</text>
                    <text x={BOX.right} y="433" textAnchor="end">x（10⁶ km）</text>
                  </g>
                  <line x1={BOX.left} x2={BOX.right} y1={y(0)} y2={y(0)} stroke="#64748b" strokeDasharray="3 6" />
                  <line x1={x(0)} x2={x(0)} y1={BOX.top} y2={BOX.bottom} stroke="#64748b" strokeDasharray="3 6" />
                  <polyline points={tracks.reference} fill="none" stroke={REFERENCE} strokeWidth="1.5" strokeDasharray="6 4"
                    vectorEffect="non-scaling-stroke" visibility={showReference ? "visible" : "hidden"} data-testid="jwst-reference-path" />
                  <polyline points={tracks.model} fill="none" stroke={MODEL} strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke" data-testid="jwst-model-path" />
                  <g fill="#e2e8f0" fontSize="20">
                    <circle cx={x(0)} cy={y(0)} r="4" />
                    <text x={x(0) + 9} y={y(0) + 26}>EMB · 原点</text>
                    <path d={`M ${x(model.l2PositionKm[0]) - 6} ${y(model.l2PositionKm[axis])} h 12 m -6 -6 v 12`} stroke="#e2e8f0" strokeWidth="2" />
                    <text x={x(model.l2PositionKm[0]) + 10} y={y(model.l2PositionKm[axis]) - 12}>L2</text>
                  </g>
                  <line x1={x(row[0])} y1={y(row[axis])} x2={x(row[3])} y2={y(row[axis + 3]!)} stroke="#e2e8f0" strokeOpacity="0.6" strokeDasharray="3 3" />
                  <circle cx={x(row[0])} cy={y(row[axis])} r="5" fill={MODEL} stroke="#020617" strokeWidth="1.5" data-testid="jwst-model-marker" />
                  <circle cx={x(row[3])} cy={y(row[axis + 3]!)} r="7" fill="#020617" stroke={REFERENCE} strokeWidth="2.5" data-testid="jwst-reference-marker" />
                </svg>
              </div>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-amber-200">
                <input type="checkbox" checked={showReference} onChange={(e) => setShowReference(e.target.checked)}
                  data-testid="jwst-reference-toggle" className="h-4 w-4 accent-amber-300" />
                显示 Horizons 参考线
              </label>
              <p className="text-xs leading-5 text-slate-400">隐藏参考线时保留所选日标记。XY / XZ、日期与显隐共用固定范围，两个方向每 km 的显示长度相同。</p>

              <div className="mt-4 border-t border-white/10 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="jwst-date" className="text-sm text-slate-400">逐日日期 · TDB</label>
                  <span className="text-xs text-slate-400">第 {index + 1} / {rows.length} 日 · {index <= fitEnd ? "相位拟合段" : "留出段"}</span>
                </div>
                <output htmlFor="jwst-date" className="mt-2 block break-words font-mono text-sm text-cyan-100" data-testid="jwst-cursor"
                  data-index={index} data-tdb-seconds={epoch(index)}>{date}</output>
                <input id="jwst-date" type="range" min={0} max={last} step={1} value={index} aria-valuetext={date}
                  onChange={(e) => select(Number(e.target.value))} className="mt-1 block h-11 w-full min-w-0 accent-cyan-300" data-testid="jwst-date-slider" />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={BUTTON} onClick={() => select(index - 1)} disabled={index === 0} aria-label="前一日">←</button>
                  <button type="button" className={BUTTON} onClick={() => select(index + 1)} disabled={index === last} aria-label="后一日">→</button>
                  <button type="button" className={BUTTON} onClick={() => select(0)}>首日</button>
                  <button type="button" className={BUTTON} onClick={() => select(fitEnd)}>拟合末日</button>
                  <button type="button" className={BUTTON} onClick={() => select(fitEnd + 1)}>留出首日</button>
                  <button type="button" className={BUTTON} onClick={() => select(last)}>末日</button>
                </div>
                <p className="mt-2 text-xs leading-5 text-slate-500">方向键逐日移动，Home / End 到首末日。仅选取冻结逐日行，不在日期间插值。</p>
              </div>
            </section>

            <section className={`${PANEL} p-3 sm:p-4`} aria-labelledby="jwst-residual-title">
              <h2 id="jwst-residual-title" className="text-base font-medium">模型与 Horizons 的位置差（km）</h2>
              <p className="mt-2 text-sm leading-6 text-slate-400">全 {rows.length} 个历元的三维距离，含投影外的分量；折线连接全部逐日残差。</p>
              <p className="mt-2 break-words font-mono text-sm text-amber-100" data-testid="jwst-residual-value" data-residual-km={row[6]}>{row[6]} km</p>
              <svg viewBox={`0 0 ${WIDTH} ${ERROR_HEIGHT}`} className="mt-3 block h-auto w-full max-w-full" role="img"
                aria-label="全历元三维位置差曲线，竖线分开相位拟合段与留出段" data-testid="jwst-residual-plot" data-max-km={residual.ceiling}>
                <rect x={ERROR_BOX.left} y={ERROR_BOX.top} width={ERROR_BOX.right - ERROR_BOX.left} height={ERROR_BOX.bottom - ERROR_BOX.top} fill="#020617" stroke="#334155" />
                <rect x={ERROR_BOX.left} y={ERROR_BOX.top} width={fitBoundaryX - ERROR_BOX.left} height={ERROR_BOX.bottom - ERROR_BOX.top} fill={MODEL} fillOpacity="0.06" />
                {[0, residual.ceiling / 2, residual.ceiling].map((value) => <g key={value}>
                  <line x1={ERROR_BOX.left} x2={ERROR_BOX.right} y1={errorY(value)} y2={errorY(value)} stroke="#1e293b" />
                  <text x={ERROR_BOX.left - 8} y={errorY(value) + 6} textAnchor="end" fill="#94a3b8" fontSize="16">{value}</text>
                </g>)}
                <line x1={fitBoundaryX} x2={fitBoundaryX} y1={ERROR_BOX.top} y2={ERROR_BOX.bottom} stroke="#94a3b8" strokeDasharray="4 4" />
                <polyline points={residual.points} fill="none" stroke={REFERENCE} strokeWidth="1.3" vectorEffect="non-scaling-stroke"
                  data-testid="jwst-residual-path" data-count={rows.length} />
                <line x1={errorX(index)} x2={errorX(index)} y1={ERROR_BOX.top} y2={ERROR_BOX.bottom} stroke={MODEL} strokeOpacity="0.7" />
                <circle cx={errorX(index)} cy={errorY(row[6])} r="4" fill={MODEL} data-testid="jwst-residual-marker" />
                <g fontSize="18" fill="#94a3b8">
                  <text x={ERROR_BOX.left + 8} y={ERROR_BOX.top + 23}>拟合</text>
                  <text x={fitBoundaryX + 8} y={ERROR_BOX.top + 23}>留出</text>
                  <text x={ERROR_BOX.left} y="204">{calendar(epoch(0)).slice(0, 10)}</text>
                  <text x={ERROR_BOX.right} y="204" textAnchor="end">{calendar(epoch(last)).slice(0, 10)}</text>
                  <text x={ERROR_BOX.right} y="227" textAnchor="end">TDB</text>
                </g>
              </svg>
            </section>
          </div>

          <aside className="min-w-0 space-y-5">
            <section className={`${PANEL} space-y-4 p-4`} aria-labelledby="jwst-model-title">
              <h2 id="jwst-model-title" className="font-medium">模型与覆盖</h2>
              <dl className="space-y-3 text-sm leading-6">
                <div><dt className="text-slate-400">晕轨道周期</dt><dd className="break-words font-mono text-cyan-100">{(model.periodS / 86400).toFixed(9)} 天</dd></div>
                <div><dt className="text-slate-400">雅可比常数（无量纲）</dt><dd className="break-all font-mono text-cyan-100">{model.jacobiConstant}</dd></div>
                <div><dt className="text-slate-400">覆盖期 · 每步 {reference.stepS / 86400} TDB 日</dt><dd className="font-mono text-xs">{calendar(epoch(0))}<br />至 {calendar(epoch(last))}</dd></div>
                <div><dt className="text-slate-400">仅相位拟合 · 前 {comparison.phaseFitNodeCount} 点</dt><dd className="font-mono text-xs">{calendar(epoch(0)).slice(0, 10)} — {calendar(epoch(fitEnd)).slice(0, 10)} TDB</dd></div>
              </dl>
              <p className="text-xs leading-5 text-slate-500">后续 {rows.length - comparison.phaseFitNodeCount} 点为留出段；未用留出段重新拟合。模型的数值积分精度与此处的模型近似位置差是不同的量。</p>
            </section>

            <section className={`${PANEL} space-y-3 p-4`} aria-labelledby="jwst-stats-title">
              <h2 id="jwst-stats-title" className="font-medium">三维位置差统计</h2>
              <dl className="space-y-3 text-sm leading-6">
                {([
                  ["拟合段 RMS", comparison.phaseFitRmsKm],
                  ["留出段 RMS", comparison.holdoutRmsKm],
                  ["全部历元 RMS", comparison.rmsKm],
                  ["最大位置差", comparison.maxErrorKm],
                ] as const).map(([label, value]) => <div key={label}>
                  <dt className="text-slate-400">{label}</dt><dd className="break-words font-mono text-amber-100">{km(value)} km</dd>
                </div>)}
              </dl>
              <p className="break-words text-xs leading-5 text-slate-500">最大差历元：{calendar(epoch(comparison.maxErrorIndex))}</p>
            </section>

            <section className={`${PANEL} space-y-3 p-4 text-sm leading-6 text-slate-400`} aria-labelledby="jwst-frame-title">
              <h2 id="jwst-frame-title" className="font-medium text-slate-200">坐标怎么读</h2>
              <p>原点是地月质心 EMB（地球与月球的共同质量中心），不是太阳中心。图中 EMB 标记只表示原点。</p>
              <p>x 轴由太阳指向 EMB，并向日地 L2 延伸；z 轴沿瞬时 EMB 日心轨道角动量，y 轴补成右手系。</p>
              <p>参考轨迹已投影到该瞬时共转坐标系。模型尺度固定为 1 au；曲线连接逐日采样点，圆点／圆环严格取当前日的模型／参考位置。</p>
              <p className="text-xs text-slate-500">这是理想模型与历史重建轨迹的对照，不是未来位置预报。</p>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}
