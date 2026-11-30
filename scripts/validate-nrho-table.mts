import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import type { EarthMoonCr3bpReplay } from "../app/lib/flight/cr3bp";

const require = createRequire(import.meta.url);
const { integrateNrhoDenseTable, nrhoTableGrid } =
  require("../app/lib/flight/nrhoDenseTable.ts") as typeof import("../app/lib/flight/nrhoDenseTable");

const root = resolve(import.meta.dirname, "..");
const fixtures = join(root, "app/lib/flight/fixtures");
const replay: EarthMoonCr3bpReplay = JSON.parse(readFileSync(join(fixtures, "earth-moon-cr3bp.json"), "utf8"));
const computed = integrateNrhoDenseTable(replay);
const bytes = Buffer.alloc(computed.data.byteLength);
computed.data.forEach((value, index) => bytes.writeDoubleLE(value, index * Float64Array.BYTES_PER_ELEMENT));
const archive = { ...nrhoTableGrid(replay), float64LittleEndianBase64: bytes.toString("base64") };
const fixture = join(fixtures, "earth-moon-nrho-dense.json");
const text = JSON.stringify(archive) + "\n";
if (process.argv.includes("--write")) {
  writeFileSync(fixture, text);
} else {
  assert.equal(readFileSync(fixture, "utf8").replaceAll("\r\n", "\n"), text);
}

console.log(JSON.stringify({
  nodes: computed.nodes,
  float64Values: computed.data.length,
  rawBytes: bytes.length,
  fixtureBytes: Buffer.byteLength(text),
  gzipBytes: gzipSync(text).length,
  brotliBytes: brotliCompressSync(text).length,
  sha256: createHash("sha256").update(bytes).digest("hex"),
}));
