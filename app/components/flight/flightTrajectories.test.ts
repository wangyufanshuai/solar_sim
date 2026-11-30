import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FLIGHT_TRAJECTORIES, loadTrajectory } from "./flightTrajectories";
import { hiddenReadouts, issOemReplay, issTleReplay, starlinkTleReplay, STARLINK_SPAN_S, TLE_STEP_S, withEclipseEvents, type EclipseFixture, type EclipseOverlay } from "./missionReplays";
import { illuminationSpans, timelineMarks } from "./flightEvents";
import { derivePeriapsisEvents, importMission, sampleMissionIcrf } from "../../lib/flight/missionReplay";
import codexStarlink from "../../lib/astro/fixtures/real-starlink-sgp4-replay.json";
import codexIss from "../../lib/astro/fixtures/real-iss-oem-replay.json";
import { importedStateToIcrf } from "../../lib/astro/missionFrames";
import { segmentConsistency } from "./trajectoryMath";

const OEM = readFileSync("scripts/fixtures/iss-oem-excerpt.txt", "utf8");
const TLE = readFileSync("scripts/fixtures/mission-catalog.tle", "utf8");

describe("flight trajectory registry", () => {
  it("every entry loads a contract trajectory, once", async () => {
    for (const e of FLIGHT_TRAJECTORIES) {
      const a = await loadTrajectory(e);
      expect(a.traj.samples.length).toBeGreaterThan(10);
      expect(a.traj.craftId).toBeTruthy();
      expect(await loadTrajectory(e)).toBe(a);
      expect(Boolean(a.mission)).toBe(e.target !== undefined);
    }
  });

  it("the lunar arc keeps its 2881 samples after the lazy load", async () => {
    const e = FLIGHT_TRAJECTORIES.find((x) => x.id === "f3-lunar-perturbation")!;
    expect((await loadTrajectory(e)).traj.samples.length).toBe(2881);
  });
});

describe("F4 real-data replays", () => {
  it("ISS OEM: every replay sample is the source state converted to ICRF, at the source epoch", () => {
    const r = issOemReplay(OEM);
    const seg = importMission({ format: "OEM", content: OEM, sourceReference: "t" }).segments[0]!;
    expect(r.traj.samples.length).toBe(seg.states.length);
    seg.states.forEach((s, i) => {
      const ref = importedStateToIcrf(s, seg.frame);
      expect(r.traj.samples[i]!.tdb).toEqual(s.tdb);
      expect(r.traj.samples[i]!.pos).toEqual(ref.posKm);
      expect(r.traj.samples[i]!.vel).toEqual(ref.velKmPerSec);
    });
    expect(r.importInfo.nativeFrame).toBe("EME2000");
    expect(r.importInfo.nativeTimeSystem).toBe("UTC");
    expect(r.importInfo.ancillary).toEqual({ mass: "modeled", thrust: "unavailable", attitude: "unavailable" });
    expect(r.traj.samples[0]!.massKg).toBe(473406.5);
    expect(hiddenReadouts(r.importInfo)).toEqual({ mass: false, thrust: true, attitude: true });
  });

  it("ISS TLE: SGP4 every 60 s over the OEM interval, every sample from the import layer", () => {
    const r = issTleReplay(TLE, OEM);
    const span = r.traj.samples.at(-1)!.tdb.secondsSinceJ2000 - r.traj.samples[0]!.tdb.secondsSinceJ2000;
    expect(span).toBeCloseTo(7200, 3);
    expect(r.traj.samples.length).toBe(7200 / TLE_STEP_S + 1);
    const eph = importMission({ format: "TLE", content: TLE, sourceReference: "t", catalogId: "25544", epochs: r.traj.samples.map((s) => s.tdb) });
    r.traj.samples.forEach((s) => expect(s.pos).toEqual(sampleMissionIcrf(eph, 0, s.tdb).posKm));
    expect(r.importInfo.nativeFrame).toBe("TEME");
    expect(hiddenReadouts(r.importInfo)).toEqual({ mass: true, thrust: true, attitude: true });
    // two sources for the same object, 1.4 h from the TLE epoch at most: sub-km to a few km apart, not hundreds
    expect(r.crossCheck!.epochs).toBe(31);
    expect(r.crossCheck!.maxKm).toBeGreaterThan(0);
    expect(r.crossCheck!.maxKm).toBeLessThan(20);
  });

  it("both replays pass the page's cubic-vs-gravity consistency check (no straight-line segments)", () => {
    for (const r of [issOemReplay(OEM), issTleReplay(TLE, OEM)]) {
      expect(segmentConsistency(r.traj).every((c) => c.consistent)).toBe(true);
    }
  });
});

