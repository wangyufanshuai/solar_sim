import { describe, expect, it } from "vitest";
import { HOURGLASS_BODIES, HOURGLASS_G } from "./hourglassSystem";
import {
  HOURGLASS_PREDICTABILITY_THRESHOLDS_AU,
  hourglassPredictabilityThresholdKey,
  loadHourglassPredictability,
  validateHourglassPredictabilityFixture,
} from "./hourglassPredictability";
import type { HourglassPredictabilityFixture } from "./hourglassPredictability";

function phaseNorm(fixture: HourglassPredictabilityFixture, directionId: number): number {
  const direction = fixture.directions[directionId]!;
  const masses = HOURGLASS_BODIES.slice(0, 3).map(body => body.massSolar);
  const center = (values: readonly (readonly [number, number, number])[]) =>
    [0, 1, 2].map(axis => values.reduce((sum, value, index) => sum + masses[index]! * value[axis]!, 0) / masses.reduce((sum, mass) => sum + mass, 0));
  const positionCenter = center(direction.position);
  const velocityCenter = center(direction.velocity);
  const positionSquared = direction.position.reduce((sum, value) => sum + value.reduce((inner, component, axis) => inner + (component - positionCenter[axis]!) ** 2, 0), 0);
  const velocitySquared = direction.velocity.reduce((sum, value) => sum + value.reduce((inner, component, axis) => inner + (component - velocityCenter[axis]!) ** 2, 0), 0);
  const innerMass = masses[0]! + masses[1]!;
  const velocityWeight = Math.sqrt(10 ** 3 / (HOURGLASS_G * innerMass));
  return Math.sqrt(positionSquared + velocityWeight ** 2 * velocitySquared);
}

describe("X4-a Hourglass predictability fixture", () => {
  it("loads the 64-direction contract and keeps every direction normalized", async () => {
    const fixture = await loadHourglassPredictability();
    validateHourglassPredictabilityFixture(fixture);
    expect(fixture.directions).toHaveLength(64);
    for (let directionId = 0; directionId < fixture.directions.length; directionId++) {
      expect(phaseNorm(fixture, directionId)).toBeCloseTo(1, 12);
      const positionMagnitude = Math.hypot(...fixture.directions[directionId]!.position.flat());
      const velocityMagnitude = Math.hypot(...fixture.directions[directionId]!.velocity.flat());
      expect(positionMagnitude).toBeGreaterThan(0);
      expect(velocityMagnitude).toBeGreaterThan(0);
    }
  });

  it("reports ordered quantiles and tolerance stability for every threshold", async () => {
    const fixture = await loadHourglassPredictability();
    for (const threshold of HOURGLASS_PREDICTABILITY_THRESHOLDS_AU) {
      for (const initialError of fixture.initialErrorAu) {
        const runs = fixture.runs.filter(run => run.initialErrorAu === initialError);
        const coarse = runs.find(run => run.tolerance === "coarse")!;
        const fine = runs.find(run => run.tolerance === "fine")!;
        const key = hourglassPredictabilityThresholdKey(threshold);
        const coarseMedian = coarse.summary.medianYearsByThreshold[key];
        const fineMedian = fine.summary.medianYearsByThreshold[key];
        if (coarseMedian !== null && fineMedian !== null) {
          expect(Math.abs(fineMedian / coarseMedian - 1)).toBeLessThan(0.2);
        }
        for (const run of [coarse, fine]) {
          const runKey = hourglassPredictabilityThresholdKey(threshold);
          const p10 = run.summary.p10YearsByThreshold[runKey];
          const median = run.summary.medianYearsByThreshold[runKey];
          const p90 = run.summary.p90YearsByThreshold[runKey];
          if (p10 !== null && median !== null && p90 !== null) {
            expect(p10).toBeLessThanOrEqual(median);
            expect(median).toBeLessThanOrEqual(p90);
          }
        }
      }
    }
    expect(fixture.compatibility.maxRelativeDifference).toBeLessThan(1e-4);
  });
});
