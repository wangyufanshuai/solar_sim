import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DE440_GM } from "../../lib/astro/de440Constants";
import { loadEarthMarsPlayback } from "../../lib/flight/flightPlayback";
import marsData from "./data/f10-mars.json";
import {
  CHI2_2DOF_95, craftState, dispersionEllipse, hermitePlanetKm, impactParameterKm, marsCentredKm, marsTimeline, massAndThrust,
  missionPaths, nearestIndex, orbitPlaneBasis, type MarsData, type Vec3,
} from "./marsMission";

const data = marsData as unknown as MarsData;
const pb = await loadEarthMarsPlayback();
const { archive } = pb;
const fixture = JSON.parse(readFileSync("app/lib/flight/fixtures/earth-mars-2028.json", "utf8")) as {
  milestones: { kind: string; tdb: { secondsSinceJ2000: number } }[]; bPlane: Record<string, unknown>;
};
const report = JSON.parse(readFileSync("docs/handoff/f8-earth-mars-2028-report.json", "utf8")) as {
  bPlane: Record<string, unknown>; massAfterCaptureKg: number; burns: Record<string, Record<string, unknown>>;
};
const nav = JSON.parse(readFileSync("docs/handoff/mars2020-navigation-report.json", "utf8")) as {
  benchmark: { monteCarlo: { trials: number; outcomes: { deltaBdotTKm: number; deltaBdotRKm: number }[] } };
};
const at = (kind: string) => fixture.milestones.find((m) => m.kind === kind)!.tdb.secondsSinceJ2000;
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const MU_MARS = DE440_GM[4]! / 1e9;

describe("F10-v2 2028 Earth–Mars mission on /flight/mars", () => {
  it("timeline ticks are the fixture milestones, each found by eventsAt at its own time", () => {
    const ticks = marsTimeline(pb);
    expect(ticks.map((k) => k.kind)).toEqual(fixture.milestones.map((m) => m.kind));
    for (const k of ticks) {
      expect(k.timeS).toBe(at(k.kind));
      expect(pb.eventsAt(k.timeS).map((e) => (e.source as { kind: string }).kind)).toContain(k.kind);
    }
  });

  it("shows the B-plane values of Codex's report unchanged", () => {
    expect(fixture.bPlane).toEqual(report.bPlane);
    expect(archive.bPlane).toEqual(report.bPlane);
    // the conic through the B-plane state: |B| is the impact parameter of the periapsis radius
    const b = archive.bPlane;
    const bMag = Math.hypot(...(b.bVectorKm as unknown as [number, number, number]));
    expect(Math.abs(impactParameterKm(b.periapsisRadiusKm, MU_MARS, b.excessSpeedKmPerSec) - bMag)).toBeLessThan(1e-6);
  });

  it("burns and coasts: mass and thrust through the capture burn", () => {
    const ig = at("capture-ignition"), co = at("capture-cutoff");
    expect(massAndThrust(pb, "mars-approach", ig - 600).thrustN).toBe(0);
    expect(massAndThrust(pb, "mars-capture", (ig + co) / 2).thrustN).toBeCloseTo(35000, 6);
    expect(massAndThrust(pb, "mars-capture", ig).massKg).toBeCloseTo(4415.86988133768, 9);
    expect(craftState(pb, data, co).massKg).toBeCloseTo(report.massAfterCaptureKg, 9);
    expect(craftState(pb, data, co + 3600).thrustN).toBe(0);
    expect(massAndThrust(pb, "earth-departure", (at("departure-ignition") + at("departure-cutoff")) / 2).thrustN).toBeGreaterThan(160_000);
  });

  it("planet Hermite returns the DE440s node at a node", () => {
    const tr = data.mission2028.mars;
    expect(hermitePlanetKm(tr, tr.tdb[10]!)).toEqual(tr.posKm[10]);
    expect(data.mission2028.hermiteMidpointErrorKm.earth).toBeLessThan(0.2);
    expect(data.mission2028.hermiteMidpointErrorKm["mars-barycenter"]).toBeLessThan(0.2);
  });

  it("moves the legs between centres without jumps at the hand-offs", () => {
    const join = (fromLeg: string, toLeg: string) => {
      const t = pb.segments.find((g) => g.id === toLeg)!.startS;
      const a = pb.stateAt(t, fromLeg)!, b = pb.stateAt(t, toLeg)!;
      const centre = (o: unknown, time: number): Vec3 => {
        const id = (o as { bodyId: string }).bodyId;
        return id === "sun" ? [0, 0, 0] : hermitePlanetKm(id === "earth" ? data.mission2028.earth : data.mission2028.mars, time);
      };
      const ha = (a.posKm as unknown as number[]).map((v, k) => v + centre(a.origin, t)[k]!) as unknown as Vec3;
      const hb = (b.posKm as unknown as number[]).map((v, k) => v + centre(b.origin, t)[k]!) as unknown as Vec3;
      return dist(ha, hb);
    };
    // the Hermite midpoint error bounds what the planet track adds; Codex's hand-offs are below 1 m
    expect(join("earth-departure", "cruise")).toBeLessThan(0.2);
    expect(join("cruise", "mars-approach")).toBeLessThan(0.2);
  });

  it("the near-Mars legs lie in the insertion orbit plane", () => {
    const basis = orbitPlaneBasis(archive.insertionElements);
    let worst = 0;
    for (const legId of ["mars-approach", "mars-capture", "mars-orbit"]) {
      const seg = pb.segments.find((g) => g.id === legId)!;
      for (let t = seg.startS; t <= seg.endS; t += (seg.endS - seg.startS) / 50) {
        const p = marsCentredKm(craftState(pb, data, t));
        worst = Math.max(worst, Math.abs(p[0] * basis.h[0] + p[1] * basis.h[1] + p[2] * basis.h[2]));
      }
    }
    expect(worst).toBeLessThan(2); // km out of plane (measured 0.963), over paths up to ~430,000 km from Mars
    const { nearMars } = missionPaths(pb, data, basis);
    expect(nearMars.map((p) => p.legId)).toEqual(pb.segments.map((g) => g.id));
    const orbit = nearMars.find((p) => p.legId === "mars-orbit")!.xy;
    const radii = orbit.map(([x, y]) => Math.hypot(x, y));
    expect(Math.min(...radii)).toBeGreaterThan(archive.insertionElements.periapsisRadiusKm - 1);
    expect(Math.max(...radii)).toBeLessThan(archive.insertionElements.apoapsisRadiusKm + 1);
  });
});

