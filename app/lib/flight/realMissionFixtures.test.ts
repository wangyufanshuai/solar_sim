import iss from "../astro/fixtures/real-iss-oem-replay.json";
import starlink from "../astro/fixtures/real-starlink-sgp4-replay.json";
import juno from "../astro/fixtures/real-juno-horizons-replay.json";
import { describe, expect, it } from "vitest";

const cases = [
  ["ISS OEM", iss, "OEM", "earth", 31],
  ["Starlink SGP4", starlink, "SGP4", "earth", 361],
  ["Juno Horizons", juno, "Horizons", "sun", 31],
] as const;

describe("F4 real mission replay fixtures", () => {
  it.each(cases)("publishes a finite %s trajectory with source metadata", (_name, replay, source, center, count) => {
    expect(replay.trajectory.provenance.source).toBe(source);
    expect(replay.trajectory.frame).toBe("ICRF");
    expect(replay.trajectory.origin).toEqual({ bodyId: center });
    expect(replay.trajectory.samples).toHaveLength(count);
    expect(replay.trajectory.samples.every(sample => sample.tdb.scale === "TDB")).toBe(true);
    expect(replay.trajectory.samples.every(sample => [...sample.pos, ...sample.vel, sample.massKg, ...sample.thrustN, ...sample.attitude].every(Number.isFinite))).toBe(true);
    expect(replay.importInfo.sourceReference).toBeTruthy();
    expect(replay.importInfo.ancillary.attitude).toBe("unavailable");
    for (let i = 1; i < replay.trajectory.samples.length; i++) {
      expect(replay.trajectory.samples[i]!.tdb.secondsSinceJ2000).toBeGreaterThan(replay.trajectory.samples[i - 1]!.tdb.secondsSinceJ2000);
    }
  });
  it("keeps derived event provenance separate from the contract event list", () => {
    expect(iss.trajectory.events.length).toBeGreaterThan(0);
    expect(iss.trajectory.events.every(event => event.kind === "periapsis")).toBe(true);
    expect(iss.importInfo.eventReferences.length).toBe(iss.trajectory.events.length);
    expect(iss.importInfo.eventReferences.every(event => event.sourceReference.includes("nasa-public-data"))).toBe(true);
    expect(starlink.trajectory.events.length).toBeGreaterThan(0);
    expect(starlink.importInfo.nativeFrame).toBe("TEME");
    expect(juno.trajectory.events).toHaveLength(0);
  });
  it("does not turn unavailable mass or attitude into a measured claim", () => {
    expect(starlink.importInfo.ancillary).toEqual({ mass: "unavailable", thrust: "unavailable", attitude: "unavailable" });
    expect(juno.importInfo.ancillaryDescription).toContain("unavailable");
    expect(iss.importInfo.ancillary.mass).toBe("modeled");
    expect(iss.importInfo.ancillaryDescription).toContain("constant model input");
  });
});
