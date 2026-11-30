import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { S6NearStarRow, S6NearStarTable } from "../app/lib/flight/s6NearStars";
import type { Vec3 } from "../app/lib/skyFrame";

const require = createRequire(import.meta.url);
const { BRIGHT_STARS_TIER1, BRIGHT_STARS_TIER2 } = require("../app/data/brightStarCatalog.ts") as typeof import("../app/data/brightStarCatalog");
const { parseSimpleCsvV259 } = require("../app/lib/atlasOnlineCatalogQueryV259.ts") as typeof import("../app/lib/atlasOnlineCatalogQueryV259");
const {
  S6_NEAR_STAR_COLUMNS, S6_NEAR_STAR_FILE, S6_PROXIMA_GAIA_ID, S6_PROXIMA_NAME, S6_PROXIMA_PHOTOMETRY,
  apparentVisualMagnitude, gaiaJohnsonV, positionFromParallaxJ2000, proximaFromNearStarTable,
} = require("../app/lib/flight/s6NearStars.ts") as typeof import("../app/lib/flight/s6NearStars");
const { icrsUnit } = require("../app/lib/skyFrame.ts") as typeof import("../app/lib/skyFrame");
const { bpRpToTemperatureK } = require("../app/lib/stellarMaterialProfile.ts") as typeof import("../app/lib/stellarMaterialProfile");

const radiusPc = 20;
const gaiaMaxRows = 30_000;
const brightCatalog = [...BRIGHT_STARS_TIER1, ...BRIGHT_STARS_TIER2];
const sourceUrls = {
  gaia: "https://gaia.ari.uni-heidelberg.de/tap/sync",
  hip2: "https://vizier.cfa.harvard.edu/ftp/cats/I/311/hip2.dat.gz",
  hipPhotometry: "https://heasarc.gsfc.nasa.gov/FTP/heasarc/dbase/tdat_files/heasarc_hipparcos.tdat.gz",
  gaiaJohnsonV: "https://gea.esac.esa.int/archive/documentation/GDR3/Data_processing/chap_cu5pho/cu5pho_sec_photSystem/cu5pho_ssec_photRelations.html",
  sunJohnsonV: "https://mips.as.arizona.edu/~cnaw/sun",
  alphaCenComponentV: "https://academic.oup.com/mnras/article/450/2/2043/981103",
  hip2Description: "https://cdsarc.cds.unistra.fr/viz-bin/ReadMe/I/311",
  hipPhotometryDescription: "https://heasarc.gsfc.nasa.gov/W3Browse/catalog/hipparcos.html",
};
const gaiaQuery = [
  "SELECT g.source_id, g.ra, g.dec, g.ref_epoch, g.parallax, g.parallax_error,",
  "g.pmra, g.pmdec, g.phot_g_mean_mag, g.bp_rp, g.teff_gspphot,",
  "g.duplicated_source, h.original_ext_source_id AS hip",
  "FROM gaiadr3.gaia_source AS g",
  "LEFT OUTER JOIN gaiadr3.hipparcos2_best_neighbour AS h ON g.source_id = h.source_id",
  "WHERE g.parallax >= 50 AND g.parallax_over_error >= 10 AND g.visibility_periods_used >= 9",
].join(" ");
const gaiaRequest = { REQUEST: "doQuery", LANG: "ADQL", FORMAT: "csv", MAXREC: String(gaiaMaxRows), QUERY: gaiaQuery };
if (process.argv.includes("--gaia-request")) {
  console.log(JSON.stringify({ url: sourceUrls.gaia, fields: gaiaRequest }, null, 2));
  process.exit(0);
}

const directory = process.env.SOLAR_SIM_S6_DATA_DIR;
assert.ok(directory, "Set SOLAR_SIM_S6_DATA_DIR to the approved catalog archive");
const archives = {
  gaia: readFileSync(join(directory, "gaia-dr3-20pc.csv")),
  hip2: readFileSync(join(directory, "hip2.dat.gz")),
  hipPhotometry: readFileSync(join(directory, "heasarc_hipparcos.tdat.gz")),
};
assert.ok(archives.gaia.length <= 8 * 1024 ** 2, "Gaia response exceeds the approved byte limit");
const nearCommit = "f4a1a848";
const oldTable = JSON.parse(execFileSync("git", [
  "show", nearCommit + ":app/components/flight/data/near-stars-hyg.json",
], { encoding: "utf8" })) as S6NearStarTable;
assert.equal(oldTable.brightCatalogIds.length, 39);

