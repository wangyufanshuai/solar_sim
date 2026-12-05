// F10-v3 /flight/mission workbench: script edits, Worker result assembly and the display series.
// The physics is Codex's F10-a runtime (app/lib/flight/missionRuntime.ts) running in
// app/workers/missionSimulation.worker.ts; this module only rearranges its output for drawing.
import type { TrajectoryEvent, TrajectoryOrigin, Vec3 } from "../../lib/astro/contract";
import type { ImportedSegment } from "../../lib/flight/importedEphemeris";
import type { MissionRun } from "../../lib/flight/missionRuntime";
import {
  STANDARD_GRAVITY_M_PER_SEC2, type MissionForceModel, type MissionScript, type MissionSegment, type MissionTimedSegment,
} from "../../lib/flight/missionScript";
import type { IntegrationDiagnostics } from "../../lib/flight/spacecraftDynamics";

/** Worker chunk row: TDB s, position km ×3, velocity km/s ×3, mass kg, thrust N ×3, attitude quaternion xyzw. */
export const STRIDE = 15;

export interface WorkbenchLeg {
  readonly id: string;
  readonly kind: MissionSegment["kind"];
  readonly origin: TrajectoryOrigin;
  readonly diagnostics: IntegrationDiagnostics | null;
  readonly propellantUsedKg: number;
  readonly deltaVMPerSec: number;
  readonly values: Float64Array;
  /** Display-only DE440 positions of other bodies, relative to this leg's origin, one xyz row per craft row. */
  readonly thirdBodies?: readonly ThirdBodyTrack[];
}

export interface ThirdBodyTrack { readonly bodyId: string; readonly positionsKm: Float64Array }

export interface WorkbenchRun {
  readonly id: string;
  readonly revision: number;
  readonly scriptSha256: string;
  readonly ephemerisRevision: string | null;
  readonly events: readonly TrajectoryEvent[];
  readonly propellant: { readonly usedKg: number; readonly remainingKg: number };
  readonly deltaVMPerSec: number;
  readonly legs: readonly WorkbenchLeg[];
}

/** One Worker chunk of a leg: its first row, its row count, and the third-body positions sent with it. */
export interface ThirdBodyChunk {
  readonly offset: number;
  readonly rows: number;
  readonly tracks?: readonly { readonly bodyId: string; readonly positionsKm: Float64Array }[];
}

/**
 * Join a leg's per-chunk third-body positions into one track per body. A body is kept only when every chunk of
 * the leg carries it and the chunks cover all `sampleCount` rows; the Worker drops a body from a chunk when the
 * kernel lacks its interval, and a partly filled track would draw zeros as positions.
 */
export function assembleThirdBodies(sampleCount: number, chunks: readonly ThirdBodyChunk[]): ThirdBodyTrack[] {
  if (!chunks.length || chunks.reduce((n, c) => n + c.rows, 0) !== sampleCount) return [];
  const ids = (chunks[0]!.tracks ?? []).map((t) => t.bodyId)
    .filter((id) => chunks.every((c) => c.tracks?.some((t) => t.bodyId === id && t.positionsKm.length === 3 * c.rows)));
  return ids.map((bodyId) => {
    const positionsKm = new Float64Array(3 * sampleCount);
    for (const c of chunks) positionsKm.set(c.tracks!.find((t) => t.bodyId === bodyId)!.positionsKm, 3 * c.offset);
    return { bodyId, positionsKm };
  });
}

export const thirdBodyPos = (track: ThirdBodyTrack, i: number): Vec3 =>
  [track.positionsKm[3 * i]!, track.positionsKm[3 * i + 1]!, track.positionsKm[3 * i + 2]!];

/** IAU mean radii for drawing; the Mars disc is centred on the system barycentre, which the Worker reports. */
export const THIRD_BODY_RADIUS_KM: Readonly<Record<string, number>> = { moon: 1737.4, "mars-barycenter": 3389.5 };

/** Same row layout as the Worker chunks, all legs in order (used by the Node reference digests). */
export function packMissionRun(run: MissionRun): Float64Array {
  const samples = run.segments.flatMap((leg) => leg.trajectory.samples);
  const out = new Float64Array(samples.length * STRIDE);
  samples.forEach((s, i) => out.set([s.tdb.secondsSinceJ2000, ...s.pos, ...s.vel, s.massKg, ...s.thrustN, ...s.attitude], i * STRIDE));
  return out;
}

