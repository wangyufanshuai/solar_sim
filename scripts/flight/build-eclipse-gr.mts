/**
 * Roadmap S8 ① (Claude): the star field around the eclipsed Sun for /flight/gr
 * (app/components/flight/EclipseDeflectionView.tsx), for three historical sites.
 *
 * Sun and Moon: DE440 (de440s.bsp under SOLAR_SIM_EPHEMERIS_DIR, default D:/SolarSimData/ephemeris),
 * astrometric directions from the observer: light time iterated (Sun ≈ 499 s, Moon ≈ 1.3 s) on
 * SSB-centred states, then the site vector subtracted. Aberration is not applied to anything (it
 * moves Sun, Moon and stars together; its differential part across the 3.5° field is < 0.4″ and is
 * not part of the bending; the page says so).
 * Site: WGS84 geodetic → Earth body-fixed, rotated to ICRF with the NAIF IAU Earth model
 * (app/lib/astro/iauOrientation.ts) evaluated at UT1 (approximation: no precession–nutation series,
 * no polar motion; this places the site to a few hundred metres, which moves the Moon by < 1″).
 * Time: the preset is given in UT1; TT = UT1 + ΔT (tabulated value below), TDB − TT (< 2 ms) ignored.
 * Mid-eclipse: minimum of the topocentric Sun–Moon separation (golden section). Second and third
 * contact: separation = Moon radius − Sun radius (bisection), Moon radius k = 0.272281 Earth radii (1736.6 km, the value eclipse
 * predictions use for second/third contact), Sun 6.957e5 km.
 *
 * Stars: tools/asset-cache/hygdata_v41.csv (HYG v4.1, CC BY-SA 4.0), positions at J2000 moved to
 * the eclipse date with their proper motions, linearly in RA·cos δ and δ (approximation: radial
 * velocity and perspective acceleration ignored, < 0.001″ for these stars over 98 yr).
 * Kept: V ≤ 9 within FIELD_DEG of the Sun centre, minus the stars behind the Moon's disk (elongation
 * below the larger of the Sun's and Moon's radii plus 10″: hidden, and a ray through the Sun is not bent
 * by the exterior formula).
 *
 *   npx tsx scripts/flight/build-eclipse-gr.mts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../../app/lib/astro/de440Spk") as typeof import("../../app/lib/astro/de440Spk");
const { De440EphemerisService } = require("../../app/lib/astro/de440Ephemeris") as typeof import("../../app/lib/astro/de440Ephemeris");
const { iauRotation } = require("../../app/lib/astro/iauOrientation") as typeof import("../../app/lib/astro/iauOrientation");

type V3 = [number, number, number];
const OUT = "app/components/flight/data/eclipse-gr.json";
const FIELD_DEG = 3.5;
const V_LIMIT = 9;
const C_KM_S = 299792.458;
const MOON_RADIUS_KM = 0.272281 * 6378.137; // k used for umbral contacts in NASA/Espenak predictions (limb valleys)
const SUN_RADIUS_KM = 695700;
const DAY = 86400;
const R = Math.PI / 180;

type Preset = { id: string; title: string; site: string; latDeg: number; lonDeg: number; heightM: number; ut1Guess: string; deltaT: number; note: string };
const PRESETS: Preset[] = [
  { id: "2017-casper", title: "2017-08-21 · Casper, Wyoming", site: "Casper, WY", latDeg: 42.8666, lonDeg: -106.3131, heightM: 1560,
    ut1Guess: "2017-08-21T17:43:00Z", deltaT: 69.0, note: "轩辕十四（Regulus）离日心约 1.3°；2017 年业余天文学者重做 1919 年检验用的就是这片星场" },
  { id: "1919-sobral", title: "1919-05-29 · Sobral, Brazil", site: "Sobral", latDeg: -3.6889, lonDeg: -40.3497, heightM: 70,
    ut1Guess: "1919-05-29T11:58:00Z", deltaT: 21.0, note: "太阳位于毕星团前方；格林尼治天文台远征队（Crommelin、Davidson）" },
  { id: "1919-principe", title: "1919-05-29 · Príncipe", site: "Roça Sundy, Príncipe", latDeg: 1.665, lonDeg: 7.386, heightM: 150,
    ut1Guess: "1919-05-29T14:13:00Z", deltaT: 21.0, note: "Eddington 与 Cottingham，隔着云层拍摄" },
];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => { const l = len(a); return [a[0] / l, a[1] / l, a[2] / l]; };
const sep = (a: V3, b: V3) => {
  const c: V3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return Math.atan2(len(c), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
};
const raDec = (u: V3) => ({ ra: ((Math.atan2(u[1], u[0]) / R) + 360) % 360, dec: Math.asin(u[2]) / R });
const fromRaDec = (raDeg: number, decDeg: number): V3 =>
  [Math.cos(decDeg * R) * Math.cos(raDeg * R), Math.cos(decDeg * R) * Math.sin(raDeg * R), Math.sin(decDeg * R)];
const secondsSinceJ2000 = (iso: string) => (Date.parse(iso) - Date.parse("2000-01-01T12:00:00Z")) / 1000;

/** WGS84 geodetic → Earth body-fixed, km */
function siteBodyFixed(latDeg: number, lonDeg: number, heightM: number): V3 {
  const a = 6378.137, f = 1 / 298.257223563, e2 = f * (2 - f);
  const lat = latDeg * R, lon = lonDeg * R, h = heightM / 1000;
  const n = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  return [(n + h) * Math.cos(lat) * Math.cos(lon), (n + h) * Math.cos(lat) * Math.sin(lon), (n * (1 - e2) + h) * Math.sin(lat)];
}

