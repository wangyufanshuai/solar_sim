/**
 * Roadmap X2-v (step 2): display helpers for the civilization layer of /fiction/signals, without
 * React or three.js. They read Codex's X2-b replay (app/lib/fiction/sim/fictionCivilizationReplay.ts)
 * and decide nothing about the rules.
 *
 * Time rule (one simulation time t drives everything on the page):
 * - the state shown for t is the snapshot of the latest frame whose frame time ≤ t
 *   (snapshotIndexAt; frame k covers [t_k, t_{k+1}), the last frame only its own instant);
 * - the action shown with it is the action event of that frame's tick (frame 0 has none);
 * - receptions are observationsFor(replay, civ, t), i.e. by true light arrival time, even when that
 *   falls between two frames;
 * - wavefront radii are t − t_emit (signalsDisplay.wavefrontRadiusLy).
 */
import type {
  FictionAgentActionKind, FictionCivilizationEvent, FictionCivilizationReplay, FictionCivilizationSnapshot, FictionCivilizationState,
} from "../../lib/fiction/sim/fictionCivilizationReplay";
import type { FictionCivilizationId } from "../../lib/fiction/sim/fictionSignalReplay";

/** index of the latest snapshot with timeJulianYears ≤ t (0 for t before the first frame); binary search */
export function snapshotIndexAt(replay: Pick<FictionCivilizationReplay, "snapshots">, t: number): number {
  const s = replay.snapshots;
  let lo = 0, hi = s.length - 1;
  if (hi < 0) throw new RangeError("replay has no snapshots");
  if (t < s[0]!.timeJulianYears) return 0;
  while (lo < hi) {
    const mid = lo + Math.ceil((hi - lo) / 2);
    if (s[mid]!.timeJulianYears <= t) lo = mid; else hi = mid - 1;
  }
  return lo;
}

export function stateOf(snapshot: FictionCivilizationSnapshot, civId: FictionCivilizationId): FictionCivilizationState {
  const st = snapshot.states.find((x) => x.id === civId);
  if (!st) throw new RangeError(`no state for ${civId}`);
  return st;
}

/** action events keyed by `${tick}|${civilizationId}` */
export function actionIndex(replay: Pick<FictionCivilizationReplay, "events">): Map<string, FictionCivilizationEvent> {
  const m = new Map<string, FictionCivilizationEvent>();
  for (const e of replay.events) if (e.kind === "action") m.set(`${e.tick}|${e.civilizationId}`, e);
  return m;
}

export type CivView = {
  frameIndex: number; frameTick: number; frameTime: number;
  energy: number; water: number; mode: "active" | "silent";
  action: FictionAgentActionKind | null; actionRecipients: readonly FictionCivilizationId[];
  sentSignalIds: readonly string[];
};

/** state and action of one civilization at time t, by the snapshot rule above */
export function civViewAt(
  replay: Pick<FictionCivilizationReplay, "snapshots" | "events">, civId: FictionCivilizationId, t: number,
  actions: Map<string, FictionCivilizationEvent> = actionIndex(replay),
): CivView {
  const frameIndex = snapshotIndexAt(replay, t);
  const snap = replay.snapshots[frameIndex]!;
  const st = stateOf(snap, civId);
  const act = actions.get(`${snap.tick}|${civId}`) ?? null;
  return {
    frameIndex, frameTick: snap.tick, frameTime: snap.timeJulianYears,
    energy: st.energy, water: st.water, mode: st.mode,
    action: act?.action ?? null, actionRecipients: act?.recipientIds ?? [],
    sentSignalIds: st.sentSignalIds,
  };
}

/** frame-by-frame stateHashAfter comparison of a re-run against the fixture */
export function compareFrameHashes(fixture: Pick<FictionCivilizationReplay, "snapshots">, run: Pick<FictionCivilizationReplay, "snapshots">) {
  const n = Math.max(fixture.snapshots.length, run.snapshots.length);
  let matching = 0, firstMismatch: number | null = null;
  for (let i = 0; i < n; i++) {
    if (fixture.snapshots[i]?.stateHashAfter === run.snapshots[i]?.stateHashAfter) matching++;
    else if (firstMismatch === null) firstMismatch = i;
  }
  return {
    frames: n, matching, firstMismatch,
    allMatch: matching === n && fixture.snapshots.length === run.snapshots.length,
    finalHash: run.snapshots.at(-1)?.stateHashAfter ?? null,
  };
}

/** [start, end) time spans of frames in which the civilization is silent, merged */
export function silentSpans(replay: Pick<FictionCivilizationReplay, "snapshots" | "window">, civId: FictionCivilizationId): [number, number][] {
  const out: [number, number][] = [];
  const s = replay.snapshots;
  for (let i = 0; i < s.length; i++) {
    if (stateOf(s[i]!, civId).mode !== "silent") continue;
    const a = s[i]!.timeJulianYears, b = s[i + 1]?.timeJulianYears ?? replay.window.endJulianYears;
    const last = out.at(-1);
    if (last && last[1] === a) last[1] = b; else out.push([a, b]);
  }
  return out;
}

export const ACTION_NAMES: Record<FictionAgentActionKind, string> = { broadcast: "广播", research: "研究", "go-silent": "静默" };
export const MODE_NAMES = { active: "活跃", silent: "静默" } as const;

/** power-map colour of a site: broadcasting this frame, else by mode */
export const SITE_STATE_COLORS = { broadcast: "#facc15", active: "#e2e8f0", silent: "#64748b" } as const;
export function siteStateColor(v: Pick<CivView, "mode" | "action">): string {
  return v.action === "broadcast" ? SITE_STATE_COLORS.broadcast : SITE_STATE_COLORS[v.mode];
}
