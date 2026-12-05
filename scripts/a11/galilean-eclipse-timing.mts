/**
 * 美 7 / A11 reference times for the four Galilean satellites entering and leaving Jupiter's umbra and penumbra.
 *
 * Reference positions come from JPL Horizons VECTORS in a Sun-centred ECLIPJ2000 frame. The
 * event function uses the finite-Sun umbra cone. A satellite centre is in umbra when it is on
 * the anti-solar side of Jupiter and its perpendicular distance from the shadow axis is below
 * the cone radius. The event times are interpolated from 5-minute samples and the local minimum
 * is refined with a three-point parabola. The penumbra uses the outer common tangent of the finite solar disk.
 * Contacts are for satellite centres and use geometric positions.
 *
 * --archived rebuilds the reference from cached vectors. --fetch requests those vectors again.
 * Without either flag the saved reference is compared with the local N-body integrator.
 * --browser checks the real homepage by importing the local integrator's snapshots.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { chromium } from "playwright";
import type { SolarSystemSnapshotFile } from "../../app/lib/physicsSnapshot";

const require = createRequire(import.meta.url);
const { SolarSystemPhysics } = require("../../app/lib/solarSystemPhysics") as typeof import("../../app/lib/solarSystemPhysics");
const { SOLAR_SYSTEM_BODIES } = require("../../app/data/planetsJ2000") as typeof import("../../app/data/planetsJ2000");
const { C_LIGHT, AU_METERS, DAY_SECONDS } = require("../../app/lib/physicalConstants") as typeof import("../../app/lib/physicalConstants");
const { BODY_RADIUS_KM } = require("../../app/lib/eclipseShadow") as typeof import("../../app/lib/eclipseShadow");
const { captureHistoryEntry, snapshotToFilePayload } = require("../../app/lib/physicsSnapshot") as typeof import("../../app/lib/physicsSnapshot");

type V = [number, number, number];
type ShadowEdge = "umbra" | "penumbra";
type EventKind = "umbra-ingress" | "umbra-maximum" | "umbra-egress" | "penumbra-ingress" | "penumbra-egress";
type Event = { kind: EventKind; jdTdb: number; depthKm?: number; umbraRadiusKm?: number };
type ShadowEvents = Record<string, Event[]>;
type ShadowSeries = { events: ShadowEvents; penumbraEvents: ShadowEvents; callistoMinimumGapKm: Record<ShadowEdge, number> };
type VectorSeries = { jd: number[]; v: V[]; text: string; sha256: string };

export const MOONS = [
  { id: "io", naif: "501" },
  { id: "europa", naif: "502" },
  { id: "ganymede", naif: "503" },
  { id: "callisto", naif: "504" },
] as const;
const START_JD = 2451545.0; // 2000-01-01 12:00:00 TDB, the J2000 ephemeris epoch
const STOP_JD = START_JD + 30;
const STEP_MIN = 5;
const SAMPLE_DAYS = STEP_MIN / 1440;
const SAMPLE_COUNT = Math.round((STOP_JD - START_JD) / SAMPLE_DAYS);
const SUN_RADIUS_KM = BODY_RADIUS_KM.sun!;
const JUPITER_RADIUS_KM = BODY_RADIUS_KM.jupiter!;
const REF_PATH = "scripts/a11/horizons-galilean-eclipses.json";
const OUT_PATH = "scripts/a11/galilean-eclipse-timing-results.json";
const RAW_DIR = "output/a11-horizons";
const HORIZONS_ENDPOINT = "https://ssd.jpl.nasa.gov/api/horizons.api";
const REFERENCE_NOTES = [
  "Events describe satellite centres crossing the finite-Sun umbra or penumbra cone.",
  "A contact at a window edge is included only if it has a two-sided bracket in the vectors.",
] as const;


function subtract(a: V, b: V): V { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function dot(a: V, b: V): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function length(a: V): number { return Math.hypot(a[0], a[1], a[2]); }
function scale(a: V, value: number): V { return [a[0] * value, a[1] * value, a[2] * value]; }
function fmt(jd: number): string { return new Date((jd - 2440587.5) * 86400e3).toISOString().slice(0, 19).replace("T", " "); }
function sha256(text: string): string { return createHash("sha256").update(text, "utf8").digest("hex"); }

/** Signed distance from the shadow boundary. Negative values are inside Jupiter's umbra. */
export function umbraBoundary(moonFromJupiter: V, sunFromJupiter: V) {
  return shadowBoundary(moonFromJupiter, sunFromJupiter, "umbra");
}

