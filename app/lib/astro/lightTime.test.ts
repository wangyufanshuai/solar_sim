import { describe, expect, it } from "vitest";
import { receiveGeometricLight } from "./lightTime";
import type { EphemerisEvaluator, StateVector, TdbTime, Vec3 } from "./contract";

const C = 299_792.458;
const epoch = (seconds: number): TdbTime => ({scale: "TDB", secondsSinceJ2000: seconds});
function affineEvaluator(position: Vec3, velocity: Vec3 = [0,0,0]): EphemerisEvaluator {
  return {
    window: {start: epoch(-1e6), end: epoch(1e6), bodyIds: ["source", "receiver"], frame: "ICRF", center: "SSB", source: "fixture", revision: "affine"},
    bodyState(id, tdb, frame, center): StateVector {
      expect(frame).toBe("ICRF");
      expect(center).toBe("SSB");
      if (tdb.secondsSinceJ2000 < -1e6 || tdb.secondsSinceJ2000 > 1e6) throw new RangeError("Outside window");
      const posKm = id === "receiver" ? [0,0,0] as const : position.map((p, i) => p + velocity[i]*tdb.secondsSinceJ2000) as unknown as Vec3;
      return {tdb, frame, center, posKm, velKmPerSec: id === "receiver" ? [0,0,0] : velocity};
    },
    bodyStates(ids, tdb, frame, center) { return ids.map(id => this.bodyState(id, tdb, frame, center)); },
    bodyOrientation() { return [0,0,0,1]; },
  };
}

describe("retarded reception light time", () => {
  it("solves a static path and a same-event zero path", () => {
    const result = receiveGeometricLight(affineEvaluator([C,0,0]), "source", "receiver", epoch(10));
    expect(result.lightTimeSeconds).toBe(1);
    expect(result.emissionTdb.secondsSinceJ2000).toBe(9);
    expect(result.observerToEmitterKm).toEqual([C,0,0]);
    expect(receiveGeometricLight(affineEvaluator([0,0,0]), "receiver", "receiver", epoch(10)).lightTimeSeconds).toBe(0);
  });
  it("matches the analytic moving-emitter root and preserves the receiver event", () => {
    const result = receiveGeometricLight(affineEvaluator([10*C,0,0],[0.1*C,0,0]), "source", "receiver", epoch(0), {toleranceSeconds: 1e-12});
    expect(result.lightTimeSeconds).toBeCloseTo(10/1.1,11);
    expect(result.receptionTdb.secondsSinceJ2000).toBe(0);
    expect(result.residualSeconds).toBeLessThanOrEqual(1e-12);
  });
  it("rejects an insufficient window, invalid tolerances and nonconvergence", () => {
    const evaluator = affineEvaluator([C,0,0]);
    expect(() => receiveGeometricLight(evaluator,"source","receiver",epoch(-1e6))).toThrow(/Outside window/);
    expect(() => receiveGeometricLight(evaluator,"source","receiver",epoch(0), {maxIterations: 1})).toThrow(/did not converge/);
    expect(() => receiveGeometricLight(evaluator,"source","receiver",epoch(0), {toleranceSeconds: NaN})).toThrow(RangeError);
    expect(() => receiveGeometricLight(affineEvaluator([Infinity,0,0]),"source","receiver",epoch(0))).toThrow(/nonfinite/);
  });
});
