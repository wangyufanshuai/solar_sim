/**
 * Roadmap F10-v1: the missions /flight/earth-moon can play, beside the F7-c NRHO.
 *
 * "free-return" is Codex's designed Apollo-style free return (app/lib/flight/apolloFreeReturn.ts,
 * fixture apollo-free-return.json): a planar Earth–Moon CR3BP trajectory from a single impulsive TLI
 * out of a 200 km parking orbit, round the Moon at 250 km and back to a 45 km vacuum perigee. It uses
 * the same μ, distance and time unit as the NRHO fixture, and its rotating frame coincides with the
 * page's inertial frame at TLI, so its canonical time t = (seconds since TLI) / timeUnitS drives the
 * page's frame rotation unchanged.
 *
 * States come from flightPlayback.ts in the "earth-moon-synodic" frame: between fixture nodes it
 * interpolates position, velocity and CR3BP acceleration with a quintic Hermite, at a node it returns
 * the node. This module only converts km to DU and DU/TU and lays out the drawn path and the timeline.
 */
import type { loadApolloFreeReturnPlayback } from "../../lib/flight/flightPlayback";
import type { EarthMoonFrame, Vec3 } from "./earthMoonDisplay";
import { KM_PER_UNIT, rotateAboutZ } from "./earthMoonDisplay";

export type EarthMoonMissionId = "nrho" | "free-return";
export type FreeReturnPlayback = Awaited<ReturnType<typeof loadApolloFreeReturnPlayback>>;
export type FreeReturnEventKind = FreeReturnPlayback["archive"]["events"][number]["kind"];

export const FREE_RETURN_EVENT_LABEL: Record<FreeReturnEventKind, string> = {
  tli: "地月转移注入（TLI）",
  "lunar-perilune": "近月点",
  "earth-interface-in": "进入再入界面",
  "earth-perigee": "真空近地点",
  "earth-interface-out": "穿出再入界面",
};

/** sub-points per fixture interval for the drawn polyline */
export const FREE_RETURN_PATH_SUBDIVISIONS = 8;

/** rotating-frame state at canonical time t (DU, DU/TU), the clock clamped to the playable span */
export function freeReturnRotatingState(pb: FreeReturnPlayback, t: number): { pos: Vec3; vel: Vec3 } {
  const { distanceKm, timeUnitS, velocityUnitKmPerSec } = pb.archive.parameters;
  const timeS = Math.min(pb.endS, Math.max(pb.startS, t * timeUnitS));
  const s = pb.stateAt(timeS)!;
  const [x, y, z] = s.posKm, [u, v, w] = s.velKmPerSec;
  return {
    pos: [x / distanceKm, y / distanceKm, z / distanceKm],
    vel: [u / velocityUnitKmPerSec, v / velocityUnitKmPerSec, w / velocityUnitKmPerSec],
  };
}

export const freeReturnEndCanonical = (pb: FreeReturnPlayback) => pb.endS / pb.archive.parameters.timeUnitS;

/**
 * The whole trajectory in scene units: in the rotating frame as computed, in the inertial frame each
 * vertex turned by its own canonical time (so the line is the inertial path, not the rotating one turned
 * by the clock). `times` holds each vertex's canonical time for the fade shader.
 */
export function freeReturnPath(pb: FreeReturnPlayback, frame: EarthMoonFrame): { positions: Float32Array; times: Float32Array } {
  const { timeUnitS } = pb.archive.parameters;
  const nodes = pb.archive.samples.map((s) => s.timeS);
  const n = (nodes.length - 1) * FREE_RETURN_PATH_SUBDIVISIONS + 1;
  const positions = new Float32Array(n * 3);
  const times = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const i = Math.min(nodes.length - 2, Math.floor(k / FREE_RETURN_PATH_SUBDIVISIONS));
    const u = k / FREE_RETURN_PATH_SUBDIVISIONS - i;
    const timeS = k === n - 1 ? nodes.at(-1)! : nodes[i]! + u * (nodes[i + 1]! - nodes[i]!);
    const p = pb.stateAt(timeS)!.posKm as Vec3;
    const t = timeS / timeUnitS;
    const q = frame === "inertial" ? rotateAboutZ(p, t) : p;
    const s = 1 / KM_PER_UNIT;
    positions[3 * k] = q[0] * s;
    positions[3 * k + 1] = q[1] * s;
    positions[3 * k + 2] = q[2] * s;
    times[k] = t;
  }
  return { positions, times };
}

export type FreeReturnReadout = {
  timeSinceTliS: number;
  earthAltitudeKm: number;
  moonAltitudeKm: number;
  rotatingSpeedKmPerSec: number;
  inertialSpeedKmPerSec: number;
  /** Jacobi constant C = 2Ω − v² of the interpolated state */
  jacobiFromInterpolation: number;
};

export function freeReturnReadout(pb: FreeReturnPlayback, t: number): FreeReturnReadout {
  const { massParameter: mu, distanceKm: du, velocityUnitKmPerSec: vu, timeUnitS } = pb.archive.parameters;
  const { pos, vel } = freeReturnRotatingState(pb, t);
  const [x, y, z] = pos;
  const rE = Math.hypot(x + mu, y, z), rM = Math.hypot(x - 1 + mu, y, z);
  const v2 = vel[0] ** 2 + vel[1] ** 2 + vel[2] ** 2;
  const radii = pb.archive.radiiKm;
  return {
    timeSinceTliS: Math.min(pb.endS, Math.max(pb.startS, t * timeUnitS)),
    earthAltitudeKm: rE * du - radii.earth,
    moonAltitudeKm: rM * du - radii.moon,
    rotatingSpeedKmPerSec: Math.sqrt(v2) * vu,
    // inertial velocity = rotating velocity + ẑ × r (mean motion 1 rad per time unit)
    inertialSpeedKmPerSec: Math.hypot(vel[0] - y, vel[1] + x, vel[2]) * vu,
    jacobiFromInterpolation: x * x + y * y + 2 * ((1 - mu) / rE + mu / rM) - v2,
  };
}

export type TimelineTick = { id: string; kind: FreeReturnEventKind; label: string; timeS: number; t: number };

/** one tick per playback event, in playback order (time, then fixture order) */
export function freeReturnTimeline(pb: FreeReturnPlayback): TimelineTick[] {
  const tu = pb.archive.parameters.timeUnitS;
  return pb.events.map((e, i) => ({
    id: `${e.source.kind}-${i}`, kind: e.source.kind, label: FREE_RETURN_EVENT_LABEL[e.source.kind], timeS: e.timeS, t: e.timeS / tu,
  }));
}

/** H:MM or D 天 H 时 MM 分 elapsed since TLI */
export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d} 天 ${h} 时 ${String(m).padStart(2, "0")} 分` : `${h} 时 ${String(m).padStart(2, "0")} 分`;
}
