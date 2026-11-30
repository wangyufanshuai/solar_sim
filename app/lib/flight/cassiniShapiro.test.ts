import { describe, expect, it } from "vitest";
import {
  SOLAR_GM_M3_PER_S2,
  SOLAR_RADIUS_M,
  integrateStraightLineShapiroDelaySeconds,
  solveCassiniTwoWayLight,
  shapiroDelayForGamma,
  cassiniShapiroFrequencyShift,
  centralDifference,
  type CassiniStateProvider,
} from "./cassiniShapiro";

const AU_M = 149_597_870_700;
const C_M_PER_S = 299_792_458;

function staticProvider(): CassiniStateProvider {
  return {
    stateAt(body, tdbSeconds) {
      expect(tdbSeconds).toBeTypeOf("number");
      if (body === "sun") return [0, 0, 0];
      if (body === "earth") return [AU_M, 0, 0];
      return [-AU_M, 4 * SOLAR_RADIUS_M, 0];
    },
  };
}

describe("Cassini two-way Shapiro model", () => {
  it("solves both retarded legs and returns a finite solar impact parameter", () => {
    const result = solveCassiniTwoWayLight(staticProvider(), 0);
    expect(result.outbound.geometricLightTimeS).toBeCloseTo(
      Math.hypot(2 * AU_M, 4 * SOLAR_RADIUS_M) / C_M_PER_S,
      8,
    );
    expect(result.returnLink.geometricLightTimeS).toBeCloseTo(result.outbound.geometricLightTimeS, 8);
    expect(result.twoWayShapiroDelayS.gamma1).toBeGreaterThan(0);
    expect(result.twoWayShapiroDelayS.gamma0).toBeCloseTo(result.twoWayShapiroDelayS.gamma1 / 2, 24);
    expect(result.impactParameterSolarRadii).toBeCloseTo(2, 3);
    expect(result.solarElongationDeg).toBeCloseTo(
      Math.atan2(4 * SOLAR_RADIUS_M, 2 * AU_M) * 180 / Math.PI,
      4,
    );
  });

  it("matches the independent straight-line integral and scales exactly with gamma", () => {
    const earth = [AU_M, 0, 0] as const;
    const cassini = [-AU_M, 3 * SOLAR_RADIUS_M, 0] as const;
    const sun = [0, 0, 0] as const;
    const separation = Math.hypot(cassini[0] - earth[0], cassini[1] - earth[1], cassini[2] - earth[2]);
    const rEarth = Math.hypot(...earth);
    const rCassini = Math.hypot(...cassini);
    const closedForm = shapiroDelayForGamma(SOLAR_GM_M3_PER_S2, rEarth, rCassini, separation, 1);
    const integral = integrateStraightLineShapiroDelaySeconds(
      SOLAR_GM_M3_PER_S2,
      earth,
      cassini,
      sun,
      1,
      16_384,
    );
    expect(Math.abs(integral - closedForm) / closedForm).toBeLessThan(1e-11);
    expect(shapiroDelayForGamma(SOLAR_GM_M3_PER_S2, rEarth, rCassini, separation, 0))
      .toBeCloseTo(closedForm / 2, 24);
  });

  it("computes central differences without changing the endpoint convention", () => {
    expect(centralDifference([0, 1, 4, 9], 1)).toEqual([1, 2, 4, 5]);
    expect(centralDifference([0, 1, 4, 9], 0.5)).toEqual([2, 4, 8, 10]);
  });

  it("uses one relay event with retarded endpoints and differentiates the changing delay", () => {
    const speed = 30_000, impactOffset = 4 * SOLAR_RADIUS_M;
    const provider: CassiniStateProvider = {
      stateAt(body, t) {
        if (body === "earth") return [AU_M, 0, 0];
        if (body === "sun") return [0, 0, 0];
        return [-AU_M, impactOffset + t * speed, 0];
      },
    };
    const result = solveCassiniTwoWayLight(provider, 3600);
    const relay = result.returnLink.emissionTdbSeconds;
    const range = Math.hypot(2 * AU_M, impactOffset + relay * speed);
    expect(result.outbound.receptionTdbSeconds).toBe(relay);
    expect(result.returnLink.geometricLightTimeS).toBeCloseTo(range / C_M_PER_S, 11);
    expect(result.twoWayGeometricLightTimeS).toBeCloseTo(2 * range / C_M_PER_S, 11);
    expect(result.twoWayShapiroDelayS.gamma0).toBe(result.twoWayShapiroDelayS.gamma1 / 2);
    const y = cassiniShapiroFrequencyShift(provider, 3600);
    expect(y).toBeLessThan(0);
    expect(Math.abs(y - cassiniShapiroFrequencyShift(provider, 3600, 15))).toBeLessThan(1e-15);
  });
});
