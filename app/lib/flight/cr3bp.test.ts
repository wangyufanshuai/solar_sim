import { describe, expect, it } from "vitest";
import fixture from "./fixtures/earth-moon-cr3bp.json";
import preview from "./fixtures/earth-moon-cr3bp-preview.json";
import {
  EARTH_MOON_CR3BP_PARAMETERS,
  computeLagrangePoints,
  correctNrho92,
  earthMoonIcrfAxes,
  integrateCr3bp,
  jacobiConstant,
  sampleCr3bpState,
  zeroVelocitySurfaceValue,
} from "./cr3bp";

describe("Earth-Moon CR3BP", () => {
  it("finds the three collinear and two triangular equilibria", () => {
    const points = computeLagrangePoints();
    expect(points.map(point => point.id)).toEqual(["L1", "L2", "L3", "L4", "L5"]);
    const [l1, l2, l3, l4, l5] = points;
    expect(l1!.positionNormalized[0]).toBeCloseTo(0.8369151323638896, 14);
    expect(l2!.positionNormalized[0]).toBeCloseTo(1.155682160292663, 14);
    expect(l3!.positionNormalized[0]).toBeCloseTo(-1.0050626452521438, 14);
    expect(l4!.positionNormalized[1]).toBeCloseTo(Math.sqrt(3) / 2, 14);
    expect(l5!.positionNormalized[1]).toBeCloseTo(-Math.sqrt(3) / 2, 14);
    expect(Math.max(...points.map(point => point.equilibriumResidual))).toBeLessThan(1e-14);
  });

  it("uses the Jacobi level to classify zero-velocity regions", () => {
    const { positionNormalized, jacobiConstant: atL1 } = computeLagrangePoints()[0]!;
    expect(zeroVelocitySurfaceValue(positionNormalized, atL1)).toBe(0);
    expect(zeroVelocitySurfaceValue(positionNormalized, atL1 - 0.1)).toBeGreaterThan(0);
    expect(zeroVelocitySurfaceValue(positionNormalized, atL1 + 0.1)).toBeLessThan(0);
  });

  it("includes transport velocity when transforming to tilted inertial axes", () => {
    const axes = earthMoonIcrfAxes([0, 1, 0], [0, 1, 1]);
    const { distanceKm, velocityUnitKmPerSec } = EARTH_MOON_CR3BP_PARAMETERS;
    const sample = sampleCr3bpState([1, 0, 0, 0, 0, 0], Math.PI / 2, axes);
    expect(sample.positionIcrfKm[2]).toBeCloseTo(distanceKm, 9);
    expect(sample.velocityIcrfKmPerSec[1]).toBeCloseTo(-velocityUnitKmPerSec, 14);
  });

  it("closes the corrected 9:2 southern NRHO and conserves Jacobi across a full orbit", () => {
    const orbit = correctNrho92();
    const times = Array.from({ length: 65 }, (_, i) => orbit.periodNormalized * i / 64);
    const states = integrateCr3bp(orbit.initialState, times);
    const c = states.map(jacobiConstant);
    expect(orbit.periodNormalized * EARTH_MOON_CR3BP_PARAMETERS.timeUnitS / 86400).toBeCloseTo(6.562236256, 8);
    expect(Math.max(...c) - Math.min(...c)).toBeLessThan(1e-12);
    expect(Math.hypot(...states.at(-1)!.map((value, i) => value - orbit.initialState[i]!))).toBeLessThan(1e-9);
    expect(states[32]![2]).toBeLessThan(0);
    expect(preview.nrho.samples).toEqual(fixture.nrho.samples.filter((_, i) => i % 128 === 0));
    expect(fixture.nrho.samples).toHaveLength(513);
  });
});
