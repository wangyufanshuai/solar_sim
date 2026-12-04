import { describe, expect, it } from "vitest";
import { deepSpaceTdb, sampleDeepSpaceTable, type NodeTable } from "../../lib/flight/deepSpaceData";
import { loadVoyagerData } from "../../lib/flight/voyagerData";
import {
  activeFlyby, advanceClock, MAX_FRAME_S, centredFrame, closeUpHalfExtentKm, eclipticXY, encounterTrack, flybyState, nodesBefore, sliceTable, tableEndS, tableStartS, toScreen,
} from "./deepSpaceDisplay";

const data = await loadVoyagerData();
const v1 = data.craft["voyager-1"], v2 = data.craft["voyager-2"];

describe("deep-space display helpers", () => {
  it("projects with the fixture's ecliptic rotation: the ICRF y axis tilts by the obliquity", () => {
    const [x, y] = eclipticXY(data.eclipticFromIcrf, [0, 1, 0]);
    expect(x).toBe(0);
    expect(y).toBeCloseTo(Math.cos(data.obliquityRad), 15);
  });

  it("slices a planet table without changing its samples", () => {
    const earth = data.planets.earth.heliocentric;
    const from = tableStartS(v1.heliocentric), to = tableEndS(v1.heliocentric);
    const cut: NodeTable = sliceTable(earth, from, to);
    expect(cut.nodes.length).toBeLessThan(earth.nodes.length);
    expect(tableStartS(cut)).toBeLessThanOrEqual(from);
    expect(tableEndS(cut)).toBeGreaterThanOrEqual(to);
    for (const t of [from, (from + to) / 2 + 1234.5, to]) {
      const a = sampleDeepSpaceTable(earth, deepSpaceTdb(t))!, b = sampleDeepSpaceTable(cut, deepSpaceTdb(t))!;
      for (let k = 0; k < 3; k++) expect(Math.abs(a[k]! - b[k]!)).toBeLessThan(1e-3);
    }
  });

  it("picks the flyby nearest in time when two windows overlap (Voyager 1 at Titan and Saturn)", () => {
    const [titan, saturn] = [v1.flybys.find((f) => f.body === "titan")!, v1.flybys.find((f) => f.body === "saturn")!];
    expect(activeFlyby(v1.flybys, titan.closestApproachTdb.secondsSinceJ2000)?.id).toBe(titan.id);
    expect(activeFlyby(v1.flybys, saturn.closestApproachTdb.secondsSinceJ2000)?.id).toBe(saturn.id);
    expect(activeFlyby(v1.flybys, tableStartS(v1.heliocentric))).toBeNull();
  });

  it("samples the closest approach at the frozen distance and merges minute nodes into the encounter track", () => {
    for (const flyby of [...v1.flybys, ...v2.flybys]) {
      const state = flybyState(flyby, flyby.closestApproachTdb.secondsSinceJ2000)!;
      expect(Math.abs(Math.hypot(state[0], state[1], state[2]) - flyby.closestApproachKm)).toBeLessThan(1e-3);
      const track = encounterTrack(flyby);
      expect(track.length).toBeGreaterThan(flyby.bodyCentered.minute.nodes.length);
      for (let i = 1; i < track.length; i++) expect(track[i]!.t).toBeGreaterThan(track[i - 1]!.t);
      expect(nodesBefore(track, flyby.closestApproachTdb.secondsSinceJ2000)).toBeGreaterThan(0);
      expect(closeUpHalfExtentKm(flyby)).toBeGreaterThanOrEqual(2.5 * flyby.closestApproachKm);
    }
  });

  it("maps the frame origin to the box centre with an equal scale", () => {
    const frame = centredFrame(10, { left: 0, right: 200, top: 0, bottom: 100 });
    expect(frame).toEqual({ scale: 5, originX: 100, originY: 50 });
    expect(toScreen(frame, [2, 4])).toEqual([110, 30]);
  });

  it("advances the playback clock by rate × frame and lands exactly on a crossed stop", () => {
    const stops = [{ id: "a", t: 1_000.123 }, { id: "b", t: 1_000.5 }];
    expect(advanceClock(0, 0.016, 3_600, [], 1e9)).toEqual({ t: 3_600 * 0.016, stepS: 3_600 * 0.016, stop: null });
    // a stall counts as MAX_FRAME_S
    expect(advanceClock(0, 5, 10, [], 1e9).stepS).toBe(10 * MAX_FRAME_S);
    // both stops are crossed: the earlier one wins, exactly
    expect(advanceClock(990, 0.05, 1_000, stops, 1e9)).toEqual({ t: 1_000.123, stepS: 50, stop: { reason: "event", eventId: "a" } });
    // sitting on a stop moves past it, to the next one
    expect(advanceClock(1_000.123, 0.05, 1_000, stops, 1e9).stop).toEqual({ reason: "event", eventId: "b" });
    // the end of the archive stops playback; a stop beyond the end is ignored
    expect(advanceClock(990, 0.05, 1_000, [{ id: "late", t: 2_000 }], 1_010)).toEqual({ t: 1_010, stepS: 50, stop: { reason: "end" } });
  });
});
