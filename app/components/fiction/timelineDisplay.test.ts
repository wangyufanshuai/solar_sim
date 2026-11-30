import { describe, expect, it } from "vitest";
import { sampleFictionProbeFlight } from "../../lib/fiction/sim/fictionProbe";
import { loadFictionProbeTimeline } from "../../lib/fiction/sim/fictionProbeReplay";
import { loadFictionTimeline } from "../../lib/fiction/sim/fictionTimeline";
import {
  compareWithinUlp, coordinateYearAtProperTime, fmtSci, INTERSTELLAR_BOUNDS, nextEventTime, planProjector, readoutText,
  sampleIndexAt, SECONDS_PER_JULIAN_YEAR, signalKey, timelineReadout, ulpDistance,
} from "./timelineDisplay";

const nextUp = (x: number) => {
  const v = new DataView(new ArrayBuffer(8));
  v.setFloat64(0, x);
  v.setBigUint64(0, v.getBigUint64(0) + BigInt(1));
  return v.getFloat64(0);
};

describe("X5/X6 timeline display helpers", () => {
  it("ulpDistance counts doubles between values; compareWithinUlp keeps structure strict", () => {
    expect(ulpDistance(1, 1)).toBe(0);
    expect(ulpDistance(1, nextUp(nextUp(1)))).toBe(2);
    expect(ulpDistance(278.55681952557404, 278.5568195255741)).toBe(1);
    expect(ulpDistance(-1, 1)).toBe(Infinity);
    const a = { x: [1, 2.5], s: "a" }, b = { x: [1, nextUp(2.5)], s: "a" };
    expect(compareWithinUlp(a, b, 1)).toEqual([{ path: ".x.1", recorded: 2.5, recomputed: nextUp(2.5), ulp: 1 }]);
    expect(compareWithinUlp(a, b, 0)).toBeNull();
    expect(compareWithinUlp(a, { ...b, s: "b" }, 4)).toBeNull();
    expect(compareWithinUlp(a, { s: "a", x: [1, 2.5] }, 4)).toBeNull(); // key order
    expect(compareWithinUlp(a, { x: [1], s: "a" }, 4)).toBeNull();
  });

  it("plan projection is uniform, centred and y-up", () => {
    const p = planProjector(INTERSTELLAR_BOUNDS, 600, 260, 14);
    const b = INTERSTELLAR_BOUNDS;
    expect(p.x((b.minX + b.maxX) / 2)).toBeCloseTo(300, 12);
    expect(p.y((b.minY + b.maxY) / 2)).toBeCloseTo(130, 12);
    expect(p.y(1) - p.y(0)).toBeCloseTo(-p.scale, 12);
    expect(p.x(1) - p.x(0)).toBeCloseTo(p.scale, 12);
    // the limiting axis fills exactly width − 2·pad or height − 2·pad
    expect(Math.min(600 - 28 - (b.maxX - b.minX) * p.scale, 260 - 28 - (b.maxY - b.minY) * p.scale)).toBeCloseTo(0, 9);
  });

  it("formats exponents as superscripts and small numbers as decimals", () => {
    expect(fmtSci(1.0e10, "kg")).toBe("1.000×10¹⁰ kg");
    expect(fmtSci(3.803e-3, "W/m²")).toBe("3.803×10⁻³ W/m²");
    expect(fmtSci(1715.2, "W/m²")).toBe("1715 W/m²");
    expect(fmtSci(0, "J")).toBe("0 J");
  });

  it("labels reply signals by sender, round and root signal", async () => {
    const tl = await loadFictionTimeline();
    const ids = tl.events.flatMap((e) => (e.kind === "signal-emitted" ? [e.source.id] : []));
    expect(ids.slice(0, 3).map(signalKey)).toEqual(["A", "C", "B"]);
    for (const id of ids.slice(3)) expect(signalKey(id)).toMatch(/^(发送站 A|发送站 B|接收站)#\d+←[ABC]$/);
    expect(new Set(ids.map(signalKey)).size).toBe(ids.length);
  });

  it("proper-time bisection lands on the flip at half the proper duration and on arrival at all of it", async () => {
    const tl = await loadFictionProbeTimeline();
    expect(tl.probeFlights).toHaveLength(2);
    for (const f of tl.probeFlights) {
      const sample = (t: number) => sampleFictionProbeFlight(f, t);
      const mid = (f.launchAtJulianYears + f.arrivalAtJulianYears) / 2;
      expect(coordinateYearAtProperTime(f, f.properDurationS / 2, sample)).toBeCloseTo(mid, 9);
      expect(coordinateYearAtProperTime(f, f.properDurationS, sample)).toBeCloseTo(f.arrivalAtJulianYears, 9);
      expect(f.coordinateDurationS / SECONDS_PER_JULIAN_YEAR).toBeCloseTo(f.arrivalAtJulianYears - f.launchAtJulianYears, 9);
    }
  });

  it("readout and event navigation follow the timeline", async () => {
    const tl = await loadFictionProbeTimeline();
    const first = tl.events[0]!.elapsedJulianYears;
    expect(nextEventTime(tl.events, -1, 1)).toBe(first);
    expect(nextEventTime(tl.events, first, -1)).toBeNull();
    const t = 22;
    const after = nextEventTime(tl.events, t, 1)!, before = nextEventTime(tl.events, t, -1)!;
    expect(before).toBeLessThan(t);
    expect(after).toBeGreaterThan(t);
    expect(tl.events.some((e) => e.elapsedJulianYears > before && e.elapsedJulianYears < after && e.elapsedJulianYears !== t)).toBe(false);
    const r = timelineReadout(tl, t);
    for (const site of tl.sites) expect(r.delivered[site.id]).toEqual(tl.deliveredAt(site.id, t).map((d) => d.signalId));
    expect(readoutText(timelineReadout(tl, t))).toBe(readoutText(r));
    expect(sampleIndexAt({ times: new Float64Array([0, 1, 2]) }, 1.5)).toBe(1);
    expect(sampleIndexAt({ times: new Float64Array([0, 1, 2]) }, -3)).toBe(0);
  });
});
