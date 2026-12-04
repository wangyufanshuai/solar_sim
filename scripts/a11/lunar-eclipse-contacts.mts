/**
 * 美 7-b acceptance: contact times of the 2025-03-14 total lunar eclipse from DE440 with the
 * renderer's Earth shadow (Danjon radius EARTH_SHADOW_RADIUS_KM, app/lib/eclipseShadow.ts),
 * compared with NASA's table (LE2025Mar14T.pdf, Espenak; ΔT = 75 s, Danjon rule).
 *
 * Method: shadow axis a = (E − S)/|E − S|. For the Moon, x = (M − E)·a is the distance along the
 * axis and ρ its distance from the axis. Cone radii at x (similar triangles, Earth radius R_e =
 * EARTH_SHADOW_RADIUS_KM, Sun radius R_s): umbra r_u = R_e − x (R_s − R_e)/|E − S|, penumbra
 * r_p = R_e + x (R_s + R_e)/|E − S|. Contacts: P1/P4 at ρ = r_p + R_m, U1/U4 at ρ = r_u + R_m,
 * U2/U3 at ρ = r_u − R_m (R_m = 1737.4 km), each found by bisection to 0.01 s.
 * Two variants: "geometric" uses all positions at one instant (as the renderer does); "light time"
 * casts the shadow from Earth at t − |M − E|/c (and the Sun at a further −|E − S|/c), and reports
 * the time the event is seen from Earth's centre, t + |M − E|/c.
 * Cross-check: at each geometric contact the renderer's own CPU function eclipseVisibility is
 * evaluated at the Moon limb point that touches the cone (expected 1 at P contacts, 0 at U).
 *
 * Usage: npx tsx scripts/a11/lunar-eclipse-contacts.mts  (needs D:\SolarSimData\ephemeris\de440s.bsp)
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../../app/lib/astro/de440Spk") as typeof import("../../app/lib/astro/de440Spk");
const { De440EphemerisService } = require("../../app/lib/astro/de440Ephemeris") as typeof import("../../app/lib/astro/de440Ephemeris");
const ecl = require("../../app/lib/eclipseShadow") as typeof import("../../app/lib/eclipseShadow");

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V) => Math.sqrt(dot(a, a));

const C = 299792.458;
const R_S = ecl.BODY_RADIUS_KM.sun ?? 695700;
const R_E = ecl.EARTH_SHADOW_RADIUS_KM;
const R_M = 1737.4;
const DELTA_T = 75;
const J2000 = Date.parse("2000-01-01T12:00:00Z");
const utSec = (iso: string) => (Date.parse(iso) - J2000) / 1000;
const isoOf = (ut: number) => new Date(J2000 + ut * 1000).toISOString().slice(11, 22);

const NASA: Record<string, string> = {
  P1: "2025-03-14T03:57:24Z", U1: "2025-03-14T05:09:33Z", U2: "2025-03-14T06:25:59Z",
  U3: "2025-03-14T07:31:23Z", U4: "2025-03-14T08:47:48Z", P4: "2025-03-14T10:00:01Z",
};

const kernel = parseDe440Kernel(readFileSync("D:\\SolarSimData\\ephemeris\\de440s.bsp"));
const svc = new De440EphemerisService(kernel);
const t0 = utSec("2025-03-14T02:00:00Z") + DELTA_T, t1 = utSec("2025-03-14T11:00:00Z") + DELTA_T;
const ev = await svc.prepareWindow({
  start: { scale: "TDB", secondsSinceJ2000: t0 - 3600 }, end: { scale: "TDB", secondsSinceJ2000: t1 + 3600 },
  bodyIds: ["sun", "earth", "moon"], frame: "ICRF", center: "SSB",
});
// TT − TDB (< 2 ms) is ignored
const pos = (id: string, tdb: number) => ev.bodyState(id, { scale: "TDB", secondsSinceJ2000: tdb }, "ICRF", "SSB").posKm as V;

type Geo = { S: V; E: V; M: V };
function geometry(tdb: number, lightTime: boolean): Geo {
  const M = pos("moon", tdb);
  if (!lightTime) return { S: pos("sun", tdb), E: pos("earth", tdb), M };
  const lt = len(sub(M, pos("earth", tdb))) / C;
  const E = pos("earth", tdb - lt);
  const S = pos("sun", tdb - lt - len(sub(E, pos("sun", tdb - lt))) / C);
  return { S, E, M };
}
function cone({ S, E, M }: Geo) {
  const axis = sub(E, S), dSE = len(axis), a = mul(axis, 1 / dSE);
  const m = sub(M, E), x = dot(m, a), perp = sub(m, mul(a, x)), rho = len(perp);
  return { rho, u: mul(perp, 1 / rho), ru: R_E - (x * (R_S - R_E)) / dSE, rp: R_E + (x * (R_S + R_E)) / dSE };
}
const f: Record<string, (g: ReturnType<typeof cone>) => number> = {
  P: (g) => g.rho - (g.rp + R_M), U1: (g) => g.rho - (g.ru + R_M), U2: (g) => g.rho - (g.ru - R_M),
};
function root(fn: (t: number) => number, a: number, b: number) {
  let fa = fn(a);
  if (fa * fn(b) > 0) throw new Error("no sign change");
  while (b - a > 0.01) { const m = 0.5 * (a + b), fm = fn(m); if (fm * fa > 0) { a = m; fa = fm; } else b = m; }
  return 0.5 * (a + b);
}
// greatest eclipse (minimum ρ) by golden-section search, then contacts on both sides
function contacts(lightTime: boolean) {
  const g = (t: number) => cone(geometry(t, lightTime));
  let a = t0, b = t1;
  for (let i = 0; i < 80; i++) { const m1 = a + 0.382 * (b - a), m2 = a + 0.618 * (b - a); if (g(m1).rho < g(m2).rho) b = m2; else a = m1; }
  const tm = 0.5 * (a + b);
  const out: Record<string, number> = {};
  const pairs: [string, string, (c: ReturnType<typeof cone>) => number][] = [["P1", "P4", f.P], ["U1", "U4", f.U1], ["U2", "U3", f.U2]];
  for (const [first, last, fn] of pairs) {
    out[first] = root((t) => fn(g(t)), t0, tm);
    out[last] = root((t) => fn(g(t)), tm, t1);
  }
  const seen = (tdb: number) => (lightTime ? tdb + len(sub(pos("moon", tdb), pos("earth", tdb))) / C : tdb) - DELTA_T;
  return { greatest: seen(tm), rhoMin: g(tm).rho, ut: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, seen(v)])), tdb: out };
}

const geo = contacts(false), lt = contacts(true);
const rows = Object.keys(NASA).map((k) => {
  const ref = utSec(NASA[k]);
  return { contact: k, nasa: NASA[k].slice(11, 19), geometric: isoOf(geo.ut[k]), dGeoS: +(geo.ut[k] - ref).toFixed(1), lightTime: isoOf(lt.ut[k]), dLtS: +(lt.ut[k] - ref).toFixed(1) };
});
console.table(rows);
console.log("greatest eclipse UT geometric", isoOf(geo.greatest), "light time", isoOf(lt.greatest), "(NASA 06:58:41 UT = 06:59:56.2 TD − 75 s)");

// renderer cross-check at the geometric contacts
const check = Object.entries(geo.tdb).map(([k, tdb]) => {
  const G = geometry(tdb, false), c = cone(G);
  const limb = k.startsWith("U") && (k === "U2" || k === "U3") ? add(G.M, mul(c.u, R_M)) : add(G.M, mul(c.u, -R_M));
  const vis = ecl.eclipseVisibility(limb, G.S, R_S, [{ center: G.E, radiusKm: R_E }]);
  return { contact: k, expected: k.startsWith("P") ? 1 : 0, visibilityAtLimb: +vis[1].toFixed(4) };
});
console.table(check);

const maxGeo = Math.max(...rows.map((r) => Math.abs(r.dGeoS))), maxLt = Math.max(...rows.map((r) => Math.abs(r.dLtS)));
console.log(`max |Δ| geometric ${maxGeo.toFixed(1)} s, light time ${maxLt.toFixed(1)} s; criterion < 60 s:`, maxGeo < 60 && maxLt < 60 ? "PASS" : "FAIL");
mkdirSync("docs/screenshots/m7b-lunar-eclipse", { recursive: true });
writeFileSync("docs/screenshots/m7b-lunar-eclipse/contacts-2025-03-14.json", JSON.stringify({
  reference: "NASA LE2025Mar14T.pdf (eclipse.gsfc.nasa.gov), ΔT 75 s, Danjon rule", ephemeris: "DE440s",
  shadowRadiusKm: R_E, sunRadiusKm: R_S, moonRadiusKm: R_M, rows, rendererCheck: check, maxAbsGeometricS: maxGeo, maxAbsLightTimeS: maxLt,
}, null, 2) + "\n");