const numeric = (value: string | null | undefined) => value?.trim() ? Number(value) : NaN;
const radiansToDegrees = 180 / Math.PI;
const unit = (vector: Vec3, distance = Math.hypot(...vector)): Vec3 =>
  [vector[0] / distance, vector[1] / distance, vector[2] / distance];
const coordinateKey = (position: Vec3) => position.map((x) => x.toFixed(6)).join(",");
function angularSeparationDeg(a: Vec3, b: Vec3): number {
  return 2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2)) * radiansToDegrees;
}
function absoluteV(apparentV: number, distancePc: number): number {
  return apparentV - 5 * Math.log10(distancePc / 10);
}

const nearbyHyg: { hip: string; direction: Vec3; v: number; name: string; bv: number }[] = [];
const hipByHygPosition = new Map<string, Set<string>>();
const hyg = readFileSync(new URL("../tools/asset-cache/hygdata_v41.csv", import.meta.url), "utf8").split(/\r?\n/u);
for (let index = 1; index < hyg.length; index += 4096) {
  const csv = hyg[0] + "\n" + hyg.slice(index, index + 4096).join("\n");
  for (const row of parseSimpleCsvV259(csv)) {
    const distance = numeric(row.dist), v = numeric(row.mag);
    if (!row.hip || !(distance > 0 && distance <= 30) || !Number.isFinite(v)) continue;
    const key = coordinateKey([numeric(row.x), numeric(row.y), numeric(row.z)]);
    const hips = hipByHygPosition.get(key) ?? new Set<string>();
    hips.add(row.hip);
    hipByHygPosition.set(key, hips);
    nearbyHyg.push({
      hip: row.hip, direction: icrsUnit(15 * numeric(row.ra), numeric(row.dec)), v,
      name: row.proper || row.gl || "", bv: numeric(row.ci),
    });
  }
}
const hygByHip = new Map(nearbyHyg.map((row) => [row.hip, row]));
const neededHip = new Map<string, string>();
for (const id of oldTable.brightCatalogIds) {
  const reference = brightCatalog.find((star) => star.id === id);
  assert.ok(reference, `No project bright-star entry for ${id}`);
  const direction = icrsUnit(reference.raHours * 15, reference.decDeg);
  const matches = nearbyHyg
    .filter((star) => Math.abs(star.v - reference.magV) < 0.05 && angularSeparationDeg(direction, star.direction) < 0.01)
    .sort((left, right) => angularSeparationDeg(direction, left.direction) - angularSeparationDeg(direction, right.direction));
  assert.ok(matches[0], `No Hipparcos identification for HYG bright anchor ${id}`);
  neededHip.set(matches[0].hip, id);
}

type GaiaSource = { values: Record<string, string | null>; hipMatches: Set<string> };
const gaiaById = new Map<string, GaiaSource>();
const gaiaRows = parseSimpleCsvV259(archives.gaia.toString("utf8").replace(/^\uFEFF/u, ""));
assert.ok(gaiaRows.length > 0 && gaiaRows.length < gaiaMaxRows, "Empty or truncated Gaia result");
for (const row of gaiaRows) {
  const id = row.source_id;
  assert.match(id ?? "", /^\d+$/u, "Expected a Gaia CSV of integer source IDs");
  const prior = gaiaById.get(id!);
  if (prior) {
    if (row.hip) prior.hipMatches.add(row.hip);
  } else {
    gaiaById.set(id!, { values: row, hipMatches: new Set(row.hip ? [row.hip] : []) });
  }
}
assert.ok(gaiaById.has(S6_PROXIMA_GAIA_ID), "The Gaia DR3 result must include Proxima Centauri");
const saturatedHip = new Set([...gaiaById.values()]
  .filter((row) => numeric(row.values.phot_g_mean_mag) < 3)
  .flatMap((row) => [...row.hipMatches]));

