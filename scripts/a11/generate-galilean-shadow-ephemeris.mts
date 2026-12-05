
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { MOONS, parseVectorResponse, penumbraBoundary, umbraBoundary } from "./galilean-eclipse-timing.mts";
import type { TdbTime, Vec3 } from "../../app/lib/astro/contract";
import type { GalileanMoonId, GalileanShadowEphemeris, GalileanShadowEvent } from "../../app/lib/astro/galileanShadowEphemeris";

const require = createRequire(import.meta.url);
const { SOLAR_SYSTEM_BODIES } = require("../../app/data/planetsJ2000.ts") as typeof import("../../app/data/planetsJ2000");
const { DE440S_METADATA } = require("../../app/lib/astro/de440Asset.ts") as typeof import("../../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../../app/lib/astro/de440Ephemeris.ts") as typeof import("../../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../../app/lib/astro/de440Spk.ts") as typeof import("../../app/lib/astro/de440Spk");
const { BODY_RADIUS_KM } = require("../../app/lib/eclipseShadow.ts") as typeof import("../../app/lib/eclipseShadow");
const { GALILEAN_MOON_IDS, galileanShadowAxis, sampleGalileanShadowVector, sampleGalileanShadows } =
  require("../../app/lib/astro/galileanShadowEphemeris.ts") as typeof import("../../app/lib/astro/galileanShadowEphemeris");

const ARCHIVE_DIR = process.env.SOLAR_SIM_GALILEAN_ARCHIVE_DIR || "output/a11-horizons";
const ARCHIVE_SECS = 300;
const PRODUCT_SECS = 900;
const PRODUCT_FILE = "app/lib/astro/fixtures/galilean-shadow-ephemeris.json";
const REPORT_FILE = "docs/handoff/m7-galilean-shadow-ephemeris-validation.json";
const R_JUPITER = BODY_RADIUS_KM.jupiter!;
const R_SUN = BODY_RADIUS_KM.sun!;
const CENTER = { bodyId: "sun" } as const;
const ECLIPSE_ARCHIVE = JSON.parse(readFileSync("scripts/a11/horizons-galilean-eclipses.json", "utf8")) as {
  metadata: { endpoint: string; responseSha256: Record<string, string> };
};
const tdb = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });
const subtract = (a: Vec3, b: Vec3): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crossLength = (a: Vec3, b: Vec3) => Math.hypot(
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
);

function readArchive<Body extends GalileanMoonId | "jupiter">(body: Body, target: string) {
  const fileName = "horizons-" + target + "-sun-centred-5m.txt";
  const bytes = readFileSync(join(ARCHIVE_DIR, fileName));
  const series = parseVectorResponse(bytes.toString("utf8"), target);
  assert.equal(series.sha256, ECLIPSE_ARCHIVE.metadata.responseSha256[body], fileName);
  const solution = /^Target body name:.*\{source: ([^}]+)\}/m.exec(series.text)?.[1];
  assert.ok(solution);
  return { fileName, body, target, solution, byteLength: bytes.length, sha256: series.sha256, positions: series.v };
}

const jupiter = readArchive("jupiter", "599");
const moons = MOONS.map(({ id, naif }) => readArchive(id, naif));
const lastSeconds = (jupiter.positions.length - 1) * ARCHIVE_SECS;
const jupiterMass = SOLAR_SYSTEM_BODIES.find((body) => body.id === "jupiter")!.massKg;
const totalMass = moons.reduce((sum, moon) =>
  sum + SOLAR_SYSTEM_BODIES.find((body) => body.id === moon.body)!.massKg, jupiterMass);
const relative = moons.map((moon) => ({
  id: moon.body,
  massFraction: SOLAR_SYSTEM_BODIES.find((body) => body.id === moon.body)!.massKg / totalMass,
  positions: moon.positions.map((row, i) => subtract(row, jupiter.positions[i]!)),
}));
const kernelFile = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", DE440S_METADATA.fileName));
const bytes = readFileSync(kernelFile);
const de440Sha256 = createHash("sha256").update(bytes).digest("hex");
assert.equal(de440Sha256, DE440S_METADATA.sha256);
const target = "jupiter-barycenter";
const evaluator = new De440Evaluator(parseDe440Kernel(bytes), {
  start: tdb(0), end: tdb(lastSeconds), bodyIds: [target, CENTER.bodyId], frame: "ECLIPJ2000", center: CENTER,
}, DE440S_METADATA.revision);

