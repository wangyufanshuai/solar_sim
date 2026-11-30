import { describe, expect, it } from "vitest";
import type { EphemerisEvaluator, StateVector, TdbTime } from "../astro/contract";
import { refineLambertTransfer } from "./lambertRefinement";

const tdb = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });
function state(id: string, time: TdbTime): StateVector {
  const radius = id === "earth" ? 149_597_870.7 : 227_939_200;
  const rate = Math.sqrt(132712440018/(radius**3));
  const angle = rate*time.secondsSinceJ2000+(id === "earth" ? 0 : 0.8);
  return { tdb: time, frame: "ICRF", center: { bodyId: "sun" }, posKm: [radius*Math.cos(angle),radius*Math.sin(angle),0], velKmPerSec: [-radius*rate*Math.sin(angle),radius*rate*Math.cos(angle),0] };
}
const evaluator: Pick<EphemerisEvaluator,"bodyState"> = { bodyState: (id,time) => state(id,time) };

describe("F5 Lambert full-ephemeris refinement adapter", () => {
  it("uses central-body relative states and publishes the arrival residual and both departure C3 values", () => {
    const result = refineLambertTransfer({ evaluator, departureBodyId:"earth", arrivalBodyId:"mars", centralBodyId:"sun", departureTdb:tdb(0), tofS:86400*220,
      centralMuKm3PerSec2:132712440018, perturbingBodies:[], sampleStepS:86400, ephemerisRevision:"synthetic-solar-v1" });
    expect(result.trajectory.origin).toEqual({ bodyId:"sun" });
    expect(result.trajectory.provenance).toEqual({ source: "integrated" });
    expect(result.refinedDepartureC3Km2PerSec2).toBeCloseTo(result.departureVInfKmPerSec ** 2, 12);
    expect(result.lambertDepartureC3Km2PerSec2).toBeCloseTo(result.refinedDepartureC3Km2PerSec2, 8);
    expect(result.arrivalPositionErrorKm).toBeLessThan(0.01);
    expect(result.departureCorrectionKmPerSec).toBeLessThan(1e-5);
    expect(result.arrivalVInfKmPerSec).toBeGreaterThan(1);
  });
});
