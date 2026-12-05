/**
 * F7-d check, part 1 (Node): run the page's DE440 free-return module (app/components/flight/freeReturnDe440.ts)
 * against a local de440s kernel and compare its events with Codex's closure report
 * (docs/handoff/f7-apollo-free-return-closure-report.json: the independent CSPICE/SciPy event roots).
 * Criteria: event times within 0.01 s of the report; perilune and perigee altitudes within 1 m of 250 km / 45 km.
 * Usage: npx tsx scripts/flight/free-return-de440-check.mts [out.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../../app/lib/astro/de440Asset.ts") as typeof import("../../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../../app/lib/astro/de440Ephemeris.ts") as typeof import("../../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../../app/lib/astro/de440Spk.ts") as typeof import("../../app/lib/astro/de440Spk");
const { prepareFreeReturnDe440 } = require("../../app/components/flight/freeReturnDe440.ts") as typeof import("../../app/components/flight/freeReturnDe440");

const root = join(import.meta.dirname, "..", "..");
const fixture = JSON.parse(readFileSync(join(root, "app/lib/flight/fixtures/apollo-free-return.json"), "utf8"));
const report = JSON.parse(readFileSync(join(root, "docs/handoff/f7-apollo-free-return-closure-report.json"), "utf8"));
const kernel = parseDe440Kernel(readFileSync(process.env.DE440S ?? "D:/SolarSimData/ephemeris/de440s.bsp"));
const service = { prepareWindow: async (request: any) => new De440Evaluator(kernel, { ...request, center: "SSB" }, DE440S_METADATA.revision) };
const fr = await prepareFreeReturnDe440(fixture, service as any);
const ref = report.reference.events;
const refOf = { "lunar-perilune": ref.perilune, "earth-interface-in": ref.interfaceIn, "earth-perigee": ref.perigee, "earth-interface-out": ref.interfaceOut } as Record<string, any>;
const rows = fr.events.filter((e) => refOf[e.kind]).map((e) => {
  const r = refOf[e.kind];
  return { kind: e.kind, pageTimeS: e.timeS, refTimeS: r.timeS, dtS: e.timeS - r.timeS, pageAltitudeKm: e.altitudeKm, refAltitudeKm: r.altitudeKm,
    dAltitudeM: (e.altitudeKm - r.altitudeKm) * 1000, pageSpeedKmPerSec: e.speedKmPerSec, pageFlightPathAngleDeg: e.flightPathAngleDeg, refFlightPathAngleDeg: r.flightPathAngleDeg };
});
const pass = rows.every((r) => Math.abs(r.dtS) < 0.01 && Math.abs(r.dAltitudeM) < 1);
const out = { propagationMsNode: fr.propagationMs, diagnostics: fr.diagnostics, samples: fr.times.length, rows, pass };
console.log(JSON.stringify(out, null, 1));
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(out, null, 1) + "\n");
