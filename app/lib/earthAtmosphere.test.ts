import { describe, expect, it } from "vitest";
import {
  ATMOSPHERE,
  ATMOSPHERE_GLSL,
  ATMOSPHERE_LIGHT_SAMPLES,
  ATMOSPHERE_VIEW_SAMPLES,
  miePhase,
  opticalDepthToTop,
  rayleighPhase,
  singleScattering,
  type V3,
} from "./earthAtmosphere";

const R = ATMOSPHERE.groundRadiusKm;
const unit = (v: number[]): V3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };

/** Limb rays from 40 000 km at tangent heights 0.5–40 km, four sun angles; disc centre; two ground views. */
function cases(): [string, V3, V3, V3][] {
  const out: [string, V3, V3, V3][] = [];
  for (const h of [0.5, 2, 5, 10, 20, 40]) for (const sunDeg of [0, 45, 90, 100]) {
    const a = (sunDeg * Math.PI) / 180;
    out.push([`limb h=${h} km sun ${sunDeg}°`, [R + h, 0, 40000], [0, 0, -1], [Math.cos(a), 0, Math.sin(a)]]);
  }
  out.push(["disc centre", [0, 0, 40000], [0, 0, -1], [0, 0, 1]]);
  out.push(["ground zenith", [0, R + 0.01, 0], [0, 1, 0], unit([Math.sin(0.5), Math.cos(0.5), 0])]);
  out.push(["ground horizon at sunset", [0, R + 0.01, 0], unit([1, 0.02, 0]), unit([Math.cos(0.05), Math.sin(0.05), 0])]);
  return out;
}

describe("Earth single-scattering atmosphere (美 5)", () => {
  it("phase functions are normalised over the sphere", () => {
    for (const p of [rayleighPhase, (mu: number) => miePhase(mu)]) {
      let s = 0;
      const n = 20000;
      for (let i = 0; i < n; i++) { const mu = -1 + (2 * (i + 0.5)) / n; s += p(mu) * 2 * Math.PI * (2 / n); }
      expect(s).toBeCloseTo(1, 3);
    }
  });

  it("vertical transmittance with the shader's sun-ray samples matches exp(−β·H·(1 − e^{−Z/H}))", () => {
    // the 8-node quadrature is ~1 % low in optical depth on a vertical ray; what reaches the
    // image is the transmittance, tested here to 3e-3 (measured: up to 2.3e-3, ~0.3 % of T)
    const od = opticalDepthToTop([0, R, 0], [0, 1, 0], ATMOSPHERE_LIGHT_SAMPLES)!;
    const Z = ATMOSPHERE.topRadiusKm - R;
    const exact = (H: number) => H * (1 - Math.exp(-Z / H));
    for (let c = 0; c < 3; c++) {
      const tau = (r: number, m: number) => ATMOSPHERE.rayleighScattering[c] * r + ATMOSPHERE.mieExtinction * m;
      const T = Math.exp(-tau(od[0], od[1]));
      const Tref = Math.exp(-tau(exact(ATMOSPHERE.rayleighScaleHeightKm), exact(ATMOSPHERE.mieScaleHeightKm)));
      expect(Math.abs(T - Tref)).toBeLessThan(3e-3);
    }
  });

  it("the shader's sample counts are within 3 % of the converged integral (worst case, per channel, relative to the peak channel)", () => {
    let worst = 0;
    for (const [, o, d, sun] of cases()) {
      const ref = singleScattering(o, d, sun, 800, 300);
      const est = singleScattering(o, d, sun);
      const peak = Math.max(...ref);
      worst = Math.max(worst, ...ref.map((r, c) => Math.abs(est[c] - r) / peak));
    }
    expect(worst).toBeLessThan(0.03);
  });

  it("gives a blue zenith, a red sunset horizon and a dark night side", () => {
    const c = Object.fromEntries(cases().map(([name, o, d, sun]) => [name, singleScattering(o, d, sun)]));
    const zen = c["ground zenith"], hor = c["ground horizon at sunset"];
    expect(zen[2] / zen[0]).toBeGreaterThan(2);
    expect(hor[0] / hor[2]).toBeGreaterThan(5);
    // sun directly behind the planet: the limb at 20 km is in shadow except at its ends; disc side dark
    const night = singleScattering([0, 0, 40000], [0, 0, -1], [0, 0, -1]);
    expect(Math.max(...night)).toBe(0);
  });

  it("GLSL uses the same constants and sample counts", () => {
    expect(ATMOSPHERE_GLSL).toContain(`const int A_NV = ${ATMOSPHERE_VIEW_SAMPLES};`);
    expect(ATMOSPHERE_GLSL).toContain(`const int A_NL = ${ATMOSPHERE_LIGHT_SAMPLES};`);
    expect(ATMOSPHERE_GLSL).toContain(ATMOSPHERE.rayleighScattering[2].toExponential(6));
  });
});
