import { describe, expect, it } from "vitest";
import {
  angleBetween,
  deflectStar,
  deflectionRad,
  RAD_TO_ARCSEC,
  SOLAR_RADIUS_M,
} from "./solarDeflection";

const observerSunDistanceM = 151_323_961_394.21222;

describe("first-order solar light deflection", () => {
  it("matches the finite-distance solar-limb reference", () => {
    const limb = Math.asin(SOLAR_RADIUS_M / observerSunDistanceM);
    const apparent = limb - deflectionRad(limb, observerSunDistanceM, 1);
    const ray = deflectStar([Math.cos(apparent), Math.sin(apparent), 0], [1, 0, 0], observerSunDistanceM, 1, 1);
    expect(ray.deflection * RAD_TO_ARCSEC).toBeCloseTo(1.751181073, 8);
  });

  it("makes the Newtonian half-strength prediction", () => {
    const limb = Math.asin(SOLAR_RADIUS_M / observerSunDistanceM);
    const gr = deflectionRad(limb, observerSunDistanceM, 1);
    const newtonian = deflectionRad(limb, observerSunDistanceM, 0);
    expect(newtonian / gr).toBe(0.5);
  });

  it("scales only the displayed direction", () => {
    const ray = deflectStar([0, 1, 0], [1, 0, 0], observerSunDistanceM, 1000, 1);
    expect(ray.deflection).toBeGreaterThan(0);
    expect(angleBetween([0, 1, 0], ray.shownDir)).toBeCloseTo(1000 * ray.deflection, 14);
    expect(ray.trueElongation).toBeCloseTo(Math.PI / 2, 14);
  });

  it("rejects singular or invalid geometry", () => {
    expect(() => deflectStar([1, 0, 0], [1, 0, 0], observerSunDistanceM)).toThrow(/elongation/i);
    expect(() => deflectStar([0, 1, 0], [1, 0, 0], 0)).toThrow(/distance/i);
  });
});
