/**
 * Roadmap F / C1: read a contract `Trajectory` for display. Pure float64 functions, no three.js.
 *
 * Between two samples the state is the cubic Hermite interpolant of position and velocity
 * (contract review N3), mass and thrust are linear, attitude is a slerp. Every time here is a
 * plain number of TDB seconds since J2000 (`TdbTime.secondsSinceJ2000`, contract review B1);
 * `tdbSeconds` is the one place a contract time object is unwrapped. Inside a segment the
 * interpolant works on seconds from the segment start.
 *
 * A segment whose samples are kinematically inconsistent (review B4), or too sparse for a cubic,
 * makes the interpolant swing far off the path. `segmentConsistency` compares the cubic's
 * acceleration at both ends with the acceleration physics gives there (Earth's and, when a Moon
 * position is supplied, the Moon's point-mass gravity, plus thrust / mass). A residual above
 * `INCONSISTENT_RATIO` of the modelled acceleration marks the segment: it is then drawn and sampled
 * linearly and reported, never silently smoothed. (Unmodelled terms — the Sun's tide, J2, drag —
 * are below 1 % of Earth's gravity outside the atmosphere, well inside that margin.)
 */
import type { Quaternion, TdbTime, Trajectory, TrajectorySample, Vec3 } from "../../lib/astro/contract";

/** the contract time object as TDB seconds since J2000 */
export const tdbSeconds = (t: TdbTime): number => t.secondsSinceJ2000;
export const GM_EARTH_KM3_S2 = 398600.4418;
export const GM_MOON_KM3_S2 = 4902.8;
/** cubic-vs-physics acceleration residual, as a fraction of the modelled acceleration, above which a segment is inconsistent */
export const INCONSISTENT_RATIO = 0.5;

export type InterpolatedState = {
  pos: Vec3;
  vel: Vec3;
  massKg: number;
  thrustN: Vec3;
  attitude: Quaternion;
  /** index of the segment start sample */
  segment: number;
  /** true when the segment is drawn linearly because its samples disagree */
  linear: boolean;
};

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

/** Hermite basis on s ∈ [0, 1] for a segment of h seconds */
export function hermite(p0: Vec3, v0: Vec3, p1: Vec3, v1: Vec3, h: number, s: number): { pos: Vec3; vel: Vec3 } {
  const s2 = s * s, s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
  const d00 = 6 * s2 - 6 * s, d10 = 3 * s2 - 4 * s + 1, d01 = -6 * s2 + 6 * s, d11 = 3 * s2 - 2 * s;
  const pos = [0, 1, 2].map((k) => h00 * p0[k]! + h10 * h * v0[k]! + h01 * p1[k]! + h11 * h * v1[k]!) as unknown as Vec3;
  const vel = [0, 1, 2].map((k) => (d00 * p0[k]! + d01 * p1[k]!) / h + d10 * v0[k]! + d11 * v1[k]!) as unknown as Vec3;
  return { pos, vel };
}

/** the cubic's acceleration (km/s²) at s = 0 or 1; it is linear in s */
function hermiteEndAcceleration(a: TrajectorySample, b: TrajectorySample, h: number, s: 0 | 1): Vec3 {
  const e00 = 12 * s - 6, e10 = 6 * s - 4, e01 = -12 * s + 6, e11 = 6 * s - 2;
  return [0, 1, 2].map((k) => (e00 * a.pos[k]! + e01 * b.pos[k]!) / (h * h) + (e10 * a.vel[k]! + e11 * b.vel[k]!) / h) as unknown as Vec3;
}

export type SegmentConsistency = { segment: number; residualRatio: number; consistent: boolean };

/**
 * Earth-centred trajectories only (`origin.bodyId === "earth"`); other origins are not checked.
 * `moonPosKm` gives the Moon's geocentric position in the trajectory frame at a TDB second (optional).
 */
