import { describe, expect, it } from "vitest";
import { runMissionScript } from "../../lib/flight/missionRuntime";
import { loadMissionPreset, missionPresetIds } from "../../lib/flight/missionPresets";
import { validateMissionScript, type MissionScript } from "../../lib/flight/missionScript";
import {
  assembleThirdBodies, behindSphere, circularThirdBodyIds, sceneRuns, thirdBodyPos,
  STRIDE, appendCoast, appendImpulse, missionOemSegments, missionSeries, packMissionRun, removeSegment, rowAtOrBefore,
  segmentSpans, setBurnDuration, setBurnThrust, setImpulse, setRadiationPressure, setSegmentDuration, setThirdBody,
  thirdBodyActive, timeAxis, viewProjector, type WorkbenchRun,
} from "./missionWorkbench";
import { exportOem } from "../../lib/flight/oemExport";

const toWorkbench = (run: Awaited<ReturnType<typeof runMissionScript>>): WorkbenchRun => ({
  ...run,
  legs: run.segments.map((leg) => ({
    id: leg.id, kind: leg.kind, origin: leg.trajectory.origin, diagnostics: leg.diagnostics,
    propellantUsedKg: leg.propellantUsedKg, deltaVMPerSec: leg.deltaVMPerSec,
    values: packMissionRun({ ...run, segments: [leg] }),
  })),
});

describe("F10-v3 workbench edits", () => {
  it("keeps every preset valid through each kind of edit", async () => {
    for (const id of missionPresetIds) {
      const preset = await loadMissionPreset(id);
      const edits: MissionScript[] = [appendCoast(preset, 3600), appendImpulse(preset, [1, 0, 0])];
      preset.segments.forEach((g, k) => {
        if (g.kind === "propagate") edits.push(setSegmentDuration(preset, k, (g.endS - (k ? preset.segments[k - 1]!.endS : 0)) * 0.9));
        if (g.kind === "finite-burn") edits.push(setBurnThrust(preset, k, Math.hypot(...g.thrustN) * 1.05));
        if (g.kind === "impulsive-burn") edits.push(setImpulse(preset, k, Math.hypot(...g.deltaVMPerSec) * 1.01));
      });
      if (preset.segments.length > 1) edits.push(removeSegment(preset, preset.segments.length - 1));
      for (const edit of edits) expect(() => validateMissionScript(edit), id).not.toThrow();
    }
  });

  it("moves later segments, ignitions and cutoffs with a changed coast", async () => {
    const preset = await loadMissionPreset("earth-mars-2028");
    const before = segmentSpans(preset);
    const k = preset.segments.findIndex((g) => g.kind === "propagate");
    const edited = setSegmentDuration(preset, k, before[k]!.endS - before[k]!.startS + 86400);
    const after = segmentSpans(edited);
    after.forEach((s, i) => expect(s.endS - before[i]!.endS).toBe(i >= k ? 86400 : 0));
    preset.segments.forEach((g, i) => {
      const e = edited.segments[i]!;
      if (g.kind === "finite-burn" && e.kind === "finite-burn" && i > k) {
        if (g.ignitionS !== undefined) expect(e.ignitionS! - g.ignitionS).toBe(86400);
        if (g.cutoffS !== undefined) expect(e.cutoffS! - g.cutoffS).toBe(86400);
      }
    });
  });

  it("shortens the Artemis OPF and the segment ends at the new cutoff", async () => {
    const preset = await loadMissionPreset("artemis-opf");
    const k = preset.segments.findIndex((g) => g.kind === "finite-burn");
    const span = segmentSpans(preset)[k]!;
    const edited = setBurnDuration(preset, k, (span.endS - span.startS) / 2);
    expect(segmentSpans(edited)[k]!.endS - span.startS).toBeCloseTo((span.endS - span.startS) / 2, 6);
    expect(() => validateMissionScript(edited)).not.toThrow();
  });

  it("switches third bodies and radiation pressure off and back to the preset", async () => {
    const preset = await loadMissionPreset("apollo-free-return");
    const off = setThirdBody(preset, preset, "moon", false);
    expect(thirdBodyActive(off, "moon")).toBe(false);
    expect(off.forceModel.circularThirdBody).toBeUndefined();
    expect(setThirdBody(off, preset, "moon", true)).toEqual(preset);
    const tcm = await loadMissionPreset("mars2020-tcm3");
    expect(setRadiationPressure(setRadiationPressure(tcm, tcm, false), tcm, true)).toEqual(tcm);
  });
});

