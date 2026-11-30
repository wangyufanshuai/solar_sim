import { describe, expect, it } from "vitest";
import type { UtcCalendar } from "./contract";
import { fromTdb, timeScales } from "./timeScales";

describe("F1 time scales", () => {
  it("keeps the J2000 label distinct on UTC, TAI and TT", () => {
    const scales = timeScales(new Date("2000-01-01T12:00:00Z"));
    expect(scales.tai).toEqual({ scale: "TAI", secondsSinceJ2000: 32 });
    expect(scales.tt.secondsSinceJ2000).toBeCloseTo(64.184, 10);
    expect(Math.abs(scales.tdb.secondsSinceJ2000 - scales.tt.secondsSinceJ2000)).toBeLessThan(0.002);
  });

  it("preserves an inserted leap second in both directions", () => {
    const leap: UtcCalendar = { year: 2016, month: 12, day: 31, hour: 23, minute: 59, second: 60.5 };
    const scales = timeScales(leap);
    const readout = fromTdb(scales.tdb);
    expect(readout.utc).toMatchObject({ year: 2016, month: 12, day: 31, hour: 23, minute: 59 });
    expect(readout.utc.second).toBeCloseTo(60.5, 6);
    expect(readout.taiMinusUtcS).toBe(36);
    const midnight = timeScales(new Date("2017-01-01T00:00:00Z"));
    expect(midnight.tai.secondsSinceJ2000 - scales.tai.secondsSinceJ2000).toBe(0.5);
    expect(fromTdb(midnight.tdb).taiMinusUtcS).toBe(37);
  });

  it("applies the pre-1972 UTC frequency drift", () => {
    const midnight = timeScales(new Date("1965-01-02T00:00:00Z"));
    const noon = timeScales(new Date("1965-01-02T12:00:00Z"));
    expect(noon.tai.secondsSinceJ2000 - midnight.tai.secondsSinceJ2000).toBeCloseTo(43200.000648, 6);
  });

  it("resolves the shortened final minute at a historical UTC adjustment", () => {
    const utc = { year: 1961, month: 7, day: 31, hour: 23, minute: 59, second: 59.949 };
    const result = fromTdb(timeScales(utc).tdb).utc;
    expect(result).toMatchObject({ year: 1961, month: 7, day: 31, hour: 23, minute: 59 });
    expect(result.second).toBeCloseTo(utc.second, 6);
    expect(() => timeScales({ ...utc, second: 59.96 })).toThrow(RangeError);
  });

  it.each([
    { year: 2026, month: 2, day: 30, hour: 0, minute: 0, second: 0 },
    { year: 2026, month: 11, day: 16, hour: 23, minute: 59, second: 60 },
    { year: 2016, month: 12, day: 31, hour: 12, minute: 59, second: 60 },
    { year: 2000, month: 1, day: 1, hour: 0, minute: 0, second: Number.NaN },
  ])("rejects invalid calendar input %j", (utc) => {
    expect(() => timeScales(utc)).toThrow(RangeError);
  });

  it("rejects invalid Date and invalid scale at the runtime boundary", () => {
    expect(() => timeScales(new Date(Number.NaN))).toThrow(RangeError);
    expect(() => fromTdb({ scale: "TDB", secondsSinceJ2000: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    expect(() => fromTdb({ scale: "TT", secondsSinceJ2000: 0 } as never)).toThrow(RangeError);
  });
});