/** All legs' rows concatenated, for the page-side SHA-256. */
export function concatLegValues(run: WorkbenchRun): Float64Array {
  const total = run.legs.reduce((n, leg) => n + leg.values.length, 0);
  const out = new Float64Array(total);
  let at = 0;
  for (const leg of run.legs) { out.set(leg.values, at); at += leg.values.length; }
  return out;
}

export const rowCount = (leg: WorkbenchLeg) => leg.values.length / STRIDE;
export const rowTime = (leg: WorkbenchLeg, i: number) => leg.values[i * STRIDE]!;
export const rowPos = (leg: WorkbenchLeg, i: number): Vec3 =>
  [leg.values[i * STRIDE + 1]!, leg.values[i * STRIDE + 2]!, leg.values[i * STRIDE + 3]!];
export const rowVel = (leg: WorkbenchLeg, i: number): Vec3 =>
  [leg.values[i * STRIDE + 4]!, leg.values[i * STRIDE + 5]!, leg.values[i * STRIDE + 6]!];
export const rowMass = (leg: WorkbenchLeg, i: number) => leg.values[i * STRIDE + 7]!;
export const rowThrust = (leg: WorkbenchLeg, i: number) =>
  Math.hypot(leg.values[i * STRIDE + 8]!, leg.values[i * STRIDE + 9]!, leg.values[i * STRIDE + 10]!);
export const originId = (o: TrajectoryOrigin) => (o === "SSB" ? "ssb" : o.bodyId);

// ---------------------------------------------------------------- segment timing

export interface SegmentSpan { readonly id: string; readonly kind: MissionSegment["kind"]; readonly startS: number; readonly endS: number }

/** Absolute TDB start and end of every segment (a segment starts where the previous one ends). */
export function segmentSpans(script: MissionScript): SegmentSpan[] {
  let start = 0;
  return script.segments.map((g) => {
    const span = { id: g.id, kind: g.kind, startS: script.epochTdbS + start, endS: script.epochTdbS + g.endS };
    start = g.endS;
    return span;
  });
}

const segmentStartS = (script: MissionScript, index: number) => (index === 0 ? 0 : script.segments[index - 1]!.endS);

// ---------------------------------------------------------------- edits
// Every edit returns a new script; the runtime's validateMissionScript is the judge of the result.

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
const copy = (script: MissionScript): Mutable<MissionScript> => structuredClone(script) as Mutable<MissionScript>;

/** Move every segment after `index` (end, ignition, cutoff offsets) by `delta` seconds. */
function shiftAfter(segments: MissionSegment[], index: number, delta: number) {
  for (let k = index + 1; k < segments.length; k++) {
    const g = segments[k] as Mutable<MissionSegment> & { ignitionS?: number; cutoffS?: number };
    g.endS += delta;
    if (g.kind === "finite-burn") {
      if (g.ignitionS !== undefined) g.ignitionS += delta;
      if (g.cutoffS !== undefined) g.cutoffS += delta;
    }
  }
}

/** A changed duration invalidates explicit sample times: keep the sample count with an even step. */
function resample(g: Mutable<MissionTimedSegment>, durationS: number) {
  if (!g.sampleTimesS) return;
  const n = Math.max(2, g.sampleTimesS.length);
  delete (g as { sampleTimesS?: readonly number[] }).sampleTimesS;
  g.sampleStepS = durationS / (n - 1);
}

/** Change a coast (propagate) segment's duration; later segments move with it. */
export function setSegmentDuration(script: MissionScript, index: number, durationS: number): MissionScript {
  const out = copy(script);
  const segments = out.segments as MissionSegment[];
  const g = segments[index] as Mutable<MissionTimedSegment>;
  if (!g || g.kind === "impulsive-burn" as string) throw new RangeError("Only timed segments have a duration");
  if (!(durationS > 0)) throw new RangeError("Duration must be positive");
  const start = segmentStartS(script, index);
  const delta = start + durationS - g.endS;
  if (g.kind === "finite-burn" && g.cutoffS !== undefined && g.cutoffS > start + durationS) {
    throw new RangeError("Shorten the burn before the segment");
  }
  g.endS = start + durationS;
  resample(g, durationS);
  shiftAfter(segments, index, delta);
  return out;
}

