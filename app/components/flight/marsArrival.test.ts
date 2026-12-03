import { describe, expect, it } from "vitest";
import { angleBetween, horizonFrame, MARS_RADIUS_KM, marsBodyBasis, type Vec3 } from "./marsArrival";

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe("horizonFrame", () => {
  const r: Vec3 = [1200, -3100, 1500], v: Vec3 = [2.1, 1.3, 3.9];
  const f = horizonFrame(r, v);
  it("the tangent ray grazes the sphere", () => {
    // closest approach of r + s·t to the centre
    const s = -dot(r, f.tangent), p: Vec3 = [r[0] + s * f.tangent[0], r[1] + s * f.tangent[1], r[2] + s * f.tangent[2]];
    expect(Math.sqrt(dot(p, p))).toBeCloseTo(MARS_RADIUS_KM, 6);
    expect(s).toBeGreaterThan(0);
  });
  it("makes the tangent α from the nadir, in the plane of nadir and forward, with up perpendicular", () => {
    expect(angleBetween(f.tangent, f.nadir)).toBeCloseTo(Math.asin(MARS_RADIUS_KM / Math.sqrt(dot(r, r))), 12);
    expect(dot(f.forward, f.nadir)).toBeCloseTo(0, 12);
    expect(dot(f.up, f.tangent)).toBeCloseTo(0, 12);
    expect(dot(f.up, f.nadir)).toBeLessThan(0);
    expect(dot(f.forward, v)).toBeGreaterThan(0);
  });
  it("rejects a point inside the sphere", () => {
    expect(() => horizonFrame([0, 0, 3000], v)).toThrow(RangeError);
  });
});

describe("marsBodyBasis", () => {
  it("gives the IAU 2009 pole at J2000 and an orthogonal prime meridian", () => {
    const { pole, primeMeridian, wDeg } = marsBodyBasis(0);
    const ra = (Math.atan2(pole[1], pole[0]) * 180) / Math.PI + 360, dec = (Math.asin(pole[2]) * 180) / Math.PI;
    expect(ra).toBeCloseTo(317.68143, 9);
    expect(dec).toBeCloseTo(52.8865, 9);
    expect(wDeg).toBeCloseTo(176.63, 9);
    expect(dot(pole, primeMeridian)).toBeCloseTo(0, 12);
    expect(dot(primeMeridian, primeMeridian)).toBeCloseTo(1, 12);
  });
  it("turns the prime meridian 350.89198226° per day about the pole", () => {
    const a = marsBodyBasis(1e8), b = marsBodyBasis(1e8 + 86400);
    expect(((b.wDeg - a.wDeg + 360) % 360)).toBeCloseTo(350.89198226, 6);
  });
});
