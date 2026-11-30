import { describe, expect, it } from "vitest";
import fixture from "../../lib/flight/fixtures/hypothetical-1g-to-09c.json";
import flipFixture from "../../lib/flight/fixtures/hypothetical-1g-flip-to-proxima.json";
import type { LocalRelativisticTrajectory } from "../../lib/astro/contract";
import { constantProperAcceleration, validateLocalRelativisticTrajectory } from "../../lib/flight/relativisticFlight";
import { properTimeAtDistance, turnaroundProperTime, worldlineAtProperTime } from "./localWorldline";

const w = fixture as unknown as LocalRelativisticTrajectory;
const clone = (): LocalRelativisticTrajectory => JSON.parse(JSON.stringify(fixture)) as LocalRelativisticTrajectory;
type Mut = { coordinateTimeS: number; beta: number; posM: number[]; utc?: string };

describe("F6-v local worldline", () => {
  it("the page's load check (Codex's validator, sampling required) accepts the fixture and rejects R6's mutations", () => {
    const load = (x: unknown) => validateLocalRelativisticTrajectory(x, { requireSampling: true });
    expect(() => load(w)).not.toThrow();
    const a = clone(); (a.samples[0] as unknown as Mut).coordinateTimeS = 1;
    const b = clone(); (b.samples[10] as unknown as Mut).beta = 1;
    const c = clone(); (c.samples[10] as unknown as Mut).posM[1] = 1e3;
    const d = clone(); (d.samples[10] as unknown as Mut).utc = "2026-01-01T00:00:00Z";
    const e = clone(); delete (e as { sampling?: unknown }).sampling;
    for (const bad of [a, b, c, d, e]) expect(() => load(bad)).toThrow(RangeError);
  });

  it("at every sample the interpolated state is the sample itself", () => {
    for (let i = 0; i < w.samples.length; i += 97) {
      const p = w.samples[i]!, s = worldlineAtProperTime(w, p.properTimeS);
      expect(s.coordinateTimeS).toBe(p.coordinateTimeS);
      expect(Math.abs(s.distanceM - p.posM[0]!)).toBeLessThanOrEqual(1e-15 * p.posM[0]! + 1e-6);
      expect(Math.abs(s.beta - p.beta)).toBeLessThan(1e-15);
    }
    const end = worldlineAtProperTime(w, Infinity);
    expect(end.beta).toBe(0.9);
    expect(end.coordinateTimeS).toBe(w.samples.at(-1)!.coordinateTimeS);
  });

  it("between samples: within Codex's published sampling error of the closed form", () => {
    const sampling = w.sampling!;
    let maxX = 0, maxT = 0, maxB = 0, maxG = 0;
    for (let i = 0; i < w.samples.length - 1; i += 7) {
      const tau = 0.5 * (w.samples[i]!.properTimeS + w.samples[i + 1]!.properTimeS);
      const s = worldlineAtProperTime(w, tau), ref = constantProperAcceleration(tau);
      maxX = Math.max(maxX, Math.abs(s.distanceM - ref.positionM));
      maxT = Math.max(maxT, Math.abs(s.coordinateTimeS - ref.coordinateTimeS));
      maxB = Math.max(maxB, Math.abs(s.beta - ref.beta));
      maxG = Math.max(maxG, Math.abs(s.gammaMinusOne - (ref.gamma - 1)) / (ref.gamma - 1));
    }
    // driven by τ: position Hermite error + v·γ·(τ Hermite error) (see localWorldline.ts header);
    // reference clock: the τ bound times dt/dτ = γ ≤ 2.3
    const gEnd = w.samples.at(-1)!.gamma;
    expect(maxX).toBeLessThanOrEqual(sampling.maximumMidpointPositionErrorM + 0.9 * 299_792_458 * gEnd * sampling.maximumMidpointProperTimeErrorS);
    expect(maxT).toBeLessThanOrEqual(sampling.maximumMidpointProperTimeErrorS * 2.3);
    expect(maxB).toBeLessThan(1e-9);
    expect(maxG).toBeLessThan(1e-6);
  });

  it("γ − 1 from β keeps its digits at low speed (vs 2 sinh²(η/2), η = aτ/c)", () => {
    const tau = w.samples[1]!.properTimeS;
    const eta = (w.properAccelerationMPerSec2 * tau) / 299_792_458;
    const exact = 2 * Math.sinh(eta / 2) ** 2;
    const s = worldlineAtProperTime(w, tau);
    expect(Math.abs(s.gammaMinusOne - exact) / exact).toBeLessThan(1e-12);
    // forming γ − 1 from the stored γ loses ~1e-9 here (R6 data check)
    expect(Math.abs(w.samples[1]!.gamma - 1 - exact) / exact).toBeGreaterThan(1e-10);
  });
});

describe("S6 flip worldline (Codex, 1 g to Proxima with a turnaround)", () => {
  const flip = validateLocalRelativisticTrajectory(flipFixture, { requireSampling: true, mode: "hypothetical-1g-flip" });
  const C = 299_792_458, A = flipFixture.properAccelerationMPerSec2, PC = 3.0856775814913673e16, AU = 1.495978707e11;
  const tauEnd = flip.samples.at(-1)!.properTimeS, dEnd = flip.samples.at(-1)!.posM[0]!;
  /** proper time to cover x from rest at constant proper acceleration: (c/a) acosh(1 + a x / c²) */
  const tauForDistance = (x: number) => (C / A) * Math.acosh(1 + (A * x) / (C * C));

  it("turnaround is the shared middle sample: half the proper time, peak β; none on the one-leg worldline", () => {
    const tt = turnaroundProperTime(flip)!;
    expect(tt).toBe(flip.samples[4096]!.properTimeS);
    expect(Math.abs(tt / tauEnd - 0.5)).toBeLessThan(1e-12);
    expect(worldlineAtProperTime(flip, tt).beta).toBe(Math.max(...flip.samples.map((s) => s.beta)));
    expect(turnaroundProperTime(validateLocalRelativisticTrajectory(fixture, { requireSampling: true }))).toBeNull();
  });

  it("properTimeAtDistance matches the closed form on both legs to the bisection tolerance (1e-9 τ_end ≈ 0.11 s)", () => {
    const tol = 2e-9 * tauEnd;
    for (const x of [1e12, 0.3 * dEnd]) expect(Math.abs(properTimeAtDistance(flip, x) - tauForDistance(x))).toBeLessThan(tol);
    // deceleration leg: the mirror image, so the proper time left with d to go is tauForDistance(d)
    for (const d of [0.3 * dEnd, 0.01 * PC, 0.05 * AU]) {
      const left = tauEnd - properTimeAtDistance(flip, dEnd - d);
      expect(Math.abs(left - tauForDistance(d))).toBeLessThan(tol);
    }
  });
});
