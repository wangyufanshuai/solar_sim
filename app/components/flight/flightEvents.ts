/**
 * Roadmap F3 / C4: display text and timeline layout for contract trajectory events.
 * Pure functions, no React. Event times are read as given; nothing here changes the trajectory.
 *
 * - `eventKindName`: Chinese name of the event kind (periapsis is named after its body when the
 *   event carries a `bodyId`, e.g. 近地点 / 近月点).
 * - `timelineMarks`: each event's fraction along the [t0, t1] timeline; events closer than
 *   `mergeFraction` of the timeline share one tick (the tick lists all of them).
 * - `burnSpans`: the burning parts of the timeline, the union of the burn-start / burn-end event
 *   intervals and the runs of samples that carry thrust (a run spans from its first to its last
 *   thrusting sample).
 * - `eventProgress`: the last event at or before `now` and the next one after it.
 * - `tickGroup` / `placeTickLabels` (F3 wrap-up): a tick's colour group by event kind, and which
 *   tick labels fit above the timeline without overlapping (greedy, left to right; widths are an
 *   estimate from the character count, see `labelWidthPx`).
 * - `illuminationSpans` (F4-e): the craft's lighting phase over the timeline, from the phase at the
 *   start of the replay and the eclipse boundary crossings, in time order. An `eclipse-in` across
 *   boundary b enters phase b; an `eclipse-out` leaves it for the next phase outward (umbra or
 *   antumbra → penumbra → sunlit). A crossing that does not start from the phase the sequence implies
 *   marks the result inconsistent instead of being skipped.
 */
import type { Trajectory, TrajectoryEvent, TrajectoryEventKind } from "../../lib/astro/contract";
import { burnIntervals, tdbSeconds, type BurnInterval } from "./trajectoryMath";

/** Insertion is a mission milestone, independent of the physical event that shares its epoch. */
export type FlightDisplayEvent = Omit<TrajectoryEvent, "kind"> & {
  kind: TrajectoryEventKind | "orbit-insertion";
  boundary?: ShadowBoundary;
  displayName?: string;
};

const KIND_NAME: Record<FlightDisplayEvent["kind"], string> = {
  "burn-start": "点火",
  "burn-end": "熄火",
  soi: "影响球边界",
  periapsis: "近拱点",
  "eclipse-in": "进入阴影",
  "eclipse-out": "离开阴影",
  staging: "分级",
  "orbit-insertion": "初始入轨",
};

const PERIAPSIS_NAME: Record<string, string> = { earth: "近地点", moon: "近月点", sun: "近日点" };

/** shadow boundary of an eclipse event (Codex `DerivedEclipseEvent.boundary`) */
export type ShadowBoundary = "penumbra" | "umbra" | "antumbra";
export type IlluminationPhase = "sunlit" | ShadowBoundary;
export const PHASE_NAME: Record<IlluminationPhase, string> = { sunlit: "日照", penumbra: "半影", umbra: "本影", antumbra: "伪本影" };

/** an event as the page reads it: the contract fields plus the eclipse boundary when there is one */
type NamedEvent = Pick<FlightDisplayEvent, "kind" | "bodyId" | "boundary" | "displayName">;

export function eventKindName(e: NamedEvent): string {
  if (e.displayName) return e.displayName;
  if (e.kind === "periapsis" && e.bodyId && PERIAPSIS_NAME[e.bodyId]) return PERIAPSIS_NAME[e.bodyId]!;
  if ((e.kind === "eclipse-in" || e.kind === "eclipse-out") && e.boundary) return `${e.kind === "eclipse-in" ? "进入" : "离开"}${PHASE_NAME[e.boundary]}`;
  return KIND_NAME[e.kind] ?? e.kind;
}

export type IlluminationSpan = { phase: IlluminationPhase; start: number; end: number };

