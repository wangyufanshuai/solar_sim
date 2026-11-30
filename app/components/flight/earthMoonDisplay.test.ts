import { describe, expect, it } from "vitest";
import { integrateCr3bp, type Cr3bpState } from "../../lib/flight/cr3bp";
import {
  EARTH_MOON_REPLAY as R, KM_PER_UNIT, PATH_SUBDIVISIONS, canonicalFromDays, daysFromCanonical, displayInertialToIcrfKm,
  nrhoPath, nrhoReadout, nrhoRotatingState, toDisplayKm, type Vec3,
} from "./earthMoonDisplay";

const DU = R.parameters.distanceKm;
const VU = R.parameters.velocityUnitKmPerSec;
const P = R.nrho.periodNormalized;
const samples = R.nrho.samples;
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe("NRHO interpolation", () => {
  it("reproduces the fixture samples exactly", () => {
    for (const s of samples) {
      const { pos, vel } = nrhoRotatingState(R, s.timeNormalized);
      expect(dist(pos, s.positionRotatingNormalized) * DU).toBeLessThan(1e-6); // the last sample wraps to t = 0: 0.125 mm closure
      expect(dist(vel, s.velocityRotatingNormalized) * VU).toBeLessThan(1e-9);
    }
  });

  it("builds its table in well under a frame budget", () => {
    // the first call integrates the period; later calls reuse the table
    const t0 = performance.now();
    nrhoRotatingState({ ...R }, 0.3);
    expect(performance.now() - t0).toBeLessThan(500);
  });

  it("stays within 1 m of an independent DOP853 run at every fixture-interval midpoint", () => {
    const s0 = samples[0]!;
    const initial = [...s0.positionRotatingNormalized, ...s0.velocityRotatingNormalized] as unknown as Cr3bpState;
    const mids = samples.slice(0, -1).map((s, i) => (s.timeNormalized + samples[i + 1]!.timeNormalized) / 2);
    const ref = integrateCr3bp(initial, [0, ...mids], 0.0002).slice(1);
    let maxPosKm = 0, maxVelKmS = 0;
    mids.forEach((t, i) => {
      const { pos, vel } = nrhoRotatingState(R, t);
      const r = ref[i]!;
      maxPosKm = Math.max(maxPosKm, dist(pos, [r[0], r[1], r[2]]) * DU);
      maxVelKmS = Math.max(maxVelKmS, dist(vel, [r[3], r[4], r[5]]) * VU);
    });
    expect(maxPosKm).toBeLessThan(1e-3); // measured 0.5 mm
    expect(maxVelKmS).toBeLessThan(1e-8);
  });

  it("is periodic in the NRHO period, for negative times too", () => {
    for (const t of [0.1, 0.77, 1.4]) {
      const a = nrhoRotatingState(R, t).pos;
      expect(dist(a, nrhoRotatingState(R, t + 5 * P).pos) * DU).toBeLessThan(1e-6);
      expect(dist(a, nrhoRotatingState(R, t - P).pos) * DU).toBeLessThan(1e-6);
    }
  });
});

describe("frames", () => {
  it("inertial display coordinates map onto the fixture's ICRF positions", () => {
    let worst = 0;
    for (const s of samples) {
      const shown = toDisplayKm(R, s.positionRotatingNormalized, s.timeNormalized, "inertial");
      worst = Math.max(worst, dist(displayInertialToIcrfKm(shown, R.frame.epochIcrfAxes), s.positionIcrfKm));
    }
    expect(worst).toBeLessThan(1e-6);
  });

  it("the rotating frame leaves positions unrotated", () => {
    const p: Vec3 = [0.9, 0.1, -0.05];
    expect(toDisplayKm(R, p, 2.3, "rotating")).toEqual([0.9 * DU, 0.1 * DU, -0.05 * DU]);
  });

  it("the readout's inertial speed matches the fixture's ICRF velocity", () => {
    for (const s of samples.filter((_, i) => i % 32 === 0)) {
      expect(nrhoReadout(R, s.timeNormalized).inertialSpeedKmPerSec).toBeCloseTo(Math.hypot(...s.velocityIcrfKmPerSec), 9);
    }
  });
});

describe("readout and path", () => {
  it("the interpolated Jacobi constant stays at the orbit's value", () => {
    const C = samples[0]!.jacobiConstant;
    let worst = 0;
    for (let k = 0; k <= 4000; k++) worst = Math.max(worst, Math.abs(nrhoReadout(R, (k / 4000) * 9 * P).jacobiFromInterpolation - C));
    expect(worst).toBeLessThan(1e-8); // measured 1.7e-10; cubic Hermite on the fixture alone gave 4.7e-3
  });

  it("perilune and apolune match the fixture's design values", () => {
    let minKm = Infinity, maxKm = 0;
    for (let k = 0; k <= 20000; k++) {
      const d = nrhoReadout(R, (k / 20000) * P).moonDistanceKm;
      minKm = Math.min(minKm, d); maxKm = Math.max(maxKm, d);
    }
    // distances from the Moon's centre, as NASA's 9:2 NRHO design quotes them
    expect(Math.abs(minKm - 3249)).toBeLessThan(1);
    expect(Math.abs(maxKm - 71_221)).toBeLessThan(5);
  });

  it("the drawn polyline departs from the interpolated curve by under 0.5 km", () => {
    const { positions, times } = nrhoPath(R, "rotating");
    expect(times.length).toBe((samples.length - 1) * PATH_SUBDIVISIONS + 1);
    let worst = 0;
    for (let k = 0; k + 1 < times.length; k++) {
      const mid: Vec3 = [0, 1, 2].map((c) => ((positions[3 * k + c]! + positions[3 * k + 3 + c]!) / 2) * KM_PER_UNIT) as unknown as Vec3;
      const onCurve = toDisplayKm(R, nrhoRotatingState(R, (times[k]! + times[k + 1]!) / 2).pos, 0, "rotating");
      worst = Math.max(worst, dist(mid, onCurve));
    }
    expect(worst).toBeLessThan(0.5); // measured 0.28 km at perilune
  });

  it("the inertial path covers nine periods and ends where the craft is", () => {
    const { positions, times } = nrhoPath(R, "inertial");
    const n = times.length;
    expect(times[n - 1]).toBeCloseTo(9 * P, 5);
    const end = toDisplayKm(R, nrhoRotatingState(R, 9 * P).pos, 9 * P, "inertial");
    expect(Math.hypot(positions[3 * n - 3]! * KM_PER_UNIT - end[0], positions[3 * n - 2]! * KM_PER_UNIT - end[1], positions[3 * n - 1]! * KM_PER_UNIT - end[2])).toBeLessThan(0.1);
  });

  it("day conversions invert each other and the period is 6.5622 days", () => {
    expect(canonicalFromDays(R, daysFromCanonical(R, 1.234))).toBeCloseTo(1.234, 12);
    expect(daysFromCanonical(R, P)).toBeCloseTo(6.5622, 4);
  });
});
