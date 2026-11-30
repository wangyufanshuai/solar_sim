import { describe, expect, it } from "vitest";
import type { EphemerisEvaluator, StateVector, TdbTime } from "../astro/contract";
import { computeLambertWindowGrid } from "./launchWindows";

const AU = 149597870.7;
const mu = 132712440018;
const tdb = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });
function circularState(bodyId: string, tdbTime: TdbTime): StateVector {
  const radius = bodyId === "earth" ? AU : AU*1.523679;
  const rate = Math.sqrt(mu/(radius*radius*radius));
  const angle = rate*tdbTime.secondsSinceJ2000 + (bodyId === "earth" ? 0 : 0.8);
  return { tdb: tdbTime, frame: "ICRF", center: "SSB", posKm: [radius*Math.cos(angle),radius*Math.sin(angle),0], velKmPerSec: [-radius*rate*Math.sin(angle),radius*rate*Math.cos(angle),0] };
}
const evaluator: Pick<EphemerisEvaluator,"bodyState"> = { bodyState: (id, time, frame, center) => {
  if (frame !== "ICRF" || center !== "SSB") throw new RangeError("synthetic evaluator expects ICRF/SSB");
  if (id !== "earth" && id !== "mars-barycenter") throw new RangeError("unknown synthetic body");
  return circularState(id === "mars-barycenter" ? "mars" : id, time);
} };

describe("F5 Lambert launch window grid", () => {
  it("computes finite C3 cells with explicit state and ephemeris provenance", () => {
    const grid = computeLambertWindowGrid({ evaluator, departureBodyId:"earth", arrivalBodyId:"mars-barycenter", referenceCenter:"SSB",
      centralMuKm3PerSec2:mu, departureDatesUtc:[new Date("2026-01-01T00:00:00Z"),new Date("2026-02-01T00:00:00Z")], timeOfFlightDays:[180,240], ephemerisSource:"fixture", ephemerisRevision:"synthetic-circular-v1" });
    expect(grid.cells).toHaveLength(4);
    expect(grid.cells.every(cell => cell.status === "ok")).toBe(true);
    expect(grid.cells.every(cell => Number.isFinite(cell.c3Km2PerSec2!) && cell.c3Km2PerSec2! > 0)).toBe(true);
    expect(grid.ephemerisRevision).toBe("synthetic-circular-v1");
  });
  it("keeps invalid axis values as reviewable cells instead of dropping them", () => {
    const grid = computeLambertWindowGrid({ evaluator, departureBodyId:"earth", arrivalBodyId:"mars-barycenter", referenceCenter:"SSB",
      centralMuKm3PerSec2:mu, departureDatesUtc:[new Date("2026-01-01T00:00:00Z")], timeOfFlightDays:[0,-1,180], ephemerisSource:"fixture", ephemerisRevision:"test" });
    expect(grid.cells.map(cell => cell.status)).toEqual(["invalid-input","invalid-input","ok"]);
    expect(grid.cells[0]!.reason).toContain("positive");
  });
});
