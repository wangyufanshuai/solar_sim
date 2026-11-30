import { describe, expect, it } from "vitest";
import {
  boundOrbitElements,
  hyperbolicApproachPosition,
  incomingBPlane,
} from "./planetaryConics";

const mu = 42_828.375816;
const rp = 3_646.19;
const excessSpeed = 3.2;
const asymptote = [0, 1, 0] as const;
const north = [0, 0, 1] as const;

describe("planetary encounter geometry", () => {
  it("recovers the incoming B vector, periapsis and flight time from a hyperbola", () => {
    const approach = (elapsed: number) => hyperbolicApproachPosition(
      asymptote, excessSpeed, rp, mu, north, elapsed,
    );
    const beforePeriapsis = -24 * 3_600;
    const deltaS = 0.1;
    const before = approach(beforePeriapsis - deltaS);
    const after = approach(beforePeriapsis + deltaS);
    const velocity = [
      (after[0] - before[0]) / (2 * deltaS),
      (after[1] - before[1]) / (2 * deltaS),
      (after[2] - before[2]) / (2 * deltaS),
    ] as const;
    const encounter = incomingBPlane(approach(beforePeriapsis), velocity, mu, north);
    const impactParameter = rp * Math.sqrt(1 + 2 * mu / (rp * excessSpeed ** 2));

    expect(encounter.sHat[1]).toBeCloseTo(1, 10);
    expect(encounter.bDotTKm).toBeCloseTo(impactParameter, 4);
    expect(encounter.bDotRKm).toBeCloseTo(0, 9);
    expect(encounter.periapsisRadiusKm).toBeCloseTo(rp, 4);
    expect(encounter.secondsToPeriapsis).toBeCloseTo(-beforePeriapsis, 3);
    expect(encounter.excessSpeedKmPerSec).toBeCloseTo(excessSpeed, 8);
    expect(Math.hypot(...approach(0))).toBeCloseTo(rp, 8);
  });

  it("recovers an elliptic capture orbit from the periapsis state", () => {
    const ra = 13_396.19;
    const semimajorAxis = (rp + ra) / 2;
    const periapsisSpeed = Math.sqrt(mu * (2 / rp - 1 / semimajorAxis));
    const elements = boundOrbitElements([rp, 0, 0], [0, 0, periapsisSpeed], mu);

    expect(elements.periapsisRadiusKm).toBeCloseTo(rp, 10);
    expect(elements.apoapsisRadiusKm).toBeCloseTo(ra, 9);
    expect(elements.semimajorAxisKm).toBeCloseTo(semimajorAxis, 9);
    expect(elements.eccentricity).toBeCloseTo((ra - rp) / (ra + rp), 13);
    expect(elements.inclinationDeg).toBeCloseTo(90, 13);
    expect(elements.periodS).toBeCloseTo(2 * Math.PI * Math.sqrt(semimajorAxis ** 3 / mu), 8);
  });

  it("rejects an outbound state for inbound targeting and an unbound capture orbit", () => {
    expect(() => incomingBPlane([rp, 0, 0], [3, 6, 0], mu, north)).toThrow(/inbound/i);
    expect(() => boundOrbitElements([rp, 0, 0], [0, 6, 0], mu)).toThrow(/bound/i);
  });
});