export function penumbraBoundary(moonFromJupiter: V, sunFromJupiter: V) {
  return shadowBoundary(moonFromJupiter, sunFromJupiter, "penumbra");
}

function shadowBoundary(moonFromJupiter: V, sunFromJupiter: V, edge: ShadowEdge): { value: number; depthKm: number; radiusKm: number } | null {
  const sunDistanceKm = length(sunFromJupiter);
  const tangentRadiusKm = edge === "umbra" ? SUN_RADIUS_KM - JUPITER_RADIUS_KM : SUN_RADIUS_KM + JUPITER_RADIUS_KM;
  if (!(sunDistanceKm > tangentRadiusKm)) return null;
  const fromJupiterToSun = scale(sunFromJupiter, 1 / sunDistanceKm);
  const alongSun = dot(moonFromJupiter, fromJupiterToSun);
  const distanceBehind = -alongSun;
  const coneSin = tangentRadiusKm / sunDistanceKm;
  const coneCos = Math.sqrt(1 - coneSin * coneSin);
  if (distanceBehind <= 0 || (edge === "umbra" && distanceBehind >= JUPITER_RADIUS_KM / coneSin)) return null;
  const perpendicular = length(subtract(moonFromJupiter, scale(fromJupiterToSun, alongSun)));
  const wideningKm = distanceBehind * coneSin;
  const radiusKm = (JUPITER_RADIUS_KM + (edge === "umbra" ? -wideningKm : wideningKm)) / coneCos;
  const value = perpendicular - radiusKm;
  return { value, depthKm: Math.max(0, -value), radiusKm };
}

function boundarySeries(jupiter: V[], moons: V[], edge: ShadowEdge, sun?: V[]): { values: number[]; diagnostics: { depthKm: number; umbraRadiusKm: number }[] } {
  const values: number[] = [], diagnostics: { depthKm: number; umbraRadiusKm: number }[] = [];
  for (let i = 0; i < moons.length; i++) {
    const geometry = shadowBoundary(subtract(moons[i]!, jupiter[i]!), subtract(sun?.[i] ?? [0, 0, 0], jupiter[i]!), edge);
    values.push(geometry?.value ?? NaN);
    diagnostics.push({ depthKm: geometry?.depthKm ?? 0, umbraRadiusKm: geometry?.radiusKm ?? 0 });
  }
  return { values, diagnostics };
}

function findEvents(jd: number[], values: number[], diagnostics: { depthKm: number; umbraRadiusKm: number }[], edge: ShadowEdge): Event[] {
  const result: Event[] = [];
  const ingress = edge === "umbra" ? "umbra-ingress" : "penumbra-ingress";
  const egress = edge === "umbra" ? "umbra-egress" : "penumbra-egress";
  for (let k = 1; k < jd.length; k++) {
    const a = values[k - 1]!, b = values[k]!;
    if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b <= 0) {
      const fraction = a / (a - b);
      result.push({ kind: ingress, jdTdb: jd[k - 1]! + fraction * (jd[k]! - jd[k - 1]!), depthKm: 0, umbraRadiusKm: edge === "umbra" ? diagnostics[k]!.umbraRadiusKm : undefined });
    } else if (Number.isFinite(a) && Number.isFinite(b) && a < 0 && b >= 0) {
      const fraction = a / (a - b);
      result.push({ kind: egress, jdTdb: jd[k - 1]! + fraction * (jd[k]! - jd[k - 1]!), depthKm: 0, umbraRadiusKm: edge === "umbra" ? diagnostics[k - 1]!.umbraRadiusKm : undefined });
    }
    if (edge !== "umbra" || k + 1 >= jd.length) continue;
    const c = values[k + 1]!;
    if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || b >= 0 || b > a || b > c) continue;
    const denominator = a - 2 * b + c;
    const x = denominator > 0 ? Math.max(-1, Math.min(1, (a - c) / (2 * denominator))) : 0;
    const value = b - ((a - c) * (a - c)) / (8 * (denominator || Infinity));
    const diagnostic = diagnostics[k]!;
    result.push({ kind: "umbra-maximum", jdTdb: jd[k]! + x * (jd[k + 1]! - jd[k]!), depthKm: Math.max(0, -value), umbraRadiusKm: diagnostic.umbraRadiusKm });
  }
  return result.sort((a, b) => a.jdTdb - b.jdTdb);
}

