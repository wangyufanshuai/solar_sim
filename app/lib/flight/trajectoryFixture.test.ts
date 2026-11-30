import fixture from "../astro/fixtures/synthetic-finite-thrust.json";
import lunarFixture from "../astro/fixtures/synthetic-lunar-perturbation.json";
import { describe, expect, it } from "vitest";
import type { Trajectory } from "../astro/contract";
import { rotateByQuaternion } from "./attitude";

describe("F3 finite-thrust fixture", () => {
  it("is a contract trajectory with decreasing mass and explicit physical events", () => {
    const trajectory = fixture as unknown as Trajectory;
    expect(trajectory.provenance.source).toBe("integrated");
    expect(trajectory.samples.length).toBe(241);
    expect(trajectory.samples[0]!.massKg).toBeGreaterThan(trajectory.samples.at(-1)!.massKg);
    expect(trajectory.samples.every((sample) => sample.tdb.scale === "TDB")).toBe(true);
    expect(trajectory.events.map((event) => event.kind)).toContain("periapsis");
    expect(trajectory.events.filter(event=>event.kind!=="periapsis").map(event=>event.kind)).toEqual(["burn-start", "burn-end", "staging"]);
    expect(trajectory.events.find(event=>event.kind==="burn-end")!.tdb.secondsSinceJ2000).toBeCloseTo(900,6);
    expect(trajectory.events.find(event=>event.kind==="staging")!.tdb.secondsSinceJ2000).toBe(900);
    const cutoff = trajectory.samples.findIndex(s=>s.tdb.secondsSinceJ2000===900);
    expect(trajectory.samples[cutoff-1]!.massKg - trajectory.samples[cutoff]!.massKg).toBeGreaterThan(4000);
    expect(trajectory.thrustAxisBody).toEqual([1, 0, 0]);
    for (const sample of trajectory.samples.filter((s) => Math.hypot(...s.thrustN) > 0)) {
      const direction = rotateByQuaternion(sample.attitude, trajectory.thrustAxisBody!);
      const magnitude = Math.hypot(...sample.thrustN);
      const expected = sample.thrustN.map((value) => value / magnitude);
      expect(direction[0]).toBeCloseTo(expected[0]!, 12);
      expect(direction[1]).toBeCloseTo(expected[1]!, 12);
      expect(direction[2]).toBeCloseTo(expected[2]!, 12);
    }
  });

  it("contains a DE440-backed lunar perturbation arc with a stable mass", () => {
    const trajectory = lunarFixture as unknown as Trajectory;
    expect(trajectory.provenance.source).toBe("integrated");
    expect(trajectory.samples.length).toBe(2881);
    expect(new Set(trajectory.samples.map((sample) => sample.massKg)).size).toBe(1);
    expect(trajectory.samples.at(-1)!.tdb.secondsSinceJ2000).toBe(172800);
  });
});
