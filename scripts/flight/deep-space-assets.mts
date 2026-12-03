import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { TdbTime, Vec3 } from "../../app/lib/astro/contract";
import type { De440Kernel } from "../../app/lib/astro/de440Spk";
import type {
  CartesianNode, DeepSpaceBodyTrack, DeepSpaceFrame, DeepSpaceSourceFile, Flyby, NodeTable, PublishedFlyby,
} from "../../app/lib/flight/deepSpaceData";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../../app/lib/astro/de440Asset.ts") as typeof import("../../app/lib/astro/de440Asset");
const { parseDe440Kernel } = require("../../app/lib/astro/de440Spk.ts") as typeof import("../../app/lib/astro/de440Spk");
const { naifIdForBody } = require("../../app/lib/astro/bodyCatalog.ts") as typeof import("../../app/lib/astro/bodyCatalog");
const { ECLIPJ2000_OBLIQUITY } = require("../../app/lib/astro/frames.ts") as typeof import("../../app/lib/astro/frames");
const { importEpoch } = require("../../app/lib/flight/importTime.ts") as typeof import("../../app/lib/flight/importTime");
const { importHorizons } = require("../../app/lib/flight/horizonsImport.ts") as typeof import("../../app/lib/flight/horizonsImport");
const { dot, incomingBPlane, norm, subtract } = require("../../app/lib/flight/planetaryConics.ts") as typeof import("../../app/lib/flight/planetaryConics");
export const { sampleDeepSpaceTable, deepSpaceTdb, cartesianState } = require("../../app/lib/flight/deepSpaceData.ts") as typeof import("../../app/lib/flight/deepSpaceData");

export const DAY_S = 86_400;
const J2000_UNIX_MS = Date.UTC(2000, 0, 1, 12);
const toTdbLabel = (seconds: number) => new Date(J2000_UNIX_MS + seconds * 1_000).toISOString().slice(0, -1);
export const utcEpoch = (utc: string): TdbTime => importEpoch(utc, "UTC");
export const tdbEpoch = (tdb: string): TdbTime => importEpoch(tdb, "TDB");
export const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

const cosObliquity = Math.cos(ECLIPJ2000_OBLIQUITY), sinObliquity = Math.sin(ECLIPJ2000_OBLIQUITY);
const eclipticNorth: Vec3 = [0, -sinObliquity, cosObliquity];
export const deepSpaceFrame: DeepSpaceFrame = {
  timeSystem: "TDB", frame: "ICRF", center: "sun",
  obliquityRad: ECLIPJ2000_OBLIQUITY,
  eclipticFromIcrf: [[1, 0, 0], [0, cosObliquity, sinObliquity], eclipticNorth],
};

type QueryTimes = { startTdbS: number; endTdbS: number; stepS: number } | { epochsTdbS: readonly number[] };

export function horizonsVectorUrl(target: number | `${number};`, center: number, times: QueryTimes): string {
  const params = new URLSearchParams({
    format: "text", COMMAND: `'${target}'`, CENTER: `'500@${center}'`, EPHEM_TYPE: "'VECTORS'",
    OBJ_DATA: "'YES'", MAKE_EPHEM: "'YES'", TIME_TYPE: "'TDB'", REF_PLANE: "'FRAME'", REF_SYSTEM: "'ICRF'",
    VEC_CORR: "'NONE'", OUT_UNITS: "'KM-S'", VEC_TABLE: "'2'", CSV_FORMAT: "'YES'",
  });
  if ("epochsTdbS" in times) {
    params.set("TLIST_TYPE", "'JD'");
    params.set("TLIST", `'${times.epochsTdbS.map(seconds => (2451545 + seconds / DAY_S).toFixed(11)).join(" ")}'`);
  } else {
    assert.ok(times.stepS % 60 === 0, "Horizons cadence must be a whole minute");
    params.set("START_TIME", `'${toTdbLabel(times.startTdbS)}'`);
    params.set("STOP_TIME", `'${toTdbLabel(times.endTdbS)}'`);
    params.set("STEP_SIZE", `'${times.stepS / 60} m'`);
  }
  return `https://ssd.jpl.nasa.gov/api/horizons.api?${params}`;
}

/** Existing source files are reused. A new response is parsed before its bytes are saved. */
export function fetchHorizonsFile(directory: string, name: string, query: string, allowFetch: boolean, numberedMinorPlanet?: number): void {
  const path = join(directory, name);
  if (existsSync(path)) return;
  assert.ok(allowFetch, `Missing ${name}; run generation with --fetch to retrieve the archived vectors`);
  const result = spawnSync(process.platform === "win32" ? "curl.exe" : "curl", [
    "--fail", "--silent", "--show-error", "--max-time", "25", "--retry", "1", "--proto", "=https", query,
  ], { maxBuffer: 8 * 1024 * 1024, timeout: 55_000 });
  assert.equal(result.status, 0, `Horizons download failed for ${name}: ${result.error ?? result.stderr}`);
  const text = result.stdout.toString("utf8");
  importHorizons(vectorText(text, numberedMinorPlanet), query);
  writeFileSync(path, result.stdout, { flag: "wx" });
  console.log(`Downloaded ${name}, ${result.stdout.length} bytes, SHA-256 ${digest(result.stdout)}`);
}

