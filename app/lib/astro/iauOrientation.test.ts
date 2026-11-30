import { describe, expect, it } from "vitest";
import reference from "../../../scripts/fixtures/de440-cspice.json";
import { iauRotation } from "./iauOrientation";

describe("IAU PCK orientation", () => {
  it.each(reference.rotations)("matches CSPICE for $body at $seconds", (sample) => {
    const rotation = iauRotation(sample.body, sample.seconds);
    expect(Math.max(...rotation.matrix.map((value, index) => Math.abs(value - sample.matrix[index]!)))).toBeLessThan(2e-9);
    expect(Math.max(...rotation.derivative.map((value, index) => Math.abs(value - sample.derivative[index]!)))).toBeLessThan(2e-13);
    expect(Math.hypot(...rotation.quaternion)).toBeCloseTo(1, 14);
  });
});