/** Finite burn: thrust magnitude (the direction or steering mode is kept). */
export function setBurnThrust(script: MissionScript, index: number, thrustN: number): MissionScript {
  const out = copy(script);
  const g = out.segments[index] as Mutable<Extract<MissionTimedSegment, { kind: "finite-burn" }>>;
  if (g?.kind !== "finite-burn") throw new RangeError("Not a finite burn");
  const m = Math.hypot(...g.thrustN);
  if (!(thrustN >= 0)) throw new RangeError("Thrust must be non-negative");
  g.thrustN = m > 0 ? g.thrustN.map((v) => (v / m) * thrustN) as unknown as Vec3 : [thrustN, 0, 0];
  return out;
}

/** Finite burn: burn length from ignition. A cutoff at the segment end keeps the segment ending at cutoff. */
export function setBurnDuration(script: MissionScript, index: number, burnS: number): MissionScript {
  const out = copy(script);
  const segments = out.segments as MissionSegment[];
  const g = segments[index] as Mutable<Extract<MissionTimedSegment, { kind: "finite-burn" }>>;
  if (g?.kind !== "finite-burn") throw new RangeError("Not a finite burn");
  if (!(burnS > 0)) throw new RangeError("Burn duration must be positive");
  const start = segmentStartS(script, index);
  const ignition = g.ignitionS ?? start;
  const cutoff = ignition + burnS;
  const endFollowsCutoff = g.cutoffS === undefined || g.cutoffS === g.endS;
  const end = endFollowsCutoff ? cutoff : Math.max(g.endS, cutoff);
  if (g.cutoffS !== undefined) g.cutoffS = cutoff;
  if (end !== g.endS) {
    const delta = end - g.endS;
    g.endS = end;
    resample(g, end - start);
    shiftAfter(segments, index, delta);
  }
  return out;
}

/** Specific impulse of a finite or impulsive burn. */
export function setIsp(script: MissionScript, index: number, ispS: number): MissionScript {
  const out = copy(script);
  const g = out.segments[index] as Mutable<MissionSegment> & { ispS?: number };
  if (g.kind === "propagate") throw new RangeError("A coast has no Isp");
  if (!(ispS > 0)) throw new RangeError("Isp must be positive");
  g.ispS = ispS;
  return out;
}

/** Impulsive burn: Δv magnitude along the current direction (or +x of the frame when it was zero). */
export function setImpulse(script: MissionScript, index: number, deltaVMPerSec: number): MissionScript {
  const out = copy(script);
  const g = out.segments[index] as Mutable<Extract<MissionSegment, { kind: "impulsive-burn" }>>;
  if (g?.kind !== "impulsive-burn") throw new RangeError("Not an impulsive burn");
  if (!(deltaVMPerSec >= 0)) throw new RangeError("Δv must be non-negative");
  const m = Math.hypot(...g.deltaVMPerSec);
  g.deltaVMPerSec = m > 0 ? g.deltaVMPerSec.map((v) => (v / m) * deltaVMPerSec) as unknown as Vec3 : [deltaVMPerSec, 0, 0];
  return out;
}

export function setImpulseVector(script: MissionScript, index: number, deltaVMPerSec: Vec3): MissionScript {
  const out = copy(script);
  const g = out.segments[index] as Mutable<Extract<MissionSegment, { kind: "impulsive-burn" }>>;
  if (g?.kind !== "impulsive-burn") throw new RangeError("Not an impulsive burn");
  g.deltaVMPerSec = [...deltaVMPerSec] as unknown as Vec3;
  return out;
}

export function setMasses(script: MissionScript, dryMassKg: number, initialMassKg: number): MissionScript {
  const out = copy(script);
  out.spacecraft = { ...out.spacecraft, dryMassKg };
  out.initialState = { ...out.initialState, massKg: initialMassKg };
  return out;
}

/** Remove a segment; later segments move earlier by its duration. The last remaining segment stays. */
export function removeSegment(script: MissionScript, index: number): MissionScript {
  if (script.segments.length <= 1) throw new RangeError("A mission needs at least one segment");
  const out = copy(script);
  const segments = out.segments as MissionSegment[];
  const duration = segments[index]!.endS - segmentStartS(script, index);
  shiftAfter(segments, index, -duration);
  segments.splice(index, 1);
  return out;
}

