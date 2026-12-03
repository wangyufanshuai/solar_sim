/**
 * Roadmap A4 leftover ("停留时长自动播放"): when the visitor turns auto-advance on, the Orion journey moves
 * to the next stop after it has dwelt at a stop for DWELL_S seconds.
 *
 * The countdown starts only when the stop is "ready" (camera locked on the target), so the dwell is time
 * spent looking, not travel time. Any other status stops it: "travelling", "returning", and "paused" (the
 * controller pauses when the visitor takes the camera or focuses another object). After "继续旅程" the
 * controller travels back to the stop, and the countdown restarts from the full dwell once it is ready
 * again. Nothing advances past the last stop.
 */
export const OBSERVATION_JOURNEY_DWELL_S = 12;

export interface AutoplayInput {
  readonly autoplay: boolean;
  readonly blocked: boolean;
  readonly status: string;
  readonly index: number;
  readonly lastIndex: number;
}

export function journeyAutoAdvanceArmed({ autoplay, blocked, status, index, lastIndex }: AutoplayInput): boolean {
  return autoplay && !blocked && status === "ready" && index < lastIndex;
}

/** Whole seconds left (rounded up) after elapsedMs of dwell, or 0 once it is time to move on. */
export function journeyDwellSecondsLeft(elapsedMs: number, dwellS = OBSERVATION_JOURNEY_DWELL_S): number {
  return Math.max(0, Math.ceil(dwellS - elapsedMs / 1000));
}
