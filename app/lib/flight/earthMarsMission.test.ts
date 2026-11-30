import { describe, expect, it } from "vitest";
import { designEarthMarsMission, propagateEarthMarsMission, resolveEarthMarsMissionInputs } from "./earthMarsMission";
import type { EphemerisEvaluator } from "../astro/contract";

describe("Earth–Mars mission design boundaries", () => {
  it("rejects a window that cannot fit the departure and approach phases before reading the ephemeris", () => {
    const evaluator = { bodyState: () => { throw new Error("Unexpected ephemeris read"); } } satisfies
      Pick<EphemerisEvaluator, "bodyState">;
    expect(() => designEarthMarsMission(evaluator, 0, 86_400)).toThrow(/window/i);
    expect(() => propagateEarthMarsMission(evaluator, {
      departureTdbS: 0,
      earthBurnEndTdbS: 200,
      earthThrustN: 160_000,
      cruiseStartTdbS: 4 * 86_400,
      marsApproachTdbS: 200 * 86_400,
      unpoweredPeriapsisTdbS: 202 * 86_400,
      captureStartTdbS: 202 * 86_400 + 200,
      captureEndTdbS: 202 * 86_400 - 200,
      orbitEndTdbS: 203 * 86_400,
      parkingStateEarthCentered: { positionM: [1e11, 0, 0], velocityMPerSec: [0, 3e4, 0], massKg: 10_000 },
    })).toThrow(/epochs/i);
  });

  it("adds payload to the dry and wet masses while holding the propellant load fixed", () => {
    const config = resolveEarthMarsMissionInputs({ payloadMassKg: 725, marsCaptureThrustN: 28_000,
      marsPeriapsisAltitudeKm: 400, marsApoapsisAltitudeKm: 12_000 });
    expect(config.vehicle.dryMassKg).toBe(3225);
    expect(config.vehicle.initialMassKg).toBe(10725);
    expect(config.vehicle.marsThrustN).toBe(28_000);
    expect(config.target.periapsisAltitudeKm).toBe(400);
    expect(config.target.apoapsisAltitudeKm).toBe(12_000);
  });

  it("rejects invalid capture targets, propellant loads, and thrust before evaluating any planets", () => {
    const evaluator = { bodyState: () => { throw new Error("Unexpected ephemeris read"); } } satisfies
      Pick<EphemerisEvaluator, "bodyState">;
    expect(() => designEarthMarsMission(evaluator, 0, 200 * 86_400,
      { marsPeriapsisAltitudeKm: 900, marsApoapsisAltitudeKm: 200 })).toThrow(/capture target/i);
    expect(() => designEarthMarsMission(evaluator, 0, 200 * 86_400, { initialPropellantKg: Number.NaN })).toThrow(/propellant/i);
    expect(() => designEarthMarsMission(evaluator, 0, 200 * 86_400, { earthThrustLimitN: 0 })).toThrow(/thrust/i);
  });
});
