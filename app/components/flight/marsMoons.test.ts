import { describe, expect, it } from "vitest";
import reference from "./data/mars-moons-reference.json";
import { MARS_MOONS, moonAxes, moonPositionKm, secularRates } from "./marsMoons";

const YEAR_S = 365.25 * 86400;
const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

describe("marsMoons against Horizons (mar099) over the capture window", () => {
  // the bounds are the fit script's results, rounded up: Phobos 1.12 km, Deimos 6.20 km
  for (const [m, bound] of [[MARS_MOONS[0]!, 1.2], [MARS_MOONS[1]!, 6.5]] as const) {
    it(`${m.id} within ${bound} km`, () => {
      const ref = (reference.moons as Record<string, { tdbS: number[]; posKm: number[][] }>)[String(m.naif)]!;
      const err = ref.tdbS.map((t, i) => { const p = moonPositionKm(m, t), q = ref.posKm[i]!; return Math.hypot(p[0] - q[0]!, p[1] - q[1]!, p[2] - q[2]!); });
      expect(err.length).toBeGreaterThan(190);
      expect(Math.max(...err)).toBeLessThan(bound);
    });
  }
});

describe("secular rates", () => {
  it("match the JPL SSD node periods (Phobos 2.3 yr, Deimos 56.2 yr) and Kepler's n to 0.1 %", () => {
    const [phobos, deimos] = MARS_MOONS.map(secularRates);
    expect((2 * Math.PI) / -phobos!.node / YEAR_S).toBeCloseTo(2.3, 1);
    expect((2 * Math.PI) / -deimos!.node / YEAR_S).toBeCloseTo(56.2, 0);
    for (const [i, m] of MARS_MOONS.entries()) expect(Math.abs(m.elements[1] / [phobos, deimos][i]!.meanMotionKepler - 1)).toBeLessThan(1e-3);
  });
});

describe("moonAxes", () => {
  it("points the long axis at Mars and keeps the axes orthonormal", () => {
    const m = MARS_MOONS[0]!, t = 940_075_259, { long, mid, short } = moonAxes(m, t), r = moonPositionKm(m, t);
    expect(dot(long, r) / Math.hypot(...r)).toBeCloseTo(-1, 12);
    for (const [a, b] of [[long, mid], [mid, short], [short, long]] as const) expect(dot(a, b)).toBeCloseTo(0, 9);
    expect(dot(mid, mid)).toBeCloseTo(1, 9);
  });
});
