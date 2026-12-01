import { describe, expect, it } from "vitest";
import { hFunction, hapkeReflectance, type HapkeParams } from "./moonHapke";

/** medians of the WAC_HAPKEPARAMMAP_643NM bands over the 70° S – 70° N map */
const MEDIAN: HapkeParams = { w: 0.3955, b: 0.2279, c: 0.4242, bs0: 1.6595, hs: 0.0505 };
const deg = Math.PI / 180;
/** unit vectors of incidence / emission in a frame with the normal on z: zenith angle, azimuth */
const dir = (z: number, az: number) => [Math.sin(z) * Math.cos(az), Math.sin(z) * Math.sin(az), Math.cos(z)];
const r = (i: number, e: number, psi: number) => {
  const s = dir(i * deg, 0), v = dir(e * deg, psi * deg);
  return hapkeReflectance(s[2]!, v[2]!, s[0]! * v[0]! + s[1]! * v[1]! + s[2]! * v[2]!, MEDIAN);
};

describe("moonHapke", () => {
  it("has a reciprocal BRDF (r / cos i) and is zero beyond the limb or the terminator", () => {
    for (const [i, e, psi] of [[10, 50, 0], [30, 70, 40], [60, 20, 120], [5, 85, 170], [45, 45, 90]] as const)
      expect(r(i, e, psi) / Math.cos(i * deg)).toBeCloseTo(r(e, i, psi) / Math.cos(e * deg), 12);
    expect(r(91, 10, 0)).toBe(0);
    expect(r(10, 91, 0)).toBe(0);
  });

  it("matches the exact zeroth moment of the H function to 1 %", () => {
    // Chandrasekhar: ∫₀¹ H(μ) dμ = 2 (1 − √(1 − w)) / w for isotropic scattering
    for (const w of [0.2, 0.3955, 0.6, 0.9]) {
      let m = 0;
      for (let k = 0; k < 2000; k++) m += hFunction((k + 0.5) / 2000, w) / 2000;
      expect(Math.abs(m / ((2 * (1 - Math.sqrt(1 - w))) / w) - 1)).toBeLessThan(0.01);
    }
  });

  it("gives a geometric albedo of the Moon's order", () => {
    // p = 2π ∫₀¹ r(μ, μ, g = 0) μ dμ. Published: 0.12 (NASA fact sheet, V band). At exactly g = 0 the
    // shadow-hiding surge is extrapolated below the phase angles WAC observed, so p is bracketed by
    // the value without the surge (Bs0 = 0) and with it.
    const albedo = (q: HapkeParams) => {
      let p = 0;
      for (let k = 0; k < 4000; k++) { const mu = (k + 0.5) / 4000; p += 2 * Math.PI * hapkeReflectance(mu, mu, 1, q) * mu / 4000; }
      return p;
    };
    const [noSurge, withSurge] = [albedo({ ...MEDIAN, bs0: 0 }), albedo(MEDIAN)];
    expect(noSurge).toBeLessThan(0.12);
    expect(withSurge).toBeGreaterThan(0.12);
    expect(withSurge).toBeLessThan(0.25);
  });
});
