/**
 * Roadmap X2-v (step 3): display helpers for the Hanhai 10,000-year replay on /fiction/signals,
 * without React or three.js. They read Codex's X2-c climate series and civilization replay
 * (app/lib/fiction/sim/hourglassClimate.ts, loadHanhaiCivilizationDemo) and Codex's X4-a
 * predictability ensemble (app/lib/fiction/sim/hourglassPredictability.ts); they compute no climate,
 * no rule and no orbit.
 *
 * - Curves are drawn with M4 aggregation (Jugel et al., VLDB 2014): for every pixel column the
 *   first, minimum, maximum and last sample of that column are kept, in sample order. A polyline
 *   through them covers exactly the pixels the full polyline would, so peaks narrower than a pixel
 *   survive; it adds no value that is not in the data.
 * - The latitude × time temperature map shows, per pixel column, the mean of the nodes whose time
 *   falls in that column (an average, labelled as such on the page).
 * - The predictability chart shows, per initial error and threshold, the P10, median and P90 of the
 *   64 directions' first-crossing times, and the fraction of directions that have crossed by t.
 */
import type { HourglassClimateSeries } from "../../lib/fiction/sim/hourglassClimate";
import type {
  HourglassPredictabilityFixture, HourglassPredictabilityThreshold, HourglassPredictabilityTolerance,
} from "../../lib/fiction/sim/hourglassPredictability";
import { hourglassPredictabilityThresholdKey } from "../../lib/fiction/sim/hourglassPredictability";

export type Dataset = "x2b" | "hanhai";

/** playback rates for the 10,000-year replay */
export const HANHAI_RATES = [
  { label: "100 年/秒", rate: 100 },
  { label: "500 年/秒", rate: 500 },
  { label: "2000 年/秒", rate: 2000 },
] as const;

/**
 * In the 10,000-year replay a wavefront is drawn while its radius is at most this many light-years
 * (the sites span ~11 ly); older fronts have left every site and would only wash the view out.
 * Display rule, not physics.
 */
export const HANHAI_FRONT_MAX_LY = 30;

/** star display names and line colours, in climate-series star order */
export const STAR_NAMES: Record<string, string> = {
  "fiction:star/heng": "衡", "fiction:star/banhuo": "伴火", "fiction:star/youtong": "游瞳",
};
export const STAR_LINE_COLORS: Record<string, string> = {
  "fiction:star/heng": "#fef3c7", "fiction:star/banhuo": "#f59e0b", "fiction:star/youtong": "#ef4444",
};

export type Scale = ((x: number) => number) & { readonly domain: readonly [number, number]; readonly range: readonly [number, number] };

export function linearScale(d0: number, d1: number, r0: number, r1: number): Scale {
  const k = (r1 - r0) / (d1 - d0 || 1);
  return Object.assign((x: number) => r0 + (x - d0) * k, { domain: [d0, d1] as const, range: [r0, r1] as const });
}

/** log10 scale; values ≤ 0 or below d0 map to r0 (the page labels that clamp) */
export function logScale(d0: number, d1: number, r0: number, r1: number): Scale {
  const l0 = Math.log10(d0), l1 = Math.log10(d1), k = (r1 - r0) / (l1 - l0);
  return Object.assign((x: number) => r0 + (Math.log10(Math.max(x, d0)) - l0) * k, { domain: [d0, d1] as const, range: [r0, r1] as const });
}