const kernel = parseDe440Kernel(readFileSync((process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris") + "/de440s.bsp"));
const service = new De440EphemerisService(kernel);

async function eclipse(p: Preset) {
  const ut0 = secondsSinceJ2000(p.ut1Guess);
  const ev = await service.prepareWindow({
    start: { scale: "TDB", secondsSinceJ2000: ut0 + p.deltaT - DAY }, end: { scale: "TDB", secondsSinceJ2000: ut0 + p.deltaT + DAY },
    bodyIds: ["sun", "earth", "moon"], frame: "ICRF", center: "SSB",
  });
  const pos = (id: string, tdb: number) => ev.bodyState(id, { scale: "TDB", secondsSinceJ2000: tdb }, "ICRF", "SSB").posKm as V3;
  const site = siteBodyFixed(p.latDeg, p.lonDeg, p.heightM);
  /** topocentric astrometric vectors (km) of Sun and Moon at UT1 seconds ut */
  const at = (ut: number) => {
    const tdb = ut + p.deltaT;
    const m = iauRotation("earth", ut).matrix;
    const obs: V3 = [...pos("earth", tdb)] as V3;
    for (let i = 0; i < 3; i++) obs[i] += m[3 * i]! * site[0] + m[3 * i + 1]! * site[1] + m[3 * i + 2]! * site[2];
    const seen = (id: string) => {
      let v = sub(pos(id, tdb), obs);
      for (let k = 0; k < 3; k++) v = sub(pos(id, tdb - len(v) / C_KM_S), obs);
      return v;
    };
    return { sun: seen("sun"), moon: seen("moon") };
  };
  const separation = (ut: number) => { const s = at(ut); return sep(unit(s.sun), unit(s.moon)); };
  // coarse scan ±90 min, then golden section on the bracket
  let best = ut0;
  for (let t = ut0 - 5400; t <= ut0 + 5400; t += 30) if (separation(t) < separation(best)) best = t;
  let lo = best - 30, hi = best + 30;
  const g = (Math.sqrt(5) - 1) / 2;
  while (hi - lo > 1e-3) {
    const a = hi - g * (hi - lo), b = lo + g * (hi - lo);
    if (separation(a) < separation(b)) hi = b; else lo = a;
  }
  const mid = (lo + hi) / 2;
  const s = at(mid);
  const sunR = Math.asin(SUN_RADIUS_KM / len(s.sun)), moonR = Math.asin(MOON_RADIUS_KM / len(s.moon));
  const margin = (ut: number) => { const v = at(ut); return Math.asin(MOON_RADIUS_KM / len(v.moon)) - Math.asin(SUN_RADIUS_KM / len(v.sun)) - sep(unit(v.sun), unit(v.moon)); };
  if (!(margin(mid) > 0)) throw new Error(`${p.id}: not total at the site (margin ${margin(mid)})`);
  const contact = (outside: number) => {
    let a = mid, b = outside;
    while (Math.abs(b - a) > 1e-3) { const c = (a + b) / 2; if (margin(c) > 0) a = c; else b = c; }
    return (a + b) / 2;
  };
  const c2 = contact(mid - 600), c3 = contact(mid + 600);
  const sunU = unit(s.sun), moonU = unit(s.moon);
  return {
    ut1: new Date(Date.parse("2000-01-01T12:00:00Z") + mid * 1000).toISOString().replace(/\.\d+Z$/, "Z"),
    sun: { ...raDec(sunU), distanceKm: Math.round(len(s.sun)), radiusArcsec: +(sunR / R * 3600).toFixed(2) },
    moon: { ...raDec(moonU), distanceKm: Math.round(len(s.moon)), radiusArcsec: +(moonR / R * 3600).toFixed(2) },
    sunMoonSeparationArcsec: +(sep(sunU, moonU) / R * 3600).toFixed(2),
    totalitySeconds: +(c3 - c2).toFixed(1),
    sunU,
    epochYear: 2000 + (mid + p.deltaT) / (365.25 * DAY),
  };
}

// HYG
const splitCsv = (line: string) => [...line.matchAll(/("([^"]*)"|[^,]*)(,|$)/g)].slice(0, -1).map((m) => m[2] ?? m[1]);
const lines = readFileSync("tools/asset-cache/hygdata_v41.csv", "utf8").split(/\r?\n/).filter(Boolean);
const head = splitCsv(lines[0]!);
const col = (n: string) => { const i = head.indexOf(n); if (i < 0) throw new Error(`HYG column ${n} missing`); return i; };
const C = Object.fromEntries(["id", "hip", "hd", "proper", "ra", "dec", "pmra", "pmdec", "mag", "ci", "bayer", "flam", "con"].map((n) => [n, col(n)]));
type Star = { hip: string; hd: string; name: string; ra: number; dec: number; pmra: number; pmdec: number; V: number; bv: number | null };
const catalogue: Star[] = [];
for (const line of lines.slice(1)) {
  const f = splitCsv(line);
  if (f[C.id] === "0" || f[C.mag] === "" || !(Number(f[C.mag]) <= V_LIMIT)) continue;
  const label = f[C.proper] || (f[C.bayer] ? `${f[C.bayer]} ${f[C.con]}` : f[C.flam] ? `${f[C.flam]} ${f[C.con]}` : "");
  catalogue.push({
    hip: f[C.hip]!, hd: f[C.hd]!, name: label,
    ra: Number(f[C.ra]) * 15, dec: Number(f[C.dec]), pmra: Number(f[C.pmra]) || 0, pmdec: Number(f[C.pmdec]) || 0,
    V: Number(f[C.mag]), bv: f[C.ci]!.trim() === "" ? null : Number(f[C.ci]),
  });
}

const out = [];
for (const p of PRESETS) {
  const e = await eclipse(p);
  const years = e.epochYear - 2000;
  const stars = [];
  const hidden: string[] = [];
  const hiddenRad = (Math.max(e.sun.radiusArcsec, e.moon.radiusArcsec) + 10) / 3600 * R;
  for (const s of catalogue) {
    const dec = s.dec + (s.pmdec * years) / 3.6e6;
    const ra = s.ra + (s.pmra * years) / 3.6e6 / Math.cos(s.dec * R);
    const u = fromRaDec(ra, dec);
    const th = sep(u, e.sunU);
    if (th > FIELD_DEG * R || th < hiddenRad) { if (th < hiddenRad) hidden.push(s.name || `HIP ${s.hip}`); continue; }
    stars.push({ name: s.name || (s.hip ? `HIP ${s.hip}` : `HD ${s.hd}`), hip: s.hip ? Number(s.hip) : null, V: s.V, bv: s.bv,
      ra: +ra.toFixed(9), dec: +dec.toFixed(9), elongationDeg: +(th / R).toFixed(4) });
  }
  stars.sort((a, b) => a.V - b.V);
  const { sunU: _u, epochYear, ...rest } = e;
  out.push({ id: p.id, title: p.title, site: p.site, latDeg: p.latDeg, lonDeg: p.lonDeg, heightM: p.heightM, deltaT: p.deltaT, note: p.note,
    epochYear: +epochYear.toFixed(4), ...rest,
    sun: { ...rest.sun, ra: +rest.sun.ra.toFixed(9), dec: +rest.sun.dec.toFixed(9) },
    moon: { ...rest.moon, ra: +rest.moon.ra.toFixed(9), dec: +rest.moon.dec.toFixed(9) },
    stars });
  console.log(`${p.id}: mid ${e.ut1} UT1, totality ${e.totalitySeconds} s, Sun–Moon ${e.sunMoonSeparationArcsec}″, ${stars.length} stars, ${hidden.length} behind the Moon [${hidden.join(", ")}] (nearest ${stars.reduce((m, s) => Math.min(m, s.elongationDeg), 99).toFixed(3)}°)`);
}

writeFileSync(OUT, JSON.stringify({
  source: "DE440 (de440s.bsp) for Sun and Moon; HYG v4.1 (CC BY-SA 4.0) stars, proper motion applied; scripts/flight/build-eclipse-gr.mts",
  fieldDeg: FIELD_DEG, vLimit: V_LIMIT, presets: out,
}, null, 1) + "\n");
console.log(`wrote ${OUT}`);
