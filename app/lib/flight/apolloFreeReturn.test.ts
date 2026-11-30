import { describe, expect, it } from "vitest";
import { designApolloFreeReturn, simulateApolloFreeReturn } from "./apolloFreeReturn";

describe("F7-d Apollo-style free-return transfer", () => {
  it("publishes a lunar flyby and Earth-return design with no midcourse burn", () => {
    const design = designApolloFreeReturn();
    expect(design.burns).toHaveLength(1);
    expect(design.burns[0]!.kind).toBe("trans-lunar-injection");
    expect(design.target.lunarPeriluneAltitudeKm).toBeGreaterThan(150);
    expect(design.target.lunarPeriluneAltitudeKm).toBeLessThan(500);
    expect(design.returnEarthPerigeeAltitudeKm).toBeCloseTo(45, 4);
    expect(design.burns[0]!.magnitudeKmPerSec).toBeGreaterThan(3);
  });

  it("keeps the CR3BP Jacobi constant stable and crosses the 121.92 km interface twice", () => {
    const replay = simulateApolloFreeReturn();
    expect(replay.samples.length).toBeGreaterThan(500);
    expect(replay.maxJacobiDrift).toBeLessThan(1e-10);
    expect(replay.moonPeriluneAltitudeKm).toBeCloseTo(250, 4);
    expect(replay.earthReturnAltitudeKm).toBeCloseTo(45, 4);
    expect(replay.moonPeriluneAltitudeKm).toBe(Math.min(...replay.samples.map(sample => sample.moonAltitudeKm)));
    expect(replay.earthReturnAltitudeKm).toBe(Math.min(...replay.samples.map(sample => sample.earthAltitudeKm)));
    const inbound = replay.events.find(event => event.kind === "earth-interface-in")!;
    expect(replay.samples[inbound.sampleIndex]!.earthAltitudeKm).toBeCloseTo(121.92, 4);
    expect(replay.samples.at(-1)!.earthAltitudeKm).toBeCloseTo(121.92, 4);
    expect(replay.returnWindow.inboundFlightPathAngleDeg).toBeLessThan(0);
    expect(replay.returnWindow.closesTimeS).toBeGreaterThan(replay.returnWindow.opensTimeS);
  });
});