/** the phase an `eclipse-out` across `b` leaves for */
const OUTWARD: Record<ShadowBoundary, IlluminationPhase> = { penumbra: "sunlit", umbra: "penumbra", antumbra: "penumbra" };
/** the phase an `eclipse-in` across `b` must start from */
const INWARD_FROM: Record<ShadowBoundary, IlluminationPhase> = { penumbra: "sunlit", umbra: "penumbra", antumbra: "penumbra" };

/**
 * Lighting phase over [t0, t1] (TDB s). `initial` is the phase at t0 (the start of the replay, not an
 * event); eclipse events outside (t0, t1] are ignored. `final` is the phase after the last crossing.
 */
export function illuminationSpans(
  initial: IlluminationPhase,
  events: readonly { kind: string; tdb: number; boundary?: ShadowBoundary }[],
  t0: number,
  t1: number,
): { spans: IlluminationSpan[]; final: IlluminationPhase; consistent: boolean } {
  const crossings = events
    .filter((e): e is { kind: "eclipse-in" | "eclipse-out"; tdb: number; boundary: ShadowBoundary } =>
      (e.kind === "eclipse-in" || e.kind === "eclipse-out") && e.boundary !== undefined && e.tdb > t0 && e.tdb <= t1)
    .sort((a, b) => a.tdb - b.tdb);
  const spans: IlluminationSpan[] = [];
  let phase = initial, start = t0, consistent = true;
  for (const c of crossings) {
    const expectedFrom = c.kind === "eclipse-in" ? INWARD_FROM[c.boundary] : c.boundary;
    if (phase !== expectedFrom) consistent = false;
    if (c.tdb > start) spans.push({ phase, start, end: c.tdb });
    phase = c.kind === "eclipse-in" ? c.boundary : OUTWARD[c.boundary];
    start = c.tdb;
  }
  if (t1 > start) spans.push({ phase, start, end: t1 });
  return { spans, final: phase, consistent };
}

/** the phase at `now`: the span containing it (a crossing instant belongs to the span it starts) */
export function phaseAt(spans: readonly IlluminationSpan[], now: number): IlluminationPhase | null {
  let found: IlluminationPhase | null = null;
  for (const s of spans) if (now >= s.start && now <= s.end) found = s.phase;
  return found;
}

export type TimelineMark = {
  /** index in the displayed event list before sorting */
  index: number;
  tdb: number;
  /** position on the timeline, (tdb − t0) / (t1 − t0), clamped to [0, 1] */
  fraction: number;
  kind: FlightDisplayEvent["kind"];
  /** eclipse boundary, for eclipse events that carry one */
  boundary?: ShadowBoundary;
  name: string;
  /** the event's own label, when it has one */
  label: string | null;
};

export type TimelineTick = { fraction: number; marks: TimelineMark[] };

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** events sorted by time, as timeline marks */
export function timelineMarks({ events }: { readonly events: readonly FlightDisplayEvent[] }, t0: number, t1: number): TimelineMark[] {
  const span = t1 - t0;
  return events
    .map((event, index) => {
      const { tdb: time, boundary, kind, label } = event;
      const tdb = tdbSeconds(time);
      return { index, tdb, fraction: span > 0 ? clamp01((tdb - t0) / span) : 0, kind, ...(boundary ? { boundary } : {}), name: eventKindName(event), label: label ?? null };
    })
    .sort((a, b) => a.tdb - b.tdb || a.index - b.index);
}

/** groups sorted marks into ticks: a mark joins the current tick when it is within `mergeFraction` of the tick's first mark */
export function timelineTicks(marks: readonly TimelineMark[], mergeFraction: number): TimelineTick[] {
  const ticks: TimelineTick[] = [];
  for (const m of marks) {
    const last = ticks[ticks.length - 1];
    if (last && m.fraction - last.marks[0]!.fraction <= mergeFraction) last.marks.push(m);
    else ticks.push({ fraction: m.fraction, marks: [m] });
  }
  for (const t of ticks) t.fraction = (t.marks[0]!.fraction + t.marks[t.marks.length - 1]!.fraction) / 2;
  return ticks;
}

