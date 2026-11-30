import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createMissionReplay, derivePeriapsisEvents, importMission, sampleMissionIcrf, type ReplayAncillaryModel } from "./missionReplay";
import { importedStateToIcrf } from "../astro/missionFrames";
import { importEpoch } from "./importTime";

const raw = readFileSync("scripts/fixtures/iss-oem-excerpt.txt", "utf8");
const arc = importMission({ format: "OEM", content: raw, sourceReference: "NASA/JSC OEM frozen test excerpt" });
const ancillary: ReplayAncillaryModel = {
  status: { mass: "modeled", thrust: "unavailable", attitude: "unavailable" },
  description: "Source-comment constant mass; zero thrust and identity attitude are display-only placeholders.",
  sample: () => ({ massKg: 473406.5, thrustN: [0,0,0], attitude: [0,0,0,1] }),
};

describe("F4 source-to-contract adapter", () => {
  it("returns ICRF source samples and explicit auxiliary-data status without inventing events", () => {
    const replay = createMissionReplay(arc, { segmentIndex: 0, ancillary });
    expect(replay.trajectory.provenance).toEqual({ source: "OEM" });
    expect(replay.trajectory.frame).toBe("ICRF");
    expect(replay.trajectory.events).toEqual([]);
    expect(replay.trajectory.samples.length).toBe(31);
    expect(replay.importInfo.ancillary.thrust).toBe("unavailable");
    expect(replay.importInfo.interpolation).toBe("guarded-Hermite-7-in-source-frame");
    expect(arc.comments!.some(comment => comment.includes("MASS=473406.50"))).toBe(true);
    for (let i = 0; i < 31; i++) {
      const expected = importedStateToIcrf(arc.segments[0]!.states[i]!, "EME2000");
      expect(replay.trajectory.samples[i]!.pos).toEqual(expected.posKm);
      expect(replay.trajectory.samples[i]!.vel).toEqual(expected.velKmPerSec);
    }
  });
  it("retains a referenced event's exact TDB epoch and rejects an event outside the data", () => {
    const tdb = arc.segments[0]!.states[5]!.tdb;
    const event = { kind: "burn-start" as const, tdb, sourceReference: "synthetic event alignment test" };
    const replay = createMissionReplay(arc, { segmentIndex: 0, ancillary, events: [event] });
    expect(replay.trajectory.events[0]!.tdb).toEqual(tdb);
    expect(replay.importInfo.eventReferences[0]!.sourceReference).toBe(event.sourceReference);
    expect(() => createMissionReplay(arc, { segmentIndex: 0, ancillary, events: [{ ...event, tdb: importEpoch("2000-001T12:00:00", "TDB") }] })).toThrow();
  });
  it("derives a periapsis root from a radial-velocity sign change and labels the derivation", () => {
    const events = derivePeriapsisEvents(arc, 0, { method: "guarded-Hermite-7" });
    expect(events.length).toBeGreaterThan(0);
    expect(events[0]!.kind).toBe("periapsis");
    expect(events[0]!.label).toContain("推导");
    expect(events[0]!.sourceReference).toContain("NASA");
    const replay = createMissionReplay(arc, { segmentIndex: 0, ancillary, derivePeriapsis: true });
    expect(replay.trajectory.events.some(event => event.kind === "periapsis")).toBe(true);
  });
  it("rejects missing telemetry labels, invalid quaternions and negative mass", () => {
    expect(() => createMissionReplay(arc, { segmentIndex: 0, ancillary: { ...ancillary, description: "" } })).toThrow();
    expect(() => createMissionReplay(arc, { segmentIndex: 0, ancillary: { ...ancillary, sample: () => ({ massKg: -1, attitude: [0,0,0,1], thrustN: [0,0,0] }) } })).toThrow();
    expect(() => createMissionReplay(arc, { segmentIndex: 0, ancillary: { ...ancillary, sample: () => ({ massKg: 1, attitude: [0,0,0,2], thrustN: [0,0,0] }) } })).toThrow();
  });
  it("resamples only inside a source segment, preserving source objects", () => {
    const before = JSON.stringify(arc);
    const a = arc.segments[0]!.states[0]!.tdb.secondsSinceJ2000;
    const epoch = { scale: "TDB" as const, secondsSinceJ2000: a + 120 };
    const replay = createMissionReplay(arc, { segmentIndex: 0, ancillary, epochs: [epoch] });
    expect(replay.trajectory.samples[0]!.pos).toEqual(sampleMissionIcrf(arc, 0, epoch, { method: "guarded-Hermite-7" }).posKm);
    expect(JSON.stringify(arc)).toBe(before);
    expect(() => createMissionReplay(arc, { segmentIndex: 1, ancillary })).toThrow();
  });
});
