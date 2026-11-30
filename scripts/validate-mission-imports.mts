/** F4 source-state and declared-frame acceptance. No orbit fitting or synthetic source replacement. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { importOem } = require("../app/lib/flight/oemImport.ts") as typeof import("../app/lib/flight/oemImport");
const { importHorizons } = require("../app/lib/flight/horizonsImport.ts") as typeof import("../app/lib/flight/horizonsImport");
const { importTle, parseTleCatalog, tleEpochAtOffset } = require("../app/lib/flight/tleImport.ts") as typeof import("../app/lib/flight/tleImport");
const { icrfFromTeme, ICRF_FROM_EME2000, importFrameRotation } = require("../app/lib/astro/missionFrames.ts") as typeof import("../app/lib/astro/missionFrames");
const { sampleImportedSegment } = require("../app/lib/flight/importedEphemeris.ts") as typeof import("../app/lib/flight/importedEphemeris");

const root = process.env.SOLAR_SIM_MISSION_DIR ?? "D:/SolarSimData/missions";
const txt = importOem(readFileSync(join(root, "iss/ISS.OEM_J2K_EPH.txt"), "utf8"), "NASA/JSC public ISS OEM text");
const xml = importOem(readFileSync(join(root, "iss/ISS.OEM_J2K_EPH.xml"), "utf8"), "NASA/JSC public ISS OEM XML");
let maxOemPositionErrorKm = 0, maxOemVelocityErrorKmPerSec = 0, maxOemEpochErrorS = 0, oemRows = 0;
if (txt.segments.length !== xml.segments.length) throw new Error("NASA source segment counts differ");
for (let k = 0; k < txt.segments.length; k++) {
  const a = txt.segments[k]!, b = xml.segments[k]!;
  if (a.states.length !== b.states.length || a.frame !== b.frame || JSON.stringify(a.center) !== JSON.stringify(b.center)) throw new Error("NASA source shape/frame/centre differs");
  for (let i = 0; i < a.states.length; i++) {
    const x = a.states[i]!, y = b.states[i]!;
    maxOemPositionErrorKm = Math.max(maxOemPositionErrorKm, Math.hypot(...x.posKm.map((v, j) => v-y.posKm[j]!)));
    maxOemVelocityErrorKmPerSec = Math.max(maxOemVelocityErrorKmPerSec, Math.hypot(...x.velKmPerSec.map((v, j) => v-y.velKmPerSec[j]!)));
    maxOemEpochErrorS = Math.max(maxOemEpochErrorS, Math.abs(x.tdb.secondsSinceJ2000-y.tdb.secondsSinceJ2000));
    oemRows++;
  }
}

const raw = JSON.parse(readFileSync("scripts/fixtures/f4-horizons-juno.json", "utf8"));
const horizons = importHorizons(JSON.stringify(raw.payload), raw.sourceReference);
const reference = JSON.parse(readFileSync("scripts/fixtures/flight-horizons.json", "utf8")).cases[0];
let maxHorizonsPositionErrorKm = 0, maxHorizonsVelocityErrorKmPerSec = 0;
for (let i = 0; i < reference.rows.length; i++) {
  const actual = horizons.segments[0]!.states[i]!, expected = reference.rows[i];
  maxHorizonsPositionErrorKm = Math.max(maxHorizonsPositionErrorKm, Math.hypot(...actual.posKm.map((v, j) => v-expected.posKm[j])));
  maxHorizonsVelocityErrorKmPerSec = Math.max(maxHorizonsVelocityErrorKmPerSec, Math.hypot(...actual.velKmPerSec.map((v, j) => v-expected.velKmPerSec[j])));
}

const tleText = readFileSync("scripts/fixtures/sgp4-vallado.tle", "utf8").split(/\r?\n/);
const pairs = new Map<string, string>();
for (let i = 0; i + 1 < tleText.length; i++) if (tleText[i]!.startsWith("1 ") && tleText[i+1]!.startsWith("2 ")) {
  pairs.set(tleText[i]!.slice(2,7), tleText[i]!.slice(0,69)+"\n"+tleText[i+1]!.slice(0,69));
}
const vallado = JSON.parse(readFileSync("scripts/fixtures/sgp4-vallado-reference.json", "utf8"));
const checksumRepairs: {catalogId:string; original:string; repaired:string}[] = [];
const strictParserRejectedCatalogs: string[] = [];
const normalizeTestChecksum = (line:string) => {
  const body = line.slice(0,68);
  const sum = [...body].reduce((s,c) => s+(/\d/.test(c)?Number(c):c==="-"?1:0),0);
  return body+String(sum%10);
};
for (const catalogId of ["33333","33334","33335"]) {
  const text = pairs.get(catalogId)!;
  try { parseTleCatalog(text); } catch (error) {
    if (!String(error).includes("checksum")) throw error;
    strictParserRejectedCatalogs.push(catalogId);
    const repaired = text.split("\n").map(normalizeTestChecksum).join("\n");
    checksumRepairs.push({catalogId,original:text,repaired});
    pairs.set(catalogId,repaired);
  }
}
const sgp4Rows: { catalogId: string; seconds: number; positionErrorKm: number; velocityErrorKmPerSec: number; knownBoundary: boolean }[] = [];
const sgp4Rejected: { catalogId: string; seconds: number; reason: string }[] = [];
for (const row of vallado.rows as {file: string; seconds: number; state: number[]}[]) {
  const catalogId = row.file.slice(0,5);
  try {
    const record = parseTleCatalog(pairs.get(catalogId)!)[0]!;
    const state = importTle(record, [tleEpochAtOffset(record, row.seconds)], vallado.source, 2000).segments[0]!.states[0]!;
    sgp4Rows.push({ catalogId, seconds: row.seconds, knownBoundary: catalogId === "23599",
      positionErrorKm: Math.hypot(...state.posKm.map((v, j) => v-row.state[j]!)),
      velocityErrorKmPerSec: Math.hypot(...state.velKmPerSec.map((v, j) => v-row.state[j+3]!)) });
  } catch (error) { sgp4Rejected.push({ catalogId, seconds: row.seconds, reason: String(error) }); }
}
const nominal = sgp4Rows.filter(row => !row.knownBoundary), boundary = sgp4Rows.filter(row => row.knownBoundary);
const maxSgp4NominalPositionErrorKm = Math.max(...nominal.map(row => row.positionErrorKm));
const maxSgp4NominalVelocityErrorKmPerSec = Math.max(...nominal.map(row => row.velocityErrorKmPerSec));

const frames = JSON.parse(readFileSync("scripts/fixtures/mission-frame-sofa.json", "utf8"));
let maxFrameMatrixError = 0, maxFrameDerivativeErrorPerSec = 0;
for (const row of frames.rows as {ttSeconds: number;tdbSeconds:number;matrix:number[];derivative:number[]}[]) {
  const actual = icrfFromTeme(row.ttSeconds), full = importFrameRotation("TEME", { tdb: { scale:"TDB",secondsSinceJ2000:row.tdbSeconds } });
  maxFrameMatrixError = Math.max(maxFrameMatrixError, ...actual.map((v,j) => Math.abs(v-row.matrix[j]!)));
  maxFrameDerivativeErrorPerSec = Math.max(maxFrameDerivativeErrorPerSec, ...full.derivative.map((v,j) => Math.abs(v-row.derivative[j]!)));
}
const maxBiasMatrixError = Math.max(...ICRF_FROM_EME2000.map((v,i) => Math.abs(v-frames.eme2000ToIcrf[i])));

// Remove every other source point, then evaluate its epoch with the same Hermite sampler.
// This measures interpolation sensitivity at an 8-minute gap, not orbit truth uncertainty.
const original = txt.segments[0]!, decimated = { ...original, states: original.states.filter((_,i) => i%2 === 0) };
let maxIssEightMinuteGapPositionErrorKm = 0, maxIssEightMinuteGapPositionErrorGuardedKm = 0;
for (let i=1;i<original.states.length-1;i+=2) {
  const expected = original.states[i]!, actual = sampleImportedSegment(decimated, expected.tdb);
  maxIssEightMinuteGapPositionErrorKm = Math.max(maxIssEightMinuteGapPositionErrorKm, Math.hypot(...actual.posKm.map((v,j) => v-expected.posKm[j]!)));
  const guarded = sampleImportedSegment(decimated, expected.tdb, { method: "guarded-Hermite-7" });
  maxIssEightMinuteGapPositionErrorGuardedKm = Math.max(maxIssEightMinuteGapPositionErrorGuardedKm, Math.hypot(...guarded.posKm.map((v,j) => v-expected.posKm[j]!)));
}
const passed = oemRows > 5000 && maxOemPositionErrorKm < 1e-8 && maxOemVelocityErrorKmPerSec < 1e-11 && maxOemEpochErrorS === 0 &&
  horizons.segments[0]!.states.length === 31 && maxHorizonsPositionErrorKm === 0 && maxHorizonsVelocityErrorKmPerSec === 0 &&
  nominal.length === 603 && maxSgp4NominalPositionErrorKm < 1e-5 && maxSgp4NominalVelocityErrorKmPerSec < 1e-8 &&
  boundary.length === 37 && sgp4Rejected.length === 1 && sgp4Rejected[0]!.catalogId === "33334" &&
  maxFrameMatrixError < 1e-14 && maxFrameDerivativeErrorPerSec < 2e-15 && maxBiasMatrixError < 3e-16;
const report = {
  generatedAt:new Date().toISOString(),roadmap:"F4",passed,
  oem:{reference:"NASA/JSC text and XML for the same published ISS prediction",rows:oemRows,maxPositionErrorKm:maxOemPositionErrorKm,maxVelocityErrorKmPerSec:maxOemVelocityErrorKmPerSec,maxEpochErrorS:maxOemEpochErrorS,
    maxEightMinuteGapPositionErrorKm:maxIssEightMinuteGapPositionErrorKm,maxEightMinuteGapPositionErrorGuardedKm:maxIssEightMinuteGapPositionErrorGuardedKm,maxEightMinuteGapImprovementFactor:maxIssEightMinuteGapPositionErrorKm/maxIssEightMinuteGapPositionErrorGuardedKm,selectedDefault:"guarded-Hermite-7 for OEM replay segments with at least four source states; explicit boundaries are required when present",interpolationNote:"Independent format agreement and 8-minute decimation test. This does not measure uncertainty of the source orbit or the 4-minute midpoint error."},
  horizons:{reference:raw.sourceReference,rows:reference.rows.length,maxPositionErrorKm:maxHorizonsPositionErrorKm,maxVelocityErrorKmPerSec:maxHorizonsVelocityErrorKmPerSec},
  sgp4:{reference:vallado.source,nominalRows:nominal.length,maxNominalPositionErrorKm:maxSgp4NominalPositionErrorKm,maxNominalVelocityErrorKmPerSec:maxSgp4NominalVelocityErrorKmPerSec,
    inputPolicy:"Production defaults to a 7-day TLE age limit. Official stress vectors are explicitly allowed 2000 days in this validator only. Synthetic catalog IDs 33333/33334/33335 retain their element fields; only checksums are recomputed for numerical comparison.",strictParserRejectedCatalogs,checksumRepairs,
    knownBoundary:{catalogId:"23599",rows:boundary.length,maxPositionErrorKm:Math.max(...boundary.map(row=>row.positionErrorKm))},rejected:sgp4Rejected},
  frames:{reference:frames.source,rows:frames.rows.length,maxMatrixError:maxFrameMatrixError,maxDerivativeErrorPerSec:maxFrameDerivativeErrorPerSec,maxBiasMatrixError,
    model:"Classical IAU1976/1980, Eqeq94, IAU2000 frame bias. Modern IAU2006/2000A and EOP differences are not claimed to be zero."},
  sgp4Rows,
};
writeFileSync("docs/handoff/f4-mission-import-validation.json",JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({...report,sgp4Rows:undefined,sgp4:{...report.sgp4,checksumRepairs:report.sgp4.checksumRepairs.map(x=>x.catalogId)}}));
if(!passed)process.exitCode=1;
