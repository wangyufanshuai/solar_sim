/**
 * F9 deep-space replay display helpers (Voyager 1/2 and New Horizons). The page only reads Codex's frozen
 * Horizons tables: positions come from `sampleDeepSpaceTable` (cubic Hermite between archived nodes) and are
 * projected orthographically onto the ecliptic plane with the fixture's own ICRF → ecliptic rotation. Nothing
 * here integrates an orbit.
 */
import type { Vec3 } from "../../lib/astro/contract";
import { deepSpaceTdb, sampleDeepSpaceTable, type CartesianNode, type Flyby, type NodeTable } from "../../lib/flight/deepSpaceData";

export const AU_KM = 149_597_870.7;
export type Matrix3 = readonly [Vec3, Vec3, Vec3];
export type PlotFrame = { scale: number; originX: number; originY: number };
export type TimedNode = { t: number; node: CartesianNode };

export const BODY_NAMES_CN: Readonly<Record<string, string>> = {
  sun: "太阳", earth: "地球", jupiter: "木星", saturn: "土星", uranus: "天王星", neptune: "海王星",
  titan: "土卫六", pluto: "冥王星", charon: "冥卫一", arrokoth: "阿罗科斯",
};
export const bodyNameCn = (id: string) => BODY_NAMES_CN[id] ?? id;

/** Ecliptic x and y of an ICRF vector: the first two rows of the fixture's rotation matrix. */
export function eclipticXY(m: Matrix3, p: readonly number[]): [number, number] {
  return [
    m[0][0] * p[0]! + m[0][1] * p[1]! + m[0][2] * p[2]!,
    m[1][0] * p[0]! + m[1][1] * p[1]! + m[1][2] * p[2]!,
  ];
}

export const tableStartS = (table: NodeTable) => table.startTdb.secondsSinceJ2000;
export const tableEndS = (table: NodeTable) => table.startTdb.secondsSinceJ2000 + (table.nodes.length - 1) * table.stepS;
export const sampleAt = (table: NodeTable, t: number) => sampleDeepSpaceTable(table, deepSpaceTdb(t));
export const tableTimes = (table: NodeTable) => table.nodes.map((node, i) => ({ t: tableStartS(table) + i * table.stepS, node }));

/**
 * The archived nodes that cover [fromS, toS], plus one node of margin on each side, so a craft's page carries
 * only the planet samples its own coverage needs. Node values are copied unchanged.
 */
export function sliceTable(table: NodeTable, fromS: number, toS: number): NodeTable {
  const last = table.nodes.length - 1;
  const i0 = Math.max(0, Math.floor((fromS - tableStartS(table)) / table.stepS) - 1);
  const i1 = Math.min(last, Math.ceil((toS - tableStartS(table)) / table.stepS) + 1);
  return { startTdb: deepSpaceTdb(tableStartS(table) + i0 * table.stepS), stepS: table.stepS, nodes: table.nodes.slice(i0, i1 + 1) };
}

/** Equal-scale frame with the origin at the box centre and `halfExtentKm` reaching the nearer box edge. */
export function centredFrame(halfExtentKm: number, box: { left: number; right: number; top: number; bottom: number }): PlotFrame {
  const scale = Math.min(box.right - box.left, box.bottom - box.top) / 2 / halfExtentKm;
  return { scale, originX: (box.left + box.right) / 2, originY: (box.top + box.bottom) / 2 };
}

export function toScreen(frame: PlotFrame, xy: readonly [number, number]): [number, number] {
  return [frame.originX + xy[0] * frame.scale, frame.originY - xy[1] * frame.scale];
}

/** The window in which a flyby close-up exists: the body-centred hourly table's coverage. */
export const flybyWindow = (flyby: Pick<Flyby, "bodyCentered">): [number, number] =>
  [tableStartS(flyby.bodyCentered.hourly), tableEndS(flyby.bodyCentered.hourly)];

/** Body-centred state: the minute table inside its ±3 h coverage, otherwise the hourly table. */
export function flybyState(flyby: Pick<Flyby, "bodyCentered">, t: number): CartesianNode | null {
  return sampleAt(flyby.bodyCentered.minute, t) ?? sampleAt(flyby.bodyCentered.hourly, t);
}

/** Of the flybys whose hourly window contains t, the one with the nearest closest approach. */
export function activeFlyby<F extends Pick<Flyby, "bodyCentered" | "closestApproachTdb">>(flybys: readonly F[], t: number): F | null {
  let best: F | null = null;
  for (const flyby of flybys) {
    const [start, end] = flybyWindow(flyby);
    if (t < start || t > end) continue;
    if (!best || Math.abs(t - flyby.closestApproachTdb.secondsSinceJ2000) < Math.abs(t - best.closestApproachTdb.secondsSinceJ2000)) best = flyby;
  }
  return best;
}

/** Hourly nodes outside the minute table's coverage merged with every minute node, in time order. */
export function encounterTrack(flyby: Pick<Flyby, "bodyCentered">): TimedNode[] {
  const minute = flyby.bodyCentered.minute;
  const m0 = tableStartS(minute), m1 = tableEndS(minute);
  const hourly = tableTimes(flyby.bodyCentered.hourly).filter((p) => p.t < m0 || p.t > m1);
  return [...hourly, ...tableTimes(minute)].sort((a, b) => a.t - b.t);
}

