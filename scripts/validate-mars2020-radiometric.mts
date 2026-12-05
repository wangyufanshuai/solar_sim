import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const { importMission, sampleMissionIcrf } = require("../app/lib/flight/missionReplay.ts") as typeof import("../app/lib/flight/missionReplay");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { solveTwoWayRangeObservation } = require("../app/lib/flight/radiometricObservables.ts") as typeof import("../app/lib/flight/radiometricObservables");

const root = resolve(import.meta.dirname, "..");
const missionDirectory = process.env.SOLAR_SIM_MARS2020_DIR ?? "D:/SolarSimData/missions/mars2020";
const archivePath = join(missionDirectory, "mars2020-cruise-horizons.txt");
const cruisePath = join(missionDirectory, "m2020_cruise_od138_v1.bsp");
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const reportPath = join(root, "docs/handoff/mars2020-radiometric-report.json");
const archiveBytes = readFileSync(archivePath);
const kernelBytes = readFileSync(kernelPath);
const archive = importMission({ format: "Horizons", content: archiveBytes.toString("utf8"), sourceReference: "https://ssd.jpl.nasa.gov/horizons/" });
const segment = archive.segments[0]!;
const start = segment.usableStart.secondsSinceJ2000;
const end = segment.usableEnd.secondsSinceJ2000;
const sampleOffsets = [7, 30, 90, 150, 190].map(days => days * 86_400).filter(offset => start + offset < end - 86_400);
const epochs = [...sampleOffsets.map(offset => start + offset), end - 86_400];
const uniqueEpochs = [...new Set(epochs)].sort((a, b) => a - b);
const evaluator = new De440Evaluator(parseDe440Kernel(kernelBytes), {
  start: segment.usableStart,
  end: segment.usableEnd,
  bodyIds: ["sun", "earth"],
  frame: "ICRF",
  center: { bodyId: "sun" },
}, "de440s-2020-12-21");
const provider = {
  stateAt(bodyId: string, tdbSeconds: number) {
    const tdb = { scale: "TDB" as const, secondsSinceJ2000: tdbSeconds };
    if (bodyId === "earth") {
      const earth = evaluator.bodyState("earth", tdb, "ICRF", { bodyId: "sun" });
      return { positionM: earth.posKm.map(value => value * 1000) as [number, number, number], velocityMPerSec: earth.velKmPerSec.map(value => value * 1000) as [number, number, number] };
    }
    if (bodyId === "mars2020") {
      const craft = sampleMissionIcrf(archive, 0, tdb);
      return { positionM: craft.posKm.map(value => value * 1000) as [number, number, number], velocityMPerSec: craft.velKmPerSec.map(value => value * 1000) as [number, number, number] };
    }
    throw new RangeError(`Unknown radiometric body ${bodyId}`);
  },
};
const halfStepS = 30;
const rows = uniqueEpochs.map(receptionTdbSeconds => {
  const observation = solveTwoWayRangeObservation(provider, "earth", "mars2020", receptionTdbSeconds, { rangeRateHalfStepS: halfStepS });
  return {
    receptionTdbSeconds,
    turnaroundTdbSeconds: observation.turnaroundTdbSeconds,
    rangeM: observation.rangeM,
    rangeRateMPerSec: observation.rangeRateMPerSec,
    lightTimeOutboundS: observation.outbound.lightTimeS,
    lightTimeReturnS: observation.returnLeg.lightTimeS,
    maxGeometricResidualS: observation.maxGeometricResidualS,
  };
});
assert.ok(rows.length >= 4);
assert.ok(rows.every(row => row.turnaroundTdbSeconds < row.receptionTdbSeconds));
assert.ok(rows.every(row => row.maxGeometricResidualS < 1e-9));
assert.ok(rows.every((row, index) => index === 0 || row.receptionTdbSeconds > rows[index - 1]!.receptionTdbSeconds));
assert.throws(() => sampleMissionIcrf(archive, 0, { scale: "TDB", secondsSinceJ2000: start - 1 }), /outside usable/);

