/**
 * 美 7 / A11: shadows of all four Galilean moons on Jupiter, the app's N-body positions vs JPL
 * Horizons (extends io-shadow-timing.mts, which covers Io alone over three days).
 *
 * For each moon M and each sample time the shadow axis is the line through M along the Sun
 * direction seen from Jupiter (parallel rays, as in io-shadow-timing.mts). From it:
 *   f(t) = (distance of Jupiter's centre from the axis) − R_J, with R_J = 69 911 km (mean radius,
 *          as in the renderer), defined only while M is on the sunward side.
 * Two kinds of event, found the same way on both sides:
 *   - ingress / egress: f crosses 0 (the shadow centre touches the limb), linear interpolation
 *     between samples;
 *   - shadow conjunction: a local minimum of f on the sunward side (the axis passes closest to
 *     Jupiter's centre), from a parabola through the minimum sample and its two neighbours.
 *     Its time measures the along-track error, its depth f_min the cross-track error. It exists
 *     every orbit, also when the shadow misses Jupiter (Callisto in most seasons).
 * Both sides use the same 5-minute samples and the same interpolation, so the interpolation
 * error is common to both and largely cancels in the difference (approximation, not removed).
 *
 * Reference: Horizons VECTORS, COMMAND 501–504 and 10, CENTER 500@599, ecliptic J2000, TDB,
 * geometric (VEC_CORR NONE), 5-minute steps, 2000-01-20 00:00 – 2000-02-06 00:00 TDB.
 * `--fetch` queries the Horizons API (read only), keeps the raw text in output/a11-horizons/ and
 * writes the events to scripts/a11/horizons-galilean-shadow-events.json; without it that JSON
 * is read.
 *
 * Simulation: SolarSystemPhysics from its J2000 ephemeris, adaptive DP5(4) as in the app, EIH 1PN
 * (the app default), 1-hour warmup chunks, no RK4 fallback allowed.
 *
 * Run from next-web:  npx tsx scripts/a11/galilean-shadow-timing.mts [--fetch]
 * Writes scripts/a11/galilean-shadow-timing-results.json.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { SolarSystemPhysics } = require("../../app/lib/solarSystemPhysics") as typeof import("../../app/lib/solarSystemPhysics");
const { SOLAR_SYSTEM_BODIES } = require("../../app/data/planetsJ2000") as typeof import("../../app/data/planetsJ2000");
const { C_LIGHT, AU_METERS, DAY_SECONDS } = require("../../app/lib/physicalConstants") as typeof import("../../app/lib/physicalConstants");
const { BODY_RADIUS_KM } = require("../../app/lib/eclipseShadow") as typeof import("../../app/lib/eclipseShadow");

type V = [number, number, number];
type Kind = "ingress" | "egress" | "conjunction";
type Event = { kind: Kind; jdTdb: number; fMinKm?: number };

const MOONS = [
  { id: "io", naif: "501" },
  { id: "europa", naif: "502" },
  { id: "ganymede", naif: "503" },
  { id: "callisto", naif: "504" },
] as const;
const R_J = BODY_RADIUS_KM.jupiter!;
const EPOCH_JD = 2451545.0;
const START_JD = 2451563.5; // 2000-01-20 00:00 TDB
const STOP_JD = 2451580.5; // 2000-02-06 00:00 TDB
const STEP_MIN = 5;
const N = Math.round(((STOP_JD - START_JD) * 1440) / STEP_MIN);
const REF_PATH = "scripts/a11/horizons-galilean-shadow-events.json";
const OUT_PATH = "scripts/a11/galilean-shadow-timing-results.json";
const RAW_DIR = "output/a11-horizons";

/** signed distance (km) of the shadow axis from Jupiter's limb; NaN when the moon is anti-sunward */
function axisMinusRadius(m: V, sun: V): number {
  const sl = Math.hypot(...sun);
  const s = sun.map((x) => x / sl) as V;
  const along = m[0] * s[0] + m[1] * s[1] + m[2] * s[2];
  if (along <= 0) return NaN;
  return Math.hypot(m[0] - along * s[0], m[1] - along * s[1], m[2] - along * s[2]) - R_J;
}