/** Number of track nodes at or before t (the split between the bright past and the dim future). */
export function nodesBefore(track: readonly { t: number }[], t: number): number {
  let lo = 0, hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (track[mid]!.t <= t) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/**
 * Close-up half-width: 2.5 closest-approach distances or 6 body radii, whichever is larger, widened to keep a
 * satellite drawn in the same frame (Titan in Voyager 1's Saturn close-up) inside the box.
 */
export function closeUpHalfExtentKm(flyby: Pick<Flyby, "closestApproachKm" | "bodyRadiusKm">, satelliteMaxKm = 0): number {
  return Math.max(2.5 * flyby.closestApproachKm, 6 * (flyby.bodyRadiusKm ?? 0), satelliteMaxKm * 1.1);
}

/** Playback speeds: TDB seconds advanced per second of wall time. */
export const PLAYBACK_RATES = [
  { id: "1h", label: "1 小时/秒", sPerS: 3_600 },
  { id: "1d", label: "1 天/秒", sPerS: 86_400 },
  { id: "7d", label: "7 天/秒", sPerS: 7 * 86_400 },
  { id: "30d", label: "30 天/秒", sPerS: 30 * 86_400 },
] as const;
export type PlaybackRateId = (typeof PLAYBACK_RATES)[number]["id"];
/** A frame interval longer than this (a hidden tab, a stall) advances the clock as if it were this long. */
export const MAX_FRAME_S = 0.1;

export type ClockTick = { t: number; stepS: number; stop: { reason: "event"; eventId: string } | { reason: "end" } | null };

/**
 * One playback tick: the clock moves by rate × min(frame, MAX_FRAME_S). If a stop time lies in (t, t + step],
 * the clock lands exactly on the earliest such time (the fixture value itself, not t + step) and playback stops;
 * a clock already sitting on a stop moves past it. Reaching `endS` (the last archived node) also stops.
 */
export function advanceClock(t: number, frameS: number, rateSPerS: number,
  stops: readonly { id: string; t: number }[], endS: number): ClockTick {
  const stepS = rateSPerS * Math.min(Math.max(frameS, 0), MAX_FRAME_S);
  const next = t + stepS;
  let hit: { id: string; t: number } | null = null;
  for (const s of stops) if (s.t > t && s.t <= next && (!hit || s.t < hit.t)) hit = s;
  if (hit && hit.t <= endS) return { t: hit.t, stepS, stop: { reason: "event", eventId: hit.id } };
  if (next >= endS) return { t: endS, stepS, stop: { reason: "end" } };
  return { t: next, stepS, stop: null };
}

export type BPlaneSummary = {
  bTKm: number; bRKm: number; thetaDeg: number;
  /** |B| = √(B·T² + B·R²) from the fixture's components. */
  bKm: number;
  /** Hyperbolic excess speed from the two-body energy at the reference epoch: v∞² = v² − 2μ/r. */
  vInfKmPerSec: number;
  /** Capture radius b* = R·√(1 + 2μ/(R·v∞²)): aim points inside it hit the sphere of radius R (two-body). */
  captureKm: number | null;
  /** Two-body periapsis of the same hyperbola: r_p = (μ/v∞²)·(√(1 + (|B|·v∞²/μ)²) − 1). */
  periapsisKm: number;
};

/**
 * Display quantities for a flyby's B plane. B·T, B·R and θ are the fixture's own values (Codex: inbound osculating
 * two-body orbit 60 s before closest approach, T = unit(S × ecliptic north), R = S × T). v∞ comes from the body-centred
 * state sampled at that same reference epoch; the capture radius and the periapsis are two-body formulas of that
 * hyperbola, shown next to the Horizons closest approach as a consistency readout, not as a separate trajectory.
 */
export function bPlaneSummary(flyby: Pick<Flyby, "bPlane" | "bodyCentered" | "bodyRadiusKm">): BPlaneSummary | null {
  const bp = flyby.bPlane;
  if (!bp) return null;
  const s = flybyState(flyby, bp.referenceTdb.secondsSinceJ2000);
  if (!s) return null;
  const mu = bp.gmKm3PerSec2, r = Math.hypot(s[0], s[1], s[2]);
  const vInf2 = s[3] * s[3] + s[4] * s[4] + s[5] * s[5] - 2 * mu / r;
  const bKm = Math.hypot(bp.bTKm, bp.bRKm), radius = flyby.bodyRadiusKm;
  return {
    bTKm: bp.bTKm, bRKm: bp.bRKm, thetaDeg: bp.thetaDeg, bKm, vInfKmPerSec: Math.sqrt(vInf2),
    captureKm: radius === null ? null : radius * Math.sqrt(1 + 2 * mu / (radius * vInf2)),
    periapsisKm: mu / vInf2 * (Math.sqrt(1 + (bKm * vInf2 / mu) ** 2) - 1),
  };
}