const hipTdat = gunzipSync(archives.hipPhotometry).toString("ascii");
const dataOffset = hipTdat.indexOf("<DATA>");
assert.ok(dataOffset >= 0 && hipTdat.includes("<END>"), "Invalid HEASARC TDAT");
const columnOrder = /^\s*line\[1\]\s*=([^\r\n#]+)$/im.exec(hipTdat.slice(0, dataOffset));
assert.ok(columnOrder, "Missing HEASARC TDAT column order");
const hipColumns = columnOrder[1]!.trim().toLowerCase().split(/\s+/u);
const fieldIndex = (field: string) => {
  const index = hipColumns.indexOf(field);
  assert.ok(index >= 0, `Missing HEASARC field ${field}`);
  return index;
};
const indices = ["hip_number", "vmag", "bv_color", "mag_ref_dbl", "ccdm_id", "dbl_rho"].map(fieldIndex);
const hipV = new Map<string, { v: number; bv: number; combined: boolean; ccdm: string; separation: number }>();
for (const line of hipTdat.slice(dataOffset + 6, hipTdat.indexOf("<END>", dataOffset)).split(/\r?\n/u)) {
  if (!line.includes("|")) continue;
  const fields = line.split("|");
  const [id, v, bv, flag, ccdm, separation] = indices.map((index) => fields[index]?.trim());
  const apparent = numeric(v);
  if (id && Number.isFinite(apparent)) hipV.set(id, {
    v: apparent, bv: numeric(bv), combined: flag === "*", ccdm: ccdm ?? "", separation: numeric(separation),
  });
}

const alpha = new Map([
  ["71683", { name: "Alpha Centauri A", v: -0.01, bv: 0.69 }],
  ["71681", { name: "Alpha Centauri B", v: 1.33, bv: 0.90 }],
]);
type Star = {
  id: string; row: S6NearStarRow; direction: Vec3; distancePc: number; v: number;
};
function star(id: string, position: Vec3, v: number, teff: number, name: string): Star {
  const distancePc = Math.hypot(...position);
  return { id, row: [...position, absoluteV(v, distancePc), Math.round(teff), name],
    direction: unit(position, distancePc), distancePc, v };
}
function ballesteros(bv: number): number {
  const colour = Math.min(2, Math.max(-0.3, Number.isFinite(bv) ? bv : 0.65));
  return 4600 * (1 / (0.92 * colour + 1.7) + 1 / (0.92 * colour + 0.62));
}
const hipLines = gunzipSync(archives.hip2).toString("ascii").split(/\r?\n/u);
const hipId = (line: string) => line.slice(0, 6).trim();
const hipParallax = (line: string) => numeric(line.slice(43, 50));
const alphaAstrometry = hipLines.find((line) => hipId(line) === "71683");
assert.ok(alphaAstrometry && hipParallax(alphaAstrometry) > 50, "Missing the Hipparcos-2 Alpha Centauri system parallax");
const alphaParallax = hipParallax(alphaAstrometry);
const hipRows: (Star & { hip: string; combined: boolean; ccdm: string; combinedRadiusArcsec: number })[] = [];
for (const line of hipLines) {
  const hip = hipId(line);
  const reference = hipV.get(hip);
  const component = alpha.get(hip);
  if (!reference && !component) continue;
  const parallax = component ? alphaParallax : hipParallax(line);
  if (!(parallax > 0)) continue;
  const v = (component ?? reference)!.v;
  const needed = neededHip.has(hip);
  if (!component && !needed && !(parallax >= 50 && (v <= 3.5 || saturatedHip.has(hip)))) continue;
  const position = positionFromParallaxJ2000(
    numeric(line.slice(15, 28)) * radiansToDegrees, numeric(line.slice(29, 42)) * radiansToDegrees,
    parallax, numeric(line.slice(51, 59)), numeric(line.slice(60, 68)), 1991.25,
  );
  const alias = hygByHip.get(hip);
  const bv = (component ?? reference)!.bv;
  const name = component?.name || alias?.name || `HIP ${hip}`;
  const combined = !component && reference?.combined === true;
  const separation = reference?.separation ?? NaN;
  hipRows.push({
    ...star(`HIP ${hip}`, position, v, ballesteros(Number.isFinite(bv) ? bv : alias?.bv ?? NaN), name),
    hip, combined, ccdm: reference?.ccdm ?? "",
    combinedRadiusArcsec: combined && Number.isFinite(separation) ? separation + 2 : 0,
  });
}
// Multiple Hipparcos rows can repeat the same combined V. Keep the matching bright anchor first.
hipRows.sort((a, b) => Number(neededHip.has(b.hip)) - Number(neededHip.has(a.hip)) || a.v - b.v || Number(a.hip) - Number(b.hip));
const admittedHip = hipRows.filter((candidate, index) => !candidate.ccdm || !candidate.combined ||
  !hipRows.slice(0, index).some((prior) => prior.combined && prior.ccdm === candidate.ccdm));

const gaiaStars: (Star & { hipMatches: Set<string>; parallaxError: number; flaggedDuplicate: boolean })[] = [];
const gaiaPhotometry = { gspphotTemperature: 0, colourTemperature: 0, outOfRangeColour: 0, missingColourOrG: 0 };
let targetParallaxMas: number | undefined;
let targetParallaxErrorMas: number | undefined;
for (const [id, { values: row, hipMatches }] of gaiaById) {
  const isTarget = id === S6_PROXIMA_GAIA_ID;
  const parallax = numeric(row.parallax), error = numeric(row.parallax_error);
  assert.ok(parallax >= 50 && error > 0 && parallax / error >= 10 - 1e-5, `Unexpected Gaia parallax cut at ${id}`);
  const g = numeric(row.phot_g_mean_mag), colour = numeric(row.bp_rp);
  if ((!Number.isFinite(g) || !Number.isFinite(colour)) && !isTarget) {
    gaiaPhotometry.missingColourOrG++;
    continue;
  }
  const position = positionFromParallaxJ2000(
    numeric(row.ra), numeric(row.dec), parallax, numeric(row.pmra), numeric(row.pmdec), numeric(row.ref_epoch),
  );
  const publishedK = numeric(row.teff_gspphot);
  const measuredK = publishedK > 0 && Number.isFinite(publishedK);
  const v = isTarget ? S6_PROXIMA_PHOTOMETRY.apparentV : gaiaJohnsonV(g, colour);
  const k = measuredK ? publishedK : bpRpToTemperatureK(Number.isFinite(colour) ? colour : 3.4);
  gaiaPhotometry[measuredK ? "gspphotTemperature" : "colourTemperature"]++;
  if (!isTarget && !(colour > -0.5 && colour < 5)) gaiaPhotometry.outOfRangeColour++;
  if (isTarget) {
    targetParallaxMas = parallax;
    targetParallaxErrorMas = error;
  }
  gaiaStars.push({
    ...star(`Gaia DR3 ${id}`, position, v, k, isTarget ? S6_PROXIMA_NAME : `Gaia DR3 ${id}`),
    hipMatches, parallaxError: error, flaggedDuplicate: /^(?:true|t|1)$/iu.test(row.duplicated_source ?? ""),
  });
}

const removedGaia = new Map<string, { duplicateOf: string; reason: string }>();
for (const hip of admittedHip) {
  const candidates = gaiaStars.filter((gaia) => gaia.row[5] !== S6_PROXIMA_NAME && !removedGaia.has(gaia.id))
    .map((gaia) => ({ gaia, sep: angularSeparationDeg(hip.direction, gaia.direction) * 3600 }))
    .filter(({ gaia, sep }) => (gaia.hipMatches.has(hip.hip) && sep <= 30) ||
      (Math.abs(hip.distancePc / gaia.distancePc - 1) <= 0.2 && sep <= Math.max(1.5, hip.combinedRadiusArcsec)))
    .sort((a, b) => Number(b.gaia.hipMatches.has(hip.hip)) - Number(a.gaia.hipMatches.has(hip.hip)) || a.sep - b.sep);
  // A component has one counterpart. An explicitly combined V can cover resolved components too.
  for (const { gaia } of hip.combinedRadiusArcsec > 0 ? candidates : candidates.slice(0, 1)) {
    removedGaia.set(gaia.id, { duplicateOf: hip.id, reason: hip.combined ? "Hipparcos combined Johnson V" : "same Hipparcos component" });
  }
}
const acceptedGaia: typeof gaiaStars = [];
gaiaStars.sort((a, b) => Number(b.row[5] === S6_PROXIMA_NAME) - Number(a.row[5] === S6_PROXIMA_NAME) ||
  a.parallaxError - b.parallaxError || a.id.localeCompare(b.id, "en"));
for (const gaia of gaiaStars) {
  if (removedGaia.has(gaia.id)) continue;
  const prior = gaia.row[5] !== S6_PROXIMA_NAME && acceptedGaia.find((candidate) =>
    (gaia.flaggedDuplicate || candidate.flaggedDuplicate) && Math.abs(gaia.v - candidate.v) < 0.1 &&
    Math.abs(gaia.distancePc / candidate.distancePc - 1) < 0.1 &&
    angularSeparationDeg(gaia.direction, candidate.direction) * 3600 < 0.18);
  if (prior) {
    removedGaia.set(gaia.id, { duplicateOf: prior.id, reason: "flagged Gaia duplicate within 0.18 arcsec" });
  } else {
    acceptedGaia.push(gaia);
  }
}

const stars: Star[] = [...admittedHip, ...acceptedGaia];
stars.sort((a, b) => a.distancePc - b.distancePc || a.id.localeCompare(b.id, "en"));
const oldRows = oldTable.stars.slice(1).map((row) => {
  const position: Vec3 = [row[0], row[1], row[2]];
  const distancePc = Math.hypot(...position);
  const hips = hipByHygPosition.get(coordinateKey(position));
  const hip = hips?.size === 1 ? hips.values().next().value : undefined;
  return { row, direction: unit(position, distancePc), distancePc, hip, v: apparentVisualMagnitude(row[3], distancePc) };
});
const brightMatches = brightCatalog.map((reference) => {
  const direction = icrsUnit(reference.raHours * 15, reference.decDeg);
  const candidates = stars.map((entry) => ({
    sourceId: entry.id, separationDeg: angularSeparationDeg(entry.direction, direction),
    deltaV: apparentVisualMagnitude(entry.row[3], entry.distancePc) - reference.magV,
  })).filter((row) => row.separationDeg < 0.1 && row.deltaV <= 1);
  candidates.sort((a, b) => a.separationDeg - b.separationDeg);
  const strict = candidates.find((row) => row.separationDeg < 0.01 && Math.abs(row.deltaV) < 0.05);
  return { id: reference.id, match: strict ?? candidates[0], strict: Boolean(strict) };
});
const brightCatalogIds = brightMatches.filter((row) => row.match).map((row) => row.id);
const legacyBright = oldTable.brightCatalogIds.map((id) => {
  const bright = brightMatches.find((row) => row.id === id)!;
  const reference = brightCatalog.find((row) => row.id === id)!;
  const direction = icrsUnit(reference.raHours * 15, reference.decDeg);
  const original = oldRows.map((old) => ({ old, separation: angularSeparationDeg(old.direction, direction) }))
    .filter(({ old, separation }) => separation < 0.1 && old.v <= reference.magV + 1)
    .sort((a, b) => a.separation - b.separation)[0]?.old;
  const current = stars.find(({ id: sourceId }) => sourceId === bright.match?.sourceId);
  const provisional = original && current ? {
    name: original.row[5],
    separationDeg: angularSeparationDeg(original.direction, current.direction),
    deltaV: current.v - original.v,
  } : null;
  return {
    ...bright, provisional,
    strict: Boolean(bright.strict && provisional && provisional.separationDeg < 0.01 && Math.abs(provisional.deltaV) < 0.05),
  };
});

const hipBySource = new Map<string, ReadonlySet<string>>([
  ...admittedHip.map((row) => [row.id, new Set([row.hip])] as const),
  ...acceptedGaia.map((row) => [row.id, row.hipMatches] as const),
]);
// Some HYG components share coordinates. Use source IDs first, then prefer compatible V before angle.
const candidates: {
  oldIndex: number; newIndex: number; separationDeg: number; verifiedId: boolean; compatibleV: boolean;
}[] = [];
for (const [oldIndex, old] of oldRows.entries()) {
  for (const [newIndex, current] of stars.entries()) {
    const separationDeg = angularSeparationDeg(old.direction, current.direction);
    if (separationDeg >= 0.01) continue;
    const currentHips = hipBySource.get(current.id);
    const verifiedId = (current.row[5] === S6_PROXIMA_NAME && old.row[5] === S6_PROXIMA_NAME) ||
      Boolean(old.hip && currentHips?.has(old.hip));
    if (old.hip && currentHips?.size && !verifiedId) continue;
    candidates.push({ oldIndex, newIndex, separationDeg, verifiedId, compatibleV: Math.abs(current.v - old.v) <= 1 });
  }
}
candidates.sort((a, b) => Number(b.verifiedId) - Number(a.verifiedId) ||
  Number(b.compatibleV) - Number(a.compatibleV) || a.separationDeg - b.separationDeg);
const matchedOld = new Set<number>();
const matchedNew = new Set<number>();
const differences = [];
for (const { oldIndex, newIndex, separationDeg, verifiedId, compatibleV } of candidates) {
  if (matchedOld.has(oldIndex) || matchedNew.has(newIndex)) continue;
  matchedOld.add(oldIndex);
  matchedNew.add(newIndex);
  const old = oldRows[oldIndex]!;
  const current = stars[newIndex]!;
  if (current.row[5] === current.id && (verifiedId || compatibleV)) current.row[5] = old.row[5];
  differences.push({
    oldName: old.row[5], newName: current.row[5], sourceId: current.id, separationDeg,
    matchBasis: verifiedId ? "source-id" : compatibleV ? "angle-and-v" : "angle-only",
    deltaApparentV: current.v - old.v,
    cartesianDeltaPc: Math.hypot(current.row[0] - old.row[0], current.row[1] - old.row[1], current.row[2] - old.row[2]),
    deltaDistancePc: current.distancePc - old.distancePc, deltaAbsMagV: current.row[3] - old.row[3],
  });
}
function distribution(values: number[]) {
  values.sort((a, b) => a - b);
  const quantile = (p: number) => values[Math.floor((values.length - 1) * p)] ?? null;
  return { p50: quantile(0.5), p95: quantile(0.95), maximum: values.at(-1) ?? null };
}

const catalog: S6NearStarTable = {
  version: "s6-near-stars", radiusPc,
  frame: "ICRS equatorial Cartesian axes in pc, Sun at origin, J2000. Positions brought to J2000 by linear tangential proper motion; fixed during playback.",
  distance: "1000 / parallax_mas; no zero-point or radial propagation. Gaia 20 pc cut; named Hipparcos bright anchors may straddle it. Alpha Cen A/B share the Hipparcos-2 A parallax.",
  magnitude: "Johnson absolute V. Hipparcos main catalog V, resolved Alpha Cen component V, measured Proxima V, and Gaia DR3 Table 5.9 G minus V colour fit (approximation capped at its colour limits).",
  teff: "Gaia teff_gspphot where available. Approximate display temperature otherwise from BP−RP using Orbit Atlas's clamped colour estimate, or Ballesteros from Hipparcos B−V.",
  source: `Gaia DR3 (ARI TAP, ${sourceUrls.gaia}); van Leeuwen (2007), CDS I/311; ESA Hipparcos (1997), NASA HEASARC. Proxima V: ${S6_PROXIMA_PHOTOMETRY.reference} Table 1. HYG v4.1 (CC BY-SA 4.0) supplies names and the bright-star comparison.`,
  columns: S6_NEAR_STAR_COLUMNS, brightCatalogIds,
  stars: [[0, 0, 0, 4.81, 5772, "Sol"], ...stars.map((entry) => entry.row)],
};
const catalogBytes = JSON.stringify(catalog) + "\n";
const target = proximaFromNearStarTable(catalog);
const checks = {
  brightCoverage: legacyBright.every((row) => row.strict),
  separateAlphaCentauri: ["Alpha Centauri A", "Alpha Centauri B", S6_PROXIMA_NAME].every(
    (name) => stars.filter(({ row }) => row[5] === name).length === 1),
  uniqueSourceIds: new Set(stars.map((row) => row.id)).size === stars.length,
  finiteColumns: catalog.stars.every((row) => row.slice(0, 5).every(Number.isFinite) && row[4] > 0 && row[5].length > 0),
  proximaFromGaia: Math.abs(1000 / target.distancePc - targetParallaxMas!) < 1e-9 &&
    Math.abs(apparentVisualMagnitude(target.absMagV, target.distancePc) - S6_PROXIMA_PHOTOMETRY.apparentV) < 1e-10,
};
const largeDifferences = differences.filter((row) => row.separationDeg > 0.005 ||
  Math.abs(row.deltaDistancePc) > 0.5 || Math.abs(row.deltaAbsMagV) > 0.5);
const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const report = {
  passed: Object.values(checks).every(Boolean), checks,
  result: { file: S6_NEAR_STAR_FILE, bytes: Buffer.byteLength(catalogBytes), sha256: hash(catalogBytes),
    count: catalog.stars.length, radiusPc, gaiaCount: acceptedGaia.length, hipCount: admittedHip.length,
    outerBrightAnchors: admittedHip.filter((entry) => entry.distancePc > radiusPc).map((row) => ({ id: row.id, distancePc: row.distancePc })) },
  sources: Object.fromEntries(Object.entries(archives).map(([role, bytes]) => [role, { url: sourceUrls[role as keyof typeof archives], bytes: bytes.length, sha256: hash(bytes) }])),
  gaiaRequest, sourceDocumentation: sourceUrls, gaiaPhotometry, gaiaInputRows: gaiaRows.length,
  binaryCrossMatches: [...removedGaia].map(([id, match]) => ({ id, ...match })),
  collapsedHipCombinedRows: hipRows.filter((row) => !admittedHip.includes(row)).map((row) => row.id),
  brightCatalog: { ids: brightCatalogIds, legacy: legacyBright },
  hyg: { referenceCommit: nearCommit,
    matchRule: "One-to-one within 0.01 degree, prioritizing shared catalog identity, then V within one magnitude, then separation. Angle-only associations are candidates, not confirmed IDs.",
    matched: differences.length, oldUnmatched: oldRows.length - differences.length, newUnmatched: stars.length - differences.length,
    angularDeg: distribution(differences.map((d) => d.separationDeg)),
    cartesianDeltaPc: distribution(differences.map((d) => d.cartesianDeltaPc)),
    absoluteDeltaDistancePc: distribution(differences.map((d) => Math.abs(d.deltaDistancePc))),
    absoluteDeltaAbsMagV: distribution(differences.map((d) => Math.abs(d.deltaAbsMagV))), matches: differences, largeDifferences },
  proxima: { ...target, sourceId: S6_PROXIMA_GAIA_ID, parallaxMas: targetParallaxMas,
    parallaxErrorMas: targetParallaxErrorMas, photometry: S6_PROXIMA_PHOTOMETRY },
};
console.log(JSON.stringify({
  passed: report.passed, checks, result: report.result, proxima: report.proxima,
  failedBright: legacyBright.filter((row) => !row.strict), hygMatches: differences.length, outliers: largeDifferences.length,
}, null, 2));
if (!process.argv.includes("--dry-run")) {
  writeFileSync(new URL("../docs/handoff/s6-near-star-audit.json", import.meta.url), JSON.stringify(report, null, 2) + "\n");
  if (report.passed) writeFileSync(join(directory, S6_NEAR_STAR_FILE), catalogBytes);
}
assert.ok(report.passed, "S6 near-star verification failed");
