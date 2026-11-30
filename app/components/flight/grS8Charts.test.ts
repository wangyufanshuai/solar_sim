import { describe, expect, it } from "vitest";
import cassini from "../../lib/flight/fixtures/cassini-shapiro-2002.json";
import limb from "../../lib/astro/fixtures/solar-deflection-reference.json";
import { gnomonic, linearInverse, linearScale, midDirection, nearestIndex, sci, signed, tdbCalendar, ticks, type Vec3 } from "./grS8Charts";

describe("S8 chart helpers", () => {
  it("maps linearly and back", () => {
    const X = linearScale(-30, 30, 56, 544), inv = linearInverse(-30, 30, 56, 544);
    expect(X(-30)).toBe(56);
    expect(X(30)).toBe(544);
    expect(X(0)).toBe(300);
    expect(inv(X(12.345))).toBeCloseTo(12.345, 3);
    // y axes run downwards
    expect(linearScale(0, 300, 216, 30)(300)).toBe(30);
  });

  it("places ticks on multiples of the step", () => {
    expect(ticks(-30.645, 30.645, 10)).toEqual([-30, -20, -10, 0, 10, 20, 30]);
    expect(ticks(-5, 5, 2)).toEqual([-4, -2, 0, 2, 4]);
    expect(ticks(0, 300, 50)).toEqual([0, 50, 100, 150, 200, 250, 300]);
  });

  it("finds the nearest sample", () => {
    const xs = [-2, -1, 0, 0.5, 3];
    expect(nearestIndex(xs, -5)).toBe(0);
    expect(nearestIndex(xs, 0.3)).toBe(3);
    expect(nearestIndex(xs, 0.2)).toBe(2);
    expect(nearestIndex(xs, 10)).toBe(4);
    expect(nearestIndex([], 1)).toBe(-1);
  });

  it("formats numbers with real minus signs", () => {
    expect(sci(4.230346912361139e-10, 5)).toBe("+4.23035×10⁻¹⁰");
    expect(sci(-4.228304065991281e-10, 5)).toBe("−4.22830×10⁻¹⁰");
    expect(signed(-4, 0)).toBe("−4");
    expect(signed(2, 0)).toBe("2");
  });

  it("projects gnomonically with north up and east left", () => {
    const c: Vec3 = [1, 0, 0];
    const P = gnomonic(c, 100, 280, 280);
    expect(P(c)).toEqual({ x: 280, y: 280 });
    const t = 2 * Math.PI / 180;
    const north = P([Math.cos(t), 0, Math.sin(t)]);
    expect(north.x).toBe(280);
    expect(north.y).toBeCloseTo(280 - 100 * Math.tan(t), 2);
    const east = P([Math.cos(t), Math.sin(t), 0]); // increasing RA
    expect(east.x).toBeCloseTo(280 - 100 * Math.tan(t), 2);
    const m = midDirection([1, 0, 0], [0, 1, 0]);
    expect(m[0]).toBeCloseTo(Math.SQRT1_2, 12);
    expect(m[1]).toBeCloseTo(Math.SQRT1_2, 12);
  });
});

describe("S8 fixtures as the pages read them", () => {
  it("Cassini: TDB calendar, peak label and sample order", () => {
    expect(`${tdbCalendar(cassini.conjunction.tdbSeconds).replace(" ", "T")} TDB`).toBe(cassini.conjunction.calendarTdb);
    expect(`${cassini.peakDelay.gamma1Us.toFixed(4)} μs`).toBe("258.4494 μs");
    expect(cassini.peakDelay.gamma0Us.toFixed(4)).toBe("129.2247");
    const days = cassini.samples.map((r) => r[0]!);
    expect(days.every((d, i) => i === 0 || d > days[i - 1]!)).toBe(true);
    expect(days[nearestIndex(days, 0)]).toBe(0);
    // the conjunction row carries the minimum impact parameter
    const minB = Math.min(...cassini.samples.map((r) => r[6]!));
    expect(cassini.samples[nearestIndex(days, 0)]![6]).toBe(minB);
  });

  it("limb reference: the label values", () => {
    expect(`${limb.limb.gr.deflectionArcsec.toFixed(9)}″`).toBe("1.751181073″");
    expect(`${limb.limb.newtonian.deflectionArcsec.toFixed(9)}″`).toBe("0.875590536″");
    expect(limb.stars).toHaveLength(10);
    expect(limb.displayMagnification).toBe(1000);
  });
});
