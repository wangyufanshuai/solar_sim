/**
 * Roadmap X5/X6 display helpers for /fiction/timeline. Pure functions over Codex's timeline
 * (app/lib/fiction/sim/fictionTimeline.ts, fictionProbeReplay.ts); nothing here decides physics.
 *
 * - The readout is what the page draws at time t: timeline.frameAt(t) plus deliveredAt for every
 *   site. The check script hashes the JSON text of the same readout in the browser and in Node.
 * - Both maps are plan views (x right, y up) with one uniform scale fitted to fixed bounds, so a
 *   screen point maps back to AU or light-years by inverting one affine map.
 * - Trails and worldlines are polylines through samples on a fixed grid; between samples they are
 *   straight chords (an approximation of the curve, not of the data at the samples).
 */
import type { FictionAgentDecisionEntry, FictionAgentRejection } from "../../lib/fiction/sim/fictionAgentGateway";
import type { FictionProbeFlight } from "../../lib/fiction/sim/fictionProbe";
import type { FictionTimeline, FictionTimelineEvent, FictionTimelineFrame } from "../../lib/fiction/sim/fictionTimeline";
import type { FictionCivilizationId } from "../../lib/fiction/sim/fictionSignalReplay";

export type TimelineDatasetId = "probes" | "scripted" | "recorded";
export const DATASETS: readonly { id: TimelineDatasetId; label: string; note: string }[] = [
  { id: "probes", label: "X6 探测器航次", note: "探测器提议录制，种子 20261119" },
  { id: "scripted", label: "X5 脚本规则", note: "X3 脚本提议，种子 20261119" },
  { id: "recorded", label: "X5 DeepSeek 录制", note: "原种子的 DeepSeek 记录，离线重放" },
];
export const isDatasetId = (v: string | null): v is TimelineDatasetId => DATASETS.some((d) => d.id === v);

/** What the page draws at one time: the timeline frame and, per site, the signals delivered so far. */
export type Readout = {
  readonly frame: FictionTimelineFrame;
  readonly delivered: Readonly<Record<string, readonly string[]>>;
};

export function timelineReadout(timeline: FictionTimeline, t: number): Readout {
  const frame = timeline.frameAt(t);
  const delivered: Record<string, string[]> = {};
  for (const site of timeline.sites) delivered[site.id] = timeline.deliveredAt(site.id, t).map((d) => d.signalId);
  return { frame, delivered };
}

/** Text hashed by the parity check: V8's shortest round-trip decimal for every double, fixed key order. */
export const readoutText = (r: Readout) => JSON.stringify(r);

// ---------- names ----------

export const PROPULSION_NAMES = { "nuclear-pulse": "核脉冲", "light-sail": "光帆" } as const;
export const PHASE_NAMES = { accelerating: "加速", braking: "减速", arrived: "已抵达" } as const;
export const REJECTION_NAMES: Record<FictionAgentRejection, string> = {
  "invalid-json-or-schema": "提议格式不符合接口",
  "unsupported-observation": "引用或指向了本文明看不到的观测",
  "signal-not-delivered": "要回复的信号尚未送达",
  "invalid-reply": "回复对象无效或重复",
  "insufficient-energy": "能量不足",
  "craft-unavailable": "飞行器不可用或不归本文明",
  "delta-v-limit": "超过 Δv（快度）上限",
  "light-speed-limit": "速度达到或超过光速",
  "insufficient-fuel": "推进剂不足",
};
export const EVENT_KIND_NAMES: Record<FictionTimelineEvent["kind"], string> = {
  "orbit-event": "轨道事件", "signal-emitted": "信号发出", "signal-delivered": "信号送达",
  "agent-ruling": "裁决", "probe-launched": "探测器发射", "probe-arrived": "探测器抵达",
};
export const PROPOSAL_NAMES: Record<string, string> = {
  research: "研究", broadcast: "广播", "go-silent": "静默", reply: "回复", maneuver: "飞船机动", "launch-probe": "发射探测器",
};

const SITE_KEYS: Record<string, string> = { "source-a": "发送站 A", "source-b": "发送站 B", receiver: "接收站" };
export const siteLabel = (id: string) => SITE_KEYS[id.split("/").at(-1) ?? id] ?? id;
export const probeLabel = (id: string) => ({ "fiction:probe/pulse": "核脉冲探测器", "fiction:probe/sail": "光帆探测器" } as Record<string, string>)[id] ?? id.split("/").at(-1) ?? id;