const uniqueId = (script: MissionScript, base: string) => {
  const ids = new Set(script.segments.map((g) => g.id));
  for (let k = 1; ; k++) if (!ids.has(`${base}-${k}`)) return `${base}-${k}`;
};

/** Append a coast with the last segment's centre and force model, sampled at ~200 points. */
export function appendCoast(script: MissionScript, durationS: number): MissionScript {
  if (!(durationS > 0)) throw new RangeError("Duration must be positive");
  const out = copy(script);
  const last = [...script.segments].reverse().find((g): g is MissionTimedSegment => g.kind !== "impulsive-burn");
  const end = script.segments.at(-1)!.endS;
  const seg: MissionTimedSegment = {
    id: uniqueId(script, "coast"), kind: "propagate", endS: end + durationS, sampleStepS: durationS / 200,
    ...(last?.origin ? { origin: last.origin } : {}),
    ...(last?.forceModel ? { forceModel: last.forceModel } : {}),
    ...(last?.integrator ? { integrator: last.integrator } : {}),
    ...(last?.attitude ? { attitude: last.attitude } : {}),
  };
  (out.segments as MissionSegment[]).push(seg);
  return out;
}

/** Append an impulsive burn at the current end of the mission. */
export function appendImpulse(script: MissionScript, deltaVMPerSec: Vec3, ispS = 320): MissionScript {
  const out = copy(script);
  const end = script.segments.at(-1)!.endS;
  (out.segments as MissionSegment[]).push({ id: uniqueId(script, "impulse"), kind: "impulsive-burn", endS: end, deltaVMPerSec, ispS });
  return out;
}

const forceModels = (script: MissionScript): MissionForceModel[] => [
  script.forceModel, ...script.segments.flatMap((g) => (g.kind !== "impulsive-burn" && g.forceModel ? [g.forceModel] : [])),
];

/**
 * Bodies the script integrates with the circular-orbit model. Their DE440 position is not where the trajectory
 * felt them, so the scene does not draw a DE440 track for them.
 */
export function circularThirdBodyIds(script: MissionScript): string[] {
  return [...new Set(forceModels(script).flatMap((m) => (m.circularThirdBody ? [m.circularThirdBody.id] : [])))];
}

/** Third bodies named anywhere in the script, in first-seen order. */
export function thirdBodyIds(script: MissionScript): string[] {
  return [...new Set(forceModels(script).flatMap((m) => (m.thirdBodies ?? []).map((b) => b.id)))];
}

/** Whether a third body is active in every force model that `reference` lists it in. */
export function thirdBodyActive(script: MissionScript, id: string): boolean {
  return forceModels(script).some((m) => (m.thirdBodies ?? []).some((b) => b.id === id));
}

function mapForceModels(script: MissionScript, reference: MissionScript, f: (now: MissionForceModel, ref: MissionForceModel) => MissionForceModel) {
  const out = copy(script);
  out.forceModel = f(script.forceModel, reference.forceModel);
  out.segments = script.segments.map((g) => {
    if (g.kind === "impulsive-burn" || !g.forceModel) return g;
    const ref = reference.segments.find((r) => r.id === g.id);
    const refModel = ref && ref.kind !== "impulsive-burn" && ref.forceModel ? ref.forceModel : g.forceModel;
    return { ...g, forceModel: f(g.forceModel, refModel) };
  });
  return out as MissionScript;
}

/** Switch a third body off everywhere, or back on wherever the reference (preset) had it. */
export function setThirdBody(script: MissionScript, reference: MissionScript, id: string, on: boolean): MissionScript {
  return mapForceModels(script, reference, (now, ref) => {
    const next: Mutable<MissionForceModel> = { ...now };
    const without = (now.thirdBodies ?? []).filter((b) => b.id !== id);
    if (on) {
      const refBody = (ref.thirdBodies ?? []).find((b) => b.id === id);
      next.thirdBodies = refBody ? (ref.thirdBodies ?? []).filter((b) => b.id === id || without.some((w) => w.id === b.id)) : without;
      if (refBody && ref.circularThirdBody?.id === id) next.circularThirdBody = ref.circularThirdBody;
    } else {
      next.thirdBodies = without;
      if (now.circularThirdBody?.id === id) delete next.circularThirdBody;
    }
    if (!next.thirdBodies.length) delete next.thirdBodies;
    return next;
  });
}

