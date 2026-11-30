"use client";
/**
 * Roadmap X2-v (step 3): the bottom panel of /fiction/signals in the Hanhai 10,000-year replay.
 * Small multiples on one shared time axis (0–10,000 Julian years), one quantity and one y axis per
 * row, all read from Codex's data without recomputation:
 * - latitude × time temperature map of the 32 equal-area bands (X2-c climate series; each pixel
 *   column is the mean of the 2-year nodes in it, hanhaiDisplay.bandColumnMeans);
 * - temperature of the band of the Hanhai civilization (the receiver);
 * - beam-normal irradiance of each star at Hanhai, log axis (the three differ by ~5 decades);
 * - energy and water of the selected civilization, after each rule step (X2-c rule v2 snapshots);
 * - that civilization's state lane (grey = silent, yellow = broadcast).
 * Lines use M4 aggregation (hanhaiDisplay.m4Path), so every node's value is inside the drawn stroke.
 * The page's single time t sets the cursor; the readout and the hover tooltip use the same rules as
 * the HUD (climate: the latest node at or before t; state: the latest frame at or before t). A click
 * jumps t to that time.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { FictionCivilizationReplay } from "../../lib/fiction/sim/fictionCivilizationReplay";
import { readHourglassClimate, type HourglassClimateSeries } from "../../lib/fiction/sim/hourglassClimate";
import type { FictionCivilizationId } from "../../lib/fiction/sim/fictionSignalReplay";
import { ACTION_NAMES, silentSpans, SITE_STATE_COLORS, snapshotIndexAt, stateOf } from "./civilizationDisplay";
import {
  bandColumnMeans, climateWindow, linearScale, logScale, logTicks, m4Path, niceTicks, STAR_LINE_COLORS, STAR_NAMES, temperatureRamp, type Scale,
} from "./hanhaiDisplay";
import { siteName } from "./signalsDisplay";

const GUTTER = 112, RIGHT = 44, GAP = 7, AXIS = 15;
const ROWS = [
  { key: "map", h: 56 }, { key: "temp", h: 40 }, { key: "irr", h: 56 }, { key: "energy", h: 30 }, { key: "water", h: 30 }, { key: "lane", h: 8 },
] as const;
type RowKey = (typeof ROWS)[number]["key"];
const IRR_DOMAIN: [number, number] = [1e-3, 1e4];
const INK = "#cbd5e1", MUTED = "#64748b", GRID = "rgba(148,163,184,0.18)";

function layout() {
  let y = 4;
  const out = {} as Record<RowKey, { top: number; h: number }>;
  for (const r of ROWS) { out[r.key] = { top: y, h: r.h }; y += r.h + GAP; }
  return { rows: out, height: y + AXIS };
}
const L = layout();

function fmt(x: number, digits = 2) {
  if (x === 0) return "0";
  const a = Math.abs(x);
  return a >= 1000 ? x.toFixed(0) : a >= 1 ? x.toFixed(digits) : x.toPrecision(3);
}

export default function HanhaiClimatePanel({
  civ, series, selected, t, onJump,
}: {
  civ: FictionCivilizationReplay; series: HourglassClimateSeries; selected: FictionCivilizationId; t: number; onJump: (t: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // the panel's time axis is the civilization replay window; the climate series also holds history
  const t0 = civ.snapshots[0]!.timeJulianYears, t1 = civ.snapshots.at(-1)!.timeJulianYears;
  const win = useMemo(() => climateWindow(series, t0, t1), [series, t0, t1]);
  const plotW = Math.max(width - GUTTER - RIGHT, 10);
  const sx = useMemo(() => linearScale(t0, t1, GUTTER, GUTTER + plotW), [t0, t1, plotW]);
  const band = civ.agents.find((a) => a.latitudeBandIndex !== undefined)?.latitudeBandIndex ?? 0;
  const bandHolder = civ.agents.find((a) => a.latitudeBandIndex !== undefined)?.id ?? null;

  const data = useMemo(() => {
    const times = win.nodes.map((n) => n.elapsedJulianYears);
    const temp = win.nodes.map((n) => n.temperatureK[band]!);
    const irr = win.starIds.map((_, k) => win.nodes.map((n) => n.irradianceWm2ByStar[k]!));
    return { times, temp, irr };
  }, [win, band]);
  // the map's colour range is the range of the drawn column means, widened to whole 5 K
  const map = useMemo(() => {
    const cols = Math.round(plotW), means = bandColumnMeans(win, cols);
    let lo = Infinity, hi = -Infinity;
    for (const v of means) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return { cols, means, domain: [Math.floor(lo / 5) * 5, Math.ceil(hi / 5) * 5] as [number, number] };
  }, [win, plotW]);

  const civSeries = useMemo(() => {
    const times = civ.snapshots.map((s) => s.timeJulianYears);
    const st = civ.snapshots.map((s) => stateOf(s, selected));
    return { times, energy: st.map((x) => x.energy), water: st.map((x) => x.water), silent: silentSpans(civ, selected) };
  }, [civ, selected]);
  const broadcasts = useMemo(
    () => civ.events.filter((e) => e.kind === "action" && e.action === "broadcast" && e.civilizationId === selected).map((e) => e.timeJulianYears),
    [civ, selected],
  );

  // y scales (row-local; pixel rows grow downward)
  const ys = useMemo(() => {
    const row = (k: RowKey) => L.rows[k];
    const lin = (k: RowKey, values: number[], floorZero = false) => {
      let lo = Math.min(...values), hi = Math.max(...values);
      if (floorZero) lo = 0;
      if (hi - lo < 1e-9) { hi += 1; lo -= floorZero ? 0 : 1; }
      const ticks = niceTicks(lo, hi, 2);
      const d0 = Math.min(lo, ticks[0]!), d1 = Math.max(hi, ticks.at(-1)!);
      return { s: linearScale(d0, d1, row(k).top + row(k).h, row(k).top), ticks: niceTicks(d0, d1, 2), kind: "linear" as const };
    };
    return {
      temp: lin("temp", data.temp),
      irr: { s: logScale(IRR_DOMAIN[0], IRR_DOMAIN[1], row("irr").top + row("irr").h, row("irr").top), ticks: logTicks(IRR_DOMAIN[0], IRR_DOMAIN[1]).filter((_, i) => i % 2 === 1), kind: "log" as const },
      energy: lin("energy", civSeries.energy, true),
      water: lin("water", civSeries.water, true),
    };
  }, [data, civSeries]);

  // temperature map: one canvas pixel per plot column and band (north at the top), CSS-scaled vertically
  useEffect(() => {
    const c = canvas.current;
    if (!c || plotW < 10) return;
    const bands = series.latitudeDeg.length, { cols, means } = map;
    c.width = cols; c.height = bands;
    const img = c.getContext("2d")!.createImageData(cols, bands);
    const [d0, d1] = map.domain;
    for (let b = 0; b < bands; b++) {
      const row = bands - 1 - b;
      for (let x = 0; x < cols; x++) {
        const [r, g, bl] = temperatureRamp((means[b * cols + x]! - d0) / (d1 - d0));
        const o = 4 * (row * cols + x);
        img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = bl; img.data[o + 3] = 255;
      }
    }
    c.getContext("2d")!.putImageData(img, 0, 0);
  }, [series, plotW, map]);

  const readAt = (x: number) => {
    const tc = Math.min(Math.max(x, t0), t1);
    const climate = readHourglassClimate(series, band, tc);
    const k = snapshotIndexAt(civ, tc);
    const snap = civ.snapshots[k]!;
    const st = stateOf(snap, selected);
    return { t: tc, climate, frame: k, frameTime: snap.timeJulianYears, energy: st.energy, water: st.water, action: st.action ?? null, mode: st.mode };
  };
  const now = readAt(t);
  const tip = hover === null ? null : readAt(hover);
  const latOf = (b: number) => series.latitudeDeg[b]!;
  const latText = (v: number) => `${Math.abs(v).toFixed(1)}°${v >= 0 ? "N" : "S"}`;
  const mapRow = L.rows.map;
  const bandY = mapRow.top + ((series.latitudeDeg.length - 1 - band + 0.5) / series.latitudeDeg.length) * mapRow.h;
  const xTicks = niceTicks(t0, t1, 5);

  const yAxis = (k: RowKey, s: Scale, ticks: number[], label: (v: number) => string) => (
    <g>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={GUTTER} x2={GUTTER + plotW} y1={s(v)} y2={s(v)} stroke={GRID} />
          <text x={GUTTER - 4} y={s(v) + 3} textAnchor="end" fontSize={9} fill={MUTED}>{label(v)}</text>
        </g>
      ))}
      <text x={4} y={L.rows[k].top + 9} fontSize={10.5} fill={INK}>{
        { map: "纬带温度", temp: "接收站纬带", irr: "三星辐照", energy: "能量", water: "水", lane: "状态" }[k]
      }</text>
    </g>
  );

  return (
    <div className="absolute bottom-3 left-3 right-3 z-20 rounded border border-white/10 bg-black/80 px-2 pb-1 pt-1 text-[11px] min-[900px]:left-[23.5rem] max-[899px]:bg-black max-[899px]:max-h-[38dvh] max-[899px]:overflow-y-auto max-[899px]:overscroll-contain" data-testid="hanhai-panel">
      <div className="flex items-baseline justify-between px-1 pb-0.5 text-slate-400">
        <span>旱海万年（X2-c 气候 + 规则 v2）· {siteName(selected)}的资源 · 横轴：旱海纪年（儒略年）</span>
        <span className="font-mono tabular-nums text-slate-200" data-testid="hanhai-readout"
          data-t={now.t} data-node={now.climate.nodeIndex} data-node-time={now.climate.nodeJulianYears} data-temperature={now.climate.temperatureK}
          data-irradiance={now.climate.irradianceWm2ByStar.join(",")} data-frame={now.frame} data-energy={now.energy} data-water={now.water} data-action={now.action ?? ""}>
          t = {now.t.toFixed(1)} 年 · 节点 {now.climate.nodeIndex}（{now.climate.nodeJulianYears} 年）· T = {now.climate.temperatureK.toFixed(2)} K
        </span>
      </div>
      <div ref={box} className="relative">
        {width > 0 ? (
          <>
            <canvas ref={canvas} className="pointer-events-none absolute" data-testid="hanhai-map"
              style={{ left: GUTTER, top: mapRow.top, width: plotW, height: mapRow.h, imageRendering: "pixelated" }} />
            <svg width={width} height={L.height} className="block cursor-crosshair" data-testid="hanhai-svg"
              data-t0={t0} data-t1={t1} data-plot-left={GUTTER} data-plot-width={plotW}
              onMouseMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left;
                setHover(x >= GUTTER && x <= GUTTER + plotW ? t0 + ((x - GUTTER) / plotW) * (t1 - t0) : null);
              }}
              onMouseLeave={() => setHover(null)}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left;
                if (x >= GUTTER && x <= GUTTER + plotW) onJump(t0 + ((x - GUTTER) / plotW) * (t1 - t0));
              }}>
              {/* temperature map frame, band marker and colour key */}
              {yAxis("map", linearScale(0, 1, 0, 0), [], () => "")}
              <text x={4} y={mapRow.top + 21} fontSize={9} fill={MUTED}>北 ↑ 32 纬带</text>
              <text x={4} y={mapRow.top + 32} fontSize={9} fill={MUTED}>列内节点平均</text>
              <rect x={GUTTER} y={mapRow.top} width={plotW} height={mapRow.h} fill="none" stroke={GRID} />
              <line x1={GUTTER} x2={GUTTER + plotW} y1={bandY} y2={bandY} stroke="#67e8f9" strokeOpacity={0.55} strokeDasharray="3 3" />
              <text x={GUTTER + plotW + 3} y={bandY + 3} fontSize={9} fill="#67e8f9">{latText(latOf(band))}</text>
              <g data-testid="hanhai-map-key" data-k0={map.domain[0]} data-k1={map.domain[1]}>
                <text x={GUTTER + plotW + 3} y={mapRow.top + 8} fontSize={9} fill={MUTED}>{map.domain[1]} K</text>
                <text x={GUTTER + plotW + 3} y={mapRow.top + mapRow.h} fontSize={9} fill={MUTED}>{map.domain[0]} K</text>
              </g>

              {yAxis("temp", ys.temp.s, ys.temp.ticks, (v) => `${v}`)}
              <text x={4} y={L.rows.temp.top + 20} fontSize={9} fill={MUTED}>K · {latText(latOf(band))}</text>
              <path d={m4Path(data.times, data.temp, sx, ys.temp.s)} fill="none" stroke="#fdba74" strokeWidth={1.25} data-testid="hanhai-line-temp"
                data-y0={ys.temp.s.domain[0]} data-y1={ys.temp.s.domain[1]} data-top={L.rows.temp.top} data-height={L.rows.temp.h} />

              {yAxis("irr", ys.irr.s, ys.irr.ticks, (v) => (v >= 1 ? `${v}` : v.toExponential(0)))}
              <text x={4} y={L.rows.irr.top + 20} fontSize={9} fill={MUTED}>W/m² · 对数</text>
              {series.starIds.map((id, k) => (
                <g key={id}>
                  <path d={m4Path(data.times, data.irr[k]!, sx, ys.irr.s)} fill="none" stroke={STAR_LINE_COLORS[id] ?? INK} strokeWidth={1.25}
                    data-testid={`hanhai-line-irr-${k}`} data-y0={IRR_DOMAIN[0]} data-y1={IRR_DOMAIN[1]} data-top={L.rows.irr.top} data-height={L.rows.irr.h} />
                  <text x={GUTTER + plotW + 3} y={ys.irr.s(data.irr[k]!.at(-1)!) + 3} fontSize={9.5} fill={INK}>{STAR_NAMES[id] ?? id}</text>
                </g>
              ))}

              {yAxis("energy", ys.energy.s, ys.energy.ticks, (v) => fmt(v, 0))}
              <path d={m4Path(civSeries.times, civSeries.energy, sx, ys.energy.s)} fill="none" stroke={INK} strokeWidth={1.25} data-testid="hanhai-line-energy"
                data-y0={ys.energy.s.domain[0]} data-y1={ys.energy.s.domain[1]} data-top={L.rows.energy.top} data-height={L.rows.energy.h} />
              {yAxis("water", ys.water.s, ys.water.ticks, (v) => fmt(v, 0))}
              <path d={m4Path(civSeries.times, civSeries.water, sx, ys.water.s)} fill="none" stroke="#93c5fd" strokeWidth={1.25} data-testid="hanhai-line-water"
                data-y0={ys.water.s.domain[0]} data-y1={ys.water.s.domain[1]} data-top={L.rows.water.top} data-height={L.rows.water.h} />

              {yAxis("lane", linearScale(0, 1, 0, 0), [], () => "")}
              <rect x={GUTTER} y={L.rows.lane.top} width={plotW} height={L.rows.lane.h} fill={SITE_STATE_COLORS.active} fillOpacity={0.18} />
              {civSeries.silent.map(([a, b]) => (
                <rect key={a} x={sx(a)} y={L.rows.lane.top} width={Math.max(sx(b) - sx(a), 0.5)} height={L.rows.lane.h} fill={SITE_STATE_COLORS.silent} />
              ))}
              {broadcasts.map((b) => (
                <rect key={b} x={sx(b) - 1} y={L.rows.lane.top - 2} width={2} height={L.rows.lane.h + 4} fill={SITE_STATE_COLORS.broadcast} />
              ))}

              {/* time axis */}
              {xTicks.map((v) => (
                <g key={v}>
                  <line x1={sx(v)} x2={sx(v)} y1={L.height - AXIS} y2={L.height - AXIS + 3} stroke={MUTED} />
                  <text x={sx(v)} y={L.height - 3} textAnchor="middle" fontSize={9.5} fill={MUTED}>{v}</text>
                </g>
              ))}

              <line x1={sx(now.t)} x2={sx(now.t)} y1={0} y2={L.height - AXIS} stroke="#f0abfc" strokeOpacity={0.9} data-testid="hanhai-cursor" data-x={sx(now.t)} />
              {hover !== null ? <line x1={sx(hover)} x2={sx(hover)} y1={0} y2={L.height - AXIS} stroke="#e2e8f0" strokeOpacity={0.35} pointerEvents="none" /> : null}
            </svg>
            {tip ? (
              <div className="pointer-events-none absolute z-10 whitespace-nowrap rounded border border-white/15 bg-slate-950/95 px-2 py-1 text-[11px] leading-snug text-slate-200"
                style={{ left: Math.min(sx(tip.t) + 10, width - 210), top: 2 }} data-testid="hanhai-tooltip">
                <div className="font-mono tabular-nums">{tip.t.toFixed(1)} 年 · 节点 {tip.climate.nodeJulianYears} 年</div>
                <div>T（{latText(latOf(band))}）<span className="font-mono">{tip.climate.temperatureK.toFixed(2)} K</span></div>
                {series.starIds.map((id, k) => (
                  <div key={id}>{STAR_NAMES[id]} <span className="font-mono">{fmt(tip.climate.irradianceWm2ByStar[k]!, 2)} W/m²</span></div>
                ))}
                <div>{siteName(selected)}：能量 <span className="font-mono">{tip.energy.toFixed(1)}</span>，水 <span className="font-mono">{tip.water.toFixed(1)}</span>，{tip.action ? ACTION_NAMES[tip.action] : "起始帧"}</div>
              </div>
            ) : null}
          </>
        ) : <div style={{ height: L.height }} />}
      </div>
      <div className="px-1 text-[10px] leading-snug text-slate-500">
        气候是 Codex X2-c 的能量平衡模型（2 年平均节点），资源和动作是规则 v2 的示范单位，不是预测。{bandHolder ? `只有${siteName(bandHolder)}在旱海上；` : ""}外部文明没有旱海气候，资源不随气候变化。曲线按像素列保留首、末、最小、最大值（M4），不丢峰值。
      </div>
    </div>
  );
}