/** The proposal's action kind and named probe / target, or null when the text is not a JSON object with an action. */
export function proposalSummary(json: string | null): { kind: string; probeId?: string; destinationId?: string } | null {
  if (!json) return null;
  try {
    const p = JSON.parse(json) as { action?: { kind?: unknown; probeId?: unknown; destinationId?: unknown } } | null;
    const a = p?.action;
    if (!a || typeof a.kind !== "string") return null;
    return {
      kind: a.kind,
      ...(typeof a.probeId === "string" ? { probeId: a.probeId } : {}),
      ...(typeof a.destinationId === "string" ? { destinationId: a.destinationId } : {}),
    };
  } catch {
    return null;
  }
}

export function eventLabel(e: FictionTimelineEvent): string {
  switch (e.kind) {
    case "signal-emitted": return `${siteLabel(e.source.senderId)} 发出信号 ${signalKey(e.source.id)}`;
    case "signal-delivered": return `信号 ${signalKey(e.source.signalId)} 到达${siteLabel(e.source.receiverId)}`;
    case "agent-ruling": return `${siteLabel(e.source.civilizationId)} ${rulingText(e.source)}`;
    case "probe-launched": return `${probeLabel(e.source.probeId)}从${siteLabel(e.source.origin.id)}出发 → ${siteLabel(e.source.destination.id)}`;
    case "probe-arrived": return `${probeLabel(e.source.probeId)}抵达${siteLabel(e.source.destination.id)}`;
    default: return EVENT_KIND_NAMES[e.kind];
  }
}

export function rulingText(d: FictionAgentDecisionEntry): string {
  const p = proposalSummary(d.proposalJson);
  const what = p ? PROPOSAL_NAMES[p.kind] ?? p.kind : d.proposalJson === null ? "无提议" : "无法解析的提议";
  return d.outcome === "accepted" ? `${what} · 通过` : `${what} · 拒绝（${d.rejection ? REJECTION_NAMES[d.rejection] : "?"}）`;
}

/** "fiction:signal/a" → "A"; replies keep their last path segment. */
const REPLY_PREFIX = "fiction:signal/reply/";
/**
 * Short label for a signal id. Base signals `fiction:signal/a` → "A". Replies are
 * `fiction:signal/reply/<enc sender>/<tick>/<enc parent>` (each component URI-encoded once more per
 * nesting level) → "<sender>#<tick>←<root base signal>", e.g. "接收站#6←A".
 */
export function signalKey(id: string): string {
  if (!id.startsWith(REPLY_PREFIX)) return (id.split("/").at(-1) ?? id).toUpperCase();
  const [sender = "", tick = "", parent = ""] = id.slice(REPLY_PREFIX.length).split("/");
  let root = decodeURIComponent(parent);
  while (root.startsWith(REPLY_PREFIX)) root = decodeURIComponent(root.slice(REPLY_PREFIX.length).split("/")[2] ?? "");
  return `${siteLabel(decodeURIComponent(sender))}#${tick}←${(root.split("/").at(-1) ?? root).toUpperCase()}`;
}

// ---------- formatting ----------