export function radiationPressureAvailable(reference: MissionScript): boolean {
  return forceModels(reference).some((m) => m.radiationPressure);
}
export function radiationPressureActive(script: MissionScript): boolean {
  return forceModels(script).some((m) => m.radiationPressure);
}
export function setRadiationPressure(script: MissionScript, reference: MissionScript, on: boolean): MissionScript {
  return mapForceModels(script, reference, (now, ref) => {
    const next: Mutable<MissionForceModel> = { ...now };
    if (on && ref.radiationPressure) next.radiationPressure = ref.radiationPressure;
    if (!on) delete next.radiationPressure;
    return next;
  });
}

// ---------------------------------------------------------------- display series

export interface SeriesPoint { readonly t: number; readonly leg: number; readonly altitudeKm: number; readonly massKg: number; readonly deltaVMPerSec: number }

/** Radius of the central body used by a leg's force model (impulses take the previous timed leg's). */
export function legCentralRadiusM(script: MissionScript, legIndex: number): number {
  for (let k = legIndex; k >= 0; k--) {
    const g = script.segments[k]!;
    if (g.kind !== "impulsive-burn") return (g.forceModel ?? script.forceModel).central.radiusM;
  }
  return script.forceModel.central.radiusM;
}

/**
 * Per sample: altitude above the leg's central body (|r| − R), mass, and cumulative ideal Δv.
 * The Δv is the runtime's own bookkeeping: Isp·g₀·ln(m₀/m) inside a finite burn (m₀ the mass at the
 * leg's first sample), a step of the impulse's Δv at an impulsive burn, flat on coasts.
 */
export function missionSeries(script: MissionScript, run: WorkbenchRun): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  let base = 0;
  run.legs.forEach((leg, k) => {
    const g = script.segments[k]!;
    const radiusKm = legCentralRadiusM(script, k) / 1000;
    const m0 = rowCount(leg) ? rowMass(leg, 0) : 0;
    for (let i = 0; i < rowCount(leg); i++) {
      const m = rowMass(leg, i);
      const dv = g.kind === "finite-burn" ? base + STANDARD_GRAVITY_M_PER_SEC2 * g.ispS * Math.log(m0 / m)
        : g.kind === "impulsive-burn" ? base + leg.deltaVMPerSec : base;
      out.push({ t: rowTime(leg, i), leg: k, altitudeKm: Math.hypot(...rowPos(leg, i)) - radiusKm, massKg: m, deltaVMPerSec: dv });
    }
    base += leg.deltaVMPerSec;
  });
  return out;
}

/**
 * Time → x. "linear": proportional to TDB. "segment": every timed segment gets an equal width and
 * is linear inside (impulses have zero width), so minutes-long burns stay visible next to months of coast.
 */
export function timeAxis(spans: readonly SegmentSpan[], mode: "linear" | "segment", x0: number, x1: number) {
  const t0 = spans[0]!.startS, t1 = spans.at(-1)!.endS;
  if (mode === "linear" || t1 === t0) {
    const k = (x1 - x0) / Math.max(t1 - t0, 1e-9);
    return { toX: (t: number) => x0 + (t - t0) * k, toT: (x: number) => t0 + (x - x0) / k };
  }
  const timed = spans.filter((s) => s.endS > s.startS);
  const w = (x1 - x0) / timed.length;
  const edges = timed.map((s, k) => ({ ...s, xa: x0 + k * w, xb: x0 + (k + 1) * w }));
  const toX = (t: number) => {
    if (t <= edges[0]!.startS) return x0;
    for (const e of edges) if (t <= e.endS) return t < e.startS ? e.xa : e.xa + ((t - e.startS) / (e.endS - e.startS)) * w;
    return x1;
  };
  const toT = (x: number) => {
    const e = edges[Math.min(edges.length - 1, Math.max(0, Math.floor((x - x0) / w)))]!;
    return e.startS + ((Math.min(Math.max(x, e.xa), e.xb) - e.xa) / w) * (e.endS - e.startS);
  };
  return { toX, toT, edges };
}

