import { describe, expect, it } from "vitest";
import type { TdbTime } from "../astro/contract";
import { findContinuousCoasts } from "./artemisEngineering";
import type { ImportedState } from "./importedEphemeris";
import { importOem } from "./oemImport";
import { exportOem } from "./oemExport";

const epoch = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });

function sample(seconds: number, speed = 0.01): ImportedState {
  return { tdb: epoch(seconds), posKm: [1000 + 0.01 * seconds, 0, 0], velKmPerSec: [speed, 0, 0] };
}

describe("mission engineering interchange", () => {
  it("splits a coast at both a reported maneuver and an unreported velocity jump", () => {
    const states = Array.from({ length: 8 }, (_, i) => sample(120 * i, i === 5 ? 0.011 : 0.01));
    const coasts = findContinuousCoasts(states, () => [0, 0, 0], [[181, 182]], 120);
    expect(coasts.spans.map(({ firstIndex, lastIndex }) => [firstIndex, lastIndex])).toEqual([[0, 1], [2, 4], [6, 7]]);
    expect(coasts.rejected).toEqual({ cadence: 0, maneuver: 1, displacement: 2 });
    expect(coasts.spans[1]?.maxVelocityDefectMPerSec).toBeCloseTo(0, 10);
  });

  it("preserves separate OEM segments and sub-millisecond TDB epochs on import", () => {
    const start = 722_306_723.1828328;
    const segment = (states: readonly ImportedState[]) => ({
      frame: "ICRF" as const,
      center: { bodyId: "earth" },
      timeSystem: "TDB" as const,
      states,
      usableStart: states[0]!.tdb,
      usableEnd: states.at(-1)!.tdb,
    });
    const segments = [segment([sample(start), sample(start + 1)]),
      segment([sample(start + 12.3456789), sample(start + 13.3456789)])];
    const message = exportOem({ objectName: "Engineering case", objectId: "TEST", creationDateUtc: "2026-11-28T00:00:00Z", segments });
    const decoded = importOem(message, "unit-test");
    expect(decoded.segments.map(({ states }) => states)).toEqual(segments.map(({ states }) => states));
    expect(decoded.segments.every(({ center, frame, timeSystem }) =>
      center !== "SSB" && center.bodyId === "earth" && frame === "ICRF" && timeSystem === "TDB")).toBe(true);
  });
});
