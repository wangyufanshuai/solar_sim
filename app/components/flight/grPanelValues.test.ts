import { describe, expect, it } from "vitest";
import { gpsClockRate, gpsGeoidClockRate } from "../../lib/flight/relativisticFlight";
import { mercuryPrecessionValidation } from "../../lib/relativityValidation";
import { SolarSystemPhysics } from "../../lib/solarSystemPhysics";
import { gpsBreakEvenRadiusM, gpsBudget, mercuryPanelValues } from "./grPanelValues";

describe("S8 ③ panel values equal the existing atlas / F6 values", () => {
  it("Mercury: the atlas 1PN advance, unchanged", () => {
    const m = mercuryPanelValues();
    const atlas = mercuryPrecessionValidation(new SolarSystemPhysics());
    expect(m.arcsecPerCentury).toBe(atlas.onePnArcsecPerCentury);
    // and the 12-body state of relativityValidation.test.ts gives the same heliocentric Mercury
    const twelve = mercuryPrecessionValidation(new SolarSystemPhysics({ activeN: 12, forceFixedRk4: true }));
    expect(Math.abs(m.arcsecPerCentury / twelve.onePnArcsecPerCentury! - 1)).toBeLessThan(1e-9);
    expect(m.errorPercent).toBe(atlas.errorPercent);
    expect(Math.abs(m.arcsecPerCentury - 42.98)).toBeLessThan(2);
    expect(m.arcsecPerOrbit * m.orbitsPerCentury).toBeCloseTo(m.arcsecPerCentury, 10);
    expect(m.orbitsPerCentury).toBeGreaterThan(414);
    expect(m.orbitsPerCentury).toBeLessThan(416);
    expect(m.e).toBeCloseTo(0.2056, 3);
    // longitude of perihelion of Mercury at J2000: 77.46°
    expect(m.perihelionLongitudeDeg).toBeCloseTo(77.46, 1);
  });

  it("GPS: +38.575 µs/day (F6, Ashby), split regrouped exactly", () => {
    const g = gpsBudget(26_561_750);
    expect(g.netUsPerDay).toBe(gpsGeoidClockRate(26_561_750).driftUsPerDay);
    expect(g.netUsPerDay).toBeCloseTo(38.575, 2);
    expect(g.gravityUsPerDay + g.motionUsPerDay).toBeCloseTo(g.netUsPerDay, 10);
    expect(g.gravityUsPerDay).toBeCloseTo(45.79, 1);
    expect(g.motionUsPerDay).toBeCloseTo(-7.21, 1);
    expect(g.rangeKmPerDay).toBeCloseTo(11.56, 1);
    // the F6 non-rotating-reference variant is unchanged too
    expect(gpsClockRate(3.986004418e14, 26_560_000, 6_378_137).driftUsPerDay).toBeCloseTo(38.4373, 3);
  });

  it("GPS: the orbiting clock matches the geoid at r = (3/2)GM/W₀ ≈ 9545 km", () => {
    const r = gpsBreakEvenRadiusM();
    expect(r / 1000).toBeCloseTo(9545, -1);
    expect(Math.abs(gpsBudget(r).netUsPerDay)).toBeLessThan(1e-9);
    expect(gpsBudget(6_778_000).netUsPerDay).toBeLessThan(0); // ISS clocks run slow
  });
});
