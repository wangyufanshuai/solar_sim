import { describe, expect, it } from "vitest";
import { circularOrbitConstants, circularOrbitPrecession } from "./kerrCircularOrbit";

describe("Kerr circular equatorial orbit reference", () => {
  it("matches the prograde circular-orbit constants", () => {
    const result = circularOrbitConstants(0.5, 8, 1);
    expect(result.energy).toBeCloseTo(0.9438344786989008, 14);
    expect(result.angularMomentum).toBeCloseTo(3.318255917121786, 14);
    expect(result.coordinateAngularVelocity).toBeCloseTo(0.043238723982353726, 14);
    expect(result.precessionFactor).toBeCloseTo(0.8180428924110026, 14);
  });

  it("keeps the retrograde branch signed and rejects a non-timelike radius", () => {
    const result = circularOrbitConstants(0.9, 8, -1);
    expect(result.coordinateAngularVelocity).toBeLessThan(0);
    expect(circularOrbitPrecession(0.9, 8, -1)).toBeLessThan(0);
    expect(() => circularOrbitConstants(0.9, 1.5, 1)).toThrow(/circular orbit/i);
  });
});