export function parseVectorResponse(text: string, target: string): VectorSeries {
  const start = text.indexOf("$$SOE");
  const end = text.indexOf("$$EOE");
  if (start < 0 || end < start) throw new Error(`Horizons ${target}: no $$SOE/$$EOE block`);
  const jd: number[] = [], v: V[] = [];
  for (const line of text.slice(start + 5, end).split(/\r?\n/)) {
    const fields = line.split(",").map(value => value.trim());
    if (fields.length < 5 || fields[0] === "") continue;
    const row = [Number(fields[0]), Number(fields[2]), Number(fields[3]), Number(fields[4])];
    if (!row.every(Number.isFinite)) throw new Error(`Horizons ${target}: non-finite CSV row`);
    if (Math.abs(row[0]! - (START_JD + jd.length * SAMPLE_DAYS)) > 1e-8) {
      throw new Error("Horizons time grid differs from the selected window");
    }
    jd.push(row[0]!);
    v.push([row[1]!, row[2]!, row[3]!]);
  }
  if (jd.length !== SAMPLE_COUNT + 1) throw new Error(`Horizons ${target}: got ${jd.length} rows, expected ${SAMPLE_COUNT + 1}`);
  return { jd, v, text, sha256: sha256(text) };
}

async function horizonsVectors(target: string): Promise<VectorSeries> {
  const query = new URLSearchParams({
    format: "text", COMMAND: `'${target}'`, CENTER: "'500@10'", EPHEM_TYPE: "'VECTORS'", OBJ_DATA: "'NO'",
    START_TIME: `'JD ${START_JD}'`, STOP_TIME: `'JD ${STOP_JD}'`, STEP_SIZE: `'${STEP_MIN} m'`,
    REF_PLANE: "'ECLIPTIC'", REF_SYSTEM: "'J2000'", VEC_TABLE: "'1'", VEC_CORR: "'NONE'", OUT_UNITS: "'KM-S'", CSV_FORMAT: "'YES'",
  });
  const response = await fetch(`${HORIZONS_ENDPOINT}?${query}`);
  if (!response.ok) throw new Error(`Horizons ${target}: HTTP ${response.status}`);
  return parseVectorResponse(await response.text(), target);
}

function eventsForVectors(jd: number[], jupiter: V[], moons: Record<string, V[]>, sun?: V[]): ShadowSeries {
  const callistoMinimumGapKm = { umbra: Infinity, penumbra: Infinity };
  const scan = (edge: ShadowEdge) => Object.fromEntries(MOONS.map(({ id }) => {
    const { values, diagnostics } = boundarySeries(jupiter, moons[id]!, edge, sun);
    if (id === "callisto") callistoMinimumGapKm[edge] = Math.min(...values.filter(Number.isFinite));
    return [id, findEvents(jd, values, diagnostics, edge)];
  }));
  return { events: scan("umbra"), penumbraEvents: scan("penumbra"), callistoMinimumGapKm };
}

function vectorsByMoon(series: Record<string, VectorSeries>): ShadowSeries {
  return eventsForVectors(series.jupiter.jd, series.jupiter.v,
    Object.fromEntries(MOONS.map(({ id }) => [id, series[id].v])));
}

function referenceMetadata(series: Record<string, VectorSeries>, fetchedAt = new Date().toISOString()) {
  return {
    endpoint: HORIZONS_ENDPOINT,
    targets: Object.fromEntries(Object.entries(series).map(([id, value]) => [id, id === "jupiter" ? "599" : MOONS.find(moon => moon.id === id)?.naif])),
    center: "500@10 (Sun)", frame: "ECLIPTIC J2000", timeScale: "TDB", correction: "NONE", units: "KM-S",
    startJdTdb: START_JD, stopJdTdb: STOP_JD, stepMinutes: STEP_MIN, rowCount: SAMPLE_COUNT + 1,
    sourceFetchedAt: fetchedAt, responseSha256: Object.fromEntries(Object.entries(series).map(([id, value]) => [id, value.sha256])),
  };
}