/** Nearest sample at or before t within a leg (binary search on the row times). */
export function rowAtOrBefore(leg: WorkbenchLeg, t: number): number {
  let lo = 0, hi = rowCount(leg) - 1;
  if (hi < 0) return -1;
  if (t <= rowTime(leg, 0)) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rowTime(leg, mid) <= t) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** The leg that holds time t (the arriving leg at shared boundaries, as the runtime's queries do). */
export function legAt(run: WorkbenchRun, t: number): number {
  for (let k = run.legs.length - 1; k >= 0; k--) {
    const leg = run.legs[k]!;
    if (rowCount(leg) && rowTime(leg, 0) <= t) return k;
  }
  return 0;
}

// ---------------------------------------------------------------- 3D view

const OBLIQUITY_RAD = (84381.406 / 3600) * (Math.PI / 180); // IAU 2006 mean obliquity at J2000

/**
 * Orthographic view: ICRF → J2000 ecliptic (rotation about x by ε; none for ECLIPJ2000 input), then turn by azimuth about the
 * ecliptic pole and tilt by elevation. Elevation 90° looks straight down from ecliptic north.
 * Returns screen-plane coordinates (x right, y up) and depth (towards the viewer).
 */
export function viewProjector(azimuthDeg: number, elevationDeg: number, frame: MissionScript["frame"] = "ICRF") {
  const ce = frame === "ICRF" ? Math.cos(OBLIQUITY_RAD) : 1, se = frame === "ICRF" ? Math.sin(OBLIQUITY_RAD) : 0;
  const a = (azimuthDeg * Math.PI) / 180, e = (elevationDeg * Math.PI) / 180;
  const ca = Math.cos(a), sa = Math.sin(a), cl = Math.cos(e), sl = Math.sin(e);
  return (p: Vec3 | readonly number[]): [number, number, number] => {
    const x = p[0]!, y = ce * p[1]! + se * p[2]!, z = -se * p[1]! + ce * p[2]!;
    const xr = ca * x + sa * y, yr = -sa * x + ca * y;
    // camera on the elevation circle: screen x = xr, screen y = yr·sin(el) + z·cos(el), depth = z·sin(el) − yr·cos(el)
    return [xr, sl * yr + cl * z, sl * z - cl * yr];
  };
}

/** A sphere in view coordinates: projected centre (x, y, depth towards the viewer) and radius, all in km. */
export interface ViewSphere { readonly c: readonly [number, number, number]; readonly r: number }

/**
 * True when a projected point is hidden by one of the spheres: in an orthographic view it lies inside the disc
 * (screen distance ρ < r) and behind the sphere's visible surface, whose depth at ρ is c[2] + √(r² − ρ²).
 */
export function behindSphere(p: readonly number[], spheres: readonly ViewSphere[]): boolean {
  for (const s of spheres) {
    const dx = p[0]! - s.c[0], dy = p[1]! - s.c[1], rho2 = dx * dx + dy * dy, r2 = s.r * s.r;
    if (rho2 < r2 && p[2]! < s.c[2] + Math.sqrt(r2 - rho2)) return true;
  }
  return false;
}

export interface SceneRun { readonly burn: boolean; readonly hidden: boolean; readonly row0: number; readonly row1: number; readonly pts: readonly (readonly number[])[] }

/**
 * Splits a projected sample path into runs of equal (burn, hidden) class. Each sample is classified by
 * `behindSphere`; rows row0..row1 of a run all share its class. Where the class changes between two samples the
 * limb crossing is found by bisection on the straight segment between them (approximation: the path between
 * samples is taken as a straight line, so a chord that dips behind a disc between two visible samples stays visible).
 * Where only the burn flag changes, the next sample closes the run, as before.
 */
export function sceneRuns(pts: readonly (readonly number[])[], burnAt: (i: number) => boolean, spheres: readonly ViewSphere[]): SceneRun[] {
  const out: SceneRun[] = [];
  if (!pts.length) return out;
  const hiddenAt = pts.map((p) => behindSphere(p, spheres));
  let cur = { burn: burnAt(0), hidden: hiddenAt[0]!, row0: 0, pts: [pts[0]!] as (readonly number[])[] };
  for (let i = 1; i < pts.length; i++) {
    const burn = burnAt(i), hidden = hiddenAt[i]!;
    if (hidden !== cur.hidden) {
      const a = pts[i - 1]!, b = pts[i]!;
      let lo = 0, hi = 1; // behindSphere(lerp(lo)) === cur.hidden, behindSphere(lerp(hi)) === hidden
      const lerp = (t: number) => [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t, a[2]! + (b[2]! - a[2]!) * t];
      for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (behindSphere(lerp(m), spheres) === cur.hidden) lo = m; else hi = m; }
      const c = lerp((lo + hi) / 2);
      out.push({ ...cur, row1: i - 1, pts: [...cur.pts, c] });
      cur = { burn, hidden, row0: i, pts: [c, pts[i]!] };
    } else if (burn !== cur.burn) {
      out.push({ ...cur, row1: i - 1, pts: [...cur.pts, pts[i]!] });
      cur = { burn, hidden, row0: i, pts: [pts[i]!] };
    } else cur.pts.push(pts[i]!);
  }
  out.push({ ...cur, row1: pts.length - 1 });
  return out;
}