export function segmentConsistency(traj: Trajectory, moonPosKm?: (tdbSec: number) => Vec3): SegmentConsistency[] {
  const out: SegmentConsistency[] = [];
  const geocentric = typeof traj.origin === "object" && traj.origin.bodyId === "earth";
  const modelled = (p: TrajectorySample): Vec3 => {
    const r = norm(p.pos);
    const acc: [number, number, number] = [0, 1, 2].map((k) => -GM_EARTH_KM3_S2 * p.pos[k]! / (r * r * r) + p.thrustN[k]! / p.massKg / 1000) as [number, number, number];
    if (moonPosKm) {
      const m = moonPosKm(tdbSeconds(p.tdb)), d = sub(m, p.pos), dn = norm(d), mn = norm(m);
      // Moon's pull on the craft minus its pull on Earth (the geocentric frame accelerates)
      for (let k = 0; k < 3; k++) acc[k] += GM_MOON_KM3_S2 * (d[k]! / (dn * dn * dn) - m[k]! / (mn * mn * mn));
    }
    return acc;
  };
  for (let i = 0; i + 1 < traj.samples.length; i++) {
    if (!geocentric) { out.push({ segment: i, residualRatio: 0, consistent: true }); continue; }
    const a = traj.samples[i]!, b = traj.samples[i + 1]!;
    const h = tdbSeconds(b.tdb) - tdbSeconds(a.tdb);
    let ratio = 0;
    for (const [s, p] of [[0, a], [1, b]] as const) {
      const m = modelled(p);
      ratio = Math.max(ratio, norm(sub(hermiteEndAcceleration(a, b, h, s), m)) / norm(m));
    }
    out.push({ segment: i, residualRatio: ratio, consistent: ratio <= INCONSISTENT_RATIO });
  }
  return out;
}

export function slerp(q0: Quaternion, q1: Quaternion, s: number): Quaternion {
  let [x1, y1, z1, w1] = q1;
  let d = q0[0] * x1 + q0[1] * y1 + q0[2] * z1 + q0[3] * w1;
  if (d < 0) { x1 = -x1; y1 = -y1; z1 = -z1; w1 = -w1; d = -d; }
  let k0: number, k1: number;
  if (d > 0.9995) { k0 = 1 - s; k1 = s; } else {
    const th = Math.acos(d), sn = Math.sin(th);
    k0 = Math.sin((1 - s) * th) / sn; k1 = Math.sin(s * th) / sn;
  }
  const q = [k0 * q0[0] + k1 * x1, k0 * q0[1] + k1 * y1, k0 * q0[2] + k1 * z1, k0 * q0[3] + k1 * w1];
  const n = Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!);
  return [q[0]! / n, q[1]! / n, q[2]! / n, q[3]! / n];
}

/** index i with samples[i] ≤ tdbSec < samples[i+1] (TDB seconds), clamped to the valid segments */
export function segmentIndex(samples: readonly TrajectorySample[], tdbSec: number): number {
  let lo = 0, hi = samples.length - 2;
  if (hi < 0) return 0;
  if (tdbSec <= tdbSeconds(samples[0]!.tdb)) return 0;
  if (tdbSec >= tdbSeconds(samples[hi]!.tdb)) return hi;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tdbSeconds(samples[mid]!.tdb) <= tdbSec) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** state at `tdbSec` (TDB seconds since J2000), clamped to the trajectory's time span */
export function interpolateTrajectory(traj: Trajectory, tdbSec: number, linearSegments?: ReadonlySet<number>): InterpolatedState {
  const ss = traj.samples;
  if (ss.length === 1) {
    const a = ss[0]!;
    return { pos: a.pos, vel: a.vel, massKg: a.massKg, thrustN: a.thrustN, attitude: a.attitude, segment: 0, linear: false };
  }
  const i = segmentIndex(ss, tdbSec);
  const a = ss[i]!, b = ss[i + 1]!;
  const ta = tdbSeconds(a.tdb), h = tdbSeconds(b.tdb) - ta;
  const s = Math.min(1, Math.max(0, (tdbSec - ta) / h));
  const lerp = (u: Vec3, v: Vec3): Vec3 => [u[0] + (v[0] - u[0]) * s, u[1] + (v[1] - u[1]) * s, u[2] + (v[2] - u[2]) * s];
  const linear = linearSegments?.has(i) ?? false;
  const pv = linear ? { pos: lerp(a.pos, b.pos), vel: lerp(a.vel, b.vel) } : hermite(a.pos, a.vel, b.pos, b.vel, h, s);
  return {
    ...pv,
    massKg: a.massKg + (b.massKg - a.massKg) * s,
    thrustN: lerp(a.thrustN, b.thrustN),
    attitude: slerp(a.attitude, b.attitude, s),
    segment: i,
    linear,
  };
}

