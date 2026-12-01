import { describe, expect, it } from "vitest";
import type { Trajectory, TrajectorySample, Vec3 } from "../../lib/astro/contract";
import fixture from "../../lib/astro/fixtures/artemis-i-demo.json";
import f3Fixture from "../../lib/astro/fixtures/synthetic-finite-thrust.json";
import f3Lunar from "../../lib/astro/fixtures/synthetic-lunar-perturbation.json";
import { float32HalfUlp, pixelsForError, relativeToOrigin, writeRelative } from "./floatingOrigin";
import {
  BAND_BURN,
  BAND_COAST,
  DEMO_ENGINE,
  G0_M_S2,
  PLUME_REF_LENGTH_M,
  bandPiece,
  displayMagnification,
  engineState,
  localWindowTimes,
  MODEL_THRUST_AXIS,
  maxThrustAttitudeMismatchDeg,
  modelToBodyQuaternion,
  plumeDisplay,
  rotateByQuaternion,
  thrustAttitudeMismatchDeg,
  thrustDirectionBody,
  trajectoryThrustAxisBody,
} from "./spacecraftDisplay";
import { burnIntervals, tdbSeconds } from "./trajectoryMath";

const artemis = fixture as unknown as Trajectory;
const T0 = tdbSeconds(artemis.samples[0]!.tdb);
const NONE = new Set<number>();

describe("floating origin", () => {
  it("subtracting in float64 before float32 keeps metre precision at lunar distance", () => {
    const craft: Vec3 = [384_123.456789, -12_345.678901, 2_000.000123];
    const near: Vec3 = [craft[0] + 0.005, craft[1] - 0.003, craft[2] + 0.001]; // 5 m, 3 m, 1 m away
    const out = new Float32Array(3);
    writeRelative(out, 0, near, craft, 1000);
    const exact = relativeToOrigin(near, craft, 1000);
    for (let k = 0; k < 3; k++) expect(Math.abs(out[k]! - exact[k]!) * 1000 * 1000).toBeLessThan(1e-6); // < 1 µm
    // the pre-C4 order (absolute float32, then subtract) is off by tens of metres
    const abs = Float32Array.from(near.map((x) => x / 1000));
    const errM = Math.abs(abs[0]! - craft[0] / 1000) * 1e6 - 5;
    expect(Math.abs(errM)).toBeGreaterThan(0.1);
    expect(float32HalfUlp(384.123) * 1e6).toBeCloseTo(15.26, 1); // metres
  });

  it("pixel error is the small-angle projection", () => {
    // 45° fov on 900 px: 1086.4 px per radian
    expect(pixelsForError(0.0306, 20, 45, 900)).toBeCloseTo(1.662, 2);
  });
});

describe("engine state", () => {
  const bursts = burnIntervals(artemis);

  it("the fixture has no thrust: none without demo, demo values inside its burn events", () => {
    const tBurn = T0 + 3600, tCoast = T0 + 10 * 3600;
    expect(engineState(artemis, tBurn, bursts, false).source).toBe("none");
    const demo = engineState(artemis, tBurn, bursts, true);
    expect(demo.source).toBe("demo");
    expect(demo.thrustN).toBe(DEMO_ENGINE.thrustN);
    expect(demo.massFlowKgS).toBeCloseTo(DEMO_ENGINE.thrustN / (DEMO_ENGINE.ispS * G0_M_S2), 9);
    expect(engineState(artemis, tCoast, bursts, true).source).toBe("none");
  });

  it("derives Isp from the trajectory's own mass history", () => {
    const s = (t: number, m: number): TrajectorySample => ({
      tdb: { scale: "TDB", secondsSinceJ2000: t }, pos: [7000, 0, 0], vel: [0, 7.5, 0], massKg: m, thrustN: [20_000, 0, 0], attitude: [0, 0, 0, 1],
    });
    // 20 kN for 100 s burning 100 kg → ṁ = 1 kg/s, Isp = 20000 / 9.80665 ≈ 2039 s
    const traj: Trajectory = { ...artemis, samples: [s(0, 5000), s(100, 4900)], events: [] };
    const e = engineState(traj, 50, [], false);
    expect(e.source).toBe("trajectory");
    expect(e.massFlowKgS).toBeCloseTo(1, 12);
    expect(e.ispS).toBeCloseTo(20_000 / G0_M_S2, 9);
    expect(bandPiece(traj, 50, [], NONE)).toEqual({ kind: BAND_BURN, thrust: 20_000 / DEMO_ENGINE.thrustN });
  });

  it("plume mapping scales brightness with thrust and length with Isp", () => {
    expect(plumeDisplay({ thrustN: DEMO_ENGINE.thrustN, ispS: DEMO_ENGINE.ispS, massFlowKgS: 1, source: "demo" })).toEqual({ intensity: 1, lengthM: PLUME_REF_LENGTH_M });
    const p = plumeDisplay({ thrustN: DEMO_ENGINE.thrustN / 2, ispS: 2 * DEMO_ENGINE.ispS, massFlowKgS: 1, source: "trajectory" });
    expect(p.intensity).toBeCloseTo(0.5, 12);
    expect(p.lengthM).toBeCloseTo(2 * PLUME_REF_LENGTH_M, 12);
    expect(plumeDisplay({ thrustN: 0, ispS: null, massFlowKgS: null, source: "none" }).intensity).toBe(0);
  });

  it("band pieces: event burn interval without thrust is still a burn", () => {
    expect(bandPiece(artemis, T0 + 3600, bursts, NONE)).toEqual({ kind: BAND_BURN, thrust: 1 });
    expect(bandPiece(artemis, T0 + 10 * 3600, bursts, NONE)).toEqual({ kind: BAND_COAST, thrust: 0 });
  });

  it("band pieces: an explicit zero at cutoff takes precedence over the burn span", () => {
    expect(bandPiece(artemis, T0 + 3600, bursts, NONE, 0)).toEqual({ kind: BAND_COAST, thrust: 0 });
  });
});

