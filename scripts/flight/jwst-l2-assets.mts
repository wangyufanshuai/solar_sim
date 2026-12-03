import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { JwstCartesianNode, JwstHaloData } from "../../app/lib/flight/jwstHaloData";

const require = createRequire(import.meta.url);
const { importHorizons } = require("../../app/lib/flight/horizonsImport.ts") as typeof import("../../app/lib/flight/horizonsImport");
const { buildJwstHaloModel, compareJwstHalo } = require("../../app/lib/flight/jwstHalo.ts") as typeof import("../../app/lib/flight/jwstHalo");
export const fixtureUrl = new URL("../../app/lib/flight/fixtures/jwst-l2-reference.json", import.meta.url);

const inputs = {
  jwst: {
    id: -170, file: "horizons-jwst-170-vectors.txt", bytes: 348_775,
    sha256: "8d0433695e6f40386d4515fab489baa2a6b00c84cd6f1de2a0464ee9e818b07a",
  },
  emb: {
    id: 3, file: "horizons-emb-3-vectors.txt", bytes: 346_287,
    sha256: "45fe742c03a4b4e71b2b2b35d7ac04d1ce5df322bf4191ea29aaac83815284f9",
  },
};
const source = "NASA/JPL Horizons";
const startLabel = "2022-02-01", endLabel = "2026-11-15";
const startJdTdb = 2459611.5, endJdTdb = 2461359.5;
const stepS = 86_400;

export function horizonsQuery(id: number): string {
  const url = new URL("https://ssd.jpl.nasa.gov/api/horizons.api");
  url.search = new URLSearchParams({
    format: "text", COMMAND: `'${id}'`, OBJ_DATA: "'YES'", MAKE_EPHEM: "'YES'",
    EPHEM_TYPE: "'VECTORS'", CENTER: "'500@10'", START_TIME: `'${startLabel}'`, STOP_TIME: `'${endLabel}'`,
    STEP_SIZE: "'1 d'", TIME_TYPE: "'TDB'", REF_PLANE: "'FRAME'", REF_SYSTEM: "'ICRF'",
    VEC_CORR: "'NONE'", OUT_UNITS: "'KM-S'", VEC_TABLE: "'2'", CSV_FORMAT: "'YES'",
  }).toString();
  return url.href;
}

function readTrack(directory: string, def: typeof inputs.jwst) {
  const raw = readFileSync(join(directory, def.file));
  assert.equal(raw.length, def.bytes, `${def.file} byte count`);
  assert.equal(createHash("sha256").update(raw).digest("hex"), def.sha256, `${def.file} SHA-256`);
  const text = raw.toString("utf8");
  assert.match(text, /^API SOURCE: NASA\/JPL Horizons API\s*$/m);
  assert.match(text, /^Output units\s*:\s*KM-S\s*$/m);
  const ephemeris = importHorizons(text, horizonsQuery(def.id));
  assert.equal(ephemeris.craftId, `naif:${def.id}`, `${def.file} target`);
  assert.equal(ephemeris.segments.length, 1);
  const segment = ephemeris.segments[0]!;
  assert.deepEqual(segment.center, { bodyId: "sun" });
  assert.equal(segment.frame, "ICRF");
  assert.equal(segment.timeSystem, "TDB");
  assert.equal(segment.usableStart.secondsSinceJ2000, (startJdTdb - 2451545) * stepS);
  assert.equal(segment.usableEnd.secondsSinceJ2000, (endJdTdb - 2451545) * stepS);
  assert.equal(segment.states.length, endJdTdb - startJdTdb + 1);
  for (const [i, state] of segment.states.entries()) {
    assert.equal(state.tdb.secondsSinceJ2000, segment.usableStart.secondsSinceJ2000 + i * stepS, `${def.file} epoch at row ${i}`);
  }
  return segment;
}

export function readJwstHorizons(
  directory = process.env.SOLAR_SIM_JWST_DATA_DIR ?? "D:/SolarSimData/missions/jwst-20261201",
): JwstHaloData["reference"] {
  const jwst = readTrack(directory, inputs.jwst);
  const emb = readTrack(directory, inputs.emb);
  const nodes = (source: typeof jwst): JwstCartesianNode[] =>
    source.states.map(state => [...state.posKm, ...state.velKmPerSec]);
  return {
    frame: "ICRF", center: "sun", startTdb: jwst.usableStart, endTdb: jwst.usableEnd, stepS,
    files: { jwst: inputs.jwst.file, emb: inputs.emb.file },
    jwstNodes: nodes(jwst), embNodes: nodes(emb),
  };
}

function main() {
  const reference = readJwstHorizons();
  const model = buildJwstHaloModel();
  const comparison = compareJwstHalo(model, reference);
  const data: JwstHaloData = {
    schema: "jwst-l2-halo", source,
    sourceSha256: { jwst: inputs.jwst.sha256, emb: inputs.emb.sha256 },
    timeSystem: "TDB", frame: "sun-emb-rotating", center: "earth-moon-barycenter",
    units: { position: "km", velocity: "km/s", elapsedTime: "s" },
    approximation: {
      dynamics: "circular restricted three-body problem",
      alignment: "instantaneous Sun–EMB axes, fixed 1 au model scale",
      limitations: ["Circular Sun–EMB orbit", "Earth and Moon as one point mass",
        "Periodic model", "Solar radiation pressure and station-keeping omitted"],
    },
    model, reference, comparison,
  };
  const output = JSON.stringify(data) + "\n";
  if (process.argv.includes("--check")) assert.ok(
    readFileSync(fixtureUrl, "utf8").replaceAll("\r\n", "\n") === output, "JWST fixture differs from regeneration",
  );
  else writeFileSync(fixtureUrl, output);
  console.log(JSON.stringify({
    file: fileURLToPath(fixtureUrl), bytes: Buffer.byteLength(output), referenceNodes: reference.jwstNodes.length,
    modelNodes: model.nodes.length, periodDays: model.periodS / stepS, diagnostics: model.diagnostics,
    phaseOffsetDays: comparison.phaseOffsetS / stepS, rmsKm: comparison.rmsKm,
    fitRmsKm: comparison.phaseFitRmsKm, holdoutRmsKm: comparison.holdoutRmsKm,
    maxErrorKm: comparison.maxErrorKm, maxErrorIndex: comparison.maxErrorIndex,
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
