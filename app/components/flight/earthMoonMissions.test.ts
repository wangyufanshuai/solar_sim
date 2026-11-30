import { describe, expect, it } from "vitest";
import { integrateCr3bp, type Cr3bpState } from "../../lib/flight/cr3bp";
import { loadApolloFreeReturnPlayback } from "../../lib/flight/flightPlayback";
import { displayInertialToIcrfKm, KM_PER_UNIT, type Vec3 } from "./earthMoonDisplay";
import {
  FREE_RETURN_PATH_SUBDIVISIONS, freeReturnEndCanonical, freeReturnPath, freeReturnReadout, freeReturnRotatingState, freeReturnTimeline,
} from "./earthMoonMissions";

const pb = await loadApolloFreeReturnPlayback("earth-moon-synodic");
const { archive } = pb;
const tu = archive.parameters.timeUnitS;
const C = archive.samples[0]!.jacobiConstant;

describe("F10-v1 free return on /flight/earth-moon", () => {
  it("timeline ticks are the playback events, each found by eventsAt at its own time", () => {
    const ticks = freeReturnTimeline(pb);
    expect(ticks.map((k) => k.kind)).toEqual(archive.events.map((e) => e.kind));
    for (const k of ticks) {
      expect(k.timeS).toBe(archive.events.find((e) => e.kind === k.kind)!.timeS);
      expect(pb.eventsAt(k.timeS).map((e) => e.source.kind)).toContain(k.kind);
      expect(k.t * tu).toBeCloseTo(k.timeS, 6);
    }
  });

  it("returns the fixture node at an event and the design altitudes there", () => {
    const ticks = freeReturnTimeline(pb);
    const at = (kind: string) => freeReturnReadout(pb, ticks.find((k) => k.kind === kind)!.t);
    expect(at("tli").earthAltitudeKm).toBeCloseTo(200, 4);
    expect(at("lunar-perilune").moonAltitudeKm).toBeCloseTo(250, 4);
    expect(at("earth-perigee").earthAltitudeKm).toBeCloseTo(45, 4);
    expect(at("earth-interface-in").earthAltitudeKm).toBeCloseTo(121.92, 3);
  });

  it("interpolates between nodes within the measured bounds", () => {
    // The fixture keeps 600 s between nodes near Earth, so the quintic Hermite is coarsest right after
    // TLI (200 km altitude, 10.9 km/s). Away from Earth the Jacobi constant holds to 1e-6.
    let worstFar = 0, worstAll = 0;
    for (let i = 0; i < archive.samples.length - 1; i++) {
      const s0 = archive.samples[i]!, s1 = archive.samples[i + 1]!;
      const err = Math.abs(freeReturnReadout(pb, 0.5 * (s0.timeS + s1.timeS) / tu).jacobiFromInterpolation - C);
      worstAll = Math.max(worstAll, err);
      if (Math.min(s0.earthAltitudeKm, s1.earthAltitudeKm) > 12_000) worstFar = Math.max(worstFar, err);
    }
    expect(worstFar).toBeLessThan(1e-6);
    expect(worstAll).toBeLessThan(0.02);
    // position in the first interval against a 0.375 s-step integration of the same CR3BP
    const s0 = archive.samples[0]!, s1 = archive.samples[1]!;
    const fr = [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875];
    const ref = integrateCr3bp([...s0.positionRotatingNormalized, ...s0.velocityRotatingNormalized] as unknown as Cr3bpState,
      [0, ...fr.map((u) => u * (s1.timeNormalized - s0.timeNormalized))], 1e-6).slice(1);
    const du = archive.parameters.distanceKm;
    const worstKm = Math.max(...fr.map((u, k) => {
      const p = freeReturnRotatingState(pb, (s0.timeS + u * (s1.timeS - s0.timeS)) / tu).pos, r = ref[k]!;
      return du * Math.hypot(p[0] - r[0], p[1] - r[1], p[2] - r[2]);
    }));
    expect(worstKm).toBeLessThan(0.6); // measured 0.551 km
  });

  it("draws the inertial path as the fixture's ICRF track (model axes turned into ICRF)", () => {
    const { positions, times } = freeReturnPath(pb, "inertial");
    expect(times.length).toBe((archive.samples.length - 1) * FREE_RETURN_PATH_SUBDIVISIONS + 1);
    let worstKm = 0;
    for (let i = 0; i < archive.samples.length; i += 37) {
      const k = i * FREE_RETURN_PATH_SUBDIVISIONS;
      const p: Vec3 = [positions[3 * k]! * KM_PER_UNIT, positions[3 * k + 1]! * KM_PER_UNIT, positions[3 * k + 2]! * KM_PER_UNIT];
      const icrf = displayInertialToIcrfKm(p, archive.frame.axesAtOrientationEpoch as unknown as Parameters<typeof displayInertialToIcrfKm>[1]);
      const ref = archive.samples[i]!.positionIcrfKm;
      worstKm = Math.max(worstKm, Math.hypot(icrf[0] - ref[0], icrf[1] - ref[1], icrf[2] - ref[2]));
    }
    // float32 vertices of a ~400,000 km track: half an ulp is ~16 m
    expect(worstKm).toBeLessThan(0.05);
  });

  it("clamps the clock to the playable span", () => {
    const end = freeReturnRotatingState(pb, freeReturnEndCanonical(pb));
    expect(freeReturnRotatingState(pb, freeReturnEndCanonical(pb) + 1).pos).toEqual(end.pos);
    expect(freeReturnRotatingState(pb, -1).pos).toEqual(freeReturnRotatingState(pb, 0).pos);
  });
});