function events(jd: number[], f: number[]): Event[] {
  const out: Event[] = [];
  for (let k = 1; k < jd.length; k++) {
    const a = f[k - 1]!, b = f[k]!;
    if (Number.isFinite(a) && Number.isFinite(b) && Math.sign(a) !== Math.sign(b))
      out.push({ kind: a > 0 ? "ingress" : "egress", jdTdb: jd[k - 1]! + ((jd[k]! - jd[k - 1]!) * a) / (a - b) });
    if (k + 1 < jd.length) {
      const c = f[k + 1]!;
      if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && b < a && b <= c) {
        // parabola through (−1, a), (0, b), (1, c): vertex at x = (a − c) / (2 (a − 2b + c))
        const den = a - 2 * b + c;
        const x = den > 0 ? (a - c) / (2 * den) : 0;
        out.push({ kind: "conjunction", jdTdb: jd[k]! + x * (jd[k + 1]! - jd[k]!), fMinKm: b - ((a - c) * (a - c)) / (8 * (den || Infinity)) });
      }
    }
  }
  return out.sort((x, y) => x.jdTdb - y.jdTdb);
}

const fmt = (jd: number) => new Date((jd - 2440587.5) * 86400e3).toISOString().slice(0, 19).replace("T", " ");

async function horizonsVectors(naif: string): Promise<{ jd: number[]; v: V[]; text: string }> {
  const q = new URLSearchParams({
    format: "text", COMMAND: `'${naif}'`, CENTER: "'500@599'", EPHEM_TYPE: "'VECTORS'", OBJ_DATA: "'NO'",
    START_TIME: `'JD ${START_JD}'`, STOP_TIME: `'JD ${STOP_JD}'`, STEP_SIZE: `'${STEP_MIN} m'`,
    REF_PLANE: "'ECLIPTIC'", REF_SYSTEM: "'J2000'", VEC_TABLE: "'1'", VEC_CORR: "'NONE'", OUT_UNITS: "'KM-S'", CSV_FORMAT: "'YES'",
  });
  const res = await fetch(`https://ssd.jpl.nasa.gov/api/horizons.api?${q}`);
  if (!res.ok) throw new Error(`Horizons ${naif}: HTTP ${res.status}`);
  const text = await res.text();
  if (!text.includes("$$SOE")) throw new Error(`Horizons ${naif}: no data\n${text.slice(0, 600)}`);
  const body = text.slice(text.indexOf("$$SOE") + 5, text.indexOf("$$EOE"));
  const jd: number[] = [], v: V[] = [];
  for (const line of body.split("\n")) {
    const c = line.split(",").map((x) => x.trim());
    if (c.length < 5 || !c[0]) continue;
    jd.push(Number(c[0]));
    v.push([Number(c[2]), Number(c[3]), Number(c[4])]);
  }
  if (jd.length !== N + 1) throw new Error(`Horizons ${naif}: ${jd.length} rows, expected ${N + 1}`);
  return { jd, v, text };
}

let reference: Record<string, Event[]>;
if (process.argv.includes("--fetch")) {
  mkdirSync(RAW_DIR, { recursive: true });
  const sun = await horizonsVectors("10");
  writeFileSync(`${RAW_DIR}/horizons-10-wrt-599-5m.txt`, sun.text);
  reference = {};
  for (const m of MOONS) {
    const h = await horizonsVectors(m.naif);
    writeFileSync(`${RAW_DIR}/horizons-${m.naif}-wrt-599-5m.txt`, h.text);
    reference[m.id] = events(h.jd, h.v.map((p, k) => axisMinusRadius(p, sun.v[k]!)));
  }
  writeFileSync(REF_PATH, JSON.stringify({
    source: `JPL Horizons API, VECTORS, COMMAND 501-504 and 10, CENTER 500@599, ecliptic J2000, TDB, geometric, ${STEP_MIN} m steps, ${fmt(START_JD)} to ${fmt(STOP_JD)} TDB; fetched ${new Date().toISOString().slice(0, 10)}`,
    definition: "see header of scripts/a11/galilean-shadow-timing.mts",
    events: reference,
  }, null, 2) + "\n");
} else {
  reference = JSON.parse(readFileSync(REF_PATH, "utf8")).events;
}