export function readHorizonsTable(directory: string, options: {
  name: string; target: number; center: number; stepS: number; count: number;
  startTdbS?: number; sha256?: string; query?: string; numberedMinorPlanet?: number;
}): { table: NodeTable; file: DeepSpaceSourceFile } {
  const { name, target, center, stepS, count } = options;
  const bytes = readFileSync(join(directory, name));
  const sha256 = digest(bytes);
  if (options.sha256 !== undefined) assert.equal(sha256, options.sha256, `${name} SHA-256`);
  const text = bytes.toString("utf8");
  assert.match(text, /^API SOURCE: NASA\/JPL Horizons API\s*$/m);
  assert.match(text, /^Output units\s*:\s*KM-S\s*$/m);
  const source = importHorizons(vectorText(text, options.numberedMinorPlanet), options.query ?? name);
  const segment = source.segments[0]!;
  assert.equal(source.craftId, `naif:${target}`, name);
  assert.equal(segment.center === "SSB" ? 0 : naifIdForBody(segment.center.bodyId), center, name);
  assert.equal(segment.frame, "ICRF", name);
  assert.equal(segment.timeSystem, "TDB", name);
  assert.equal(segment.states.length, count, name);
  const startTdbS = options.startTdbS ?? Math.round(segment.usableStart.secondsSinceJ2000);
  const nodes = segment.states.map((state, i): CartesianNode => {
    assert.ok(Math.abs(state.tdb.secondsSinceJ2000 - (startTdbS + i * stepS)) <= 0.0002,
      `${name}: TDB row ${i} does not match the requested grid`);
    return [...state.posKm, ...state.velKmPerSec];
  });
  const query = options.query ?? horizonsVectorUrl(target, center, { startTdbS, endTdbS: startTdbS + (count - 1) * stepS, stepS });
  return { table: { startTdb: deepSpaceTdb(startTdbS), stepS, nodes }, file: { name, query, bytes: bytes.length, sha256 } };
}

