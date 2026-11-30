/**
 * Roadmap F2 / C2 acceptance: the sub-Earth point on the Moon (and the sub-Moon point on the Earth)
 * as /flight orients the textures, against JPL Horizons (scripts/flight/horizons-sub-points.json:
 * MOON_ME and ITRF93, 122 epochs each over January 2000 and November 2022).
 *
 * Criterion: Moon sub-Earth point within 1° (great circle on the Moon) with the DE440 window's
 * PCK00011 orientation; measured 0.0069° max. The Earth is held to 0.1° (measured 0.076°, east-west:
 * the IAU_EARTH model has no UT1, precession or nutation). The provisional model is measured too:
 * Moon 9.6° (no libration), Earth 0.25°.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { EphemerisEvaluator } from "../../lib/astro/contract";
import { createDe440EphemerisService } from "../../lib/astro/de440Ephemeris";
import { parseDe440Kernel } from "../../lib/astro/de440Spk";
import ref from "../../../scripts/flight/horizons-sub-points.json";
import { composeDe440Evaluator, de440sRequest } from "./flightEphemeris";
import { PROVISIONAL_BODIES, provisionalEphemerisService } from "./provisionalEphemerisService";
import { EARTH_FLATTENING, subObserverPoint, surfaceAngleDeg, type SubPoint } from "./subObserverPoint";

const KERNEL_PATH = `${process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris"}/de440s.bsp`;
const DAY_S = 86400;
type Row = { jdTt: number; lonDeg: number; latDeg: number };
const cases = ref.cases as unknown as Record<"moon-sub-earth" | "earth-sub-moon", { rows: Row[] }>;
const tdbOf = (r: Row) => (r.jdTt - 2451545) * DAY_S; // TDB − TT < 2 ms, ignored

/** windows covering each 30-day span of the reference */
const spans = () => {
  const ts = cases["moon-sub-earth"].rows.map(tdbOf);
  const cut = ts.findIndex((t, i) => i > 0 && t - ts[i - 1]! > 10 * DAY_S);
  return [ts.slice(0, cut), ts.slice(cut)].map((s) => ({ start: s[0]! - DAY_S, end: s[s.length - 1]! + DAY_S }));
};
const request = (s: { start: number; end: number }) => ({
  start: { scale: "TDB" as const, secondsSinceJ2000: s.start },
  end: { scale: "TDB" as const, secondsSinceJ2000: s.end },
  bodyIds: [...PROVISIONAL_BODIES],
  frame: "ECLIPJ2000" as const,
  center: { bodyId: "earth" },
});

async function errors(build: (req: ReturnType<typeof request>) => Promise<EphemerisEvaluator>) {
  const evs = await Promise.all(spans().map((s) => build(request(s)).then((ev) => ({ s, ev }))));
  const evAt = (t: number) => evs.find(({ s }) => t >= s.start && t <= s.end)!.ev;
  const measure = (rows: Row[], target: string, observer: string, f = 0) =>
    rows.map((r) => {
      const t = tdbOf(r);
      const p = subObserverPoint(evAt(t), target, observer, t, f);
      return { t, err: surfaceAngleDeg(p, r as SubPoint), p, ref: r };
    });
  return { moon: measure(cases["moon-sub-earth"].rows, "moon", "earth"), earth: measure(cases["earth-sub-moon"].rows, "earth", "moon", EARTH_FLATTENING) };
}
const max = (xs: { err: number }[]) => Math.max(...xs.map((x) => x.err));

describe("sub-observer points vs Horizons", () => {
  it("DE440 window with PCK00011 orientation: Moon sub-Earth point within 1°", async () => {
    if (!existsSync(KERNEL_PATH)) return;
    const kernel = parseDe440Kernel(readFileSync(KERNEL_PATH));
    const svc = createDe440EphemerisService(kernel);
    const e = await errors(async (req) => composeDe440Evaluator(await svc.prepareWindow(de440sRequest(req)), await provisionalEphemerisService.prepareWindow(req), req.bodyIds));
    console.log(`PCK00011: Moon max ${max(e.moon).toFixed(4)}°, Earth max ${max(e.earth).toFixed(4)}°`);
    expect(max(e.moon)).toBeLessThan(1);
    expect(max(e.earth)).toBeLessThan(0.1);
  });

  it("provisional model, for the record (no libration: the Moon's +X always points at the Earth)", async () => {
    const e = await errors((req) => provisionalEphemerisService.prepareWindow(req));
    console.log(`provisional: Moon max ${max(e.moon).toFixed(3)}°, Earth max ${max(e.earth).toFixed(3)}°`);
    expect(max(e.moon)).toBeGreaterThan(1);
  });
});
