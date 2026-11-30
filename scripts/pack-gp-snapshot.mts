/** Pack an existing, hashed GP/TLE source snapshot for local or static HTTP serving. */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

const require = createRequire(import.meta.url);
const {parseTleCatalog} = require("../app/lib/flight/tleImport.ts") as typeof import("../app/lib/flight/tleImport");
const {gpFieldsFromTle} = require("../app/lib/flight/gpTleConversion.ts") as typeof import("../app/lib/flight/gpTleConversion");
const {parseGpJsonCatalog} = require("../app/lib/flight/gpJsonImport.ts") as typeof import("../app/lib/flight/gpJsonImport");
const {createGpJsonSnapshotManifest} = require("../app/lib/flight/gpCatalogAsset.ts") as typeof import("../app/lib/flight/gpCatalogAsset");

const missionDir = process.env.SOLAR_SIM_MISSION_DIR ?? "D:/SolarSimData/missions";
const {values} = parseArgs({options: {
  input: {type: "string", default: resolve(missionDir, "tle", "starlink.tle")},
  source: {type: "string", default: resolve(missionDir, "tle", "starlink.source.json")},
  format: {type: "string", default: "TLE"},
  output: {type: "string", default: resolve(missionDir, "gp")},
}});
if (values.format !== "GP-JSON" && values.format !== "TLE") throw new RangeError("format must be GP-JSON or TLE");
const source = JSON.parse(readFileSync(values.source, "utf8")) as {url: string; retrievedAt: string; bytes: number; sha256: string};
const raw = readFileSync(values.input);
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
if (raw.length !== source.bytes || digest(raw) !== source.sha256) throw new Error("Source file does not match its recorded length and SHA-256");

const bytes = values.format === "GP-JSON" ? raw : Buffer.from(JSON.stringify(parseTleCatalog(raw.toString("utf8")).map(gpFieldsFromTle)) + "\n");
const catalog = parseGpJsonCatalog(bytes.toString("utf8"), source.url);
const sha256 = digest(bytes);
const manifest = createGpJsonSnapshotManifest(catalog, {
  sourceFormat: values.format, sourceUrl: source.url, retrievedAt: source.retrievedAt,
  revision: `${values.format === "TLE" ? "tle" : "omm"}-${source.retrievedAt.slice(0, 10)}-${sha256.slice(0, 12)}`,
  fileName: "starlink.json", byteLength: bytes.length, sha256,
});
const directory = resolve(values.output, manifest.revision);
mkdirSync(directory, {recursive: true});
writeFileSync(resolve(directory, manifest.fileName), bytes);
writeFileSync(resolve(directory, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify({directory, manifest}));
