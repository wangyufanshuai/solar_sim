import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { ImportedState } from "../app/lib/flight/importedEphemeris";

const require = createRequire(import.meta.url);
const { importMission } = require("../app/lib/flight/missionReplay.ts") as typeof import("../app/lib/flight/missionReplay");
const { importEpoch } = require("../app/lib/flight/importTime.ts") as typeof import("../app/lib/flight/importTime");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { BODY_NAIF_IDS } = require("../app/lib/astro/bodyCatalog.ts") as typeof import("../app/lib/astro/bodyCatalog");
const { dot, subtract } = require("../app/lib/flight/planetaryConics.ts") as typeof import("../app/lib/flight/planetaryConics");
const {
  mars2020NavigationBodies, buildMars2020NavigationBenchmark, mars2020ForecastEndTdbSeconds,
  forecastMars2020ReferenceBrackets, marsEntryConditions,
} =
  require("../app/lib/flight/mars2020Navigation.ts") as typeof import("../app/lib/flight/mars2020Navigation");

const mode = process.argv[2];
if (mode !== "--write" && mode !== "--check" && mode !== "--pds" && mode !== "--pds-check" && mode !== "--pds-write") {
  throw new RangeError("Use --write, --check, --pds, --pds-check or --pds-write");
}
const root = resolve(import.meta.dirname, "..");
const directory = process.env.SOLAR_SIM_MARS2020_DIR ?? "D:/SolarSimData/missions/mars2020";
const archivePath = join(directory, "mars2020-cruise-horizons.txt");
const kernelPath = process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const archiveBytes = readFileSync(archivePath);
const kernelBytes = readFileSync(kernelPath);
const sha256 = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const imported = importMission({
  format: "Horizons", content: archiveBytes.toString("utf8"),
  sourceReference: "https://ssd.jpl.nasa.gov/horizons/",
});
const segment = imported.segments[0]!;
const start = segment.states[0]!.tdb;
const end = { scale: "TDB" as const, secondsSinceJ2000: mars2020ForecastEndTdbSeconds };
const evaluator = new De440Evaluator(parseDe440Kernel(kernelBytes), {
  start, end, bodyIds: mars2020NavigationBodies, frame: "ICRF", center: { bodyId: "sun" },
}, "de440s-local");
const reportPath = join(root, "docs/handoff/mars2020-navigation-report.json");
if (mode.startsWith("--pds")) {
  const saved = JSON.parse(readFileSync(reportPath, "utf8")) as {
    source: { archiveSha256: string; kernelSha256: string };
    benchmark: ReturnType<typeof buildMars2020NavigationBenchmark>;
  };
  assert.equal(sha256(archiveBytes), saved.source.archiveSha256, "The Horizons source differs from the benchmark report");
  assert.equal(sha256(kernelBytes), saved.source.kernelSha256, "The planet kernel differs from the benchmark report");

  const args = [
    join(root, "scripts/validate-mars2020-pds.py"), "--report", reportPath, "--de440", resolve(kernelPath),
    "--cruise", resolve(directory, "m2020_cruise_od138_v1.bsp"), "--edl", resolve(directory, "m2020_edl_v01.bsp"),
  ];
  const marsSatellites = process.env.SOLAR_SIM_MARS_SATELLITES_FILE;
  if (marsSatellites) args.push("--mars-satellites", resolve(marsSatellites));
  const result = spawnSync(process.env.SOLAR_SIM_PYTHON ?? "python", args, {
    encoding: "utf8", timeout: 120_000, maxBuffer: 1_048_576,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const reference = JSON.parse(result.stdout) as {
    frame: string; timeScale: string;
    cruise: {
      maneuvers: { id: string; bracket: { side: string; reference: ImportedState }[] }[];
      tcm2EarlierBracket: { before: ImportedState; after: ImportedState };
    };
    entry: { inwardRoot: ImportedState | null; sphereResidualKm?: number; forecastMinusSpiceS?: number };
  };
  assert.equal(reference.frame, "ICRF");
  assert.equal(reference.timeScale, "TDB");
  const original = saved.benchmark.maneuvers;
  assert.deepEqual(reference.cruise.maneuvers.map(item => item.id), original.map(item => item.id));
  const brackets = reference.cruise.maneuvers.map(({ id, bracket }, i) => {
    assert.deepEqual(bracket.map(state => state.side), ["before", "after"]);
    const before = bracket[0]!.reference, after = bracket[1]!.reference;
    assert.deepEqual(before.tdb, original[i]!.before.tdb);
    assert.deepEqual(after.tdb, original[i]!.after.tdb);
    return { id, before, after };
  });
  const forecasts = forecastMars2020ReferenceBrackets(brackets, evaluator, saved.benchmark.cruise.radiationM2PerKg);
  const horizonsComparison = forecasts.map((data, i) => {
    const archived = original[i]!;
    const netB = subtract(data.withCorrection.bPlane.bVectorKm, data.noCorrection.bPlane.bVectorKm);
    const archivedB = subtract(archived.withCorrection.bPlane.bVectorKm, archived.noCorrection.bPlane.bVectorKm);
    const change = subtract(netB, archivedB);
    return {
      id: data.id,
      differenceInManeuverBShiftKm: {
        t: dot(change, archived.noCorrection.bPlane.tHat), r: dot(change, archived.noCorrection.bPlane.rHat),
      },
      differenceInFittedDeltaVMPerSec: data.reconstructedImpulse.deltaVMPerSec - archived.reconstructedImpulse.deltaVMPerSec,
      differenceInUnexplainedPositionKm: data.reconstructedImpulse.positionErrorKm - archived.reconstructedImpulse.positionErrorKm,
    };
  });
  const forecastEntry = saved.benchmark.shortArc.entry;
  assert.ok(forecastEntry, "The saved arrival forecast must include an inward Mars entry");
  const pdsEntry = reference.entry.inwardRoot && marsEntryConditions(reference.entry.inwardRoot);
  const entryMarsFixedComparison = pdsEntry && {
    pdsSpeedKmPerSec: pdsEntry.marsFixedSpeedKmPerSec,
    pdsFlightPathAngleDeg: pdsEntry.marsFixedFlightPathAngleDeg,
    forecastMinusPdsSpeedMPerSec: 1000 * (forecastEntry.marsFixedSpeedKmPerSec - pdsEntry.marsFixedSpeedKmPerSec),
    forecastMinusPdsFlightPathAngleDeg: forecastEntry.marsFixedFlightPathAngleDeg - pdsEntry.marsFixedFlightPathAngleDeg,
  };
  const tcm2Earlier = forecastMars2020ReferenceBrackets([{ id: "TCM-2", ...reference.cruise.tcm2EarlierBracket }],
    evaluator, saved.benchmark.cruise.radiationM2PerKg)[0]!;
  const output = JSON.stringify({ reference, forecasts, horizonsComparison, tcm2Earlier, entryMarsFixedComparison }, null, 2) + "\n";
  if (mode !== "--pds") {
    assert.ok(Math.abs(reference.entry.sphereResidualKm ?? Infinity) < 1e-6);
    assert.ok(Math.abs(reference.entry.forecastMinusSpiceS ?? Infinity) < 2);
    assert.ok(forecasts[1]!.reconstructedImpulse.deltaVMPerSec < 1e-3,
      "The later Horizons TCM-2 bracket should be a coast in OD138");
    assert.ok(tcm2Earlier.reconstructedImpulse.deltaVMPerSec > 0.1 && tcm2Earlier.reconstructedImpulse.deltaVMPerSec < 0.3,
      "OD138 should resolve the actual change in the earlier TCM-2 bracket");
    const pdsReportPath = join(root, "docs/handoff/mars2020-pds-comparison.json");
    if (mode === "--pds-write") writeFileSync(pdsReportPath, output);
    else assert.equal(readFileSync(pdsReportPath, "utf8").replaceAll("\r\n", "\n"), output);
  }
  writeFileSync(process.stdout.fd, output);
  process.exit(0);
}

const benchmark = buildMars2020NavigationBenchmark(segment, evaluator, { seed: 20201115, trials: 256 });
assert.equal(benchmark.monteCarlo.seed, 20201115);
assert.equal(benchmark.monteCarlo.trials, 256);
assert.equal(benchmark.monteCarlo.entryHits, 256);
const finalManeuver = benchmark.maneuvers.at(-1)!;
assert.deepEqual(benchmark.monteCarlo.initialStateTdb, finalManeuver.before.tdb);
assert.deepEqual(benchmark.monteCarlo.impulseTdb, finalManeuver.reconstructedImpulse.epoch);
assert.deepEqual(benchmark.monteCarlo.startTdb, finalManeuver.after.tdb);
assert.ok(benchmark.monteCarlo.impulseLeadS > 0);
assert.equal(benchmark.monteCarlo.zeroErrorPositionResidualKm, 0);
assert.equal(benchmark.monteCarlo.zeroErrorVelocityResidualKmPerSec, 0);
assert.equal(benchmark.monteCarlo.distributions.entryMarsFixedSpeedErrorMPerSec?.count, 256);
assert.equal(benchmark.monteCarlo.distributions.entryMarsFixedAngleErrorDeg?.count, 256);
assert.equal(benchmark.maneuvers.length, 3);
assert.deepEqual(benchmark.maneuvers.map(maneuver => maneuver.withCorrection.entry !== null), [false, false, true]);
assert.ok(!benchmark.maneuvers[1]!.effectiveImpulse.fitsInsideSourceBracket,
  "The archived TCM-2 seam cannot be replaced by one impulse inside its bracket");
assert.ok(benchmark.cruise.rows.at(-1)!.radiationPositionKm < 0.5);
assert.ok(Math.abs(benchmark.shortArc.entryTimeDifferenceS) < 2);
assert.ok(Math.abs(benchmark.shortArc.entryAngleDifferenceDeg) < 0.1);
assert.ok(Math.abs(benchmark.shortArc.entryMarsFixedSpeedDifferenceMPerSec) < 5);
assert.ok(Math.abs(benchmark.shortArc.entryMarsFixedAngleDifferenceDeg) < 0.1);
assert.ok(benchmark.numericalConvergence.bVectorDifferenceM < 0.1);
assert.ok(benchmark.numericalConvergence.entryPositionDifferenceM < 0.1);
assert.ok(benchmark.propellant.modeledRemainingKg > 0);
for (const maneuver of benchmark.maneuvers) {
  const { reconstructedImpulse: fit, bPlaneShiftInPreBurnBasisKm: shift } = maneuver;
  assert.ok(fit.positionErrorKm <= maneuver.effectiveImpulse.positionGapKm + 1e-6);
  assert.ok(fit.velocityErrorMPerSec <= 1e-7);
  for (const axis of ["t", "r"] as const) {
    assert.ok(Math.abs(shift[axis] - fit.bPlaneShiftInPreBurnBasisKm[axis] - fit.remainingBPlaneShiftInPreBurnBasisKm[axis]) < 1e-8);
  }
}
assert.equal(benchmark.maneuvers[1]!.reconstructedImpulse.boundary, "start");

const report = {
  source: {
    archivePath: "D:/SolarSimData/missions/mars2020/mars2020-cruise-horizons.txt",
    archiveSha256: sha256(archiveBytes), archiveBytes: archiveBytes.length,
    archiveReference: "https://ssd.jpl.nasa.gov/horizons/",
    navigationDesignReference: "https://ntrs.nasa.gov/citations/20230005656",
    entryConditionsReference: "https://ntrs.nasa.gov/citations/20210024320",
    orbitDeterminationReference: "https://ntrs.nasa.gov/citations/20230005691",
    reconstructionReference: "https://ntrs.nasa.gov/citations/20230006978",
    spiceArchiveReference: "https://naif.jpl.nasa.gov/pub/naif/pds/pds4/mars2020/mars2020_spice/document/spiceds_v003.html",
    kernelPath: "D:/SolarSimData/ephemeris/de440s.bsp", kernelSha256: sha256(kernelBytes),
  },
  scope: {
    status: "preliminary-Horizons-hourly-archive",
    note: "One-sided numerical forecasts start from the hourly Horizons archive. Impulse equivalents represent differences of source state and coast prediction, including any source seams. The Mars 2020 telemetry solution is a separate reference.",
    frame: "heliocentric ICRF", timeScale: "TDB", units: "km, km/s, seconds",
    omitted: ["attitude telemetry", "radiometric covariance", "thruster calibration", "Mars atmosphere and EDL"],
  },
  archive: {
    craftId: imported.craftId, frame: segment.frame, center: segment.center, timeSystem: segment.timeSystem,
    firstTdb: segment.states[0]!.tdb, lastTdb: segment.states.at(-1)!.tdb, states: segment.states.length,
  },
  benchmark,
};
const output = JSON.stringify(report, null, 2) + "\n";
if (mode === "--write") writeFileSync(reportPath, output);
else assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), output);
console.log(JSON.stringify({
  reportPath, archiveStates: segment.states.length,
  maneuvers: benchmark.maneuvers.map(m => ({
    id: m.id, effectiveDvMPerSec: m.effectiveImpulse.deltaVMPerSec,
    sourceBracketS: m.effectiveImpulse.leadBeforePostStateS,
    fitsInsideSourceBracket: m.effectiveImpulse.fitsInsideSourceBracket,
    bShiftKm: m.bPlaneShiftInPreBurnBasisKm, entryShiftS: m.entryShiftS,
    impulseFitPositionErrorKm: m.reconstructedImpulse.positionErrorKm, impulseFitBoundary: m.reconstructedImpulse.boundary,
    remainingBShiftKm: m.reconstructedImpulse.remainingBPlaneShiftInPreBurnBasisKm,
  })),
  entry: benchmark.shortArc,
  monteCarlo: benchmark.monteCarlo.distributions,
  propellant: benchmark.propellant,
}, null, 2));
