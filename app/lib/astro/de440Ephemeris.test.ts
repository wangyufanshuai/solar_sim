import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { De440EphemerisService } from "./de440Ephemeris";
import { parseDe440Kernel } from "./de440Spk";

function service(): De440EphemerisService | undefined {
  const directory = process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:\\SolarSimData\\ephemeris";
  const path = `${directory}\\de440s.bsp`;
  return existsSync(path) ? new De440EphemerisService(parseDe440Kernel(readFileSync(path))) : undefined;
}

describe("DE440 EphemerisService", () => {
  it("returns synchronous evaluator states from an asynchronous window", async () => {
    const ephemeris = service();
    if (!ephemeris) return;
    const tdb = { scale: "TDB", secondsSinceJ2000: 0 } as const;
    const evaluator = await ephemeris.prepareWindow({
      start: { scale: "TDB", secondsSinceJ2000: -86400 },
      end: { scale: "TDB", secondsSinceJ2000: 86400 },
      bodyIds: ["sun", "earth-moon-barycenter", "earth", "moon"],
      frame: "ICRF",
      center: "SSB",
    });
    const state = evaluator.bodyState("earth", tdb, "ICRF", "SSB");
    expect(state.tdb).toEqual(tdb);
    expect(state.center).toBe("SSB");
    expect(state.posKm.every(Number.isFinite)).toBe(true);
    expect(() => evaluator.bodyState("earth", { scale: "TDB", secondsSinceJ2000: 86401 }, "ICRF", "SSB")).toThrow(RangeError);
    expect(() => evaluator.bodyState("mars", tdb, "ICRF", "SSB")).toThrow(RangeError);
    expect(evaluator.bodyState("moon", tdb, "ICRF", { bodyId: "earth" }).posKm.every(Number.isFinite)).toBe(true);
  });

  it("rotates ICRF states to ECLIPJ2000 and evaluates IAU rotating frames", async () => {
    const ephemeris = service();
    if (!ephemeris) return;
    const tdb = { scale: "TDB", secondsSinceJ2000: 0 } as const;
    const evaluator = await ephemeris.prepareWindow({
      start: tdb, end: tdb, bodyIds: ["earth", "moon"], frame: "ICRF", center: "SSB",
    });
    const equatorial = evaluator.bodyState("earth", tdb, "ICRF", "SSB");
    const ecliptic = evaluator.bodyState("earth", tdb, "ECLIPJ2000", "SSB");
    expect(Math.hypot(...equatorial.posKm)).toBeCloseTo(Math.hypot(...ecliptic.posKm), 6);
    expect(evaluator.bodyState("earth", tdb, "IAU_EARTH", "SSB").posKm.every(Number.isFinite)).toBe(true);
    expect(evaluator.bodyOrientation("earth", tdb)).toHaveLength(4);
    expect(evaluator.bodyOrientation("moon", tdb)).toHaveLength(4);
    expect(evaluator.window.orientationSource).toBe("PCK00011-text");
    expect(evaluator.window.orientationRevision).toBe("PCK00011");
  });
});
