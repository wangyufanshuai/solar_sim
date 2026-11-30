"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { loadFictionCivilizationEnsemble, type FictionCivilizationEnsemble } from "../../lib/fiction/sim/fictionCivilizationEnsemble";
import type { FictionCivilizationId } from "../../lib/fiction/sim/fictionSignalReplay";
import { siteName } from "./signalsDisplay";

const METRICS = [
  { key: "energy", label: "能量" },
  { key: "water", label: "水" },
  { key: "broadcast", label: "累计广播" },
  { key: "research", label: "累计研究" },
  { key: "go-silent", label: "累计静默" },
] as const;
type Metric = typeof METRICS[number]["key"];
type Population = FictionCivilizationEnsemble["checkpoints"][number]["civilizations"][number];
type Point = Population["energy"] & { time: number };

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const PLOT_HEIGHT = 184;
const PADDING = 7;

function EnsemblePlot({ points, t }: { points: readonly Point[]; t: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const domain = useMemo(() => {
    const start = points[0]!.time;
    const end = points.at(-1)!.time;
    const low = Math.min(...points.map(point => point.p10));
    const high = Math.max(...points.map(point => point.p90));
    return { start, end, low, high: high > low ? high : low + 1 };
  }, [points]);
  const { start, end, low, high } = domain;
  const fraction = Math.max(0, Math.min(1, (t - start) / (end - start)));

  useEffect(() => {
    const node = canvas.current;
    const context = node?.getContext("2d");
    if (!node || !context) return;

    const { width, height } = node;
    const x = (time: number) => (time - start) / (end - start) * width;
    const y = (value: number) => height - PADDING - (value - low) / (high - low) * (height - PADDING * 2);
    context.clearRect(0, 0, width, height);
    context.strokeStyle = "#263443";
    for (const value of [low, (low + high) / 2, high]) {
      context.beginPath();
      context.moveTo(0, y(value));
      context.lineTo(width, y(value));
      context.stroke();
    }

    context.beginPath();
    for (const point of points) context.lineTo(x(point.time), y(point.p90));
    for (const point of [...points].reverse()) context.lineTo(x(point.time), y(point.p10));
    context.closePath();
    context.fillStyle = "#25455c";
    context.fill();

    context.beginPath();
    for (const point of points) context.lineTo(x(point.time), y(point.median));
    context.strokeStyle = "#f4d28d";
    context.lineWidth = 3;
    context.stroke();
  }, [points, start, end, low, high]);

  return (
    <div className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
      <div className="flex flex-col justify-between text-right font-mono text-[10px] tabular-nums text-slate-400">
        <span>{number.format(high)}</span>
        <span>{number.format(low)}</span>
      </div>
      <div className="relative overflow-hidden rounded border border-slate-700 bg-slate-950"
        data-testid="ensemble-plot" data-start={start} data-end={end} data-low={low} data-high={high}>
        <canvas ref={canvas} width={700} height={PLOT_HEIGHT} className="block h-24 w-full" aria-label="深蓝是 P10–P90 分布带，金线是中位数" role="img" />
        <span className="pointer-events-none absolute inset-y-0 w-px bg-fuchsia-300"
          style={{ left: fraction * 100 + "%", transform: fraction === 1 ? "translateX(-1px)" : undefined }}
          data-testid="ensemble-cursor" data-time={t} data-fraction={fraction} />
      </div>
      <div aria-hidden="true" />
      <div className="flex justify-between font-mono text-[10px] tabular-nums text-slate-400">
        <span>{number.format(start)}</span><span>{number.format(end)} 儒略年</span>
      </div>
    </div>
  );
}

function EnsembleReadout({ ensemble, selected, t }: {
  ensemble: FictionCivilizationEnsemble;
  selected: FictionCivilizationId;
  t: number;
}) {
  const [metric, setMetric] = useState<Metric>("energy");
  const actionCount = metric !== "energy" && metric !== "water";
  const points = useMemo(() => ensemble.checkpoints.flatMap(checkpoint => {
    const row = checkpoint.civilizations.find(civilization => civilization.id === selected);
    if (!row) return [];
    const values = metric === "energy" || metric === "water" ? row[metric] : row.cumulativeActions[metric];
    return [{ time: checkpoint.timeJulianYears, ...values }];
  }), [ensemble, selected, metric]);

  const sample = points.findLast(point => point.time <= t) ?? points[0];
  if (!sample) return <p className="text-slate-400">该文明暂无集合节点。</p>;

  return (
    <div className="pb-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-slate-300">{selected === "fiction:civ/receiver" ? "旱海" : siteName(selected)} · {number.format(ensemble.seedCount)} 个种子</span>
        <select aria-label="集合统计量" className="min-h-10 rounded border border-white/20 bg-slate-950 px-2 text-slate-100"
          value={metric} onChange={event => {
            const next = METRICS[event.currentTarget.selectedIndex];
            if (next) setMetric(next.key);
          }}>
          {METRICS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select>
      </div>
      <EnsemblePlot points={points} t={t} />
      <p className="mt-1 text-[11px] text-slate-400">蓝带 P10–P90 · 金线 中位数</p>
      <p className="text-[11px] text-slate-400">每 {ensemble.sampleIntervalJulianYears} 年采样 · 取不晚于当前时刻的最近节点</p>
      {actionCount && <p className="text-[11px] text-amber-200">本批动作计数仍有分位点超差。</p>}
      <p className="mt-1 font-mono text-[11px] text-slate-300">节点 {number.format(sample.time)} 儒略年</p>
      <dl className="mt-1 grid grid-cols-3 gap-1 text-center tabular-nums" data-testid="ensemble-readout" data-civilization={selected}
        data-t={t} data-node={sample.time} data-metric={metric} data-p10={sample.p10} data-median={sample.median} data-p90={sample.p90}>
        {(["p10", "median", "p90"] as const).map(key => (
          <div key={key} className="min-w-0 rounded border border-white/10 px-1 py-0.5">
            <dt className={key === "median" ? "text-amber-200" : "text-sky-200"}>{key === "median" ? "中位数" : key.toUpperCase()}</dt>
            <dd className="break-words font-mono text-[11px]">{number.format(sample[key])}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default function CivilizationEnsemblePanel({ selected, t }: { selected: FictionCivilizationId; t: number }) {
  const [requested, setRequested] = useState(false);
  const [ensemble, setEnsemble] = useState<FictionCivilizationEnsemble | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!requested) return;
    let live = true;
    loadFictionCivilizationEnsemble().then(
      fixture => { if (live) setEnsemble(fixture); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [requested]);

  return (
    <details className="border-t border-white/10" data-testid="ensemble-panel"
      onToggle={event => { if (event.currentTarget.open) setRequested(true); }}>
      <summary className="min-h-10 cursor-pointer content-center py-2 text-sky-200">文明集合分布</summary>
      {ensemble ? <EnsembleReadout ensemble={ensemble} selected={selected} t={t} />
        : <p className="pb-2 text-slate-400">{failed ? "集合数据读取失败。" : "读取集合数据…"}</p>}
    </details>
  );
}