const ids = SOLAR_SYSTEM_BODIES.map((b) => b.id);
const iSun = ids.indexOf("sun"), iJup = ids.indexOf("jupiter");
const AU_KM = AU_METERS / 1000;
const started = performance.now();
const p = new SolarSystemPhysics({ forceFixedRk4: false });
p.resetFromEphemeris();
const inv = 1 / (C_LIGHT * C_LIGHT);
const advance = (seconds: number) => {
  if (performance.now() - started > 590_000) throw new Error("resource limit: 600 s");
  const metrics = p.stepSimulatedSeconds(seconds, inv);
  if (metrics.mode !== "dp" || Math.abs(metrics.simSecondsAdvanced - seconds) > 1e-6)
    throw new Error(`fallback/incomplete integration: ${JSON.stringify(metrics)}`);
};
const warmup = (START_JD - EPOCH_JD) * DAY_SECONDS;
for (let t = 0; t < warmup; t += 3600) advance(Math.min(3600, warmup - t));
p.syncPosAu();
const rel = (i: number): V => [0, 1, 2].map((k) => (p.posAu[3 * i + k]! - p.posAu[3 * iJup + k]!) * AU_KM) as V;
const jd: number[] = [];
const f: Record<string, number[]> = Object.fromEntries(MOONS.map((m) => [m.id, []]));
for (let k = 0; k <= N; k++) {
  if (k > 0) { advance(STEP_MIN * 60); p.syncPosAu(); }
  jd.push(START_JD + (k * STEP_MIN) / 1440);
  const sun = rel(iSun);
  for (const m of MOONS) f[m.id]!.push(axisMinusRadius(rel(ids.indexOf(m.id)), sun));
}

type Row = { kind: Kind; horizons: string; sim: string; diffS: number; fMinHorizonsKm?: number; fMinDiffKm?: number };
const result: Record<string, Row[]> = {};
for (const m of MOONS) {
  const sim = events(jd, f[m.id]!);
  result[m.id] = reference[m.id]!.map((r) => {
    const s = sim.filter((e) => e.kind === r.kind).sort((a, b) => Math.abs(a.jdTdb - r.jdTdb) - Math.abs(b.jdTdb - r.jdTdb))[0];
    const ok = s && Math.abs(s.jdTdb - r.jdTdb) < 0.1;
    const row: Row = { kind: r.kind, horizons: fmt(r.jdTdb), sim: ok ? fmt(s.jdTdb) : "none", diffS: ok ? (s.jdTdb - r.jdTdb) * 86400 : NaN };
    if (r.kind === "conjunction" && ok) { row.fMinHorizonsKm = r.fMinKm; row.fMinDiffKm = s.fMinKm! - r.fMinKm!; }
    return row;
  });
}

const summary = Object.fromEntries(MOONS.map((m) => {
  const rows = result[m.id]!;
  const worst = (k: (r: Row) => boolean, v: (r: Row) => number) => {
    const xs = rows.filter(k).map(v).filter(Number.isFinite).map(Math.abs);
    return xs.length ? Math.max(...xs) : null;
  };
  return [m.id, {
    limbEvents: rows.filter((r) => r.kind !== "conjunction").length,
    worstLimbS: worst((r) => r.kind !== "conjunction", (r) => r.diffS),
    conjunctions: rows.filter((r) => r.kind === "conjunction").length,
    worstConjunctionS: worst((r) => r.kind === "conjunction", (r) => r.diffS),
    worstCrossTrackKm: worst((r) => r.kind === "conjunction", (r) => r.fMinDiffKm ?? NaN),
    missing: rows.filter((r) => r.sim === "none").length,
  }];
}));
for (const m of MOONS) {
  for (const r of result[m.id]!) console.log(`${m.id.padEnd(9)} ${r.kind.padEnd(11)} Horizons ${r.horizons}  sim ${r.sim}  Δt = ${r.diffS.toFixed(1)} s${r.fMinDiffKm !== undefined ? `  f_min ${r.fMinHorizonsKm!.toFixed(0)} km, Δ = ${r.fMinDiffKm.toFixed(1)} km` : ""}`);
}
console.log(JSON.stringify(summary, null, 2));
writeFileSync(OUT_PATH, JSON.stringify({
  generatedAt: new Date().toISOString(), elapsedSeconds: (performance.now() - started) / 1000,
  window: `${fmt(START_JD)} – ${fmt(STOP_JD)} TDB`, sampleMinutes: STEP_MIN, forceModel: "EIH 1PN (app default), DP5(4), no fallback",
  summary, result,
}, null, 2) + "\n");
