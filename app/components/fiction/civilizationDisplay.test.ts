import { describe, expect, it } from "vitest";
import type { FictionCivilizationReplay } from "../../lib/fiction/sim/fictionCivilizationReplay";
import { observationsFor, rerunFictionCivilizationReplay } from "../../lib/fiction/sim/fictionCivilizationReplay";
import demo from "../../lib/fiction/fixtures/fiction-civilization-demo.json";
import { civViewAt, compareFrameHashes, silentSpans, snapshotIndexAt, siteStateColor, SITE_STATE_COLORS } from "./civilizationDisplay";
import { signalLetter } from "./signalsDisplay";

const replay = demo as unknown as FictionCivilizationReplay;
const RECEIVER = "fiction:civ/receiver" as const;

describe("X2-v civilization display helpers", () => {
  it("picks the latest frame with frame time ≤ t", () => {
    const s = replay.snapshots;
    expect(snapshotIndexAt(replay, 0)).toBe(0);
    expect(snapshotIndexAt(replay, 0.0999)).toBe(0);
    expect(snapshotIndexAt(replay, 11.3)).toBe(113);
    expect(snapshotIndexAt(replay, 11.3 - 1e-9)).toBe(112);
    expect(snapshotIndexAt(replay, 12)).toBe(120);
    // brute force over many t: same as a linear scan
    for (let k = 0; k <= 1200; k++) {
      const t = (k / 1200) * 12;
      let want = 0;
      for (let i = 0; i < s.length; i++) if (s[i]!.timeJulianYears <= t) want = i;
      expect(snapshotIndexAt(replay, t)).toBe(want);
    }
  });

  it("shows the frame's state and action; the broadcast at 11.3 belongs to frame 113", () => {
    const v = civViewAt(replay, RECEIVER, 11.35);
    expect(v.frameTick).toBe(113);
    expect(v.action).toBe("broadcast");
    expect(v.actionRecipients).toEqual(["fiction:civ/source-a", "fiction:civ/source-b"]);
    expect(siteStateColor(v)).toBe(SITE_STATE_COLORS.broadcast);
    expect(civViewAt(replay, RECEIVER, 0).action).toBeNull();
    const st = replay.snapshots[57]!.states.find((x) => x.id === "fiction:civ/source-a")!;
    const w = civViewAt(replay, "fiction:civ/source-a", 5.75);
    expect([w.energy, w.water, w.mode]).toEqual([st.energy, st.water, st.mode]);
  });

  it("receptions come from observationsFor by true arrival, independent of frames", () => {
    expect(observationsFor(replay, RECEIVER, 11.3).map((e) => e.signalId)).toEqual(["fiction:signal/a", "fiction:signal/b"]);
    expect(observationsFor(replay, "fiction:civ/source-a", 11.3).map((e) => e.signalId)).not.toContain("fiction:signal/b");
    expect(observationsFor(replay, "fiction:civ/source-b", 11.3).map((e) => e.signalId)).not.toContain("fiction:signal/a");
  });

  it("re-runs match the fixture frame by frame; seed + 1 does not", () => {
    const same = compareFrameHashes(replay, rerunFictionCivilizationReplay(replay));
    expect(same).toMatchObject({ frames: 121, matching: 121, allMatch: true, firstMismatch: null, finalHash: "202e1d0d" });
    const other = compareFrameHashes(replay, rerunFictionCivilizationReplay(replay, replay.seed + 1));
    expect(other.allMatch).toBe(false);
  });

  it("merges silent frames into spans and names reply signals", () => {
    for (const a of replay.agents) {
      const spans = silentSpans(replay, a.id);
      // the last frame is an instant (no duration), so it adds no width
      const silentFrames = replay.snapshots.slice(0, -1).filter((s) => s.states.find((x) => x.id === a.id)!.mode === "silent").length;
      expect(spans.reduce((n, [x, y]) => n + Math.round((y - x) / replay.stepJulianYears), 0)).toBe(silentFrames);
    }
    const replies = replay.signalReplay.emissions.slice(3).map((e) => signalLetter(e.id));
    expect(replies).toEqual(["↩A", "↩B"]);
  });
});
