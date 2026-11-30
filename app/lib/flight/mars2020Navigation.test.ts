import { describe, expect, it } from "vitest";
import type { ImportedState } from "./importedEphemeris";
import { characterizeCorrection, fitImpulseInBracket, marsEntryConditions, propagateCorrectionSample } from "./mars2020Navigation";
import { add, scale } from "./planetaryConics";

function state(posKm: ImportedState["posKm"], velKmPerSec: ImportedState["velKmPerSec"]): ImportedState {
  return { tdb: { scale: "TDB", secondsSinceJ2000: 100 }, posKm, velKmPerSec };
}

function linearCoast(start: ImportedState, end: ImportedState["tdb"]): ImportedState {
  const dt = end.secondsSinceJ2000 - start.tdb.secondsSinceJ2000;
  return { tdb: end, posKm: add(start.posKm, scale(start.velKmPerSec, dt)), velKmPerSec: start.velKmPerSec };
}

describe("Mars 2020 navigation observables", () => {
  it("recovers an effective impulse epoch without masking a position seam", () => {
    const predicted = state([100, 2, 3], [4, 0, 0]);
    const continuous = characterizeCorrection(predicted, state([100.02, 2, 3], [4.002, 0, 0]), 30);
    expect(continuous.leadBeforePostStateS).toBeCloseTo(10, 9);
    expect(continuous.deltaVMPerSec).toBeCloseTo(2, 9);
    expect(continuous.transversePositionGapKm).toBeLessThan(1e-9);
    const seam = characterizeCorrection(predicted, state([100.12, 3, 3], [4.002, 0, 0]), 30);
    expect(seam.leadBeforePostStateS).toBeGreaterThan(30);
    expect(seam.transversePositionGapKm).toBeCloseTo(1, 9);
    expect(seam.fitsInsideSourceBracket).toBe(false);
  });

  it("refits the impulse at a bounded epoch while preserving an unexplained position component", () => {
    const initial = state([100, 0, 0], [4, 0, 0]);
    const end = { ...state([500.210, 2, 0], [4.003, 0, 0]), tdb: { ...initial.tdb, secondsSinceJ2000: 200 } };
    const fit = fitImpulseInBracket(initial, end, linearCoast);
    expect(fit.epoch.secondsSinceJ2000).toBeCloseTo(130, 1);
    expect(fit.boundary).toBe("interior");
    expect(fit.deltaVMPerSec).toBeCloseTo(3, 9);
    expect(fit.deltaPositionKm[1]).toBe(2);
    expect(fit.positionErrorKm).toBeCloseTo(2, 8);

    const timeOutsideBracket = { ...end, posKm: [500.360, 0, 0] as const };
    const limited = fitImpulseInBracket(initial, timeOutsideBracket, linearCoast);
    expect(limited.boundary).toBe("start");
    expect(limited.epoch).toEqual(initial.tdb);
    expect(limited.positionErrorKm).toBeCloseTo(0.06, 8);
    expect(limited.velocityErrorMPerSec).toBeLessThan(1e-7);
    expect(() => fitImpulseInBracket(initial, initial, linearCoast)).toThrow(/ordered/);
  });

  it("propagates initial state and delivery errors across their different intervals", () => {
    const before = state([100, 0, 0], [4, 0, 0]);
    const after = { ...state([500.21, 2, 0], [4.003, 0, 0]), tdb: { ...before.tdb, secondsSinceJ2000: 200 } };
    const fit = fitImpulseInBracket(before, after, linearCoast);
    const nominal = propagateCorrectionSample(before, after, fit, {
      initialPositionErrorKm: [0, 0, 0], initialVelocityErrorKmPerSec: [0, 0, 0],
      deliveredDeltaVelocityKmPerSec: fit.deltaVelocityKmPerSec,
    }, linearCoast);
    expect(nominal).toEqual(after);

    const dispersed = propagateCorrectionSample(before, after, fit, {
      initialPositionErrorKm: [0, 0.1, 0], initialVelocityErrorKmPerSec: [0, 1e-7, 0],
      deliveredDeltaVelocityKmPerSec: add(fit.deltaVelocityKmPerSec, [0, 2e-7, 0]),
    }, linearCoast);
    expect(dispersed.tdb).toEqual(after.tdb);
    expect(dispersed.posKm[0]).toBeCloseTo(after.posKm[0], 12);
    const fullSpan = after.tdb.secondsSinceJ2000 - before.tdb.secondsSinceJ2000;
    const postImpulseSpan = after.tdb.secondsSinceJ2000 - fit.epoch.secondsSinceJ2000;
    expect(dispersed.posKm[1]).toBeCloseTo(2.1 + fullSpan * 1e-7 + postImpulseSpan * 2e-7, 12);
    expect(dispersed.velKmPerSec[1]).toBeCloseTo(3e-7, 14);
  });

  it("reports signed inertial entry flight-path angle and Mars-relative speed", () => {
    const entry = marsEntryConditions(state([3522.2, 0, 0], [-3, 4, 0]));
    expect(entry.radiusKm).toBeCloseTo(3522.2);
    expect(entry.inertialSpeedKmPerSec).toBe(5);
    expect(entry.inertialFlightPathAngleDeg).toBeCloseTo(-36.8698976458, 8);
  });
});
