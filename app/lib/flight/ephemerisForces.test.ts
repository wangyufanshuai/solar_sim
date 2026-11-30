import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { De440EphemerisService } from "../astro/de440Ephemeris";
import { parseDe440Kernel } from "../astro/de440Spk";
import { thirdBodyForceFromEphemeris } from "./ephemerisForces";

describe("F3 ephemeris force adapter", () => {
  it("converts a DE440 Moon state from km to SI relative to Earth", async () => {
    const path = `${process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:\\SolarSimData\\ephemeris"}\\de440s.bsp`;
    if (!existsSync(path)) return;
    const service = new De440EphemerisService(parseDe440Kernel(readFileSync(path)));
    const evaluator = await service.prepareWindow({
      start: { scale: "TDB", secondsSinceJ2000: -86400 },
      end: { scale: "TDB", secondsSinceJ2000: 86400 },
      bodyIds: ["earth", "moon"],
      frame: "ICRF",
      center: "SSB",
    });
    const moon = thirdBodyForceFromEphemeris(evaluator, "moon", "earth", 4.9048695e12);
    const state = moon.stateAt(0);
    expect(Math.hypot(...state.positionM)).toBeGreaterThan(3.8e8);
    expect(Math.hypot(...state.positionM)).toBeLessThan(4.1e8);
    expect(Math.hypot(...state.velocityMPerSec)).toBeGreaterThan(900);
    expect(Math.hypot(...state.velocityMPerSec)).toBeLessThan(1200);
  });
});