async function fetchReference(): Promise<{ metadata: ReturnType<typeof referenceMetadata> } & ShadowSeries> {
  mkdirSync(RAW_DIR, { recursive: true });
  const series: Record<string, VectorSeries> = {};
  for (const target of [{ id: "jupiter", naif: "599" }, ...MOONS]) {
    const value = await horizonsVectors(target.naif);
    series[target.id] = value;
    writeFileSync(`${RAW_DIR}/horizons-${target.naif}-sun-centred-5m.txt`, value.text);
    console.log(`Horizons ${target.id}: ${value.jd.length} rows, sha256 ${value.sha256}`);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return { metadata: referenceMetadata(series), ...vectorsByMoon(series) };
}

function loadReference(): { metadata: Record<string, unknown> } & ShadowSeries {
  return JSON.parse(readFileSync(REF_PATH, "utf8")) as { metadata: Record<string, unknown> } & ShadowSeries;
}

function runSimulation(capture: ReadonlySet<number>, snapshots: Map<number, SolarSystemSnapshotFile>): ShadowSeries {
  const ids = SOLAR_SYSTEM_BODIES.map(body => body.id);
  const sunIndex = ids.indexOf("sun"), jupiterIndex = ids.indexOf("jupiter");
  const moonIndexes = Object.fromEntries(MOONS.map(moon => [moon.id, ids.indexOf(moon.id)]));
  if (sunIndex < 0 || jupiterIndex < 0 || Object.values(moonIndexes).some(index => index < 0)) throw new Error("Solar-system fixture lacks a Galilean body");
  const physics = new SolarSystemPhysics({ forceFixedRk4: false });
  physics.resetFromEphemeris();
  physics.syncPosAu();
  const jd: number[] = [], jupiter: V[] = [], sun: V[] = [], moons: Record<string, V[]> = Object.fromEntries(MOONS.map(moon => [moon.id, []]));
  const advance = () => {
    const metrics = physics.stepSimulatedSeconds(STEP_MIN * 60, 1 / (C_LIGHT * C_LIGHT));
    if (metrics.mode !== "dp" || Math.abs(metrics.simSecondsAdvanced - STEP_MIN * 60) > 1e-6) throw new Error(`Integrator fallback or incomplete step: ${JSON.stringify(metrics)}`);
    physics.syncPosAu();
  };
  for (let sample = 0; sample <= SAMPLE_COUNT; sample++) {
    if (sample > 0) advance();
    jd.push(START_JD + sample * SAMPLE_DAYS);
    if (capture.has(sample)) {
      const simDays = sample * SAMPLE_DAYS;
      snapshots.set(sample, snapshotToFilePayload(captureHistoryEntry(physics, simDays), simDays));
    }
    const toKm = (index: number): V => [0, 1, 2].map(axis => physics.posAu[3 * index + axis]! * AU_METERS / 1000) as V;
    const j = toKm(jupiterIndex), s = toKm(sunIndex);
    jupiter.push(j); sun.push(s);
    for (const moon of MOONS) moons[moon.id]!.push(toKm(moonIndexes[moon.id]!));
  }
  return eventsForVectors(jd, jupiter, moons, sun);
}

function compare(reference: Record<string, Event[]>, simulation: Record<string, Event[]>) {
  const byMoon = Object.fromEntries(MOONS.map(moon => {
    const expected = reference[moon.id] ?? [], actual = simulation[moon.id] ?? [], matched: { kind: EventKind; referenceJdTdb: number; simulationJdTdb: number; deltaSeconds: number }[] = [];
    const used = new Set<number>();
    for (const event of expected) {
      let best = -1, bestDistance = Infinity;
      actual.forEach((candidate, index) => {
        const distance = Math.abs(candidate.jdTdb - event.jdTdb);
        if (candidate.kind === event.kind && !used.has(index) && distance < Math.min(bestDistance, 0.25)) { best = index; bestDistance = distance; }
      });
      if (best >= 0) { used.add(best); matched.push({ kind: event.kind, referenceJdTdb: event.jdTdb, simulationJdTdb: actual[best]!.jdTdb, deltaSeconds: (actual[best]!.jdTdb - event.jdTdb) * 86400 }); }
    }
    const missing = expected.length - matched.length;
    const extra = actual.length - matched.length;
    const maxAbsDeltaSeconds = matched.length ? Math.max(...matched.map(row => Math.abs(row.deltaSeconds))) : null;
    return [moon.id, { referenceEvents: expected.length, simulationEvents: actual.length, matchedEvents: matched.length, missing, extra, maxAbsDeltaSeconds, matched }] as const;
  }));
  return { byMoon, passed: Object.values(byMoon).every(row => row.missing === 0 && row.extra === 0) };
}


type Contact = Event & { moon: string; sampleIds: number[] };

function buildContactBrackets(reference: Record<string, Event[]>): Contact[] {
  return MOONS.flatMap(({ id }) => reference[id].filter(event => event.kind !== "umbra-maximum").map(event => {
    const nearest = Math.floor((event.jdTdb - START_JD) / SAMPLE_DAYS);
    return { ...event, moon: id, sampleIds: [nearest - 1, nearest, nearest + 1, nearest + 2].filter(k => k >= 0 && k <= SAMPLE_COUNT) };
  }));
}

/** Positive gap means the apparent Sun is not fully hidden by Jupiter. */
export function angularUmbraGap(sunFromMoon: V, jupiterFromMoon: V, radiusKm = JUPITER_RADIUS_KM): number {
  return angularShadowGap(sunFromMoon, jupiterFromMoon, "umbra", radiusKm);
}

export function angularPenumbraGap(sunFromMoon: V, jupiterFromMoon: V, radiusKm = JUPITER_RADIUS_KM): number {
  return angularShadowGap(sunFromMoon, jupiterFromMoon, "penumbra", radiusKm);
}

function angularShadowGap(sunFromMoon: V, jupiterFromMoon: V, edge: ShadowEdge, radiusKm: number): number {
  const sd = length(sunFromMoon), jd = length(jupiterFromMoon);
  const d = dot(sunFromMoon, jupiterFromMoon);
  if (!(jd > radiusKm && sd > SUN_RADIUS_KM && jd < sd && d > 0)) return NaN;
  const [a, b, c] = sunFromMoon, [x, y, z] = jupiterFromMoon;
  const separation = Math.atan2(Math.hypot(b * z - c * y, c * x - a * z, a * y - b * x), d);
  const solarRadius = Math.asin(SUN_RADIUS_KM / sd);
  return separation - Math.asin(radiusKm / jd) + (edge === "umbra" ? solarRadius : -solarRadius);
}

async function readHomepageContacts(contacts: readonly Contact[], snapshots: ReadonlyMap<number, SolarSystemSnapshotFile>) {
  const root = new URL("/?dev=1&opening=0&v596VisualCheckpoint=1", process.env.BASE_URL ?? "http://127.0.0.1:3002");
  const browser = await chromium.launch({
    channel: process.env.PW_CHANNEL ?? "msedge",
    args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"],
  });
  const samples = new Map<number, Record<string, Record<ShadowEdge, number>>>();
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    await page.addInitScript("globalThis.__name = (fn) => fn;");
    await page.route("**/*", route => new URL(route.request().url()).origin === root.origin ? route.continue() : route.abort());
    page.on("dialog", async dialog => { await dialog.dismiss(); });
    const response = await page.goto(root.href, { waitUntil: "domcontentloaded", timeout: 120_000 });
    assert.ok(response?.ok(), "Homepage must load");
    await page.locator('[aria-label="播放"]').first().waitFor({ state: "attached", timeout: 90_000 });
    await page.waitForFunction("!!globalThis.__atlasEclipseV1 && !!globalThis.__atlasEclipseV1('io')", undefined, { timeout: 90_000 });
    const importer = page.locator('input[type="file"][accept="application/json,.json"]').first();
    const ids = MOONS.map(moon => moon.id);
    for (const [index, snapshot] of snapshots) {
      const expectedJd = START_JD + snapshot.simDays;
      await importer.setInputFiles({ name: "a11-state.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(snapshot)) });
      // React may remount the probe during snapshot import. Read the clock and all four
      // bodies in the same page turn once both the simulation and material inputs are ready.
      const handle = await page.waitForFunction(({ fullJd, ids }) => {
        type Uniforms = { sun: V; occ: [number, number, number, number][] };
        const probe = window as unknown as {
          __atlasRingShadowV1?: (id: string) => { jdTdb: number; positionsJdTdb: number } | null;
          __atlasEclipseV1?: (id: string) => Uniforms | null;
        };
        const state = probe.__atlasRingShadowV1?.("earth");
        if (!state || !probe.__atlasEclipseV1 ||
            Math.abs(state.jdTdb - fullJd) >= 1e-8 || Math.abs(state.positionsJdTdb - fullJd) >= 1e-8) return null;
        const materials = ids.map(id => probe.__atlasEclipseV1!(id));
        return materials.every(Boolean) ? JSON.stringify(Object.fromEntries(ids.map((id, i) => [id, materials[i]]))) : null;
      }, { fullJd: expectedJd, ids }, { timeout: 30_000 });
      await handle.dispose();
      await page.evaluate(() => new Promise<void>(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      }));
      const raw = await page.evaluate((bodyIds: readonly string[]) => {
        const probe = window as unknown as {
          __atlasEclipseV1: (id: string) => unknown;
        };
        return JSON.stringify(Object.fromEntries(bodyIds.map(id => [id, probe.__atlasEclipseV1(id)])));
      }, ids);
      type Uniforms = { sun: V; occ: [number, number, number, number][] };
      const uniforms = JSON.parse(raw as string) as Record<string, Uniforms>;
      const gaps: Record<string, Record<ShadowEdge, number>> = {};
      for (const id of ids) {
        const { sun, occ } = uniforms[id];
        const jupiter = occ.find(slot => slot[3] === JUPITER_RADIUS_KM);
        assert.ok(jupiter && length(sun) > length(jupiter.slice(0, 3) as V), "Expected Jupiter and the Sun in the rendered eclipse inputs");
        const position: V = [jupiter[0], jupiter[1], jupiter[2]];
        gaps[id] = { umbra: angularUmbraGap(sun, position, jupiter[3]), penumbra: angularPenumbraGap(sun, position, jupiter[3]) };
      }
      samples.set(index, gaps);
      if (samples.size % 50 === 0) console.log("Homepage samples " + samples.size + "/" + snapshots.size);
    }
    const rows = contacts.map(({ moon, kind, jdTdb, sampleIds }) => {
      const edge: ShadowEdge = kind.startsWith("umbra") ? "umbra" : "penumbra";
      const candidates: { pageJdTdb: number; firstId: number; secondId: number; a: number; b: number }[] = [];
      for (let i = 1; i < sampleIds.length; i++) {
        const firstId = sampleIds[i - 1], secondId = sampleIds[i];
        const a = samples.get(firstId)?.[moon]?.[edge] ?? NaN;
        const b = samples.get(secondId)?.[moon]?.[edge] ?? NaN;
        const crosses = Number.isFinite(a) && Number.isFinite(b) &&
          (kind.endsWith("-ingress") ? a >= 0 && b < 0 : a < 0 && b >= 0);
        if (!crosses) continue;
        const pageJd = START_JD + (firstId + a / (a - b)) * SAMPLE_DAYS;
        candidates.push({ pageJdTdb: pageJd, firstId, secondId, a, b });
      }
      const best = candidates.sort((left, right) =>
        Math.abs(left.pageJdTdb - jdTdb) - Math.abs(right.pageJdTdb - jdTdb))[0];
      return best
        ? { moon, kind, referenceJdTdb: jdTdb, pageJdTdb: best.pageJdTdb, deltaSeconds: (best.pageJdTdb - jdTdb) * DAY_SECONDS, bracket: best }
        : { moon, kind, referenceJdTdb: jdTdb, pageJdTdb: null, deltaSeconds: null, bracket: null };
    });
    const umbra = rows.filter(row => row.kind.startsWith("umbra"));
    const penumbra = rows.filter(row => row.kind.startsWith("penumbra"));
    const finiteErrors = (items: typeof rows) => items.flatMap(row => row.deltaSeconds == null ? [] : [Math.abs(row.deltaSeconds)]);
    const umbraErrors = finiteErrors(umbra), penumbraErrors = finiteErrors(penumbra);
    const maxAbsDeltaSeconds = {
      umbra: umbraErrors.length ? Math.max(...umbraErrors) : null,
      penumbra: penumbraErrors.length ? Math.max(...penumbraErrors) : null,
    };
    return { browser: browser.version(), sampleCount: samples.size, rows: umbra, penumbraRows: penumbra,
      missing: umbra.filter(row => row.pageJdTdb === null).length,
      penumbraMissing: penumbra.filter(row => row.pageJdTdb === null).length,
      maxAbsDeltaSeconds,
      passed: umbra.filter(row => row.pageJdTdb === null).length === 0 &&
        penumbra.filter(row => row.pageJdTdb === null).length === 0 &&
        Object.values(maxAbsDeltaSeconds).every(value => value !== null && value < 30) };
  } finally {
    await browser.close();
  }
}


function loadArchivedReference() {
  const prior = loadReference();
  const series: Record<string, VectorSeries> = {};
  for (const target of [{ id: "jupiter", naif: "599" }, ...MOONS]) {
    const value = parseVectorResponse(readFileSync(
      RAW_DIR + "/horizons-" + target.naif + "-sun-centred-5m.txt", "utf8"), target.naif);
    const expected = (prior.metadata.responseSha256 as Record<string, string>)[target.id];
    assert.equal(value.sha256, expected, "Archived Horizons file hash differs from the queried response");
    series[target.id] = value;
  }
  return { metadata: referenceMetadata(series, String(prior.metadata.sourceFetchedAt)), ...vectorsByMoon(series) };
}

export async function runGalileanTiming(args: readonly string[]) {
  const fetched = args.includes("--fetch");
  const archived = args.includes("--archived");
  const reference = fetched ? await fetchReference() : archived ? loadArchivedReference() : loadReference();
  if (fetched || archived) {
    writeFileSync(REF_PATH, JSON.stringify({
      schema: "a11-galilean-umbra-reference-v1",
      definition: "Galilean satellite centres on the anti-solar side crossing Jupiter's umbra and penumbra cones. Geometric vectors at 5-minute intervals, linear contact interpolation.",
      notes: REFERENCE_NOTES, bodyRadiusKm: { sun: SUN_RADIUS_KM, jupiter: JUPITER_RADIUS_KM },
      metadata: reference.metadata, events: reference.events, penumbraEvents: reference.penumbraEvents,
      callistoMinimumGapKm: reference.callistoMinimumGapKm,
    }, null, 2) + "\n");
  }
  const started = performance.now();
  const contacts = args.includes("--browser")
    ? [...buildContactBrackets(reference.events), ...buildContactBrackets(reference.penumbraEvents)] : [];
  const requested = new Set(contacts.flatMap(event => event.sampleIds));
  const snapshots = new Map<number, SolarSystemSnapshotFile>();
  const simulation = runSimulation(requested, snapshots);
  const comparison = compare(reference.events, simulation.events);
  const penumbraComparison = compare(reference.penumbraEvents, simulation.penumbraEvents);
  const simulationSeconds = (performance.now() - started) / 1000;
  const homepage = contacts.length ? await readHomepageContacts(contacts, snapshots) : undefined;
  const output = {
    schema: "a11-galilean-umbra-timing-v1",
    referencePath: REF_PATH,
    window: { startJdTdb: START_JD, stopJdTdb: STOP_JD, start: fmt(START_JD), stop: fmt(STOP_JD), stepMinutes: STEP_MIN },
    notes: REFERENCE_NOTES, reference: reference.metadata, comparison, penumbraComparison, simulationSeconds, homepage,
    callistoMinimumGapKm: { horizons: reference.callistoMinimumGapKm, integrated: simulation.callistoMinimumGapKm },
  };
  writeFileSync(process.env.GALILEAN_REPORT ?? OUT_PATH, JSON.stringify(output, null, 2) + "\n");
  const passed = comparison.passed && penumbraComparison.passed && (!homepage || homepage.passed);
  console.log(JSON.stringify({
    archived, fetched, simulationSeconds,
    moons: Object.fromEntries(Object.entries(comparison.byMoon).map(([id, row]) => [id, {
      referenceEvents: row.referenceEvents, simulationEvents: row.simulationEvents,
      missing: row.missing, extra: row.extra, maxAbsDeltaSeconds: row.maxAbsDeltaSeconds,
    }])),
    penumbra: Object.fromEntries(Object.entries(penumbraComparison.byMoon).map(([id, row]) => [id, {
      contacts: row.matchedEvents, missing: row.missing, extra: row.extra, maxAbsDeltaSeconds: row.maxAbsDeltaSeconds,
    }])),
    homepage: homepage && { measured: homepage.rows.length, penumbraMeasured: homepage.penumbraRows.length,
      missing: homepage.missing + homepage.penumbraMissing, maxAbsDeltaSeconds: homepage.maxAbsDeltaSeconds,
      sampleCount: homepage.sampleCount },
    passed,
  }, null, 2));
  if (!passed) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runGalileanTiming(process.argv.slice(2));
}
