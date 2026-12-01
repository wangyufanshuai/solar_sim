import { describe, expect, it } from "vitest";
import { EARTH_RADIUS_KM, limbEvents, MOON_RADIUS_KM } from "./earthrise";

/**
 * Straight-line pass with analytic answers. Earth at the origin, the Moon fixed at (M, 0, 0), the
 * Sun fixed at (−D, 0, 0), the craft at (X, v t, 0) with X > M. Earth's centre is on the Moon's limb
 * when the line craft–Earth is tangent to the Moon: M |y| / √(X² + y²) = R_m, so
 * y = R_m X / √(M² − R_m²). The Sun's centre is on Earth's limb when the line craft–Sun is tangent
 * to Earth: |y| D / √((D + X)² + y²) = R_e, so y = R_e (D + X) / √(D² − R_e²).
 */
describe("limbEvents", () => {
  const M = 384_400, X = 394_400, D = 1.496e8, V = 1.2;
  const bodies = {
    craftAt: (t: number) => ({ posKm: [X, V * t, 0] }),
    moonAt: () => [M, 0, 0],
    sunAt: () => [-D, 0, 0],
  };
  const tMoon = (MOON_RADIUS_KM * X) / Math.sqrt(M * M - MOON_RADIUS_KM ** 2) / V;
  const tSun = (EARTH_RADIUS_KM * (D + X)) / Math.sqrt(D * D - EARTH_RADIUS_KM ** 2) / V;

  it("finds the earthset / earthrise and shadow entry / exit times to 1 ms", () => {
    const events = limbEvents(bodies, -10_000, 10_000, 60);
    expect(events.map((e) => e.kind)).toEqual(["shadow-entry", "earthset", "earthrise", "shadow-exit"]);
    const expected = [-tSun, -tMoon, tMoon, tSun];
    events.forEach((e, k) => expect(Math.abs(e.tdbS - expected[k]!)).toBeLessThan(1e-3));
  });

  it("finds nothing when the craft never lines up", () => {
    expect(limbEvents({ ...bodies, craftAt: (t: number) => ({ posKm: [X, 20_000 + V * t, 0] }) }, -1000, 1000)).toEqual([]);
  });
});