describe("F10-v3 workbench series", () => {
  it("packs rows in the Worker layout and ends the Δv series at the run total", async () => {
    const script = await loadMissionPreset("apollo-free-return");
    const run = await runMissionScript(script);
    const packed = packMissionRun(run);
    const first = run.segments[0]!.trajectory.samples[0]!;
    expect(packed.length).toBe(run.segments.reduce((n, g) => n + g.trajectory.samples.length, 0) * STRIDE);
    expect([...packed.slice(0, 8)]).toEqual([first.tdb.secondsSinceJ2000, ...first.pos, ...first.vel, first.massKg]);
    const wb = toWorkbench(run);
    const series = missionSeries(script, wb);
    expect(series.at(-1)!.deltaVMPerSec).toBeCloseTo(run.deltaVMPerSec, 9);
    expect(series.at(-1)!.massKg).toBe(run.segments.at(-1)!.trajectory.samples.at(-1)!.massKg);
    expect(rowAtOrBefore(wb.legs[1]!, wb.legs[1]!.values[STRIDE * 10]! + 1)).toBe(10);
    const oem = missionOemSegments(script, wb)!;
    expect(oem).toHaveLength(1); // the TLI impulse is an instant, the coast is one OEM block
    expect(exportOem({ objectName: "TEST", objectId: "TEST", creationDateUtc: "2026-11-29T00:00:00Z", segments: oem }))
      .toContain("CENTER_NAME = EARTH");
  });

  it("maps segment-mode time to equal widths and back", async () => {
    const spans = segmentSpans(await loadMissionPreset("mars2020-tcm3"));
    const axis = timeAxis(spans, "segment", 0, 400);
    const timed = spans.filter((s) => s.endS > s.startS);
    timed.forEach((s, k) => {
      expect(axis.toX(s.startS)).toBeCloseTo((k * 400) / timed.length, 9);
      const mid = (s.startS + s.endS) / 2;
      expect(axis.toT(axis.toX(mid))).toBeCloseTo(mid, 3);
    });
  });

  it("looks down the ecliptic pole at elevation 90°", () => {
    const eps = (84381.406 / 3600) * (Math.PI / 180);
    const pole = [0, -Math.sin(eps), Math.cos(eps)] as const; // ecliptic north in ICRF
    const [x, y, depth] = viewProjector(0, 90)(pole);
    expect(Math.hypot(x, y)).toBeLessThan(1e-12);
    expect(depth).toBeCloseTo(1, 12);
  });
});

describe("F10-v3 workbench third bodies", () => {
  const track = (bodyId: string, rows: number, base: number) =>
    ({ bodyId, positionsKm: Float64Array.from({ length: 3 * rows }, (_, i) => base + i) });

  it("joins a leg's chunks by sample offset and keeps only bodies every chunk carries", () => {
    const out = assembleThirdBodies(5, [
      { offset: 3, rows: 2, tracks: [track("moon", 2, 300)] },
      { offset: 0, rows: 3, tracks: [track("moon", 3, 0), track("mars-barycenter", 3, 1000)] },
    ]);
    expect(out.map((t) => t.bodyId)).toEqual(["moon"]);
    expect(thirdBodyPos(out[0]!, 2)).toEqual([6, 7, 8]);
    expect(thirdBodyPos(out[0]!, 3)).toEqual([300, 301, 302]);
  });

  it("drops every track when the chunks do not cover the leg", () => {
    expect(assembleThirdBodies(6, [{ offset: 0, rows: 3, tracks: [track("moon", 3, 0)] }])).toEqual([]);
    expect(assembleThirdBodies(3, [{ offset: 0, rows: 3 }])).toEqual([]);
  });

  it("lists circular-orbit third bodies, which the scene does not draw from DE440", async () => {
    expect(circularThirdBodyIds(await loadMissionPreset("apollo-free-return"))).toEqual(["moon"]);
    expect(circularThirdBodyIds(await loadMissionPreset("artemis-opf"))).toEqual([]);
  });
});

describe("third-body occlusion in the orthographic scene", () => {
  const moon = [{ c: [0, 0, 0] as const, r: 1 }];
  it("hides points inside the disc and behind the front hemisphere only", () => {
    expect(behindSphere([0, 0, -5], moon)).toBe(true);
    expect(behindSphere([0, 0, 5], moon)).toBe(false);
    expect(behindSphere([1.01, 0, -5], moon)).toBe(false); // outside the disc
    expect(behindSphere([0.6, 0, 0.79], moon)).toBe(true); // inside the sphere: front surface at depth 0.8
    expect(behindSphere([0.6, 0, 0.81], moon)).toBe(false);
  });
  it("splits a pass behind the disc at the limb and keeps burn runs", () => {
    // straight line at depth -3 from x = -3 to 3 in unit steps: hidden for |x| < 1
    const pts = Array.from({ length: 7 }, (_, i) => [i - 3, 0, -3]);
    const runs = sceneRuns(pts, (i) => i >= 5, moon);
    // x = -1 and 1 lie on the limb (ρ = r), which counts as visible
    expect(runs.map((r) => [r.hidden, r.burn, r.row0, r.row1])).toEqual([
      [false, false, 0, 2], [true, false, 3, 3], [false, false, 4, 4], [false, true, 5, 6],
    ]);
    expect(runs[0]!.pts.at(-1)![0]).toBeCloseTo(-1, 8);
    expect(runs[1]!.pts[0]![0]).toBeCloseTo(-1, 8);
    expect(runs[1]!.pts.at(-1)![0]).toBeCloseTo(1, 8);
    expect(runs.every((r) => r.pts.length >= 2)).toBe(true);
    // every row is in exactly one run, with that run's class
    const covered = runs.flatMap((r) => Array.from({ length: r.row1 - r.row0 + 1 }, (_, k) => [r.row0 + k, r.hidden] as const));
    expect(covered).toEqual(pts.map((p, i) => [i, Math.abs(p[0]!) < 1] as const));
  });
});
