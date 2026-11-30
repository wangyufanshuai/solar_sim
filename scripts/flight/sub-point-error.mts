/**
 * Roadmap F2 / C2 evidence: error of the sub-Earth point on the Moon and the sub-Moon point on the
 * Earth, as /flight orients its textures, against JPL Horizons (horizons-sub-points.json), for the
 * DE440 window with PCK00011 orientation and for the provisional model. Splits each error into
 * east-west (Δlon · cos lat) and north-south (Δlat) parts. The Earth's latitude is the geodetic
 * latitude of the point where the line to its centre meets the ellipsoid (Horizons' convention,
 * subObserverPoint.ts); the north-south error with the plain direction latitude is also reported,
 * which is what shows the convention.
 *
 *   npx tsx scripts/flight/sub-point-error.mts [out.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { EphemerisEvaluator } from "../../app/lib/astro/contract";
// app/ is compiled as CommonJS by tsx (package.json has no "type"), so take the namespace objects
import * as de440EphNs from "../../app/lib/astro/de440Ephemeris";
import * as spkNs from "../../app/lib/astro/de440Spk";
import * as flightEphNs from "../../app/components/flight/flightEphemeris";
import * as provNs from "../../app/components/flight/provisionalEphemerisService";
import * as subNs from "../../app/components/flight/subObserverPoint";

const ns = <T,>(m: T): T => (m as unknown as { default?: T }).default ?? m;
const { createDe440EphemerisService } = ns(de440EphNs);
const { parseDe440Kernel } = ns(spkNs);
const { composeDe440Evaluator, de440sRequest } = ns(flightEphNs);
const { PROVISIONAL_BODIES, provisionalEphemerisService } = ns(provNs);
const { EARTH_FLATTENING, subObserverPoint, surfaceAngleDeg } = ns(subNs);

const out = process.argv[2] ?? "docs/handoff/screenshots/c2/sub-point-error.json";
const KERNEL_PATH = `${process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris"}/de440s.bsp`;
const DAY_S = 86400, D = Math.PI / 180;
type Row = { jdTt: number; lonDeg: number; latDeg: number };
const ref = JSON.parse(readFileSync("scripts/flight/horizons-sub-points.json", "utf8")) as { cases: Record<string, { rows: Row[] }> };
const tdbOf = (r: Row) => (r.jdTt - 2451545) * DAY_S;

const moonRows = ref.cases["moon-sub-earth"]!.rows, earthRows = ref.cases["earth-sub-moon"]!.rows;
const ts = moonRows.map(tdbOf);
const cut = ts.findIndex((t, i) => i > 0 && t - ts[i - 1]! > 10 * DAY_S);
const spans = [ts.slice(0, cut), ts.slice(cut)].map((s) => ({ start: s[0]! - DAY_S, end: s[s.length - 1]! + DAY_S }));
const request = (s: { start: number; end: number }) => ({
  start: { scale: "TDB" as const, secondsSinceJ2000: s.start }, end: { scale: "TDB" as const, secondsSinceJ2000: s.end },
  bodyIds: [...PROVISIONAL_BODIES], frame: "ECLIPJ2000" as const, center: { bodyId: "earth" },
});

const wrap = (x: number) => ((x + 540) % 360) - 180;
const stats = (xs: number[]) => {
  const a = xs.map(Math.abs).sort((p, q) => p - q);
  return { max: a[a.length - 1]!, median: a[Math.floor(a.length / 2)]!, rms: Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length) };
};

async function measure(label: string, build: (req: ReturnType<typeof request>) => Promise<EphemerisEvaluator>) {
  const evs = await Promise.all(spans.map(async (s) => ({ s, ev: await build(request(s)) })));
  const evAt = (t: number) => evs.find(({ s }) => t >= s.start && t <= s.end)!.ev;
  const one = (rows: Row[], target: string, observer: string, oblate: boolean) => {
    const r = rows.map((row) => {
      const t = tdbOf(row);
      const p = subObserverPoint(evAt(t), target, observer, t, oblate ? EARTH_FLATTENING : 0);
      const direction = subObserverPoint(evAt(t), target, observer, t, 0);
      return {
        total: surfaceAngleDeg(p, row),
        eastWest: wrap(p.lonDeg - row.lonDeg) * Math.cos(row.latDeg * D),
        northSouth: p.latDeg - row.latDeg,
        northSouthIfDirectionLat: oblate ? direction.latDeg - row.latDeg : null,
      };
    });
    return {
      epochs: r.length,
      totalDeg: stats(r.map((x) => x.total)),
      eastWestDeg: stats(r.map((x) => x.eastWest)),
      northSouthDeg: stats(r.map((x) => x.northSouth)),
      ...(oblate ? { northSouthIfDirectionLatDeg: stats(r.map((x) => x.northSouthIfDirectionLat!)) } : {}),
    };
  };
  const res = { moonSubEarth: one(moonRows, "moon", "earth", false), earthSubMoon: one(earthRows, "earth", "moon", true) };
  console.log(label, JSON.stringify(res));
  return res;
}

const svc = createDe440EphemerisService(parseDe440Kernel(readFileSync(KERNEL_PATH)));
const result = {
  reference: "JPL Horizons quantity 14 (MOON_ME / ITRF93, DE441), 122 epochs: 2000-01-01..31 and 2022-11-01..12-01 every 12 h TT",
  pck00011: await measure("pck00011", async (req) => composeDe440Evaluator(await svc.prepareWindow(de440sRequest(req)), await provisionalEphemerisService.prepareWindow(req), req.bodyIds)),
  provisional: await measure("provisional", (req) => provisionalEphemerisService.prepareWindow(req)),
};
writeFileSync(out, JSON.stringify(result, null, 2));
