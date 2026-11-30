import { describe, expect, it } from "vitest";
import type { UtcInput } from "../../lib/astro/contract";
import { fromTdb, timeScales } from "../../lib/astro/timeScales";
import { labelToCalendar, type CalendarParts } from "./calendarLabels";
import { formatCalendar, timeLabels } from "./timeDisplay";

const readoutFromUtc = (u: UtcInput) => fromTdb(timeScales(u).tdb);
const cal = (year: number, month: number, day: number, hour: number, minute: number, second: number): CalendarParts => ({ year, month, day, hour, minute, second });

describe("C2 time display on the F1 time scales", () => {
  it("matches the SOFA time-scale cookbook example", () => {
    // SOFA "Time Scale and Calendar Tools", example: UTC 2006-01-15 21:24:37.500000
    //   TAI 21:25:10.500000, TT 21:25:42.684000, TDB 21:25:42.684373 (topocentric)
    const r = readoutFromUtc(cal(2006, 1, 15, 21, 24, 37.5));
    const l = timeLabels(r, 6);
    expect(formatCalendar(labelToCalendar(r.tai.secondsSinceJ2000), 6)).toBe("2006-01-15 21:25:10.500000");
    expect(l.TT).toBe("2006-01-15 21:25:42.684000 TT");
    // TDB − TT: SOFA's example is topocentric (373 µs); F1's geocentric model differs only by the
    // observer terms, a few µs at most
    expect(Math.abs(r.tdbMinusTtS - 0.000373)).toBeLessThan(5e-6);
    expect(l.TDB.slice(0, 20)).toBe("2006-01-15 21:25:42.");
  });

  it("represents the 2016-12-31 leap second as 23:59:60", () => {
    const tai = (p: CalendarParts) => timeScales(p).tai.secondsSinceJ2000;
    const before = tai(cal(2016, 12, 31, 23, 59, 59.5));
    const leap = tai(cal(2016, 12, 31, 23, 59, 60.5));
    const after = tai(cal(2017, 1, 1, 0, 0, 0.5));
    expect(leap - before).toBeCloseTo(1, 6);
    expect(after - leap).toBeCloseTo(1, 6);
    const back = readoutFromUtc(cal(2016, 12, 31, 23, 59, 60.5));
    expect(formatCalendar(back.utc)).toBe("2016-12-31 23:59:60.500");
    expect(back.taiMinusUtcS).toBe(36);
    expect(readoutFromUtc(cal(2017, 1, 1, 0, 0, 0.5)).taiMinusUtcS).toBe(37);
    expect(formatCalendar(readoutFromUtc(cal(2017, 1, 1, 0, 0, 0.5)).utc)).toBe("2017-01-01 00:00:00.500");
  });

  it("round-trips UTC → TDB → UTC to well under a microsecond", () => {
    for (const p of [cal(1999, 6, 30, 12, 0, 0), cal(2015, 6, 30, 23, 59, 60.25), cal(2022, 11, 16, 14, 0, 0), cal(2026, 11, 16, 3, 4, 5.678)]) {
      const r = readoutFromUtc(p);
      const back = fromTdb(r.tdb);
      expect(formatCalendar(back.utc, 6)).toBe(formatCalendar(p, 6));
    }
  });

  it("formats with carry instead of printing 60 s in an ordinary minute", () => {
    expect(formatCalendar(cal(2022, 12, 31, 23, 59, 59.9996))).toBe("2023-01-01 00:00:00.000");
    expect(formatCalendar(cal(2016, 12, 31, 23, 59, 60.9996))).toBe("2017-01-01 00:00:00.000");
  });

  it("accepts a Date as the contract's UtcInput and agrees with the calendar form", () => {
    const fromDate = timeScales(new Date(Date.UTC(2022, 10, 16, 14, 0, 0, 250)));
    const fromCal = timeScales(cal(2022, 11, 16, 14, 0, 0.25));
    expect(fromDate.tdb).toEqual(fromCal.tdb);
    expect(fromDate.tt.scale).toBe("TT");
    // a difference of two ≈ 7e8 s values resolves ≈ 1.2e-7 s (one float64 ulp, contract review B1)
    expect(Math.abs(fromDate.tt.secondsSinceJ2000 - fromDate.tai.secondsSinceJ2000 - 32.184)).toBeLessThan(2.5e-7);
  });

  it("handles pre-1972 UTC with the drifting offset (the C2 placeholder table started in 1972)", () => {
    // 1968-04-01 00:00:00 UTC: TAI − UTC = 4.2131700 s + (MJD − 39126) × 0.002592 s (SOFA dat.c, row from 1968-02-01)
    const r = readoutFromUtc(cal(1968, 4, 1, 0, 0, 0));
    expect(Math.abs(r.taiMinusUtcS - (4.21317 + (39947 - 39126) * 0.002592))).toBeLessThan(1e-6);
    expect(formatCalendar(r.utc, 6)).toBe("1968-04-01 00:00:00.000000");
  });

  it("gives TT − UTC = 69.184 s since 2017 and labels every scale", () => {
    const r = readoutFromUtc(cal(2022, 11, 16, 14, 0, 0));
    const l = timeLabels(r);
    expect(l.UTC).toBe("2022-11-16 14:00:00.000 UTC");
    expect(l.TT).toBe("2022-11-16 14:01:09.184 TT");
    expect(l.taiMinusUtc).toBe("TAI−UTC 37 s");
    expect(l.TDB.startsWith("2022-11-16 14:01:09.18")).toBe(true);
  });
});