export type Polyline = {
  /** positions in km, trajectory frame and origin, float64 */
  points: Vec3[];
  /** TDB seconds since J2000 of each point */
  tdb: number[];
};

/**
 * Densify for drawing: each segment is split recursively until the curve's midpoint lies within
 * `toleranceKm` of the chord (and at most 2^`maxDepth` pieces per segment).
 */
export function densify(traj: Trajectory, toleranceKm: number, linearSegments?: ReadonlySet<number>, maxDepth = 12): Polyline {
  const ss = traj.samples;
  const points: Vec3[] = [], tdb: number[] = [];
  if (ss.length === 0) return { points, tdb };
  points.push(ss[0]!.pos); tdb.push(tdbSeconds(ss[0]!.tdb));
  for (let i = 0; i + 1 < ss.length; i++) {
    const a = ss[i]!, b = ss[i + 1]!;
    const ta = tdbSeconds(a.tdb), h = tdbSeconds(b.tdb) - ta;
    const at = (s: number): Vec3 => linearSegments?.has(i)
      ? [a.pos[0] + (b.pos[0] - a.pos[0]) * s, a.pos[1] + (b.pos[1] - a.pos[1]) * s, a.pos[2] + (b.pos[2] - a.pos[2]) * s]
      : hermite(a.pos, a.vel, b.pos, b.vel, h, s).pos;
    const rec = (s0: number, p0: Vec3, s1: number, p1: Vec3, depth: number) => {
      const sm = (s0 + s1) / 2, pm = at(sm);
      const chordMid: Vec3 = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2];
      if (depth < maxDepth && norm(sub(pm, chordMid)) > toleranceKm) {
        rec(s0, p0, sm, pm, depth + 1);
        rec(sm, pm, s1, p1, depth + 1);
      } else {
        points.push(p1); tdb.push(ta + s1 * h);
      }
    };
    // always split once so a segment whose midpoint happens to lie on the chord is still checked
    const pMid = at(0.5);
    rec(0, a.pos, 0.5, pMid, 1);
    rec(0.5, pMid, 1, b.pos, 1);
  }
  return { points, tdb };
}

/** TDB seconds since J2000 */
export type BurnInterval = { start: number; end: number };

/** burn intervals from burn-start / burn-end events (an unmatched start runs to the next start or the end) */
export function burnIntervals(traj: Trajectory): BurnInterval[] {
  const ev = traj.events.map((e) => ({ kind: e.kind, t: tdbSeconds(e.tdb) })).sort((x, y) => x.t - y.t);
  const out: BurnInterval[] = [];
  const lastSample = traj.samples[traj.samples.length - 1];
  const last = lastSample ? tdbSeconds(lastSample.tdb) : 0;
  let open: number | null = null;
  for (const e of ev) {
    if (e.kind === "burn-start") {
      if (open !== null) out.push({ start: open, end: e.t });
      open = e.t;
    } else if (e.kind === "burn-end" && open !== null) {
      if (e.t > open) out.push({ start: open, end: e.t });
      open = null;
    }
  }
  if (open !== null && last > open) out.push({ start: open, end: last });
  return out;
}

export const inBurn = (bursts: readonly BurnInterval[], tdbSec: number) => bursts.some((b) => tdbSec >= b.start && tdbSec <= b.end);