const stride = PRODUCT_SECS / ARCHIVE_SECS;
const count = lastSeconds / PRODUCT_SECS + 1;
assert.ok(Number.isInteger(stride) && Number.isInteger(count));
const decimalKm = (km: number) => Math.round(km * 1000) / 1000;
const sunFromJupiterKm: number[] = [];
for (let i = 0; i < count; i++) {
  const bary = evaluator.bodyState(target, tdb(i * PRODUCT_SECS), "ECLIPJ2000", CENTER).posKm;
  // Reconstruct Jupiter's physical centre by subtracting the Galilean contribution to
  // the system barycentre. Contributions of the smaller satellites are omitted.
  for (let axis = 0; axis < 3; axis++) {
    const baryFromJupiter = relative.reduce((sum, moon) =>
      sum + moon.massFraction * moon.positions[i * stride]![axis]!, 0);
    sunFromJupiterKm.push(decimalKm(baryFromJupiter - bary[axis]!));
  }
}
const table: GalileanShadowEphemeris = {
  frame: "ECLIPJ2000", center: "jupiter", startTdbSeconds: 0, stepSeconds: PRODUCT_SECS, sampleCount: count,
  sunFromJupiterKm,
  moonFromJupiterKm: Object.fromEntries(relative.map(({ id, positions }) => [
    id, positions.flatMap((vector, index) => index % stride === 0 ? vector.map(decimalKm) : []),
  ])) as Record<GalileanMoonId, number[]>,
  events: [],
};

const archivedSun = jupiter.positions.flatMap((p) => p.map((value) => -value));
const archivedMoons = Object.fromEntries(relative.map(({ id, positions }) => [id, positions.flat()])) as Record<GalileanMoonId, number[]>;

type Contact = "shadow" | "umbra" | "penumbra";

function productGap(kind: Contact, sun: Vec3, moon: Vec3): number | null {
  if (kind === "shadow") return galileanShadowAxis(sun, moon)?.gapKm ?? null;
  if (dot(sun, moon) >= 0) return null;
  const jupiterFromMoon = moon.map((x) => -x) as [number, number, number];
  const sunFromMoon = subtract(sun, moon);
  const separation = Math.atan2(crossLength(sunFromMoon, jupiterFromMoon), dot(sunFromMoon, jupiterFromMoon));
  const sunAngle = Math.asin(R_SUN / Math.hypot(...sunFromMoon));
  const planetAngle = Math.asin(R_JUPITER / Math.hypot(...moon));
  return separation - planetAngle + (kind === "umbra" ? sunAngle : -sunAngle);
}

function archiveGap(kind: Contact, sun: Vec3, moon: Vec3): number | null {
  if (kind === "shadow") {
    const sunToMoon = subtract(moon, sun);
    if (dot(moon, sunToMoon) >= 0) return null;
    return crossLength(sun, moon) / Math.hypot(...sunToMoon) - R_JUPITER;
  }
  const boundary = kind === "umbra" ? umbraBoundary : penumbraBoundary;
  return boundary([...moon], [...sun])?.value ?? null;
}

function findContacts(moonId: GalileanMoonId, kind: Contact, gap: (seconds: number) => number | null): GalileanShadowEvent[] {
  const result: GalileanShadowEvent[] = [];
  let previous = gap(0);
  for (let t = ARCHIVE_SECS; t <= lastSeconds; t += ARCHIVE_SECS) {
    const next = gap(t);
    if (previous !== null && next !== null && (previous <= 0) !== (next <= 0)) {
      const entering = previous > 0;
      let low = t - ARCHIVE_SECS;
      let high = t;
      while (high - low > 1e-4) {
        const mid = (high + low) / 2;
        const value = gap(mid);
        assert.notEqual(value, null, "contact must stay on the same side of Jupiter");
        if ((value! > 0) === entering) low = mid;
        else high = mid;
      }
      result.push({ moonId, kind: `${kind}-${entering ? "ingress" : "egress"}`,
        tdbSecondsSinceJ2000: Number(((high + low) / 2).toFixed(4)) });
    }
    previous = next;
  }
  return result;
}

function findDelta(a: Vec3, b: Vec3): number {
  return Math.hypot(...subtract(a, b));
}

const events: GalileanShadowEvent[] = [];
const contacts = (["shadow", "umbra", "penumbra"] as const).flatMap((kind) =>
  GALILEAN_MOON_IDS.map((moonId) => {
    const product = findContacts(moonId, kind, (t) => productGap(kind,
      sampleGalileanShadowVector(table.sunFromJupiterKm, t / PRODUCT_SECS),
      sampleGalileanShadowVector(table.moonFromJupiterKm[moonId], t / PRODUCT_SECS)));
    const reference = findContacts(moonId, kind, (t) => archiveGap(kind,
      sampleGalileanShadowVector(archivedSun, t / ARCHIVE_SECS),
      sampleGalileanShadowVector(archivedMoons[moonId], t / ARCHIVE_SECS)));
    assert.deepEqual(product.map((e) => e.kind), reference.map((e) => e.kind), moonId + " " + kind);
    events.push(...product);
    const deltas = product.map((e, i) => {
      const referenceTdbSeconds = reference[i]!.tdbSecondsSinceJ2000;
      return { kind: e.kind, referenceTdbSeconds, productTdbSeconds: e.tdbSecondsSinceJ2000,
        deltaSeconds: Number((e.tdbSecondsSinceJ2000 - referenceTdbSeconds).toFixed(4)) };
    });
    return { moonId, kind, maxAbsoluteSeconds: Math.max(0, ...deltas.map((row) => Math.abs(row.deltaSeconds))), events: deltas };
  }));
