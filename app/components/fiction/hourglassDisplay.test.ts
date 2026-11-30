import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SUN_DISPLAY_IRRADIANCE } from "../../lib/sunPhotosphereMaterial";
import { incidentStarlight } from "../../lib/fiction/sim/fictionReplay";
import type { FictionBody, FictionBodyState, FictionReplay } from "../../lib/fiction/sim/fictionReplayContract";
import {
  angleDeg, bandIndexRows, blackbodyLuminousEfficacy, osculatingEllipse, replayG, spinQuaternion,
  starDisplayIrradiance, temperatureColor,
} from "./hourglassDisplay";

const rotate = (q: number[], v: number[]) => {
  const [x, y, z, w] = q as [number, number, number, number];
  const t = [2 * (y * v[2]! - z * v[1]!), 2 * (z * v[0]! - x * v[2]!), 2 * (x * v[1]! - y * v[0]!)];
  return [v[0]! + w * t[0]! + y * t[2]! - z * t[1]!, v[1]! + w * t[1]! + z * t[0]! - x * t[2]!, v[2]! + w * t[2]! + x * t[1]! - y * t[0]!];
};

describe("X1-v display helpers", () => {
  it("blackbody luminous efficacy: ≈ 93 lm/W at the solar T_eff, lower for cool stars", () => {
    expect(blackbodyLuminousEfficacy(5772)).toBeGreaterThan(88);
    expect(blackbodyLuminousEfficacy(5772)).toBeLessThan(98);
    expect(blackbodyLuminousEfficacy(3750)).toBeLessThan(blackbodyLuminousEfficacy(4660));
    expect(starDisplayIrradiance(1361, 5772)).toBeCloseTo(SUN_DISPLAY_IRRADIANCE, 12);
  });

  it("osculating ellipse of a circular state is a circle of that radius; unbound states give null", () => {
    const mu = 4 * Math.PI ** 2, r = 1;
    const pts = osculatingEllipse([r, 0, 0], [0, Math.sqrt(mu / r), 0], mu, 64)!;
    for (let k = 0; k < 64; k++) expect(Math.hypot(pts[3 * k]!, pts[3 * k + 1]!, pts[3 * k + 2]!)).toBeCloseTo(1, 12);
    expect(osculatingEllipse([1, 0, 0], [0, Math.sqrt(2 * mu) * 1.01, 0], mu)).toBeNull();
    // e = 0.4 apocentre start: apocentre distance a(1 + e)
    const a = 10, e = 0.4, rApo = a * (1 + e), vApo = Math.sqrt((mu / a) * (1 - e) / (1 + e));
    const ell = osculatingEllipse([-rApo, 0, 0], [0, -vApo, 0], mu, 4)!;
    expect(Math.hypot(ell[0]!, ell[1]!, ell[2]!)).toBeCloseTo(a * (1 - e), 10); // E = 0: periapsis
  });

  it("zonal bands map to texture rows by equal-area edges", () => {
    const rows = bandIndexRows(32, 256);
    expect(rows[0]).toBe(0);
    expect(rows[255]).toBe(31);
    expect(rows[128]).toBe(16); // just north of the equator
    expect(rows[127]).toBe(15);
    for (let r = 1; r < 256; r++) expect(rows[r]! >= rows[r - 1]!).toBe(true);
  });

  it("temperature colour is grey at freezing and saturates at the ends", () => {
    expect(temperatureColor(273.15)).toEqual([150, 150, 150]);
    expect(temperatureColor(150)).toEqual(temperatureColor(200));
    expect(temperatureColor(400)).toEqual(temperatureColor(330));
  });

  it("spin quaternion puts the mesh pole on the axis and turns about it", () => {
    const axis = [0.3090169943749474, -0.04977445222138975, 0.9497531263931349] as const;
    const q = spinQuaternion(axis, 1.234);
    const pole = rotate(q, [0, 1, 0]);
    expect(angleDeg(pole, axis)).toBeLessThan(1e-9);
    const q0 = spinQuaternion(axis, 0), x0 = rotate(q0, [1, 0, 0]), x1 = rotate(q, [1, 0, 0]);
    expect(angleDeg(x0, x1)).toBeCloseTo((1.234 * 180) / Math.PI, 9);
  });

  it("benchmark G in AU / Julian-year units is 1 in the G = 1 convention", () => {
    const replay = { benchmarkUnitScale: { auPerLengthUnit: 1, julianYearsPerTimeUnit: 1 / (2 * Math.PI) } } as FictionReplay;
    expect(replayG(replay)).toBeCloseTo(4 * Math.PI ** 2, 12);
  });

  it("the replays the page loads carry Codex's node energy diagnostics; the demo fixture has none (HUD fallback)", async () => {
    const load = async (name: string) => (await import(`../../lib/fiction/fixtures/${name}.json`)).default as unknown as FictionReplay;
    const bounds = { "hourglass-trajectory": 1e-9, "burrau-trajectory": 5e-9, "figure-eight-trajectory": 1e-12 } as const;
    for (const [name, bound] of Object.entries(bounds)) {
      const d = (await load(name)).diagnostics;
      expect(d, name).toBeDefined();
      expect(d!.energySampleScope).toBe("replay-knots");
      expect(d!.maxRelativeEnergyError).toBeGreaterThanOrEqual(0);
      expect(d!.maxRelativeEnergyError, name).toBeLessThan(bound);
      expect(existsSync(join("docs/handoff", d!.reportFile)), d!.reportFile).toBe(true);
    }
    expect((await load("hourglass-demo")).diagnostics).toBeUndefined();
  });

  it("light directions from incidentStarlight are unit vectors toward each star", () => {
    const bodies = [
      { id: "fiction:s", kind: "star", name: "s", counterfactual: true, parameterSource: "t", massSolar: 1, radiusM: 1, luminosityW: 1, effectiveTemperatureK: 5000 },
      { id: "fiction:p", kind: "planet", name: "p", counterfactual: true, parameterSource: "t", massSolar: 1e-6, radiusM: 1 },
    ] as FictionBody[];
    const states: FictionBodyState[] = [
      { id: "fiction:s", posAu: [1, 2, 2], velAuPerJulianYear: [0, 0, 0] },
      { id: "fiction:p", posAu: [0, 0, 0], velAuPerJulianYear: [0, 0, 0] },
    ];
    const [l] = incidentStarlight(bodies, states, "fiction:p");
    expect(angleDeg(l!.directionFromPlanet, [1, 2, 2])).toBeLessThan(1e-12);
  });

  it("fiction page code does not import the real ephemeris or flight state (X0 §6.2)", () => {
    const dirs = ["app/components/fiction", "app/lib/fiction/sim", "app/fiction"];
    for (const dir of dirs) {
      for (const f of readdirSync(dir, { recursive: true }) as string[]) {
        if (!/\.(ts|tsx)$/.test(f) || /\.test\.ts$/.test(f)) continue;
        const src = readFileSync(join(dir, f), "utf8");
        expect(src, `${dir}/${f}`).not.toMatch(/from\s+["'][^"']*lib\/(astro|flight)\//);
        expect(src, `${dir}/${f}`).not.toMatch(/from\s+["'][^"']*components\/flight\//);
      }
    }
  });
});
