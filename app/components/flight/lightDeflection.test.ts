import { describe, expect, it } from "vitest";
import type { Vec3 } from "../../lib/skyFrame";
import {
  angleBetween, apparentElongationRad, AU_M, deflectionRad, deflectStar, RAD_TO_ARCSEC, SOLAR_RADIUS_M, SUN_GRAVITATIONAL_RADIUS_M,
} from "./lightDeflection";

/**
 * Exact Schwarzschild reference (units GM/c² = 1): a ray with periapsis u_max = 1/r_min, received by
 * a static observer at r_o = 1/u_o after periapsis. Returns the apparent elongation θ (static frame:
 * sin θ = b u_o √(1 − 2u_o)) and the bend so far δ = θ − ψ, ψ the elongation the star would have
 * without the Sun (its incoming asymptote). With φ swept from the incoming asymptote to the observer
 * Φ = 2∫₀^{u_max} f du − ∫₀^{u_o} f du, f = (1/b² − u² + 2u³)^{−1/2}, and ψ = π − Φ.
 * Conditioning: 1/b² − u² + 2u³ = (u_max² − u²)(1 − 2g), g = (u_max² + u_max u + u²)/(u_max + u), so
 * with u = u_max sin t, f du = dt/√(1 − 2g); the flat parts (π/2 and t_o) are taken out exactly and
 * only h = 1/√(1 − 2g) − 1 = O(GM/(c²b)) is integrated (composite Simpson). θ − t_o is evaluated from
 * asin p − asin q = asin(p√(1 − q²) − q√(1 − p²)) with the difference in closed form, so nothing of
 * order 1 cancels.
 */
function exactSchwarzschild(uMax: number, uObs: number) {
  const h = (t: number) => {
    const u = uMax * Math.sin(t);
    const e = (2 * (uMax * uMax + uMax * u + u * u)) / (uMax + u);
    const s = Math.sqrt(1 - e);
    return e / (s * (1 + s)); // 1/√(1 − e) − 1 without cancellation
  };
  const simpson = (a: number, b: number, n: number) => {
    const w = (b - a) / n;
    let acc = h(a) + h(b);
    for (let i = 1; i < n; i++) acc += (i % 2 ? 4 : 2) * h(a + i * w);
    return (acc * w) / 3;
  };
  const x = uObs / uMax;
  const tObs = Math.asin(x);
  const A = simpson(0, Math.PI / 2, 4000), B = simpson(0, tObs, 4000);
  const k2m1 = (2 * (uMax - uObs)) / (1 - 2 * uMax); // k² − 1, k = √((1 − 2u_o)/(1 − 2u_max))
  const k = Math.sqrt(1 + k2m1);
  const thetaMinusT = Math.asin((x * k2m1) / (k * Math.sqrt(1 - x * x) + Math.sqrt(1 - x * x * k * k)));
  const theta = tObs + thetaMinusT;
  return { theta, delta: thetaMinusT + 2 * A - B };
}

describe("S8 bending of starlight by the Sun", () => {
  const M = SUN_GRAVITATIONAL_RADIUS_M;

  it("gives 4GM/(c²R☉) = 1.7512″ for a ray grazing the limb, seen from 1 AU", () => {
    expect(M).toBeCloseTo(1476.625, 2);
    const thLimb = Math.asin(SOLAR_RADIUS_M / AU_M);
    expect(deflectionRad(thLimb, AU_M) * RAD_TO_ARCSEC).toBeCloseTo(1.7512, 4);
    // the factor (1 + cos θ)/2 for an observer at finite distance: 1 − 5e-6 at the limb
    expect(deflectionRad(thLimb, AU_M) / ((4 * M) / SOLAR_RADIUS_M)).toBeCloseTo(1 - (thLimb * thLimb) / 4, 9);
    // γ enters as (1 + γ)/2: γ = 0 (Newtonian corpuscle) gives half
    expect(deflectionRad(thLimb, AU_M, 0) / deflectionRad(thLimb, AU_M)).toBeCloseTo(0.5, 15);
  });

  it("matches an exact Schwarzschild ray integration from the limb to 90° (relative < 1e-5)", () => {
    const uObs = M / AU_M;
    let worst = 0;
    for (const bOverR of [1, 1.5, 3, 10, 50, 215]) {
      // periapsis r_min ≈ b for these weak-field rays; choose r_min and take the exact b from it
      const rMin = (bOverR * SOLAR_RADIUS_M) / M;
      const ex = exactSchwarzschild(1 / rMin, uObs);
      const first = deflectionRad(ex.theta, AU_M);
      const rel = Math.abs(ex.delta / first - 1);
      worst = Math.max(worst, rel);
      // second order is ~ (15π/16) GM/(c² b) relative: 6e-6 at the limb, smaller farther out
      expect(rel, `b = ${bOverR} R☉`).toBeLessThan(1e-5);
    }
    expect(worst).toBeGreaterThan(0); // the reference is independent, not the same formula
  });

  it("inverts θ − δ(θ) = θ₀ and turns the star away from the Sun by magnify · δ", () => {
    for (const th0 of [0.0047, 0.01, 0.05, 0.3, 1.2]) {
      const th = apparentElongationRad(th0, AU_M);
      expect(Math.abs(th - deflectionRad(th, AU_M) - th0)).toBeLessThan(1e-17 + 1e-15 * th0);
    }
    const sun: Vec3 = [1, 0, 0];
    const star: Vec3 = [Math.cos(0.01), Math.sin(0.01) * 0.6, Math.sin(0.01) * 0.8];
    for (const magnify of [1, 1000]) {
      const d = deflectStar(star, sun, AU_M, magnify);
      expect(d.trueElongation).toBeCloseTo(0.01, 14);
      expect(Math.abs(d.deflection / deflectionRad(d.apparentElongation, AU_M) - 1)).toBeLessThan(1e-9); // θ − θ₀ carries float64 rounding of θ
      expect(Math.abs(angleBetween(d.shownDir, star) / (magnify * d.deflection) - 1)).toBeLessThan(1e-9);
      expect(angleBetween(d.shownDir, sun)).toBeCloseTo(0.01 + magnify * d.deflection, 12); // outward, on the great circle
      expect(Math.hypot(...d.shownDir)).toBeCloseTo(1, 14);
    }
  });
});
