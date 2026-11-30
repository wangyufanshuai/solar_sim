import { describe, expect, it } from "vitest";
import { coneRadiiAt, EARTH_SHADOW_RADIUS_KM as RE, shadowConeSegments, shadowCones, SUN_RADIUS_KM as RS } from "./earthShadow";

const D = 1.496e8;

/** distance from point p to the line through a and b */
function pointLineDistance(p: number[], a: number[], b: number[]): number {
  const ab = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], ap = [p[0]! - a[0]!, p[1]! - a[1]!, p[2]! - a[2]!];
  const cx = ab[1]! * ap[2]! - ab[2]! * ap[1]!, cy = ab[2]! * ap[0]! - ab[0]! * ap[2]!, cz = ab[0]! * ap[1]! - ab[1]! * ap[0]!;
  return Math.hypot(cx, cy, cz) / Math.hypot(...ab);
}

describe("F4-e Earth shadow cones", () => {
  const c = shadowCones(D);

  it("puts the umbra apex about 1.38 million km behind Earth", () => {
    expect(c.umbraLengthKm).toBeCloseTo((RE * D) / (RS - RE), 6);
    expect(c.umbraLengthKm).toBeGreaterThan(1.37e6);
    expect(c.umbraLengthKm).toBeLessThan(1.39e6);
    expect(coneRadiiAt(c, c.umbraLengthKm).umbraKm).toBeCloseTo(0, 6);
  });

  it("draws generators tangent to both Earth and the Sun", () => {
    const seg = shadowConeSegments(c, 8, []);
    for (const [arr, name] of [[seg.umbra, "umbra"], [seg.penumbra, "penumbra"]] as const) {
      for (let i = 0; i < 8; i++) {
        const a = Array.from(arr.slice(i * 6, i * 6 + 3)), b = Array.from(arr.slice(i * 6 + 3, i * 6 + 6));
        // float32 vertices: relative tolerance about 1e-6 of the 1.4e6 km line length
        expect(pointLineDistance([0, 0, 0], a, b), name).toBeCloseTo(RE, -1);
        expect(Math.abs(pointLineDistance([-D, 0, 0], a, b) - RS) / RS, name).toBeLessThan(1e-4);
      }
    }
  });

  it("has the penumbra wider than the umbra behind Earth", () => {
    for (const x of [RE, 10 * RE, 1e6]) {
      const r = coneRadiiAt(c, x);
      expect(r.penumbraKm).toBeGreaterThan(r.umbraKm);
    }
  });
});