events.sort((a, b) => a.tdbSecondsSinceJ2000 - b.tdbSecondsSinceJ2000);
const fixture = { ...table, events };

const vectors = Object.fromEntries(GALILEAN_MOON_IDS.map((id) => [id, {
  maxMoonPositionKm: 0, maxShadowSurfaceKm: 0, commonSurfaceSamples: 0, visibilityDifferences: 0,
}])) as Record<GalileanMoonId, { maxMoonPositionKm: number; maxShadowSurfaceKm: number; commonSurfaceSamples: number; visibilityDifferences: number }>;
let maxSunPositionKm = 0;
let heldOutSamples = 0;
for (let i = 0; i < jupiter.positions.length; i++) {
  if (i % stride === 0) continue;
  heldOutSamples++;
  const measurement = sampleGalileanShadows(fixture, tdb(i * ARCHIVE_SECS))!;
  const sun: Vec3 = [-jupiter.positions[i]![0], -jupiter.positions[i]![1], -jupiter.positions[i]![2]];
  maxSunPositionKm = Math.max(maxSunPositionKm, findDelta(sun, measurement.sunFromJupiterKm));
  measurement.moons.forEach(({ moonId, fromJupiterKm, shadowAxisSurfaceKm }) => {
    const ref = sampleGalileanShadowVector(archivedMoons[moonId], i);
    const shadow = galileanShadowAxis(sun, ref)?.surfaceKm ?? null;
    const row = vectors[moonId];
    row.maxMoonPositionKm = Math.max(row.maxMoonPositionKm, findDelta(ref, fromJupiterKm));
    if (shadow && shadowAxisSurfaceKm) {
      row.commonSurfaceSamples++;
      row.maxShadowSurfaceKm = Math.max(row.maxShadowSurfaceKm, findDelta(shadow, shadowAxisSurfaceKm));
    } else if (Boolean(shadow) !== Boolean(shadowAxisSurfaceKm)) row.visibilityDifferences++;
  });
}
assert.equal(sampleGalileanShadows(fixture, tdb(0))?.moons.length, 4);
assert.equal(sampleGalileanShadows(fixture, tdb(lastSeconds))?.moons.length, 4);
assert.equal(sampleGalileanShadows(fixture, tdb(-1)), null);
assert.equal(sampleGalileanShadows(fixture, tdb(lastSeconds + 1)), null);

const fixtureJson = JSON.stringify(fixture) + "\n";
const report = {
  sources: {
    de440s: { fileName: DE440S_METADATA.fileName, bytes: DE440S_METADATA.byteLength, sha256: de440Sha256 },
    horizons: { endpoint: ECLIPSE_ARCHIVE.metadata.endpoint,
      files: [jupiter, ...moons].map(({ positions: _positions, ...source }) => source) },
  },
  coordinateConvention: "Geometric ECLIPJ2000, Jupiter physical centre, TDB seconds since J2000, km, spherical Jupiter",
  reference: "Full 5-minute Horizons archive with independent cross-product and two-sphere cone contact equations",
  window: { startTdbSeconds: 0, endTdbSeconds: lastSeconds, archivedStepSeconds: ARCHIVE_SECS,
    productStepSeconds: PRODUCT_SECS, productSamples: count, productBytes: Buffer.byteLength(fixtureJson) },
  heldOutSamples,
  maxSunPositionKm,
  vectors,
  maxAbsoluteContactSeconds: Math.max(...contacts.map((row) => row.maxAbsoluteSeconds)),
  contacts,
};
assert.ok(report.maxAbsoluteContactSeconds < 1, "contact error must be less than 1 second");
assert.ok(Object.values(vectors).every((row) => row.maxMoonPositionKm < 0.1 && row.visibilityDifferences === 0));
const reportJson = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--check")) {
  assert.equal(readFileSync(PRODUCT_FILE, "utf8"), fixtureJson);
  assert.equal(readFileSync(REPORT_FILE, "utf8"), reportJson);
} else {
  writeFileSync(PRODUCT_FILE, fixtureJson);
  writeFileSync(REPORT_FILE, reportJson);
}
console.table(contacts.map((row) => ({ moon: row.moonId, contact: row.kind, events: row.events.length, maxErrorS: row.maxAbsoluteSeconds })));
console.log({ heldOutSamples, maxSunPositionKm, vectors, productBytes: report.window.productBytes });
