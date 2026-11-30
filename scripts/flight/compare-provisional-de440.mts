/**
 * Roadmap F2 / C3: angular difference, seen from Earth, between the provisional /flight ephemeris
 * and DE440s for the bodies /flight draws, at one TDB instant.
 *
 *   SOLAR_SIM_EPHEMERIS_DIR=D:\SolarSimData\ephemeris npx tsx scripts/flight/compare-provisional-de440.mts <tdbSeconds> [out.json]
 *
 * Geocentric ECLIPJ2000 positions from both evaluators; angle = |Δr| / |r_DE440| (small angle).
 * Mars and the outer planets are DE440s system barycentres (bodyCatalog.ts), as /flight draws them.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as DeEph from "../../app/lib/astro/de440Ephemeris";
import * as DeSpk from "../../app/lib/astro/de440Spk";
import * as Prov from "../../app/components/flight/provisionalEphemerisService";
import * as FlightEph from "../../app/components/flight/flightEphemeris";

// tsx loads these TypeScript modules as CommonJS; the named exports sit on `default`
const named = <T,>(m: T): T => ((m as { default?: T }).default ?? m);
const { createDe440EphemerisService } = named(DeEph);
const { parseDe440Kernel } = named(DeSpk);
const { PROVISIONAL_BODIES, provisionalEphemerisService } = named(Prov);
const { isBarycenterProxy } = named(FlightEph);

const tdb = Number(process.argv[2]);
const out = process.argv[3];
const dir = process.env.SOLAR_SIM_EPHEMERIS_DIR;
if (!Number.isFinite(tdb) || !dir) throw new Error("usage: SOLAR_SIM_EPHEMERIS_DIR=… compare-provisional-de440.mts <tdbSeconds> [out.json]");

const request = {
  start: { scale: "TDB" as const, secondsSinceJ2000: tdb - 1 },
  end: { scale: "TDB" as const, secondsSinceJ2000: tdb + 1 },
  bodyIds: [...PROVISIONAL_BODIES],
  frame: "ECLIPJ2000" as const,
  center: { bodyId: "earth" },
};
const kernel = parseDe440Kernel(readFileSync(join(dir, "de440s.bsp")));
const de = await createDe440EphemerisService(kernel).prepareWindow(request);
const pv = await provisionalEphemerisService.prepareWindow(request);
const t = { scale: "TDB" as const, secondsSinceJ2000: tdb };
const rows = ["sun", "moon", "mercury", "venus", "mars", "jupiter", "saturn", "uranus", "neptune"].map((id) => {
  const a = de.bodyState(id, t, "ECLIPJ2000", { bodyId: "earth" }).posKm;
  const b = pv.bodyState(id, t, "ECLIPJ2000", { bodyId: "earth" }).posKm;
  const dKm = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  return { id, de440Target: isBarycenterProxy(id) ? "system-barycenter" : "body", diffKm: dKm, angleArcmin: ((dKm / Math.hypot(...a)) * 180 * 60) / Math.PI };
});
console.table(rows.map((r) => ({ ...r, diffKm: Math.round(r.diffKm), angleArcmin: r.angleArcmin.toFixed(3) })));
if (out) writeFileSync(out, JSON.stringify({ tdbSeconds: tdb, provisionalRevision: pv.window.revision, de440Revision: de.window.revision, rows }, null, 2) + "\n");
