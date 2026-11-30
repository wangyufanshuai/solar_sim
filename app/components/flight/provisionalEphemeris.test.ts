import { describe, expect, it } from "vitest";
import { ICRS_FROM_ECLIPTIC, mul } from "../../lib/skyFrame";
import { AU_KM, earthRotationAngle, moonOfDate, sunGeocentricEclipJ2000, sunOfDate } from "./provisionalEphemeris";

/** a TDB Julian Date as TDB seconds since J2000 */
const sec = (jd: number) => (jd - 2451545.0) * 86400;
const angDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe("C1 provisional Sun / Moon / Earth rotation (low-precision, until F2)", () => {
  it("Sun matches Meeus example 25.a within the formula's 0.01°", () => {
    // 1992 Oct 13.0 TD: apparent λ = 199.90895°, R = 0.99766 AU (Meeus, Astronomical Algorithms, 2nd ed.)
    const s = sunOfDate(sec(2448908.5));
    expect(angDiff(s.lonDeg, 199.90895)).toBeLessThan(0.01);
    expect(Math.abs(s.distKm / AU_KM - 0.99766)).toBeLessThan(1e-4);
  });

  it("Moon matches Meeus example 47.a within the series' accuracy", () => {
    // 1992 Apr 12.0 TD: λ = 133.162655°, β = −3.229126°, Δ = 368409.7 km
    const m = moonOfDate(sec(2448724.5));
    expect(angDiff(m.lonDeg, 133.162655)).toBeLessThan(0.3);
    expect(Math.abs(m.latDeg - -3.229126)).toBeLessThan(0.2);
    expect(Math.abs(m.distKm - 368409.7)).toBeLessThan(0.003 * 368409.7);
  });

  it("Earth rotation angle is 280.46° at J2000.0 and advances one turn per sidereal day", () => {
    const era0 = earthRotationAngle(69.184);
    expect(era0 * 180 / Math.PI).toBeCloseTo(280.46061837, 6);
    const sidereal = 1 / 1.00273781191135448;
    const era1 = earthRotationAngle(69.184 + sidereal * 86400);
    expect(Math.abs(era1 - era0)).toBeLessThan(1e-8);
  });

  it("puts the subsolar point where the Sun's RA and Greenwich sidereal time put it", () => {
    // 2022-11-16 14:00 UTC (the flight view's opening frame). Independent estimates:
    //   equation of time +15.2 min → subsolar longitude −15° × (2 h + 0.253 h) = −33.8°;
    //   GMST 17h41m vs. solar RA 15h26m → −33.7°; solar declination −18.65°.
    // Tolerance 0.5°: the provisional chain neglects the pole's precession since J2000 (≈ 0.3°).
    const jd = sec(2459900.0833333) + 69.184;
    const s = sunGeocentricEclipJ2000(jd);
    const icrs = mul(ICRS_FROM_ECLIPTIC, [s[0], s[1], s[2]]);
    const a = earthRotationAngle(jd);
    const x = Math.cos(a) * icrs[0] + Math.sin(a) * icrs[1], y = -Math.sin(a) * icrs[0] + Math.cos(a) * icrs[1];
    const lon = Math.atan2(y, x) * 180 / Math.PI, lat = Math.asin(icrs[2] / Math.hypot(...icrs)) * 180 / Math.PI;
    expect(angDiff(lon, -33.8)).toBeLessThan(0.5);
    expect(Math.abs(lat - -18.65)).toBeLessThan(0.5);
  });
});
