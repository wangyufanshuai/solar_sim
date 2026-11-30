import { describe, expect, it } from "vitest";
import { attitudeForDirection, rotateByQuaternion } from "./attitude";

describe("spacecraft body-axis contract", () => {
  it.each([[1,0,0], [0,1,0], [0,0,1], [-1,0,0], [0.3,-0.4,0.8660254037844386]] as const)(
    "rotates +X onto [%s,%s,%s]",
    (...direction) => {
      const q = attitudeForDirection(direction);
      const actual = rotateByQuaternion(q, [1,0,0]);
      const magnitude = Math.hypot(...direction);
      expect(actual[0]).toBeCloseTo(direction[0] / magnitude, 12);
      expect(actual[1]).toBeCloseTo(direction[1] / magnitude, 12);
      expect(actual[2]).toBeCloseTo(direction[2] / magnitude, 12);
    },
  );
});
