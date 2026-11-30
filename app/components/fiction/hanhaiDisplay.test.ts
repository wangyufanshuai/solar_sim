import { describe, expect, it } from "vitest";
import { loadHourglassClimate } from "../../lib/fiction/sim/hourglassClimate";
import { loadHourglassPredictability } from "../../lib/fiction/sim/hourglassPredictability";
import {
  auLabel, bandColumnMeans, climateWindow, crossedFraction, horizonRows, linearScale, logScale, logTicks, m4Indices, niceTicks, temperatureRamp,
} from "./hanhaiDisplay";

describe("hanhaiDisplay", () => {
  it("M4 keeps the first, min, max and last sample of every pixel column", () => {
    const xs = Array.from({ length: 1000 }, (_, i) => i);
    const ys = xs.map((x) => Math.sin(x * 0.37) * 10 + (x === 503 ? 100 : 0));
    const sx = linearScale(0, 999, 0, 50);
    const keep = m4Indices(xs, ys, sx);
    expect(keep).toContain(503);
    expect(keep.length).toBeLessThanOrEqual(4 * 51);
    expect([...keep].sort((a, b) => a - b)).toEqual(keep);
    // within every column the kept min and max equal the data's
    const cols = new Map<number, number[]>();
    xs.forEach((x, i) => { const c = Math.floor(sx(x)); cols.set(c, [...(cols.get(c) ?? []), i]); });
    for (const idx of cols.values()) {
      const kept = idx.filter((i) => keep.includes(i));
      expect(Math.min(...kept.map((i) => ys[i]!))).toBe(Math.min(...idx.map((i) => ys[i]!)));
      expect(Math.max(...kept.map((i) => ys[i]!))).toBe(Math.max(...idx.map((i) => ys[i]!)));
      expect(kept[0]).toBe(idx[0]);
      expect(kept.at(-1)).toBe(idx.at(-1));
    }
  });

  it("scales and ticks", () => {
    expect(linearScale(0, 10_000, 100, 1100)(2500)).toBe(350);
    const s = logScale(10, 100_000, 0, 400);
    expect(s(1000)).toBeCloseTo(200, 12);
    expect(s(0)).toBe(0);
    expect(niceTicks(0, 10_000, 5)).toEqual([0, 2000, 4000, 6000, 8000, 10_000]);
    expect(logTicks(1e-3, 1e4)).toEqual([1e-3, 1e-2, 1e-1, 1, 10, 100, 1000, 1e4]);
    expect(auLabel(1e-8)).toBe("10⁻⁸");
    expect(temperatureRamp(0)).toEqual([0x1c, 0x0d, 0x04]);
    expect(temperatureRamp(1)).toEqual([0xfe, 0xf3, 0xc7]);
  });

  it("column means of the temperature map average the nodes of each bin", async () => {
    // since X2-d the series starts at -3,670 years; the panel uses the replay window 0..10,000
    const full = await loadHourglassClimate();
    const series = climateWindow(full, 0, 10_000);
    expect(series.nodes[0]!.elapsedJulianYears).toBe(0);
    expect(series.nodes).toHaveLength(5001);
    const cols = 100, m = bandColumnMeans(series, cols), n = series.nodes.length;
    // bin 0 holds nodes with t in [0, 100) years: nodes 0..49 (2-year step)
    const band = 16, expected = series.nodes.slice(0, 50).reduce((a, x) => a + x.temperatureK[band]!, 0) / 50;
    expect(m[band * cols]).toBeCloseTo(expected, 3);
    // the last bin is closed and holds the final node
    const last = series.nodes.slice(n - 51).reduce((a, x) => a + x.temperatureK[band]!, 0) / 51;
    expect(m[band * cols + cols - 1]).toBeCloseTo(last, 3);
  });

  it("predictability rows repeat the fixture's summary and count crossings", async () => {
    const fixture = await loadHourglassPredictability();
    const rows = horizonRows(fixture);
    expect(rows).toHaveLength(8);
    const r = rows.find((x) => x.initialErrorAu === 1e-3 && x.thresholdAu === 1)!;
    const run = fixture.runs.find((x) => x.tolerance === "fine" && x.initialErrorAu === 1e-3)!;
    expect(r.median).toBe(run.summary.medianYearsByThreshold["1.0"]);
    expect(r.p10).toBe(run.summary.p10YearsByThreshold["1.0"]);
    expect(r.crossings).toHaveLength(64);
    expect(crossedFraction(r, 0)).toBe(0);
    expect(crossedFraction(r, r.median!)).toBeGreaterThanOrEqual(0.5);
    expect(crossedFraction(r, 200_000)).toBe(1);
  });
});