/** MPC-number queries label their target by catalogue number. Add its Horizons SPK ID for the shared importer. */
function vectorText(text: string, numberedMinorPlanet?: number): string {
  if (numberedMinorPlanet === undefined) return text;
  const match = /^(Target body name:[ \t]+)(\d+)([^\r\n]*?)([ \t]+\{source: JPL#\d+\})[ \t]*\r?$/m.exec(text);
  assert.equal(Number(match?.[2]), numberedMinorPlanet, "Unexpected Horizons minor planet target");
  assert.ok(match);
  return text.replace(match[0], `${match[1]}${match[2]}${match[3]} (${2_000_000 + numberedMinorPlanet})${match[4]}`);
}

export function frozenState(table: NodeTable, seconds: number): CartesianNode {
  const node = sampleDeepSpaceTable(table, deepSpaceTdb(seconds));
  assert.ok(node, `TDB ${seconds} is outside the source grid`);
  return node;
}

/** Solve r · v = 0 on each inbound-to-outbound Hermite bracket. */
export function closestApproach(table: NodeTable) {
  const start = table.startTdb.secondsSinceJ2000;
  const nodes = table.nodes;
  const radial = (node: CartesianNode) => {
    const { posKm, velKmPerSec } = cartesianState(node);
    return dot(posKm, velKmPerSec);
  };
  let closest: { seconds: number; state: CartesianNode; distanceKm: number } | undefined;
  for (let i = 1; i < nodes.length; i++) {
    if (!(radial(nodes[i - 1]!) < 0 && radial(nodes[i]!) >= 0)) continue;
    let lo = start + (i - 1) * table.stepS, hi = lo + table.stepS;
    while (hi - lo > 0.000001) {
      const mid = lo + (hi - lo) / 2;
      if (radial(frozenState(table, mid)) < 0) lo = mid;
      else hi = mid;
    }
    const seconds = lo + (hi - lo) / 2;
    const state = frozenState(table, seconds);
    const distanceKm = norm(cartesianState(state).posKm);
    if (!closest || distanceKm < closest.distanceKm) closest = { seconds, state, distanceKm };
  }
  assert.ok(closest, "The minute grid must bracket the encounter periapsis");
  assert.ok(closest.distanceKm < Math.min(norm(cartesianState(nodes[0]!).posKm), norm(cartesianState(nodes.at(-1)!).posKm)),
    "The periapsis must lie inside the minute grid");
  return closest;
}

export interface FlybyDefinition {
  id: string; body: string; bodyNaifId: number; bodyRadiusKm: number | null; gmKm3PerSec2: number | null; published: PublishedFlyby;
}

export function buildFlyby(
  definition: FlybyDefinition, tables: Flyby["bodyCentered"], heliocentric: NodeTable,
  { seconds, state, distanceKm } = closestApproach(tables.minute),
): Flyby {
  const { id, body, bodyNaifId, bodyRadiusKm, gmKm3PerSec2, published } = definition;
  const local = cartesianState(state);
  const atDays = 5;
  const speed = (t: number) => norm(cartesianState(frozenState(heliocentric, t)).velKmPerSec);
  let bPlane: Flyby["bPlane"] = null;
  if (gmKm3PerSec2 !== null) {
    const referenceTdb = deepSpaceTdb(seconds - 60);
    const inbound = cartesianState(frozenState(tables.minute, referenceTdb.secondsSinceJ2000));
    const plane = incomingBPlane(inbound.posKm, inbound.velKmPerSec, gmKm3PerSec2, eclipticNorth);
    bPlane = { referenceTdb, gmKm3PerSec2,
      bTKm: plane.bDotTKm, bRKm: plane.bDotRKm, thetaDeg: Math.atan2(plane.bDotRKm, plane.bDotTKm) * 180 / Math.PI };
  }
  return {
    id, body, bodyNaifId, bodyRadiusKm, published, bodyCentered: tables, bPlane,
    closestApproachTdb: deepSpaceTdb(seconds), closestApproachState: state, closestApproachKm: distanceKm,
    altitudeKm: bodyRadiusKm === null ? null : distanceKm - bodyRadiusKm, relativeSpeedKmPerSec: norm(local.velKmPerSec),
    differenceFromPublished: { timeS: seconds - utcEpoch(published.utc).secondsSinceJ2000, distanceKm: distanceKm - published.distanceKm },
    heliocentricSpeedKmPerSec: { before: speed(seconds - atDays * DAY_S), after: speed(seconds + atDays * DAY_S), atDays },
  };
}

export function readDe440(): { kernel: De440Kernel; file: DeepSpaceSourceFile } {
  const directory = process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris";
  const { fileName: name, sha256, byteLength: bytes } = DE440S_METADATA;
  const data = readFileSync(join(directory, name));
  assert.equal(data.length, bytes);
  assert.equal(digest(data), sha256);
  return {
    kernel: parseDe440Kernel(data),
    file: { name, bytes, sha256, query: `https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/${name}` },
  };
}

export const planets = {
  earth: { id: "earth", naifId: 399, radiusKm: 6378.1366, stepS: DAY_S },
  jupiter: { id: "jupiter-barycenter", naifId: 5, radiusKm: 71492, stepS: 5 * DAY_S },
  saturn: { id: "saturn-barycenter", naifId: 6, radiusKm: 60268, stepS: 5 * DAY_S },
  uranus: { id: "uranus-barycenter", naifId: 7, radiusKm: 25559, stepS: 5 * DAY_S },
  neptune: { id: "neptune-barycenter", naifId: 8, radiusKm: 24764, stepS: 5 * DAY_S },
  pluto: { id: "pluto-barycenter", naifId: 9, radiusKm: 1188.3, stepS: 5 * DAY_S },
} as const;

export function planetTrack(kernel: De440Kernel, name: keyof typeof planets, startS: number, endS: number): DeepSpaceBodyTrack {
  const { id, naifId, stepS, radiusKm } = planets[name];
  const stateAt = (epoch: number) => kernel.evaluateBodyRelative(id, "sun", epoch);
  const nodes = Array.from({ length: Math.ceil((endS - startS) / stepS) + 1 }, (_, i): CartesianNode => {
    const state = stateAt(startS + i * stepS);
    return [...state.posKm, ...state.velKmPerSec];
  });
  const heliocentric: NodeTable = { startTdb: deepSpaceTdb(startS), stepS, nodes };
  let maxInterpolationPositionKm = 0;
  for (let i = 0; i < nodes.length - 1; i++) {
    for (const fraction of [0.25, 0.5, 0.75]) {
      const epoch = startS + (i + fraction) * stepS;
      const sample = cartesianState(frozenState(heliocentric, epoch));
      maxInterpolationPositionKm = Math.max(maxInterpolationPositionKm, norm(subtract(sample.posKm, stateAt(epoch).posKm)));
    }
  }
  return { naifId, kind: id === "earth" ? "body-center" : "system-barycenter", radiusKm, heliocentric, maxInterpolationPositionKm };
}

export function writeFixture(url: URL, data: unknown, check: boolean) {
  const content = JSON.stringify(data) + "\n";
  if (check) assert.ok(readFileSync(url, "utf8").replaceAll("\r\n", "\n") === content, "Frozen fixture differs from regeneration");
  else writeFileSync(url, content);
  return { bytes: Buffer.byteLength(content), sha256: digest(Buffer.from(content)) };
}