describe("local band window and magnification", () => {
  it("is ascending, clamped, finest at the craft", () => {
    const t = localWindowTimes(1000, -1e6, 1e6, 1800, 64);
    expect(t.length).toBe(65);
    expect(t[0]).toBe(-800);
    expect(t[64]).toBe(2800);
    expect(t[32]).toBe(1000);
    expect(t[33]! - t[32]!).toBeCloseTo(1800 / 1024, 9);
    for (let i = 1; i < t.length; i++) expect(t[i]!).toBeGreaterThan(t[i - 1]!);
    const clamped = localWindowTimes(100, 0, 1e6, 1800, 64);
    expect(clamped[0]).toBe(0);
    expect(new Set(clamped).size).toBe(clamped.length);
  });

  it("magnification never shrinks and reaches the target size", () => {
    expect(displayMagnification(0.02, 19, 60, 45, 900)).toBe(1); // 20 m away a 19 m craft already fills > 60 px
    const m = displayMagnification(20, 19, 60, 45, 900);
    expect(pixelsForError((19 * m) / 1000, 20, 45, 900)).toBeCloseTo(60, 9);
  });
});

describe("thrust direction and attitude", () => {
  const f3 = f3Fixture as unknown as Trajectory;
  const s = Math.SQRT1_2;

  it("quaternion rotation: 90° about +Z takes +X to +Y", () => {
    const v = rotateByQuaternion([0, 0, s, s], [1, 0, 0]);
    expect(v[0]).toBeCloseTo(0, 15); expect(v[1]).toBeCloseTo(1, 15); expect(v[2]).toBeCloseTo(0, 15);
  });

  it("thrust along the attitude's +X has no mismatch; the conjugate brings it back to body +X", () => {
    const att = [0, 0, s, s]; // body +X → trajectory +Y
    expect(thrustDirectionBody(att, [0, 20_000, 0])!.map((x) => Math.round(x * 1e12) / 1e12)).toEqual([1, 0, 0]);
    expect(thrustAttitudeMismatchDeg(att, [0, 20_000, 0])).toBeCloseTo(0, 6);
    expect(thrustAttitudeMismatchDeg(att, [0, 0, 0])).toBeNull();
  });

  it("P0: every thrusting sample of the F3 fixtures has attitude · thrustAxisBody along thrustN (< 1e-6°)", () => {
    expect(trajectoryThrustAxisBody(f3)).toEqual([1, 0, 0]);
    expect(f3.samples.filter((x) => Math.hypot(...x.thrustN) > 0).length).toBe(30);
    expect(maxThrustAttitudeMismatchDeg(f3)!).toBeLessThan(1e-6);
    // the lunar arc never thrusts; the legacy demo publishes no axis and no thrust
    expect(maxThrustAttitudeMismatchDeg(f3Lunar as unknown as Trajectory)).toBeNull();
    expect(trajectoryThrustAxisBody(artemis)).toEqual([1, 0, 0]);
    expect(maxThrustAttitudeMismatchDeg(artemis)).toBeNull();
  });

  it("a +Z thrust axis: mismatch is measured against it, and the model adapter puts model +X on it", () => {
    const att = [s, 0, 0, s]; // 90° about +X: body +Z → trajectory −Y
    const traj = { thrustAxisBody: [0, 0, 2] as Vec3, samples: [{ attitude: att, thrustN: [0, -5, 0] }] } as unknown as Trajectory;
    expect(trajectoryThrustAxisBody(traj)).toEqual([0, 0, 1]);
    expect(maxThrustAttitudeMismatchDeg(traj)!).toBeLessThan(1e-9);
    expect(thrustAttitudeMismatchDeg(att, [0, -5, 0])).toBeCloseTo(90, 9); // against the +X default
    for (const axis of [[0, 0, 1], [0, 1, 0], [-1, 0, 0], [1, 0, 0], [0.6, 0, -0.8]] as Vec3[]) {
      const v = rotateByQuaternion(modelToBodyQuaternion(axis), MODEL_THRUST_AXIS);
      v.forEach((x, i) => expect(x).toBeCloseTo(axis[i]!, 12));
    }
    expect(modelToBodyQuaternion([1, 0, 0])).toEqual([0, 0, 0, 1]);
  });

  it("F3 finite-thrust fixture: engine state 20 kN, Isp 450 s", () => {
    const e = engineState(f3, 450, burnIntervals(f3), false);
    expect(e.source).toBe("trajectory");
    expect(e.thrustN).toBeCloseTo(20_000, 6);
    expect(e.ispS!).toBeCloseTo(450, 3);
    expect(engineState(f3, 1800, burnIntervals(f3), false).source).toBe("none");
  });
});
