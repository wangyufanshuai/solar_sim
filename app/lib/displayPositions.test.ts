import { describe, expect, it } from "vitest";
import { displayPosAu, displayTdbSeconds, galileanDisplayWeight, GALILEAN_DISPLAY_EDGE_SECONDS, jovianDisplayKm, registerDisplayClock } from "./displayPositions";
import { GALILEAN_SHADOW_WINDOW_TDB_S } from "./galileanShadowSource";
import type { SolarSystemPhysicsRef } from "./solarSystemRef";

describe("displayPositions (美 7-c)", () => {
  it("blend weight: 0 outside, smoothstep over one day at each end, 1 inside", () => {
    const { start, end } = GALILEAN_SHADOW_WINDOW_TDB_S;
    expect(galileanDisplayWeight(start - 1)).toBe(0);
    expect(galileanDisplayWeight(start)).toBe(0);
    expect(galileanDisplayWeight(start + GALILEAN_DISPLAY_EDGE_SECONDS / 2)).toBeCloseTo(0.5, 12);
    expect(galileanDisplayWeight(start + GALILEAN_DISPLAY_EDGE_SECONDS)).toBe(1);
    expect(galileanDisplayWeight((start + end) / 2)).toBe(1);
    expect(galileanDisplayWeight(end - GALILEAN_DISPLAY_EDGE_SECONDS / 4)).toBeCloseTo(0.15625, 12);
    expect(galileanDisplayWeight(end)).toBe(0);
  });

  it("without the ephemeris the display positions are posAu itself", () => {
    const posAu = new Float64Array(3 * 40).map((_, i) => i * 0.01);
    const p = { integratesOnMainThread: true, n: 40, posAu } as unknown as SolarSystemPhysicsRef;
    expect(displayTdbSeconds(p)).toBeNaN();
    registerDisplayClock(p, { current: 3.5 });
    expect(displayTdbSeconds(p)).toBe(3.5 * 86400);
    expect(displayPosAu(p)).toBe(posAu);
    expect(jovianDisplayKm(p)).toBeNull();
  });
});