export const SECONDS_PER_JULIAN_YEAR = 365.25 * 86400;
export const fmtYear = (t: number) => `第 ${t.toFixed(3)} 年`;
export const fmtSpan = (s: number) => `${(s / SECONDS_PER_JULIAN_YEAR).toFixed(4)} 年`;
export const fmtBeta = (b: number) => b.toFixed(6);
const SUPERSCRIPT: Record<string, string> = { "-": "⁻", 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹" };
/** `digits` significant digits; plain decimals for 1e-2 ≤ |x| < 1e5, otherwise m×10ⁿ. */
export function fmtSci(x: number, unit: string, digits = 4): string {
  if (x === 0) return `0 ${unit}`;
  const [m, e] = x.toExponential(digits - 1).split("e").map(Number) as [number, number];
  if (e >= -2 && e < 5) return `${x.toFixed(Math.max(0, digits - 1 - e))} ${unit}`;
  return `${m.toFixed(digits - 1)}×10${String(e).replace(/./g, (ch) => SUPERSCRIPT[ch] ?? ch)} ${unit}`;
}
export const fmtResource = (x: number) => x.toFixed(2);

// ---------- plan-view projection ----------

export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
export type Plan = { readonly scale: number; readonly x: (u: number) => number; readonly y: (v: number) => number; readonly bounds: Bounds };

/** Fit bounds into width × height (viewBox units) with one scale, centred, y up. */
export function planProjector(b: Bounds, width: number, height: number, pad: number): Plan {
  const bw = Math.max(b.maxX - b.minX, 1e-9), bh = Math.max(b.maxY - b.minY, 1e-9);
  const scale = Math.min((width - 2 * pad) / bw, (height - 2 * pad) / bh);
  const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
  return { scale, bounds: b, x: (u) => width / 2 + (u - cx) * scale, y: (v) => height / 2 - (v - cy) * scale };
}

/** Interstellar map extent, light-years: the three X2 sites with a margin for labels and probe markers. */
export const INTERSTELLAR_BOUNDS: Bounds = { minX: -1.2, minY: -1.4, maxX: 12.6, maxY: 4.4 };

export function grow(b: Bounds, margin: number): Bounds {
  return { minX: b.minX - margin, minY: b.minY - margin, maxX: b.maxX + margin, maxY: b.maxY + margin };
}

// ---------- sampled tracks ----------

export const TRAIL_SAMPLES_PER_YEAR = 64;

export type Trails = {
  readonly times: Float64Array;
  /** per body id: x, y in AU (barycentric frame of FICTION_HOURGLASS) at each time */
  readonly xy: ReadonlyMap<string, Float64Array>;
  /** planet minus its host star (the first star), x, y in AU */
  readonly planetRel: Float64Array;
  readonly systemBounds: Bounds;
  readonly planetRelMaxAu: number;
  readonly hostId: string;
  readonly planetId: string;
};

/** Sample every body on the grid t_k = start + k / perYear (k = 0 … N) through frameAt. */
export function sampleTrails(timeline: FictionTimeline, perYear = TRAIL_SAMPLES_PER_YEAR): Trails {
  const { startJulianYears: t0, endJulianYears: t1 } = timeline.window;
  const n = Math.floor((t1 - t0) * perYear) + 1;
  const times = new Float64Array(n);
  const ids = timeline.bodies.map((b) => b.id);
  const hostId = timeline.bodies.find((b) => b.kind === "star")!.id;
  const planetId = timeline.bodies.find((b) => b.kind === "planet")!.id;
  const xy = new Map(ids.map((id) => [id, new Float64Array(2 * n)]));
  const planetRel = new Float64Array(2 * n);
  const b: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  let relMax = 0;
  for (let k = 0; k < n; k++) {
    const t = Math.min(t1, t0 + k / perYear);
    times[k] = t;
    const states = timeline.frameAt(t).orbit.states;
    for (const s of states) {
      const arr = xy.get(s.id)!;
      arr[2 * k] = s.posAu[0];
      arr[2 * k + 1] = s.posAu[1];
      b.minX = Math.min(b.minX, s.posAu[0]); b.maxX = Math.max(b.maxX, s.posAu[0]);
      b.minY = Math.min(b.minY, s.posAu[1]); b.maxY = Math.max(b.maxY, s.posAu[1]);
    }
    const h = states.find((s) => s.id === hostId)!.posAu, p = states.find((s) => s.id === planetId)!.posAu;
    planetRel[2 * k] = p[0] - h[0];
    planetRel[2 * k + 1] = p[1] - h[1];
    relMax = Math.max(relMax, Math.hypot(planetRel[2 * k]!, planetRel[2 * k + 1]!));
  }
  return { times, xy, planetRel, systemBounds: b, planetRelMaxAu: relMax, hostId, planetId };
}

/** Index of the last grid sample at or before t. */
export function sampleIndexAt(trails: Pick<Trails, "times">, t: number): number {
  const { times } = trails;
  let lo = 0, hi = times.length - 1;
  if (t <= times[0]!) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid]! <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** SVG path through samples [from, to] of an interleaved x, y array, ending at `end` when given. */
export function polyline(xy: Float64Array, from: number, to: number, plan: Pick<Plan, "x" | "y">, end?: readonly [number, number]): string {
  const parts: string[] = [];
  for (let k = Math.max(0, from); k <= to; k++) parts.push(`${parts.length ? "L" : "M"}${plan.x(xy[2 * k]!).toFixed(2)} ${plan.y(xy[2 * k + 1]!).toFixed(2)}`);
  if (end) parts.push(`${parts.length ? "L" : "M"}${plan.x(end[0]).toFixed(2)} ${plan.y(end[1]).toFixed(2)}`);
  return parts.join("");
}

/** Distance from the flight's origin, light-years. */
export function probeDistanceLy(flight: Pick<FictionProbeFlight, "origin">, positionLy: readonly number[]): number {
  const o = flight.origin.positionLy;
  return Math.hypot(positionLy[0]! - o[0], positionLy[1]! - o[1], positionLy[2]! - o[2]);
}

/**
 * Coordinate time (Julian years) at which the probe's proper time reaches `properS`, by bisection
 * on sample(t).properTimeS, which grows monotonically over [launch, arrival]. 60 halvings of a
 * ≤ 32-year bracket leave < 1e-16 yr, below the float64 spacing near 30 yr.
 */
export function coordinateYearAtProperTime(
  flight: Pick<FictionProbeFlight, "launchAtJulianYears" | "arrivalAtJulianYears">,
  properS: number, sample: (t: number) => { properTimeS: number } | null,
): number {
  let lo = flight.launchAtJulianYears, hi = flight.arrivalAtJulianYears;
  for (let i = 0; i < 60 && lo < hi; i++) {
    const mid = (lo + hi) / 2;
    if ((sample(mid)?.properTimeS ?? 0) < properS) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// ---------- event navigation ----------

export function nextEventTime(events: readonly FictionTimelineEvent[], t: number, dir: 1 | -1): number | null {
  if (dir > 0) {
    for (const e of events) if (e.elapsedJulianYears > t + 1e-12) return e.elapsedJulianYears;
    return null;
  }
  for (let i = events.length - 1; i >= 0; i--) if (events[i]!.elapsedJulianYears < t - 1e-12) return events[i]!.elapsedJulianYears;
  return null;
}

/** Rulings grouped by civilization in site order, for the decision lanes. */
export function rulingsBySite(events: readonly FictionTimelineEvent[], siteIds: readonly FictionCivilizationId[]) {
  const out = new Map<FictionCivilizationId, FictionAgentDecisionEntry[]>(siteIds.map((id) => [id, []]));
  for (const e of events) if (e.kind === "agent-ruling") out.get(e.source.civilizationId)?.push(e.source);
  return out;
}

// ---------- cross-engine replay ----------

/** Doubles apart: |bits(a) − bits(b)| for same-sign finite values, Infinity otherwise (0 if equal). */
export function ulpDistance(a: number, b: number): number {
  if (a === b) return 0;
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.sign(a) !== Math.sign(b)) return Infinity;
  const v = new DataView(new ArrayBuffer(16));
  v.setFloat64(0, Math.abs(a));
  v.setFloat64(8, Math.abs(b));
  const d = v.getBigUint64(0) - v.getBigUint64(8);
  return Number(d < BigInt(0) ? -d : d);
}

export type LeafDrift = { readonly path: string; readonly recorded: number; readonly recomputed: number; readonly ulp: number };

/**
 * Compare two JSON values leaf by leaf. Strings, booleans, nulls, keys (in order) and array lengths
 * must be identical; numbers may differ by at most maxUlp. Returns the differing numeric leaves, or
 * null when the structures differ or some number is further apart.
 */
export function compareWithinUlp(recorded: unknown, recomputed: unknown, maxUlp: number): LeafDrift[] | null {
  const out: LeafDrift[] = [];
  const walk = (a: unknown, b: unknown, path: string): boolean => {
    if (typeof a === "number" && typeof b === "number") {
      const ulp = ulpDistance(a, b);
      if (ulp > maxUlp) return false;
      if (ulp) out.push({ path, recorded: a, recomputed: b, ulp });
      return true;
    }
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
    return ka.every((k) => walk((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path + "." + k));
  };
  return walk(JSON.parse(JSON.stringify(recorded)), JSON.parse(JSON.stringify(recomputed)), "") ? out : null;
}