const python = spawnSync(process.env.SOLAR_SIM_PYTHON ?? "python", [join(root, "scripts/validate-mars2020-radiometric.py")], {
  cwd: root,
  encoding: "utf8",
  input: JSON.stringify({
    de440Path: kernelPath,
    cruisePath,
    epochsTdbSeconds: uniqueEpochs,
    rangeRateHalfStepS: halfStepS,
  }),
  maxBuffer: 2_000_000,
});
assert.ifError(python.error);
assert.equal(python.status, 0, python.stderr);
const pds = JSON.parse(python.stdout) as {
  source: { de440: { sha256: string; bytes: number }; cruise: { sha256: string; bytes: number } };
  coverageTdbSeconds: readonly (readonly [number, number])[];
  rows: readonly { available: boolean; receptionTdbSeconds: number; rangeM?: number; rangeRateMPerSec?: number; maxGeometricResidualS?: number; cspiceCn?: { rangeM: number; rangeRateMPerSec: number; turnaroundTdbSeconds: number; outbound: { lightTimeS: number }; returnLeg: { lightTimeS: number } }; geometricVsCspiceCn?: { rangeDifferenceM: number; rangeRateDifferenceMPerSec: number; turnaroundDifferenceS: number } }[];
};
assert.ok(pds.rows.some(row => row.available));
const comparisons = rows.map((row, index) => {
  const reference = pds.rows[index]!;
  if (!reference.available) return { receptionTdbSeconds: row.receptionTdbSeconds, available: false };
  return {
    receptionTdbSeconds: row.receptionTdbSeconds,
    available: true,
    rangeDifferenceKm: (row.rangeM - reference.rangeM!) / 1000,
    rangeRateDifferenceMPerSec: row.rangeRateMPerSec - reference.rangeRateMPerSec!,
    sourceResidualS: reference.maxGeometricResidualS,
    cspiceCnRangeDifferenceM: row.rangeM - reference.cspiceCn!.rangeM,
    cspiceCnRangeRateDifferenceMPerSec: row.rangeRateMPerSec - reference.cspiceCn!.rangeRateMPerSec,
    cspiceCnTurnaroundDifferenceS: row.turnaroundTdbSeconds - reference.cspiceCn!.turnaroundTdbSeconds,
    cspiceCnOutboundLightTimeDifferenceS: row.lightTimeOutboundS - reference.cspiceCn!.outbound.lightTimeS,
    cspiceCnReturnLightTimeDifferenceS: row.lightTimeReturnS - reference.cspiceCn!.returnLeg.lightTimeS,
    pdsGeometricVsCspiceCnRangeDifferenceM: reference.geometricVsCspiceCn!.rangeDifferenceM,
    pdsGeometricVsCspiceCnRangeRateDifferenceMPerSec: reference.geometricVsCspiceCn!.rangeRateDifferenceMPerSec,
    pdsGeometricVsCspiceCnTurnaroundDifferenceS: reference.geometricVsCspiceCn!.turnaroundDifferenceS,
  };
});
const report = {
  schema: "mars2020-radiometric-diagnostic-v1",
  source: {
    archive: { name: archivePath, bytes: archiveBytes.length, sha256: createHash("sha256").update(archiveBytes).digest("hex"), reference: "JPL Horizons hourly Mars 2020 -168 archive" },
    de440: { name: kernelPath, bytes: kernelBytes.length, sha256: createHash("sha256").update(kernelBytes).digest("hex"), revision: "de440s-2020-12-21" },
    pds: pds.source.cruise,
  },
  geometry: { observer: "Earth geocentre", target: "Mars 2020 spacecraft", frame: "ICRF", center: "SSB", timeScale: "TDB", interpolation: "cubic Hermite in source frame", sourceStepSeconds: segment.states[1]!.tdb.secondsSinceJ2000 - segment.states[0]!.tdb.secondsSinceJ2000, rangeRateHalfStepS: halfStepS, model: "geometric two-way retarded light time" },
  rows,
  pdsCoverageTdbSeconds: pds.coverageTdbSeconds,
  pdsComparison: comparisons,
  scope: ["No Shapiro delay", "No plasma or station coordinates", "No Earth rotation", "PDS comparison reflects source ephemeris differences and is not DSN telemetry reconstruction"],
};
const output = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--write")) writeFileSync(reportPath, output);
else assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), output);
console.log(JSON.stringify(report, null, 2));