describe("F4-c′ derived events and the Starlink replay", () => {
  const OEM_ = readFileSync(new URL("../../../scripts/fixtures/iss-oem-excerpt.txt", import.meta.url), "utf8");
  const TLE_ = readFileSync(new URL("../../../scripts/fixtures/mission-catalog.tle", import.meta.url), "utf8");
  const times = (es: readonly { tdb: { secondsSinceJ2000: number } }[]) => es.map((e) => e.tdb.secondsSinceJ2000);

  it("ISS OEM: the events are the import layer's derived periapses, at the same instants as Codex's fixture", () => {
    const r = issOemReplay(OEM_);
    const arc = importMission({ format: "OEM", content: OEM_, sourceReference: "x" });
    const derived = derivePeriapsisEvents(arc, 0, { method: "guarded-Hermite-7" });
    expect(r.eventBasis).toBe("derived");
    expect(r.traj.events.length).toBe(2);
    expect(times(r.traj.events)).toEqual(times(derived));
    expect(r.traj.events.every((e) => e.kind === "periapsis" && e.bodyId === "earth" && (e.label ?? "").includes("推导"))).toBe(true);
    times(r.traj.events).forEach((t, i) => expect(Math.abs(t - codexIss.trajectory.events[i]!.tdb.secondsSinceJ2000)).toBeLessThan(1e-5));
  });

  it("ISS TLE: periapses derived from the SGP4 samples", () => {
    const r = issTleReplay(TLE_, OEM_);
    expect(r.traj.events.length).toBeGreaterThan(0);
    expect(r.traj.events.every((e) => e.kind === "periapsis")).toBe(true);
  });

  it("Starlink: 44714 every 60 s for 6 h equals Codex's replay fixture, events included", () => {
    const r = starlinkTleReplay(TLE_);
    const ref = codexStarlink.trajectory;
    expect(r.traj.craftId).toBe("norad:44714");
    expect(r.traj.samples.length).toBe(STARLINK_SPAN_S / 60 + 1);
    expect(r.traj.samples.length).toBe(ref.samples.length);
    let maxKm = 0, maxDt = 0;
    r.traj.samples.forEach((s, i) => {
      const q = ref.samples[i]!;
      maxDt = Math.max(maxDt, Math.abs(s.tdb.secondsSinceJ2000 - q.tdb.secondsSinceJ2000));
      maxKm = Math.max(maxKm, Math.hypot(s.pos[0] - q.pos[0], s.pos[1] - q.pos[1], s.pos[2] - q.pos[2]));
    });
    expect(maxDt).toBeLessThan(1e-6);
    expect(maxKm).toBeLessThan(1e-6);
    expect(r.traj.events.length).toBe(ref.events.length);
    times(r.traj.events).forEach((t, i) => expect(Math.abs(t - ref.events[i]!.tdb.secondsSinceJ2000)).toBeLessThan(1e-5));
  });

  it("Starlink companions: the other catalogue records at the replay's own epochs, Starlinks first, ISS last", () => {
    const r = starlinkTleReplay(TLE_);
    const ids = r.companions!.map((c) => c.id);
    expect(ids).toEqual(["44718", "44723", "44725", "25544"]);
    for (const c of r.companions!) {
      expect(times(c.traj.samples)).toEqual(times(r.traj.samples));
      expect(c.traj.events.length).toBe(0);
      expect(segmentConsistency(c.traj).every((x) => x.consistent)).toBe(true);
    }
    expect(segmentConsistency(r.traj).every((x) => x.consistent)).toBe(true);
  });
});

describe("F4-e eclipse events from Codex's fixture", () => {
  const ECL = JSON.parse(readFileSync("scripts/fixtures/f4-eclipse-events.json", "utf8")) as EclipseFixture;
  const cases = [
    { key: "issOem", replay: () => issOemReplay(OEM), crossings: 6, initial: "sunlit", final: "umbra" },
    { key: "issTle", replay: () => issTleReplay(TLE, OEM), crossings: 6, initial: "sunlit", final: "umbra" },
    { key: "starlinkTle", replay: () => starlinkTleReplay(TLE), crossings: 16, initial: "umbra", final: "umbra" },
  ] as const;

  for (const c of cases) {
    it(`${c.key}: ${c.crossings} crossings at the fixture's exact TDB, periapses kept, phases chain from ${c.initial} to ${c.final}`, () => {
      const base = c.replay();
      const r = withEclipseEvents(base, ECL, c.key);
      const ecl = r.eclipse as EclipseOverlay;
      expect(ecl.initialPhase).toBe(c.initial);
      expect(ecl.finalPhase).toBe(c.final);
      expect(ecl.maxCspiceErrorS).toBeLessThan(1e-3);
      const crossings = r.traj.events.filter((e) => e.kind === "eclipse-in" || e.kind === "eclipse-out");
      const ref = ECL.missions[c.key]!.result.events;
      expect(crossings.length).toBe(c.crossings);
      expect(crossings.map((e) => e.tdb.secondsSinceJ2000)).toEqual(ref.map((e) => e.tdb.secondsSinceJ2000));
      expect(crossings.map((e) => [e.kind, (e as { boundary?: string }).boundary])).toEqual(ref.map((e) => [e.kind, e.boundary]));
      expect(r.traj.events.filter((e) => e.kind === "periapsis")).toEqual(base.traj.events);
      const ts = r.traj.events.map((e) => e.tdb.secondsSinceJ2000);
      expect(ts).toEqual([...ts].sort((a, b) => a - b));
      const t0 = r.traj.samples[0]!.tdb.secondsSinceJ2000, t1 = r.traj.samples.at(-1)!.tdb.secondsSinceJ2000;
      const marks = timelineMarks(r.traj, t0, t1);
      const lit = illuminationSpans(ecl.initialPhase, marks, t0, t1);
      expect(lit.consistent).toBe(true);
      expect(lit.final).toBe(c.final);
      expect(lit.spans[0]!.start).toBe(t0);
      expect(lit.spans.at(-1)!.end).toBe(t1);
      // a replay that starts in shadow gets no entry crossing at its first instant
      expect(crossings.every((e) => e.tdb.secondsSinceJ2000 > t0)).toBe(true);
    });
  }

  it("a fixture that does not match the replay adds nothing and says why", () => {
    const base = issOemReplay(OEM);
    const r = withEclipseEvents(base, ECL, "issTle");
    expect(r.traj.events).toEqual(base.traj.events);
    expect(r.eclipse).toEqual({ mismatch: expect.stringContaining("航天器") });
    expect(withEclipseEvents(base, ECL, "nope").eclipse).toEqual({ mismatch: expect.stringContaining("没有") });
  });
});
