import { describe, expect, it } from "vitest";
import { SOLAR_SYSTEM_BODIES } from "../../data/planetsJ2000";
import { DAY_SECONDS } from "../physicalConstants";
import { parseInitialEpoch } from "./initialEpoch";
import { buildInitialEpochState, initialEpochWindow, INITIAL_EPOCH_TARGETS } from "./initialEpochState";
import type { EphemerisEvaluator, TdbTime } from "./contract";

describe("development initial epoch", () => {
  it("parses a bare UTC date at midnight", () => {
    const epoch = parseInitialEpoch("2024-12-15")!;
    expect(epoch.tdb).toEqual(parseInitialEpoch("2024-12-15T00:00:00Z")?.tdb);
    expect(epoch.utc).toEqual({
      year: 2024, month: 12, day: 15, hour: 0, minute: 0, second: 0,
    });
  });

  it("returns zero TDB seconds for the explicit J2000 alias", () => {
    expect(parseInitialEpoch("J2000")?.tdb).toEqual({ scale: "TDB", secondsSinceJ2000: 0 });
  });

  it("preserves a fractional UTC timestamp across the conversion", () => {
    const start = parseInitialEpoch("2025-03-14T06:58:41Z")!;
    const later = parseInitialEpoch("2025-03-14T06:58:41.125Z")!;
    expect(later.utc.second).toBe(41.125);
    expect(later.tdb.secondsSinceJ2000 - start.tdb.secondsSinceJ2000).toBeCloseTo(0.125, 6);
  });

  it.each([null, "", "2024-02-30", "2024-12-15T00:00:00+08:00", "not-a-date"])(
    "rejects %s", (input) => expect(parseInitialEpoch(input)).toBeNull(),
  );

  it("rejects an epoch outside kernel coverage before fetching", () => {
    expect(() => initialEpochWindow({ scale: "TDB", secondsSinceJ2000: 5e9 })).toThrow(RangeError);
  });

  it("matches the DE440 physical centres and keeps each system centred on its barycentre", () => {
    const tdb: TdbTime = { scale: "TDB", secondsSinceJ2000: 123 };
    const request = initialEpochWindow(tdb);
    expect(request.bodyIds).toEqual(Object.values(INITIAL_EPOCH_TARGETS));
    const evaluator = {
      window: { ...request, source: "DE440", revision: "test" },
      bodyState: (id: string) => ({
        tdb,
        frame: request.frame,
        center: request.center,
        posKm: id === "earth" || id === "jupiter-barycenter" ? [149_597_870.7, 2, 3] as const : [0, 0, 0] as const,
        velKmPerSec: id === "earth" ? [0.1, 0.2, 0.3] as const : [0, 0, 0] as const,
      }),
      bodyStates: () => [],
      bodyOrientation: () => [0, 0, 0, 1] as const,
    } satisfies EphemerisEvaluator;

    const state = buildInitialEpochState(evaluator, tdb);
    const bodyIndex = (id: string) => SOLAR_SYSTEM_BODIES.findIndex((body) => body.id === id);
    expect(state.simDays).toBe(123 / DAY_SECONDS);
    expect(state.posAu).toHaveLength(SOLAR_SYSTEM_BODIES.length * 3);
    expect(state.velAuPerDay).toHaveLength(SOLAR_SYSTEM_BODIES.length * 3);
    const earth = bodyIndex("earth") * 3;
    [149_597_870.7, 2, 3].forEach((km, axis) => {
      expect(state.posAu[earth + axis]).toBeCloseTo(km / 149_597_870.7, 15);
    });
    expect(state.velAuPerDay[earth]).toBeCloseTo(0.1 * DAY_SECONDS / 149_597_870.7, 15);
    const jupiter = bodyIndex("jupiter");
    const io = bodyIndex("io");
    const initialIoX = SOLAR_SYSTEM_BODIES[io]!.positionAu[0] - SOLAR_SYSTEM_BODIES[jupiter]!.positionAu[0];
    expect(state.posAu[3 * io]! - state.posAu[3 * jupiter]!).toBeCloseTo(initialIoX, 14);
    const jovian = SOLAR_SYSTEM_BODIES.map((body, index) => ({ body, index }))
      .filter(({ body, index }) => index === jupiter || body.osculatingCentralBodyIndex === jupiter);
    const totalMass = jovian.reduce((sum, { body }) => sum + body.massKg, 0);
    const centerX = jovian.reduce((sum, { body, index }) => sum + body.massKg * state.posAu[3 * index]!, 0) / totalMass;
    expect(centerX).toBeCloseTo(1, 14);
    const ceres = bodyIndex("ceres");
    expect(state.posAu.slice(3 * ceres, 3 * ceres + 3)).toEqual(SOLAR_SYSTEM_BODIES[ceres]!.positionAu);
  });
});