/** one tick's text: the names, repeated names counted (e.g. "近拱点 ×3 · 分级") */
export function tickText(tick: TimelineTick): string {
  const counts = new Map<string, number>();
  for (const m of tick.marks) counts.set(m.name, (counts.get(m.name) ?? 0) + 1);
  return [...counts].map(([n, c]) => (c > 1 ? `${n} ×${c}` : n)).join(" · ");
}

const norm3 = (v: readonly number[]) => Math.hypot(v[0]!, v[1]!, v[2]!);

/** merged burning intervals (TDB s), from burn events and from thrusting samples */
export function burnSpans(traj: Trajectory): BurnInterval[] {
  const spans: BurnInterval[] = [...burnIntervals(traj)];
  let runStart: number | null = null, runEnd = 0;
  for (const s of traj.samples) {
    const t = tdbSeconds(s.tdb);
    if (norm3(s.thrustN) > 0) {
      if (runStart === null) runStart = t;
      runEnd = t;
    } else if (runStart !== null) {
      if (runEnd > runStart) spans.push({ start: runStart, end: runEnd });
      runStart = null;
    }
  }
  if (runStart !== null && runEnd > runStart) spans.push({ start: runStart, end: runEnd });
  spans.sort((a, b) => a.start - b.start);
  const out: BurnInterval[] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

/**
 * Last mark at or before `now` (within `toleranceS`, so jumping the clock to an event counts as
 * having reached it) and the first mark after that.
 */
export function eventProgress(marks: readonly TimelineMark[], now: number, toleranceS = 1e-3): { last: TimelineMark | null; next: TimelineMark | null } {
  let last: TimelineMark | null = null;
  for (const m of marks) {
    if (m.tdb <= now + toleranceS) last = m;
    else return { last, next: m };
  }
  return { last, next: null };
}

/** "T−1.52 h" style countdown, minutes below one hour */
export function countdownText(seconds: number): string {
  const s = Math.max(0, seconds);
  return s >= 3600 ? `T−${(s / 3600).toFixed(2)} h` : `T−${Math.floor(s / 60)} min ${Math.floor(s % 60)} s`;
}

/** colour group of a tick, by its first event's kind: engine, apsis, staging, boundary, shadow */
export type TickGroup = "engine" | "apsis" | "staging" | "boundary" | "shadow";
const KIND_GROUP: Record<FlightDisplayEvent["kind"], TickGroup> = {
  "burn-start": "engine",
  "burn-end": "engine",
  periapsis: "apsis",
  staging: "staging",
  soi: "boundary",
  "orbit-insertion": "boundary",
  "eclipse-in": "shadow",
  "eclipse-out": "shadow",
};
export const tickGroup = (tick: TimelineTick): TickGroup => KIND_GROUP[tick.marks[0]!.kind] ?? "boundary";

/** approximate rendered width of a label, px: CJK characters `cjkPx` wide, others `otherPx` */
export function labelWidthPx(text: string, cjkPx = 10, otherPx = 6): number {
  let w = 0;
  for (const ch of text) w += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? cjkPx : otherPx;
  return w;
}

/**
 * Which tick labels fit on a `trackPx`-wide timeline without overlapping: labels are centred on
 * their tick (clamped to the track) and taken left to right; a label is dropped when it would start
 * less than `gapPx` after the previous kept one ends. Returns each kept label's left edge, px, or
 * null for a dropped one (its tick still shows the full text on hover).
 */
export function placeTickLabels(ticks: readonly { fraction: number; text: string }[], trackPx: number, gapPx = 6): (number | null)[] {
  let end = -Infinity;
  return ticks.map(({ fraction, text }) => {
    const w = labelWidthPx(text);
    if (w > trackPx) return null;
    const left = Math.min(trackPx - w, Math.max(0, fraction * trackPx - w / 2));
    if (left < end + gapPx) return null;
    end = left + w;
    return left;
  });
}
