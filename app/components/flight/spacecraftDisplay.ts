/**
 * Roadmap F3 / C4: display quantities for the spacecraft, its engine plume and the trajectory band.
 * Pure float64 functions, no three.js. Nothing here feeds back into the trajectory: the path is
 * always the contract `Trajectory` as interpolated by trajectoryMath.ts.
 *
 * Engine state. When the trajectory carries thrust (|thrustN| > 0) that value is used, and the
 * specific impulse is derived from the contract's own mass history, Isp = F / (ṁ g₀) with ṁ the
 * mass drop across the current sample segment; with no mass drop Isp is unknown (null).
 * When the trajectory has no thrust but its events mark a burn interval, the view can switch on
 * DEMONSTRATION values (`DEMO_ENGINE`, the order of magnitude of the Orion European Service Module
 * main engine): they drive the plume and the readout only, are labelled as demonstration values in
 * the UI, and never change the drawn path or any state.
 *
 * Plume mapping (a display mapping, not a radiative model of the exhaust): brightness is
 * proportional to F / F_ref and the plume length to the exhaust velocity v_e = Isp · g₀ relative to
 * the reference engine's.
 */
import type { Trajectory, Vec3 } from "../../lib/astro/contract";
import { inBurn, interpolateTrajectory, segmentIndex, tdbSeconds, type BurnInterval } from "./trajectoryMath";
import { pixelsForError } from "./floatingOrigin";

/** standard gravity, m/s² (definition used for specific impulse) */
export const G0_M_S2 = 9.80665;

/**
 * DEMONSTRATION engine values, not mission data: order of magnitude of the Orion ESM main engine
 * (AJ10-190 class, about 26.7 kN, Isp about 316 s). Used only when the trajectory has no thrust.
 */
export const DEMO_ENGINE = { thrustN: 26_690, ispS: 316 } as const;

/** reference thrust and plume length of the display mapping */
export const PLUME_REF_THRUST_N = DEMO_ENGINE.thrustN;
export const PLUME_REF_LENGTH_M = 8;

export type EngineSource = "trajectory" | "demo" | "none";

export type EngineState = {
  /** thrust magnitude, N */
  thrustN: number;
  /** specific impulse, s; null when it cannot be derived */
  ispS: number | null;
  /** propellant mass flow, kg/s; null when unknown */
  massFlowKgS: number | null;
  source: EngineSource;
};

const norm = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);

/** engine state at `tdbSec` (TDB seconds since J2000) */
export function engineState(
  traj: Trajectory,
  tdbSec: number,
  bursts: readonly BurnInterval[],
  demo: boolean,
  linearSegments?: ReadonlySet<number>,
): EngineState {
  const st = interpolateTrajectory(traj, tdbSec, linearSegments);
  const f = norm(st.thrustN);
  if (f > 0) {
    const ss = traj.samples;
    let massFlow: number | null = null;
    if (ss.length > 1) {
      const i = segmentIndex(ss, tdbSec);
      const a = ss[i]!, b = ss[i + 1]!;
      const h = tdbSeconds(b.tdb) - tdbSeconds(a.tdb);
      const mdot = (a.massKg - b.massKg) / h;
      if (h > 0 && mdot > 0) massFlow = mdot;
    }
    return { thrustN: f, ispS: massFlow ? f / (massFlow * G0_M_S2) : null, massFlowKgS: massFlow, source: "trajectory" };
  }
  if (demo && inBurn(bursts, tdbSec)) {
    return { thrustN: DEMO_ENGINE.thrustN, ispS: DEMO_ENGINE.ispS, massFlowKgS: DEMO_ENGINE.thrustN / (DEMO_ENGINE.ispS * G0_M_S2), source: "demo" };
  }
  return { thrustN: 0, ispS: null, massFlowKgS: null, source: "none" };
}

/** plume display mapping: brightness ∝ F / F_ref (clamped to [0, 2]), length ∝ v_e / v_e,ref */
export function plumeDisplay(engine: EngineState): { intensity: number; lengthM: number } {
  const intensity = Math.min(2, Math.max(0, engine.thrustN / PLUME_REF_THRUST_N));
  const lengthM = PLUME_REF_LENGTH_M * (engine.ispS ?? DEMO_ENGINE.ispS) / DEMO_ENGINE.ispS;
  return { intensity, lengthM };
}

/**
 * Axis the placeholder model's nose and main engine lie on, in model coordinates (Spacecraft.tsx).
 * Also the contract's default nominal thrust axis for trajectories that do not publish
 * `thrustAxisBody` (P0, docs/handoff/p0-thrust-axis.md).
 */
export const MODEL_THRUST_AXIS: Vec3 = [1, 0, 0];

/** the trajectory's nominal main-engine axis in body coordinates, unit length; +X when not published */
export function trajectoryThrustAxisBody(traj: Pick<Trajectory, "thrustAxisBody">): Vec3 {
  const a = traj.thrustAxisBody;
  const n = a ? norm(a) : 0;
  return a && n > 0 ? [a[0] / n, a[1] / n, a[2] / n] : [...MODEL_THRUST_AXIS];
}

/**
 * Fixed model -> body rotation [x, y, z, w] that puts the model's engine axis (MODEL_THRUST_AXIS) on
 * the trajectory's nominal thrust axis: the shortest-arc rotation, or 180 deg about body +Z when the
 * two are opposite. Identity for +X. A visual adapter only; the physical attitude is untouched.
 */
