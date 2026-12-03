import { describe, expect, it } from "vitest";
import { buildJwstHaloModel } from "./jwstHalo";
import { loadJwstHaloData, sampleJwstHaloModel } from "./jwstHaloData";

describe("F9 Sun–EMB halo", () => {
  it("shoots a closed northern halo beyond the EMB with small Jacobi and sampling errors", () => {
    const model = buildJwstHaloModel();
    expect(model.massParameter).toBeCloseTo(0.000003040423, 12);
    expect(model.l2PositionKm[0]).toBeCloseTo(1_507_683.31127, 4);
    expect(model.periodS / 86_400).toBeCloseTo(179.76956, 4);
    expect(model.nodes).toHaveLength(2048);
    expect(model.nodes[0]![2]).toBeCloseTo(360_000, 6);
    expect(model.nodes[1024]![2]).toBeLessThan(0);
    expect(Math.hypot(...model.diagnostics.halfPeriodResidualNormalized)).toBeLessThan(1e-11);
    expect(model.diagnostics.closurePositionKm).toBeLessThan(0.001);
    expect(model.diagnostics.maxJacobiDrift).toBeLessThan(1e-12);
    expect(model.diagnostics.maxInterpolationPositionKm).toBeLessThan(0.001);
  });

  it("exposes daily geometric Horizons states and precomputed comparison through the read-only loader", async () => {
    const { model, reference, comparison, timeSystem, center, frame } = await loadJwstHaloData();
    expect({ timeSystem, center, frame }).toEqual({
      timeSystem: "TDB", center: "earth-moon-barycenter", frame: "sun-emb-rotating",
    });
    expect({ frame: reference.frame, center: reference.center }).toEqual({ frame: "ICRF", center: "sun" });
    expect(reference.stepS).toBe(86_400);
    expect(reference.jwstNodes).toHaveLength(1749);
    expect(reference.embNodes).toHaveLength(1749);
    expect(comparison.nodes).toHaveLength(1749);
    expect(reference.endTdb.secondsSinceJ2000 - reference.startTdb.secondsSinceJ2000).toBe(1748 * reference.stepS);
    expect(comparison.phaseFitNodeCount).toBe(366);
    const row = comparison.nodes[comparison.maxErrorIndex]!;
    expect(row[6]).toBeCloseTo(Math.hypot(row[0] - row[3], row[1] - row[4], row[2] - row[5]), 8);
    expect(row[6]).toBe(comparison.maxErrorKm);
    expect(sampleJwstHaloModel(model, model.periodS)).toEqual(model.nodes[0]);
    expect(sampleJwstHaloModel(model, -model.periodS / 4)).toEqual(sampleJwstHaloModel(model, model.periodS * 3 / 4));
    expect(() => sampleJwstHaloModel(model, NaN)).toThrow(RangeError);
  });
});