export interface OriginGroup { readonly id: string; readonly legs: readonly number[] }

/** Legs grouped by the body they are integrated about, in order of first appearance. */
export function originGroups(run: WorkbenchRun): OriginGroup[] {
  const groups = new Map<string, number[]>();
  run.legs.forEach((leg, k) => {
    const id = originId(leg.origin);
    groups.set(id, [...(groups.get(id) ?? []), k]);
  });
  return [...groups].map(([id, legs]) => ({ id, legs }));
}

// ---------------------------------------------------------------- export

/**
 * CCSDS OEM text through Codex's exportOem: one data block per timed leg (impulses have a single
 * instant and no arc), centre = the leg's origin, ICRF/TDB. Returns null for other frames.
 */
export function missionOemSegments(script: MissionScript, run: WorkbenchRun): ImportedSegment[] | null {
  if (script.frame !== "ICRF") return null;
  return run.legs.flatMap((leg) => {
    if (leg.kind === "impulsive-burn" || rowCount(leg) < 2) return [];
    const states = Array.from({ length: rowCount(leg) }, (_, i) => ({
      tdb: { scale: "TDB" as const, secondsSinceJ2000: rowTime(leg, i) }, posKm: rowPos(leg, i), velKmPerSec: rowVel(leg, i),
    }));
    return [{
      frame: "ICRF" as const, timeSystem: "TDB" as const, center: leg.origin, states,
      usableStart: states[0]!.tdb, usableEnd: states.at(-1)!.tdb,
    } as ImportedSegment];
  });
}

/** TDB seconds since J2000 → "YYYY-MM-DD HH:MM:SS" (TDB counted as a uniform calendar from J2000 12:00). */
export function tdbLabel(secondsSinceJ2000: number, withSeconds = true): string {
  const iso = new Date(Date.UTC(2000, 0, 1, 12) + Math.round(secondsSinceJ2000) * 1000).toISOString();
  return iso.slice(0, 10) + " " + iso.slice(11, withSeconds ? 19 : 16);
}

/** Elapsed seconds as d / h / min / s. */
export function formatElapsed(s: number): string {
  const sign = s < 0 ? "−" : "";
  const a = Math.abs(s);
  if (a < 120) return `${sign}${a.toFixed(1)} s`;
  if (a < 7200) return `${sign}${(a / 60).toFixed(1)} min`;
  if (a < 3 * 86400) return `${sign}${(a / 3600).toFixed(2)} h`;
  return `${sign}${(a / 86400).toFixed(2)} d`;
}

export const EVENT_LABEL: Record<TrajectoryEvent["kind"], string> = {
  "burn-start": "点火", "burn-end": "关机", soi: "进入界面球", periapsis: "近拱点",
  "eclipse-in": "进入阴影", "eclipse-out": "离开阴影", staging: "分级",
};

export const BODY_LABEL: Record<string, string> = {
  earth: "地球", moon: "月球", sun: "太阳", "mars-barycenter": "火星系统质心", ssb: "太阳系质心",
  "mercury-barycenter": "水星", "venus-barycenter": "金星", "jupiter-barycenter": "木星系统质心",
  "saturn-barycenter": "土星系统质心", "uranus-barycenter": "天王星系统质心", "neptune-barycenter": "海王星系统质心",
  "pluto-barycenter": "冥王星系统质心",
};
