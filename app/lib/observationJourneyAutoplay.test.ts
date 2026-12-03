import { describe, expect, it } from "vitest";
import { journeyAutoAdvanceArmed, journeyDwellSecondsLeft, OBSERVATION_JOURNEY_DWELL_S } from "./observationJourneyAutoplay";

const base = { autoplay: true, blocked: false, status: "ready", index: 1, lastIndex: 4 };

describe("Orion journey auto-advance", () => {
  it("arms only at a ready stop before the last one, with autoplay on and the camera free", () => {
    expect(journeyAutoAdvanceArmed(base)).toBe(true);
    expect(journeyAutoAdvanceArmed({ ...base, autoplay: false })).toBe(false);
    expect(journeyAutoAdvanceArmed({ ...base, blocked: true })).toBe(false);
    expect(journeyAutoAdvanceArmed({ ...base, index: 4 })).toBe(false);
    for (const status of ["travelling", "paused", "returning", "returned"]) {
      expect(journeyAutoAdvanceArmed({ ...base, status })).toBe(false);
    }
  });

  it("counts whole seconds down to zero", () => {
    expect(journeyDwellSecondsLeft(0)).toBe(OBSERVATION_JOURNEY_DWELL_S);
    expect(journeyDwellSecondsLeft(1)).toBe(OBSERVATION_JOURNEY_DWELL_S);
    expect(journeyDwellSecondsLeft(1000)).toBe(OBSERVATION_JOURNEY_DWELL_S - 1);
    expect(journeyDwellSecondsLeft(OBSERVATION_JOURNEY_DWELL_S * 1000 - 1)).toBe(1);
    expect(journeyDwellSecondsLeft(OBSERVATION_JOURNEY_DWELL_S * 1000)).toBe(0);
    expect(journeyDwellSecondsLeft(1e9)).toBe(0);
  });
});
