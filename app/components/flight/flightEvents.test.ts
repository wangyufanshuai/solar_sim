import { describe, expect, it } from "vitest";
import type { Trajectory } from "../../lib/astro/contract";
import artemisDemo from "../../lib/astro/fixtures/artemis-i-demo.json";
import f3FiniteThrust from "../../lib/astro/fixtures/synthetic-finite-thrust.json";
import f3LunarPerturbation from "../../lib/astro/fixtures/synthetic-lunar-perturbation.json";
import { burnSpans, countdownText, eventKindName, eventProgress, illuminationSpans, labelWidthPx, phaseAt, placeTickLabels, tickGroup, tickText, timelineMarks, timelineTicks } from "./flightEvents";
import { trajectorySpan } from "./flightTrajectories";

const f3 = f3FiniteThrust as unknown as Trajectory;
const lunar = f3LunarPerturbation as unknown as Trajectory;
const artemis = artemisDemo as unknown as Trajectory;

describe("flight events", () => {
  it("names event kinds, periapsis after its body", () => {
    expect(eventKindName({ kind: "burn-start" })).toBe("点火");
    expect(eventKindName({ kind: "periapsis" })).toBe("近拱点");
    expect(eventKindName({ kind: "periapsis", bodyId: "moon" })).toBe("近月点");
  });

  it("places the F3 events on the timeline and merges close events into one tick", () => {
    const { t0, t1 } = trajectorySpan(f3);
    const marks = timelineMarks(f3, t0, t1);
    // the burn starts 27.5 s before perigee; burn-end and staging are both at 900 s
    expect(marks.map((m) => m.name)).toEqual(["点火", "近地点", "熄火", "分级", "近地点"]);
    expect(marks[0]!.fraction).toBe(0);
    expect(marks[2]!.fraction).toBeCloseTo(900 / 7200, 9);
    const ticks = timelineTicks(marks, 0.005);
    expect(ticks.map(tickText)).toEqual(["点火 · 近地点", "熄火 · 分级", "近地点"]);
  });

  it("burn spans: F3 burns 0–900 s, the lunar arc never burns", () => {
    const f = burnSpans(f3);
    expect(f).toHaveLength(1);
    expect(f[0]!.start).toBe(0);
    expect(f[0]!.end).toBeCloseTo(900, 6);
    expect(burnSpans(lunar)).toEqual([]);
    const a = burnSpans(artemis);
    expect(a).toHaveLength(1);
    expect(a[0]!.end - a[0]!.start).toBe(7200);
  });

  it("counts repeated names inside one tick", () => {
    const { t0, t1 } = trajectorySpan(lunar);
    // 0.07 of 48 h is 12 096 s, a bit over two 5 554 s orbits
    const ticks = timelineTicks(timelineMarks(lunar, t0, t1), 0.07);
    expect(tickText(ticks[0]!)).toBe("近地点 ×3");
  });

  it("progress: an event reached by jumping the clock to it counts as passed", () => {
    const { t0, t1 } = trajectorySpan(f3);
    const marks = timelineMarks(f3, t0, t1);
    expect(eventProgress(marks, 900).last!.name).toBe("分级");
    expect(eventProgress(marks, 900).next!.name).toBe("近地点");
    expect(eventProgress(marks, -1).last).toBeNull();
    expect(eventProgress(marks, 7200).next).toBeNull();
    expect(countdownText(5640)).toBe("T−1.57 h");
    expect(countdownText(125)).toBe("T−2 min 5 s");
  });

  it("tick labels: colour group by kind; labels that would overlap are dropped, the rest stay inside the track", () => {
    const traj = f3FiniteThrust as unknown as Trajectory;
    const { t0, t1 } = trajectorySpan(traj);
    const ticks = timelineTicks(timelineMarks(traj, t0, t1), 0.006);
    expect(ticks.map(tickGroup)).toContain("engine");
    expect(labelWidthPx("近地点")).toBe(30);
    expect(labelWidthPx("近地点 ×3")).toBe(30 + 3 * 6);
    const items = [{ fraction: 0, text: "点火" }, { fraction: 0.01, text: "近地点" }, { fraction: 0.5, text: "熄火" }, { fraction: 1, text: "近月点" }];
    const placed = placeTickLabels(items, 800);
    expect(placed).toEqual([0, null, 400 - 10, 800 - 30]);
    // every kept label lies on the track and none overlap
    const kept = placed.flatMap((l, i) => (l === null ? [] : [{ l, r: l + labelWidthPx(items[i]!.text) }]));
    kept.forEach((k, i) => {
      expect(k.l).toBeGreaterThanOrEqual(0);
      expect(k.r).toBeLessThanOrEqual(800);
      if (i > 0) expect(k.l).toBeGreaterThanOrEqual(kept[i - 1]!.r + 6);
    });
    expect(placeTickLabels(items, 0)).toEqual([null, null, null, null]);
  });
});

describe("F4-e illumination spans", () => {
  const ev = (kind: "eclipse-in" | "eclipse-out", tdb: number, boundary: "penumbra" | "umbra") => ({ kind, tdb, boundary });
  it("names crossings by boundary", () => {
    expect(eventKindName({ kind: "eclipse-in", boundary: "umbra" })).toBe("进入本影");
    expect(eventKindName({ kind: "eclipse-out", boundary: "penumbra" })).toBe("离开半影");
    expect(eventKindName({ kind: "eclipse-in" })).toBe("进入阴影");
  });
  it("chains sunlit → penumbra → umbra → penumbra → sunlit", () => {
    const r = illuminationSpans("sunlit", [ev("eclipse-in", 10, "penumbra"), ev("eclipse-in", 18, "umbra"), ev("eclipse-out", 50, "umbra"), ev("eclipse-out", 58, "penumbra")], 0, 100);
    expect(r.consistent).toBe(true);
    expect(r.spans.map((s) => [s.phase, s.start, s.end])).toEqual([["sunlit", 0, 10], ["penumbra", 10, 18], ["umbra", 18, 50], ["penumbra", 50, 58], ["sunlit", 58, 100]]);
    expect(phaseAt(r.spans, 30)).toBe("umbra");
  });
  it("starts in the given phase without an entry crossing, and flags an impossible order", () => {
    const r = illuminationSpans("umbra", [ev("eclipse-out", 5, "umbra")], 0, 10);
    expect(r.spans[0]).toEqual({ phase: "umbra", start: 0, end: 5 });
    expect(r.final).toBe("penumbra");
    expect(illuminationSpans("sunlit", [ev("eclipse-in", 5, "umbra")], 0, 10).consistent).toBe(false);
  });
});
