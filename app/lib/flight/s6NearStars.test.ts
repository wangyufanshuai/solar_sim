import { describe, expect, it } from "vitest";
import {
  apparentVisualMagnitude,
  gaiaJohnsonV,
  positionFromParallaxJ2000,
  proximaFromNearStarTable,
  S6_NEAR_STAR_COLUMNS,
} from "./s6NearStars";

describe("S6 near-star data", () => {
  it("propagates mu-alpha-star in the tangent plane and retains the parallax distance", () => {
    const position = positionFromParallaxJ2000(0, 60, 500, 12_000, 0, 2016);
    expect(Math.hypot(...position)).toBeCloseTo(2, 14);
    expect(position[1]).toBeCloseTo(-2 * (16 * 12 / 3600) * Math.PI / 180, 8);
    expect(Math.atan2(position[1], position[0]) * 180 / Math.PI).toBeCloseTo(-16 * 24 / 3600, 6);
  });

  it("uses the Gaia DR3 G minus V sign and rejects a zero-distance point-source magnitude", () => {
    expect(gaiaJohnsonV(12, 1)).toBeCloseTo(12.21414, 10);
    expect(apparentVisualMagnitude(15.5, 0.01)).toBeCloseTo(0.5, 13);
    expect(() => apparentVisualMagnitude(15.5, 0)).toThrow(RangeError);
  });

  it("detects duplicate Proxima rows and a change in column order", () => {
    const table = {
      columns: S6_NEAR_STAR_COLUMNS,
      stars: [[0, 0, 0, 4.83, 5772, "Sol"], [0, 0, -1.3, 15.5, 3000, "Proxima Centauri"]],
    };
    expect(proximaFromNearStarTable(table)).toEqual({ positionPc: [0, 0, -1.3], distancePc: 1.3, absMagV: 15.5 });
    expect(() => proximaFromNearStarTable({ ...table, stars: [...table.stars, table.stars[1]] })).toThrow(/exactly one/);
    expect(() => proximaFromNearStarTable({ ...table, columns: [...table.columns].reverse() })).toThrow(/columns/);
  });
});