describe("F10-v2 Perseverance TCM-3 dispersion and the measured cruises", () => {
  it("covariance ellipse of the 256 B-plane outcomes", () => {
    const pts = nav.benchmark.monteCarlo.outcomes.map((o) => [o.deltaBdotTKm, o.deltaBdotRKm] as [number, number]);
    expect(pts.length).toBe(nav.benchmark.monteCarlo.trials);
    const e = dispersionEllipse(pts, CHI2_2DOF_95);
    expect(e.insideFraction).toBeGreaterThan(0.92);
    expect(e.insideFraction).toBeLessThan(0.98);
    expect(e.semiAxes[0]).toBeGreaterThanOrEqual(e.semiAxes[1]);
  });

  it("ellipse of a known covariance", () => {
    // points on the 1σ ellipse of Σ = R diag(4, 1) Rᵀ, R a 30° turn, with sample covariance exactly Σ
    const th = Math.PI / 6, n = 400, pts: [number, number][] = [];
    for (let k = 0; k < n; k++) {
      const a = (2 * Math.PI * k) / n, x = Math.SQRT2 * 2 * Math.cos(a), y = Math.SQRT2 * Math.sin(a);
      pts.push([Math.cos(th) * x - Math.sin(th) * y, Math.sin(th) * x + Math.cos(th) * y]);
    }
    const e = dispersionEllipse(pts, 1);
    const scale = Math.sqrt((n - 1) / n);
    expect(e.semiAxes[0] * scale).toBeCloseTo(2, 9);
    expect(e.semiAxes[1] * scale).toBeCloseTo(1, 9);
    expect(e.angleRad).toBeCloseTo(th, 9);
  });

  it("the drawn markers give Codex's position-difference curve", () => {
    for (const id of ["mars2020", "tianwen-1"] as const) {
      const c = data.cruises[id];
      let compared = 0;
      c.referenceTdbS.forEach((t, k) => {
        const j = nearestIndex(c.differenceTdbS, t);
        if (c.differenceTdbS[j] !== t) return;
        expect(Math.abs(dist(c.modelPosKm[k]!, c.referencePosKm[k]!) - c.positionDifferenceKm[j]!)).toBeLessThan(1e-6);
        compared++;
      });
      expect(compared).toBeGreaterThan(195);
      expect(Math.max(...c.positionDifferenceKm)).toBeLessThanOrEqual(c.comparison.largestPositionDifference.km);
      expect(data.recomputeCheck[id].worstKm).toBeLessThan(1e-6);
    }
  });
});