/** about `count` round ticks (1, 2, 5 × 10ⁿ steps) covering [min, max] */
export function niceTicks(min: number, max: number, count = 4): number[] {
  const span = max - min;
  if (!(span > 0)) return [min];
  const raw = span / count, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

/** powers of ten in [min, max] */
export function logTicks(min: number, max: number): number[] {
  const out: number[] = [];
  for (let e = Math.ceil(Math.log10(min) - 1e-9); 10 ** e <= max * (1 + 1e-9); e++) out.push(10 ** e);
  return out;
}

/**
 * M4 aggregation: indices of the first, min, max and last sample of every pixel column
 * floor(sx(x)), in sample order and without repeats. xs must be increasing.
 */
export function m4Indices(xs: ArrayLike<number>, ys: ArrayLike<number>, sx: (x: number) => number): number[] {
  const out: number[] = [];
  let i = 0;
  const n = xs.length;
  while (i < n) {
    const col = Math.floor(sx(xs[i]!));
    let j = i, lo = i, hi = i;
    while (j + 1 < n && Math.floor(sx(xs[j + 1]!)) === col) {
      j++;
      if (ys[j]! < ys[lo]!) lo = j;
      if (ys[j]! > ys[hi]!) hi = j;
    }
    for (const k of [...new Set([i, lo, hi, j])].sort((a, b) => a - b)) out.push(k);
    i = j + 1;
  }
  return out;
}

/** SVG path "M x y L x y …" through the M4 samples */
export function m4Path(xs: ArrayLike<number>, ys: ArrayLike<number>, sx: (x: number) => number, sy: (y: number) => number): string {
  return m4Indices(xs, ys, sx).map((k, n) => `${n === 0 ? "M" : "L"}${sx(xs[k]!).toFixed(2)} ${sy(ys[k]!).toFixed(2)}`).join("");
}

/**
 * The part of the climate series inside [t0, t1] Julian years. Since X2-d the series starts in the
 * history (−3,670 years) while the civilization replay starts at 0; the panel draws the replay
 * window. Node indices in readings still refer to the full series.
 */
export function climateWindow(series: HourglassClimateSeries, t0: number, t1: number): HourglassClimateSeries {
  return { ...series, nodes: series.nodes.filter((n) => n.elapsedJulianYears >= t0 && n.elapsedJulianYears <= t1) };
}

/**
 * Column means of the latitude × time temperature map: `columns` equal time bins over the series,
 * each the mean temperature of the nodes whose time lies in the bin (last bin closed). Row-major
 * [band][column], band 0 = the series' first (southernmost) latitude.
 */
export function bandColumnMeans(series: HourglassClimateSeries, columns: number): Float32Array {
  const bands = series.latitudeDeg.length, out = new Float32Array(bands * columns), count = new Uint32Array(columns);
  const t0 = series.nodes[0]!.elapsedJulianYears, t1 = series.nodes.at(-1)!.elapsedJulianYears;
  for (const node of series.nodes) {
    const c = Math.min(columns - 1, Math.floor(((node.elapsedJulianYears - t0) / (t1 - t0)) * columns));
    count[c]!++;
    for (let b = 0; b < bands; b++) out[b * columns + c]! += node.temperatureK[b]!;
  }
  for (let b = 0; b < bands; b++) for (let c = 0; c < columns; c++) out[b * columns + c]! /= count[c]! || 1;
  return out;
}

/**
 * Sequential one-hue ramp for temperature on the dark page: dark brown (cold) → pale amber (warm),
 * linear in sRGB between three stops of the same hue. Returns [r, g, b] in 0–255.
 */
const RAMP = [[0x1c, 0x0d, 0x04], [0xb4, 0x53, 0x09], [0xfe, 0xf3, 0xc7]] as const;
export function temperatureRamp(u: number): [number, number, number] {
  const x = Math.min(Math.max(u, 0), 1) * (RAMP.length - 1), i = Math.min(Math.floor(x), RAMP.length - 2), f = x - i;
  const a = RAMP[i]!, b = RAMP[i + 1]!;
  return [0, 1, 2].map((k) => Math.round(a[k]! + (b[k]! - a[k]!) * f)) as [number, number, number];
}

export type HorizonRow = {
  initialErrorAu: number; thresholdAu: HourglassPredictabilityThreshold;
  p10: number | null; median: number | null; p90: number | null; notReached: number;
  /** first-crossing years of every direction (null = not within the 200,000-year horizon), sorted */
  crossings: (number | null)[];
};

/** one row per (initial error, threshold), in the fixture's initial-error order, 0.1 AU before 1 AU */
export function horizonRows(fixture: HourglassPredictabilityFixture, tolerance: HourglassPredictabilityTolerance = "fine"): HorizonRow[] {
  const rows: HorizonRow[] = [];
  for (const e of fixture.initialErrorAu) {
    const run = fixture.runs.find((r) => r.tolerance === tolerance && r.initialErrorAu === e);
    if (!run) throw new RangeError(`no ${tolerance} run for ${e} AU`);
    for (const th of fixture.thresholdAu) {
      const key = hourglassPredictabilityThresholdKey(th);
      const crossings = run.passages.map((p) => p.firstCrossingYearsByThreshold[key]).sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
      rows.push({
        initialErrorAu: e, thresholdAu: th, crossings,
        p10: run.summary.p10YearsByThreshold[key], median: run.summary.medianYearsByThreshold[key],
        p90: run.summary.p90YearsByThreshold[key], notReached: run.summary.notReachedByThreshold[key],
      });
    }
  }
  return rows;
}

/** fraction of the row's directions whose separation has reached the threshold by time t */
export function crossedFraction(row: Pick<HorizonRow, "crossings">, t: number): number {
  return row.crossings.filter((c) => c !== null && c <= t).length / row.crossings.length;
}

/** "1e-8" style label for an initial error in AU */
export function auLabel(x: number): string {
  const e = Math.round(Math.log10(x));
  return Math.abs(x - 10 ** e) < 1e-12 * x ? `10⁻${String(-e).replace(/\d/g, (d) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(d)]!)}` : String(x);
}
