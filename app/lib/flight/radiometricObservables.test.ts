import { describe, expect, it } from "vitest";
import { C_LIGHT_M_PER_S, solveTwoWayRangeObservation, type RadiometricStateProvider } from "./radiometricObservables";

const staticProvider = (distanceM = 300_000_000): RadiometricStateProvider => ({
  stateAt(bodyId, tdbSeconds) {
    expect(["earth", "craft"]).toContain(bodyId);
    expect(Number.isFinite(tdbSeconds)).toBe(true);
    return { positionM: bodyId === "craft" ? [distanceM, 0, 0] : [0, 0, 0], velocityMPerSec: [0, 0, 0] };
  },
});

describe("two-way radiometric observables", () => {
  it("solves a static target and preserves the turnaround epoch", () => {
    const distanceM = 300_000_000;
    const result = solveTwoWayRangeObservation(staticProvider(distanceM), "earth", "craft", 100);
    const oneWay = distanceM / C_LIGHT_M_PER_S;
    expect(result.outbound.lightTimeS).toBeCloseTo(oneWay, 13);
    expect(result.returnLeg.lightTimeS).toBeCloseTo(oneWay, 13);
    expect(result.turnaroundTdbSeconds).toBeCloseTo(100 - oneWay, 13);
    expect(Math.abs(result.rangeM - distanceM)).toBeLessThan(2e-6);
    expect(result.rangeRateMPerSec).toBeCloseTo(0, 8);
    expect(result.maxGeometricResidualS).toBeLessThan(1e-12);
  });

  it("uses the retarded target state for a moving target", () => {
    const distanceM = 300_000_000;
    const speedMPerSec = 30_000;
    const provider: RadiometricStateProvider = {
      stateAt(bodyId, tdbSeconds) {
        return {
        positionM: bodyId === "craft" ? [distanceM + speedMPerSec * tdbSeconds, 0, 0] : [0, 0, 0],
        velocityMPerSec: bodyId === "craft" ? [speedMPerSec, 0, 0] : [0, 0, 0],
        };
      },
    };
    const result = solveTwoWayRangeObservation(provider, "earth", "craft", 100, { rangeRateHalfStepS: 0.25 });
    const expectedRate = C_LIGHT_M_PER_S * speedMPerSec / (C_LIGHT_M_PER_S + speedMPerSec);
    expect(result.rangeRateMPerSec).toBeCloseTo(expectedRate, 5);
    expect(result.outbound.emissionTdbSeconds).toBeLessThan(result.turnaroundTdbSeconds);
    expect(result.turnaroundTdbSeconds).toBeLessThan(100);
  });

  it("rejects non-convergence and non-finite provider states", () => {
    expect(() => solveTwoWayRangeObservation(staticProvider(), "earth", "craft", 100, { maxIterations: 1, toleranceSeconds: 1e-15 })).toThrow(/converge/);
    const invalid: RadiometricStateProvider = { stateAt: () => ({ positionM: [NaN, 0, 0], velocityMPerSec: [0, 0, 0] }) };
    expect(() => solveTwoWayRangeObservation(invalid, "earth", "craft", 0)).toThrow(/finite/);
  });
});