export function modelToBodyQuaternion(axisBody: Vec3): [number, number, number, number] {
  const f = MODEL_THRUST_AXIS, t = axisBody;
  const d = f[0] * t[0] + f[1] * t[1] + f[2] * t[2];
  if (d < -1 + 1e-12) return [0, 0, 1, 0];
  const c: Vec3 = [f[1] * t[2] - f[2] * t[1], f[2] * t[0] - f[0] * t[2], f[0] * t[1] - f[1] * t[0]];
  const q = [c[0], c[1], c[2], 1 + d];
  const n = Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!);
  return [q[0]! / n, q[1]! / n, q[2]! / n, q[3]! / n];
}

/** rotate `v` by the unit quaternion `q` = [x, y, z, w] (normalised here), float64 */
export function rotateByQuaternion(q: readonly number[], v: Vec3): Vec3 {
  const n = Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!) || 1;
  const x = q[0]! / n, y = q[1]! / n, z = q[2]! / n, w = q[3]! / n;
  // v' = v + w·t + q⃗ × t with t = 2 q⃗ × v
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

/**
 * Thrust direction expressed in the craft body frame: the contract attitude maps body → trajectory
 * frame, so its conjugate maps the trajectory-frame thrust vector into the body. Unit vector, or
 * null when there is no thrust.
 */
export function thrustDirectionBody(attitude: readonly number[], thrustN: Vec3): Vec3 | null {
  const f = norm(thrustN);
  if (!(f > 0)) return null;
  const b = rotateByQuaternion([-attitude[0]!, -attitude[1]!, -attitude[2]!, attitude[3]!], [thrustN[0] / f, thrustN[1] / f, thrustN[2] / f]);
  const m = norm(b);
  return [b[0] / m, b[1] / m, b[2] / m];
}

/**
 * Angle between the nominal thrust axis `axisBody` and the sample's thrust direction in the body,
 * degrees; null when there is no thrust. Without gimballing the contract requires this to be 0
 * (normalize(thrustN) = attitude.rotate(thrustAxisBody)); a gimballed engine may differ.
 */
export function thrustAttitudeMismatchDeg(attitude: readonly number[], thrustN: Vec3, axisBody: Vec3 = MODEL_THRUST_AXIS): number | null {
  const d = thrustDirectionBody(attitude, thrustN);
  if (!d) return null;
  const c = d[0] * axisBody[0] + d[1] * axisBody[1] + d[2] * axisBody[2];
  // atan2 form: acos loses precision near 0 deg
  const s = Math.hypot(d[1] * axisBody[2] - d[2] * axisBody[1], d[2] * axisBody[0] - d[0] * axisBody[2], d[0] * axisBody[1] - d[1] * axisBody[0]);
  return (Math.atan2(s, c) * 180) / Math.PI;
}

/** largest thrust/attitude mismatch against the trajectory's nominal axis, degrees; null when no sample thrusts */
export function maxThrustAttitudeMismatchDeg(traj: Trajectory): number | null {
  const axis = trajectoryThrustAxisBody(traj);
  let worst: number | null = null;
  for (const s of traj.samples) {
    const a = thrustAttitudeMismatchDeg(s.attitude, s.thrustN, axis);
    if (a !== null && (worst === null || a > worst)) worst = a;
  }
  return worst;
}

/** band piece kinds, also the shader's kind codes */
export const BAND_COAST = 0;
export const BAND_BURN = 1;
export const BAND_LINEAR = 2;

/**
 * Kind and thrust fraction of the piece of path around `tdbSec`. Burn when the trajectory carries
 * thrust or the events mark a burn interval; the fraction is |F| / F_ref from the trajectory, or 1
 * for an event-only burn (thrust magnitude unknown). An explicit magnitude takes precedence.
 */
export function bandPiece(
  traj: Trajectory,
  tdbSec: number,
  bursts: readonly BurnInterval[],
  linearSegments: ReadonlySet<number>,
  thrustN?: number,
): { kind: number; thrust: number } {
  const st = interpolateTrajectory(traj, tdbSec, linearSegments);
  const f = thrustN ?? norm(st.thrustN);
  if (f > 0) return { kind: BAND_BURN, thrust: Math.min(2, f / PLUME_REF_THRUST_N) };
  if (thrustN === undefined && inBurn(bursts, tdbSec)) return { kind: BAND_BURN, thrust: 1 };
  return { kind: st.linear ? BAND_LINEAR : BAND_COAST, thrust: 0 };
}

/**
 * Sample times of the local band around `now`: t = now + W · sign(u) · u² for n + 1 values of u
 * evenly spaced on [−1, 1], so the spacing is finest at the craft (W / n² next to it) and coarsest
 * (≈ 4W / n) at the window ends. Clamped to [t0, t1], ascending, duplicates removed.
 */
export function localWindowTimes(now: number, t0: number, t1: number, halfWindowS: number, n: number): number[] {
  const out: number[] = [];
  for (let k = 0; k <= n; k++) {
    const u = -1 + (2 * k) / n;
    const t = Math.min(t1, Math.max(t0, now + halfWindowS * Math.sign(u) * u * u));
    if (out.length === 0 || t > out[out.length - 1]!) out.push(t);
  }
  return out;
}

/**
 * "Display magnification" factor: how much the craft model must be enlarged to span `targetPx` on
 * screen from `distanceKm` (at least 1, i.e. never shrunk below true size).
 */
export function displayMagnification(distanceKm: number, craftSizeM: number, targetPx: number, fovDeg: number, heightPx: number): number {
  const truePx = pixelsForError(craftSizeM / 1000, distanceKm, fovDeg, heightPx);
  return truePx > 0 ? Math.max(1, targetPx / truePx) : 1;
}
