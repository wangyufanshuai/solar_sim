import { describe, expect, it } from "vitest";
import reference from "../../../scripts/fixtures/mission-frame-sofa.json";
import { ICRF_FROM_EME2000, icrfFromTeme, importedStateToIcrf, importFrameRotation } from "./missionFrames";
import { det, matMul, transpose, type Mat3 } from "../skyFrame";

describe("F4 classical mission frame conversion", () => {
  it("matches the independent SOFA frame-bias matrix", () => {
    expect(Math.max(...ICRF_FROM_EME2000.map((x, i) => Math.abs(x-reference.eme2000ToIcrf[i]!)))).toBeLessThan(3e-16);
  });
  it.each(reference.rows)("matches SOFA TEME matrix and rate at TT=$ttSeconds", row => {
    const matrix = icrfFromTeme(row.ttSeconds);
    expect(Math.max(...matrix.map((x, i) => Math.abs(x-row.matrix[i]!)))).toBeLessThan(1e-14);
    const actual = importFrameRotation("TEME", { tdb: { scale: "TDB", secondsSinceJ2000: row.tdbSeconds } });
    expect(Math.max(...actual.matrix.map((x, i) => Math.abs(x-row.matrix[i]!)))).toBeLessThan(1e-14);
    expect(Math.max(...actual.derivative.map((x, i) => Math.abs(x-row.derivative[i]!)))).toBeLessThan(2e-15);
    expect(det(matrix)).toBeCloseTo(1, 14);
    const unit = matMul(matrix, transpose(matrix));
    expect(Math.max(...unit.map((x, i) => Math.abs(x - (i%4 === 0 ? 1 : 0))))).toBeLessThan(1e-14);
  });
  it("velocity includes the derivative of the moving TEME axes", () => {
    const row = reference.rows.find(x => x.ttSeconds > 8e8)!;
    const tdb = { scale: "TDB" as const, secondsSinceJ2000: row.tdbSeconds };
    const source = { tdb, posKm: [7000, -1400, 500] as const, velKmPerSec: [0, 0, 0] as const };
    const actual = importedStateToIcrf(source, "TEME");
    const expected = [0,1,2].map(i => row.derivative.slice(i*3, i*3+3).reduce((s, x, k) => s+x*source.posKm[k]!, 0));
    expect(Math.hypot(...actual.velKmPerSec.map((x, i) => x-expected[i]!))).toBeLessThan(2e-11);
    expect(Math.hypot(...actual.velKmPerSec)).toBeGreaterThan(1e-9);
  });
  it("retains a fixed ICRF state and rejects unsupported frames/nonfinite epochs", () => {
    const state = { tdb: { scale: "TDB" as const, secondsSinceJ2000: 0 }, posKm: [1,2,3] as const, velKmPerSec: [4,5,6] as const };
    expect(importedStateToIcrf(state, "ICRF")).toEqual(state);
    expect(() => importFrameRotation("ITRF93" as never, state)).toThrow(RangeError);
    expect(() => icrfFromTeme(NaN)).toThrow(RangeError);
  });
});
