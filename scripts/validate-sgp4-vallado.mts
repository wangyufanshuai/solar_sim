import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const satellite = require("satellite.js") as typeof import("satellite.js");
const {parseTleCatalog} = require("../app/lib/flight/tleImport.ts") as typeof import("../app/lib/flight/tleImport");
const {gpFieldsFromTle} = require("../app/lib/flight/gpTleConversion.ts") as typeof import("../app/lib/flight/gpTleConversion");
const {parseGpJsonCatalog} = require("../app/lib/flight/gpJsonImport.ts") as typeof import("../app/lib/flight/gpJsonImport");
const {createGpSatrec} = require("../app/lib/flight/gpCatalogPropagation.ts") as typeof import("../app/lib/flight/gpCatalogPropagation");

const tleLines = readFileSync("scripts/fixtures/sgp4-vallado.tle", "utf8").split(/\r?\n/);
const tleByCatalog = new Map<string, readonly [string, string]>();
for (let i = 0; i + 1 < tleLines.length; i++) {
  const line1 = tleLines[i]!.trim(), line2 = tleLines[i + 1]!.trim();
  if (line1.startsWith("1 ") && line2.startsWith("2 ")) tleByCatalog.set(line1.slice(2, 7), [line1, line2]);
}
const reference = JSON.parse(readFileSync("scripts/fixtures/sgp4-vallado-reference.json", "utf8")) as {
  source: string; rows: { file: string; seconds: number; state: number[] }[];
};
// The Vallado verification file contains three test IDs with stale checksums.
function withChecksum(line: string): string {
  const elements = line.slice(0, 68);
  let sum = 0;
  for (const character of elements) sum += /\d/.test(character) ? Number(character) : character === "-" ? 1 : 0;
  return elements + String(sum % 10);
}
const gpByCatalog = new Map([...tleByCatalog].map(([id, lines]) => {
  const tle = parseTleCatalog(lines.map(withChecksum).join("\n"))[0]!;
  const catalog = parseGpJsonCatalog(JSON.stringify([gpFieldsFromTle(tle)]), reference.source);
  return [id, createGpSatrec(catalog.records[0]!)] as const;
}));
const gpRows = [];
const gpInvalidCatalogs: string[] = [];
const rows = [];
const invalidCatalogs: string[] = [];
for (const row of reference.rows) {
  const catalog = row.file.slice(0, 5), tle = tleByCatalog.get(catalog);
  if (!tle) throw new Error(`Missing TLE for ${catalog}`);
  const gpResult = satellite.sgp4(gpByCatalog.get(catalog)!, row.seconds / 60);
  if (gpResult) {
    const {position: gpP, velocity: gpV} = gpResult;
    gpRows.push({file: row.file, seconds: row.seconds,
      positionErrorKm: Math.hypot(...[gpP.x, gpP.y, gpP.z].map((value, i) => value - row.state[i]!)),
      velocityErrorKmPerSec: Math.hypot(...[gpV.x, gpV.y, gpV.z].map((value, i) => value - row.state[i + 3]!)),
    });
  } else {
    gpInvalidCatalogs.push(`${catalog}@${row.seconds}s`);
  }
  const satrec = satellite.twoline2satrec(tle[0], tle[1]);
  const actual = satellite.sgp4(satrec, row.seconds / 60);
  if (!actual) { invalidCatalogs.push(`${catalog}@${row.seconds}s`); continue; }
  const actualState = [actual.position.x, actual.position.y, actual.position.z, actual.velocity.x, actual.velocity.y, actual.velocity.z];
  rows.push({ file: row.file, catalog, seconds: row.seconds,
    positionErrorKm: Math.hypot(...actualState.slice(0, 3).map((value, index) => value - row.state[index]!)),
    velocityErrorKmPerSec: Math.hypot(...actualState.slice(3).map((value, index) => value - row.state[index + 3]!)) });
}
const maxPositionErrorKm = Math.max(...rows.map((row) => row.positionErrorKm));
const maxVelocityErrorKmPerSec = Math.max(...rows.map((row) => row.velocityErrorKmPerSec));
const nominalRows = rows.filter((row) => row.file !== "23599.e");
const maxNominalPositionErrorKm = Math.max(...nominalRows.map((row) => row.positionErrorKm));
const maxNominalVelocityErrorKmPerSec = Math.max(...nominalRows.map((row) => row.velocityErrorKmPerSec));
const knownBoundaryRows = rows.filter((row) => row.file === "23599.e");
const gpNominal = gpRows.filter(row => row.file !== "23599.e");
const gpKnownBoundary = gpRows.filter(row => row.file === "23599.e");
const gpMaxPositionErrorKm = Math.max(...gpNominal.map(row => row.positionErrorKm));
const gpMaxVelocityErrorKmPerSec = Math.max(...gpNominal.map(row => row.velocityErrorKmPerSec));
const gp = {comparedRows: gpRows.length, nominalRows: gpNominal.length, invalidCatalogs: gpInvalidCatalogs,
  maxNominalPositionErrorKm: gpMaxPositionErrorKm, maxNominalVelocityErrorKmPerSec: gpMaxVelocityErrorKmPerSec,
  knownBoundaryMaxPositionErrorKm: Math.max(...gpKnownBoundary.map(row => row.positionErrorKm)),
};
const passed = nominalRows.length === 603 && invalidCatalogs.length === 1 &&
  maxNominalPositionErrorKm < 1e-3 && maxNominalVelocityErrorKmPerSec < 1e-6 &&
  gpNominal.length === nominalRows.length && gpRows.length === rows.length &&
  JSON.stringify(gpInvalidCatalogs) === JSON.stringify(invalidCatalogs) &&
  gpMaxPositionErrorKm < 1e-3 && gpMaxVelocityErrorKmPerSec < 1e-6;
const report = { generatedAt: new Date().toISOString(), implementation: "satellite.js 7.0.0 SGP4", reference: reference.source,
  comparedRows: rows.length, invalidCatalogs, maxPositionErrorKm, maxVelocityErrorKmPerSec,
  nominalRows: nominalRows.length, maxNominalPositionErrorKm, maxNominalVelocityErrorKmPerSec,
  knownBoundary: { case: "23599.e", reason: "official test labels this as the Lyddane bug case; the reference ephemeris contains the discontinuity", rows: knownBoundaryRows.length, maxPositionErrorKm: Math.max(...knownBoundaryRows.map((row) => row.positionErrorKm)) },
  gp, thresholds: { positionKm: 1e-3, velocityKmPerSec: 1e-6 }, passed, rows };
writeFileSync("docs/handoff/f4-sgp4-vallado-validation.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ ...report, rows: undefined }));
if (!passed) process.exitCode = 1;
