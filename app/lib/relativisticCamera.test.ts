import { describe, expect, it } from "vitest";
import { blackbodyLinearSRGB } from "./kerr-v4/kerrDiskModel";
import {
  aberrateCos, blackbodyFromTable, blackbodyLnY, deaberrateCos, dopplerFromObserved, dopplerFromRest, dopplerShiftColor,
  fitTemperature, lorentzGamma, observedDirection, planckLambda, restDirection, spectrumLnY, type Vec3,
} from "./relativisticCamera";

const deg = Math.PI / 180;
const norm = (v: number[]) => { const l = Math.hypot(...v); return v.map((x) => x / l) as Vec3; };
const angle = (a: Vec3, b: Vec3) => Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));

describe("A10 aberration", () => {
  it("matches the closed forms at β = 0.9", () => {
    const beta = 0.9;
    // a source at 90° in the rest frame is seen at cos θ′ = β
    expect(aberrateCos(0, beta)).toBeCloseTo(beta, 14);
    // observed 45° comes from cos θ = (cos45 − β)/(1 − β cos45) → 122.04°
    expect(Math.acos(deaberrateCos(Math.SQRT1_2, beta)) / deg).toBeCloseTo(122.0395, 3);
    // straight ahead / behind are fixed points
    expect(aberrateCos(1, beta)).toBeCloseTo(1, 14);
    expect(aberrateCos(-1, beta)).toBeCloseTo(-1, 14);
  });

  it("round-trips and composes like velocity addition", () => {
    for (const beta of [0.1, 0.5, 0.9, 0.99]) for (let c = -1; c <= 1; c += 0.05) {
      expect(deaberrateCos(aberrateCos(c, beta), beta)).toBeCloseTo(c, 12);
    }
    // boosting by β1 then β2 along the same axis = one boost by (β1+β2)/(1+β1β2)
    const b1 = 0.6, b2 = 0.7, b12 = (b1 + b2) / (1 + b1 * b2);
    for (let c = -1; c <= 1; c += 0.1) expect(aberrateCos(aberrateCos(c, b1), b2)).toBeCloseTo(aberrateCos(c, b12), 12);
  });

  it("Doppler factor agrees between frames and is the solid-angle Jacobian dΩ′/dΩ = 1/D²", () => {
    for (const beta of [0.3, 0.9]) for (let c = -0.95; c <= 0.95; c += 0.1) {
      const cObs = aberrateCos(c, beta);
      const D = dopplerFromRest(c, beta);
      expect(dopplerFromObserved(cObs, beta)).toBeCloseTo(D, 12);
      const h = 1e-6;
      const jac = (aberrateCos(c + h, beta) - aberrateCos(c - h, beta)) / (2 * h); // d cos θ′ / d cos θ
      expect(jac).toBeCloseTo(1 / (D * D), 8);
    }
    const beta = 0.9;
    expect(dopplerFromObserved(1, beta)).toBeCloseTo(Math.sqrt((1 + beta) / (1 - beta)), 12);
    expect(dopplerFromObserved(0, beta)).toBeCloseTo(1 / lorentzGamma(beta), 12); // transverse Doppler, observed 90°
  });

  it("3D directions keep the plane through the velocity and invert each other", () => {
    const b = norm([0.3, -0.5, 0.8]);
    for (const n0 of [[1, 0, 0], [0, 1, 0], [-0.2, 0.4, -0.9], [0.3, -0.5, 0.8001]]) {
      const n = norm(n0);
      for (const beta of [0.2, 0.9]) {
        const seen = observedDirection(n, b, beta);
        expect(Math.cos(angle(seen, b))).toBeCloseTo(aberrateCos(Math.cos(angle(n, b)), beta), 10);
        const back = restDirection(seen, b, beta);
        expect(angle(back, n)).toBeLessThan(1e-9);
        // coplanar with b and n: triple product 0
        const cr = [n[1] * b[2] - n[2] * b[1], n[2] * b[0] - n[0] * b[2], n[0] * b[1] - n[1] * b[0]];
        expect(Math.abs(cr[0] * seen[0] + cr[1] * seen[1] + cr[2] * seen[2])).toBeLessThan(1e-12);
      }
    }
  });
});

describe("A10 Doppler colour", () => {
  it("fits the temperature of blackbody pixels", () => {
    for (const T of [1200, 2000, 3500, 5772, 9000, 20000, 60000, 300000]) {
      const c = blackbodyLinearSRGB(T).map((x) => 3.7 * x);
      expect(Math.abs(fitTemperature(c[0], c[1], c[2]) / T - 1)).toBeLessThan(0.005);
    }
  });

  it("table luminance ratio equals the integral of the Doppler-shifted Planck spectrum (D⁵ B_λ(λD, T))", () => {
    for (const T of [3000, 5772, 15000]) for (const D of [0.25, 0.6, 1.7, 4.36]) {
      const shifted = spectrumLnY((l) => D ** 5 * planckLambda(l * D, T)) - blackbodyLnY(T);
      const table = blackbodyFromTable(D * T).lnY - blackbodyFromTable(T).lnY;
      expect(Math.abs(table - shifted)).toBeLessThan(0.01); // ≤ 1 % in brightness
    }
  });

  it("maps a blackbody pixel at T to the blackbody at D·T (colour and brightness)", () => {
    for (const T of [2500, 5772, 12000]) for (const D of [0.4, 1, 2.5]) {
      const L = 0.8;
      const pix = blackbodyLinearSRGB(T).map((x) => L * x) as Vec3;
      const out = dopplerShiftColor(pix, D);
      const want = blackbodyLinearSRGB(D * T).map((x) => L * x * Math.exp(blackbodyLnY(D * T) - blackbodyLnY(T)));
      for (let i = 0; i < 3; i++) expect(Math.abs(out[i] - want[i])).toBeLessThan(0.01 * Math.max(...want) + 1e-9);
      // the colour of the result fits back to D·T (temperature ratio = D)
      if (D * T >= 1500) expect(Math.abs(fitTemperature(out[0], out[1], out[2]) / (D * T) - 1)).toBeLessThan(0.01);
    }
  });

  it("keeps a glow more saturated than a blackbody close to the shifted blackbody's hue (no magenta)", () => {
    // regression: a per-channel ratio model multiplied this pixel's excess blue by b(DT)/b(T) ≈ 10
    // and gave (1, 0.63, 0.64) at D = 1.73 against the blackbody's (1, 0.69, 0.42)
    const pix: Vec3 = [1.2, 0.4, 0.1];
    const T = fitTemperature(...pix);
    for (const D of [1.5, 1.73, 2.5, 4]) {
      const out = dopplerShiftColor(pix, D), bb = blackbodyLinearSRGB(D * T);
      const mo = Math.max(...out), mb = Math.max(...bb);
      for (let i = 0; i < 3; i++) expect(Math.abs(out[i] / mo - bb[i] / mb)).toBeLessThan(0.12);
    }
  });

  it("is the identity at D = 1 for any colour", () => {
    for (const c of [[0.2, 0.5, 0.9], [1, 0.1, 0.05], [0.3, 0.3, 0.3]] as Vec3[]) {
      const out = dopplerShiftColor(c, 1);
      for (let i = 0; i < 3; i++) expect(out[i]).toBeCloseTo(c[i], 5);
    }
  });
});
