import { describe, expect, it } from "vitest";
import type { Trajectory, TrajectorySample, Vec3 } from "../../lib/astro/contract";
import fixture from "../../lib/astro/fixtures/artemis-i-demo.json";
import {
  GM_EARTH_KM3_S2,
  burnIntervals,
  densify,
  hermite,
  interpolateTrajectory,
  segmentConsistency,
  segmentIndex,
  slerp,
  tdbSeconds,
} from "./trajectoryMath";

const artemis = fixture as unknown as Trajectory;
const norm = (a: readonly number[]) => Math.hypot(a[0]!, a[1]!, a[2]!);

/** circular geocentric orbit sampled every `stepS` seconds (exact two-body solution) */
function circularOrbit(rKm: number, stepS: number, count: number, t0 = 721_656_000): Trajectory {
  const v = Math.sqrt(GM_EARTH_KM3_S2 / rKm), w = v / rKm;
  const samples: TrajectorySample[] = [];
  for (let i = 0; i < count; i++) {
    const t = i * stepS, a = w * t;
    samples.push({
      tdb: { scale: "TDB", secondsSinceJ2000: t0 + t },
      pos: [rKm * Math.cos(a), rKm * Math.sin(a), 0],
      vel: [-v * Math.sin(a), v * Math.cos(a), 0],
      massKg: 1000, thrustN: [0, 0, 0], attitude: [0, 0, 0, 1],
    });
  }
  return { craftId: "test", frame: "ICRF", origin: { bodyId: "earth" }, samples, events: [], provenance: { source: "fixture" } };
}

describe("C1 trajectory interpolation", () => {
  it("Hermite reproduces the samples and their velocities", () => {
    const p0: Vec3 = [1, 2, 3], v0: Vec3 = [0.1, -0.2, 0.3], p1: Vec3 = [4, 5, 7], v1: Vec3 = [-0.4, 0.5, 0.6];
    const a = hermite(p0, v0, p1, v1, 10, 0), b = hermite(p0, v0, p1, v1, 10, 1);
    for (let k = 0; k < 3; k++) {
      expect(a.pos[k]).toBeCloseTo(p0[k]!, 12); expect(a.vel[k]).toBeCloseTo(v0[k]!, 12);
      expect(b.pos[k]).toBeCloseTo(p1[k]!, 12); expect(b.vel[k]).toBeCloseTo(v1[k]!, 12);
    }
  });

  it("a LEO circle sampled every 60 s interpolates within 1 km and passes the consistency check", () => {
    const r = 6578, traj = circularOrbit(r, 60, 100);
    let worst = 0;
    for (let i = 0; i < 99 * 7; i++) {
      const t = tdbSeconds(traj.samples[0]!.tdb) + (i * 60) / 7;
      worst = Math.max(worst, Math.abs(norm(interpolateTrajectory(traj, t).pos) - r));
    }
    expect(worst).toBeLessThan(1e-3); // metres: the contract's < 1 km leaves a wide margin
    const c = segmentConsistency(traj);
    expect(c.every((x) => x.consistent)).toBe(true);
    expect(Math.max(...c.map((x) => x.residualRatio))).toBeLessThan(1e-3);
  });

  it("the revised fixture (two-body circle, contract review B4) is consistent on every segment", () => {
    const c = segmentConsistency(artemis);
    expect(c).toHaveLength(artemis.samples.length - 1);
    expect(c.every((x) => x.consistent)).toBe(true);
  });

  it("flags a segment whose velocities disagree with its positions (contract review B4)", () => {
    const good = circularOrbit(6578, 60, 3);
    // velocities 20× too large: the cubic's acceleration then misses gravity by far more than 100 %
    const bad: Trajectory = { ...good, samples: good.samples.map((p) => ({ ...p, vel: [p.vel[0] * 20, p.vel[1] * 20, p.vel[2] * 20] as Vec3 })) };
    const c = segmentConsistency(bad);
    expect(c[0]!.consistent).toBe(false);
    expect(c[0]!.residualRatio).toBeGreaterThan(1);
  });

  it("reproduces every fixture sample exactly", () => {
    for (const p of artemis.samples) {
      const s = interpolateTrajectory(artemis, tdbSeconds(p.tdb));
      for (let k = 0; k < 3; k++) { expect(s.pos[k]).toBe(p.pos[k]); expect(s.vel[k]).toBe(p.vel[k]); }
    }
  });

  it("linear segments stay on the chord", () => {
    const linear = new Set([0]);
    const a = artemis.samples[0]!, b = artemis.samples[1]!;
    const s = interpolateTrajectory(artemis, (tdbSeconds(a.tdb) + tdbSeconds(b.tdb)) / 2, linear);
    for (let k = 0; k < 3; k++) expect(s.pos[k]).toBeCloseTo((a.pos[k]! + b.pos[k]!) / 2, 9);
    expect(s.linear).toBe(true);
  });

  it("densify keeps every piece within tolerance of the curve", () => {
    const traj = circularOrbit(42164, 3600, 25);
    const tol = 5;
    const line = densify(traj, tol);
    expect(line.points.length).toBeGreaterThan(24);
    for (let i = 0; i + 1 < line.points.length; i++) {
      const tm = (line.tdb[i]! + line.tdb[i + 1]!) / 2;
      const p = interpolateTrajectory(traj, tm).pos, a = line.points[i]!, b = line.points[i + 1]!;
      const chord = [0, 1, 2].map((k) => (a[k]! + b[k]!) / 2 - p[k]!);
      expect(norm(chord)).toBeLessThan(tol * 1.01);
    }
  });

  it("finds segments by time, clamped at both ends", () => {
    const ss = artemis.samples, t = (i: number) => tdbSeconds(ss[i]!.tdb);
    expect(segmentIndex(ss, t(0) - 1)).toBe(0);
    expect(segmentIndex(ss, t(3))).toBe(3);
    expect(segmentIndex(ss, (t(3) + t(4)) / 2)).toBe(3);
    expect(segmentIndex(ss, t(ss.length - 1) + 1)).toBe(ss.length - 2);
  });

  it("slerp stays unit length and hits both ends", () => {
    const q0 = [0, 0, 0, 1] as const, q1 = [0, 0.1736, 0.2588, 0.9506] as const;
    const n1 = Math.hypot(...q1);
    for (const s of [0, 0.3, 1]) expect(Math.hypot(...slerp(q0, q1, s))).toBeCloseTo(1, 12);
    const e = slerp(q0, q1, 1);
    for (let k = 0; k < 4; k++) expect(e[k]).toBeCloseTo(q1[k]! / n1, 9);
  });

  it("reads burn intervals from the events", () => {
    const b = burnIntervals(artemis);
    const ev = (label: string) => tdbSeconds(artemis.events.find((e) => e.label === label)!.tdb);
    expect(b).toEqual([{ start: ev("fixture departure marker"), end: ev("fixture departure complete") }]);
  });
});
