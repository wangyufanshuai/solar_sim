import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { TdbTime, Vec3 } from "../app/lib/astro/contract";
import type { ImportedSegment } from "../app/lib/flight/importedEphemeris";

const require = createRequire(import.meta.url);
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { importEpoch } = require("../app/lib/flight/importTime.ts") as typeof import("../app/lib/flight/importTime");
const { sampleImportedSegment } = require("../app/lib/flight/importedEphemeris.ts") as typeof import("../app/lib/flight/importedEphemeris");
const { importHorizons } = require("../app/lib/flight/horizonsImport.ts") as typeof import("../app/lib/flight/horizonsImport");
const { earthMarsRefinementJob, refineLambertTransfer } = require("../app/lib/flight/lambertRefinement.ts") as typeof import("../app/lib/flight/lambertRefinement");

const tianwen = process.argv.includes("--tianwen");
const mission = tianwen ? {
  id: "tianwen-1", targetId: "-9901491", launchUtc: "2020-07-23T04:41:00Z",
  arrivalUtc: "2021-02-10T11:52:00Z", arrivalEvent: "Mars capture burn",
  start: "2020-07-24T00:00:00", stop: "2021-02-09T00:00:00",
  defaultDirectory: "D:/SolarSimData/missions/tianwen-1",
  directoryOverride: process.env.SOLAR_SIM_TIANWEN_DIR,
} : {
  id: "mars2020", targetId: "-168", launchUtc: "2020-07-30T11:50:00Z",
  arrivalUtc: "2021-02-18T20:36:50Z", arrivalEvent: "Mars atmospheric entry",
  start: "2020-07-30T12:55:00", stop: "2021-02-18T20:30:00",
  defaultDirectory: "D:/SolarSimData/missions/mars2020",
  directoryOverride: process.env.SOLAR_SIM_MARS2020_DIR,
};
const { launchUtc, arrivalUtc, start, stop } = mission;
const publishedC3 = tianwen ? null : 14.49; // Mars 2020 launch press kit, planned separation orbit.
const hoursStepS = 3600;
const center = { bodyId: "sun" } as const;
const parameters = {
  COMMAND: mission.targetId, CENTER: "500@10", MAKE_EPHEM: "YES", OBJ_DATA: "YES",
  EPHEM_TYPE: "VECTORS", REF_PLANE: "FRAME", REF_SYSTEM: "ICRF", TIME_TYPE: "TDB",
  VEC_CORR: "NONE", OUT_UNITS: "KM-S", VEC_TABLE: "2", CSV_FORMAT: "YES",
  START_TIME: start.replace("T", " "), STOP_TIME: stop.replace("T", " "), STEP_SIZE: "1 h",
};
const request = new URL("https://ssd.jpl.nasa.gov/api/horizons.api");
request.searchParams.set("format", "text");
for (const [key, value] of Object.entries(parameters)) request.searchParams.set(key, "'" + value + "'");
if (process.argv.includes("--request")) {
  console.log(request.href);
  process.exit(0);
}

const published = tianwen ? {
  launchUtc, captureUtc: arrivalUtc, eventPrecisionS: 60,
  launchReport: "https://www.cnsa.gov.cn/n6758823/n6758838/c6809893/content.html",
  captureReport: "https://www.cas.cn/kj/202102/t20210218_4778075.shtml",
} : {
  launchUtc, entryUtc: arrivalUtc, touchdownUtc: "2021-02-18T20:43:49Z", plannedSeparationC3Km2PerS2: publishedC3,
  flightReconstruction: "https://ntrs.nasa.gov/citations/20230006978",
  launchBook: "https://www.jpl.nasa.gov/news/press_kits/mars_2020/download/mars_2020_launch_press_kit.pdf",
};
const root = resolve(import.meta.dirname, "..");
const directory = mission.directoryOverride ?? mission.defaultDirectory;
const sourceName = mission.id + "-cruise-horizons.txt";
const kernelPath = process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const sha256 = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const kernelBytes = readFileSync(kernelPath);
const ephemerisRevision = sha256(kernelBytes);
const kernel = parseDe440Kernel(kernelBytes);
const departureTdb = importEpoch(launchUtc, "UTC");
const arrivalTdb = importEpoch(arrivalUtc, "UTC");
const evaluator = new De440Evaluator(kernel, {
  start: departureTdb, end: arrivalTdb, bodyIds: ["sun", "earth", "mars-barycenter"], frame: "ICRF", center,
}, ephemerisRevision);
const job = earthMarsRefinementJob(0, { departureTdb, arrivalTdb });
const refinement = refineLambertTransfer({ ...job.refinement, evaluator, ephemerisRevision, sampleStepS: hoursStepS });
const {
  trajectory, lambertDepartureC3Km2PerSec2, refinedDepartureC3Km2PerSec2, arrivalPositionErrorKm,
  arrivalVInfKmPerSec, departureCorrectionKmPerSec, integration, correctionIterations, thirdBodyExclusionRadiiM,
} = refinement;
assert.ok(arrivalPositionErrorKm < 0.01, "F5 DE440 refinement did not close its Mars-barycenter target");
const model = {
  frame: "ICRF", center: "sun", ephemeris: "DE440s", ephemerisSha256: ephemerisRevision,
  target: "Mars system barycenter at the published " + mission.arrivalEvent + " epoch",
  launchEpochTdb: departureTdb, targetedArrivalEpochTdb: arrivalTdb,
  flightDays: job.refinement.tofS / 86_400,
  lambertDepartureC3Km2PerSec2, refinedDepartureC3Km2PerSec2,
  lambertMinusPlannedC3Km2PerSec2: publishedC3 === null ? null : lambertDepartureC3Km2PerSec2 - publishedC3,
  refinedMinusPlannedC3Km2PerSec2: publishedC3 === null ? null : refinedDepartureC3Km2PerSec2 - publishedC3,
  arrivalPositionErrorKm, arrivalVInfKmPerSec, departureCorrectionKmPerSec, correctionIterations, integration,
  thirdBodyExclusionRadiiM,
};
if (process.argv.includes("--model-only")) {
  console.log(JSON.stringify({ published, model }, null, 2));
  process.exit(0);
}

const archive = readFileSync(join(directory, sourceName));
assert.ok(archive.length <= 2 * 1024 ** 2, "Cruise response exceeds the 2 MiB limit");
const source = importHorizons(archive.toString("utf8"), request.href);
const [reference] = source.segments;
assert.ok(source.craftId === "naif:" + mission.targetId && source.segments.length === 1 && reference &&
  reference.frame === "ICRF" && reference.center !== "SSB" && reference.center.bodyId === "sun",
  "Expected one Sun-centred ICRF segment for " + mission.id);
const firstTdb = importEpoch(start, "TDB").secondsSinceJ2000;
const maxTdb = importEpoch(stop, "TDB").secondsSinceJ2000;
const expectedRows = Math.floor((maxTdb - firstTdb) / hoursStepS) + 1;
assert.equal(reference.states.length, expectedRows);
for (const [index, { tdb }] of reference.states.entries()) {
  assert.ok(Math.abs(tdb.secondsSinceJ2000 - firstTdb - index * hoursStepS) < 0.00005,
    "Horizons cruise nodes differ from the requested TDB grid");
}

const segment: ImportedSegment = {
  frame: "ICRF", center, timeSystem: "TDB",
  states: trajectory.samples.map(({ tdb, pos, vel }) => ({ tdb, posKm: pos, velKmPerSec: vel })),
  usableStart: trajectory.samples[0]!.tdb, usableEnd: trajectory.samples.at(-1)!.tdb,
};
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const marsDistance = (arc: ImportedSegment, tdb: TdbTime) =>
  distance(sampleImportedSegment(arc, tdb).posKm, evaluator.bodyState("mars-barycenter", tdb, "ICRF", center).posKm);

const series = reference.states.map((ref) => {
  const modeled = sampleImportedSegment(segment, ref.tdb);
  return [
    ref.tdb.secondsSinceJ2000,
    distance(modeled.posKm, ref.posKm),
    distance(modeled.velKmPerSec, ref.velKmPerSec),
    distance(ref.posKm, evaluator.bodyState("mars-barycenter", ref.tdb, "ICRF", center).posKm),
  ] as const;
});
assert.ok(series.every((row) => row.every(Number.isFinite)));
assert.ok(Math.min(...series.map((row) => row[3])) > 3_390,
  "Pre-entry archive already reaches the Mars surface. Check the terminal source segment before comparing cruise.");
function summarize(rows: typeof series) {
  assert.ok(rows.length > 0, "Empty cruise statistics interval");
  const ordered = [...rows].sort((a, b) => a[1] - b[1]);
  const [tdbSeconds, km] = ordered.at(-1)!;
  const largestVelocity = rows.reduce((largest, next) => next[2] > largest[2] ? next : largest);
  return {
    rows: ordered.length,
    positionP50Km: ordered[Math.floor((ordered.length - 1) * 0.5)]![1],
    positionP95Km: ordered[Math.floor((ordered.length - 1) * 0.95)]![1],
    largestPositionDifference: { tdbSeconds, km },
    largestVelocityDifferenceKmPerSec: largestVelocity[2],
    largestVelocityDifferenceTdbS: largestVelocity[0],
  };
}

// An approach sphere can be bracketed on the cruise archive despite the lack of entry states.
// Its numerical root tolerance and sensitivity to the archive cadence are separate measurements.
const arrivalDiagnosticRadiusKm = 100_000;
function inboundApproach(arc: ImportedSegment, radiusKm: number) {
  const i = arc.states.findIndex(({ tdb }) => marsDistance(arc, tdb) <= radiusKm);
  if (i <= 0) return undefined;
  const bracketTdbSeconds = [arc.states[i - 1]!.tdb.secondsSinceJ2000, arc.states[i]!.tdb.secondsSinceJ2000] as const;
  let [lo, hi] = bracketTdbSeconds;
  while (hi - lo > 0.001) {
    const mid = lo + (hi - lo) / 2;
    if (marsDistance(arc, { scale: "TDB", secondsSinceJ2000: mid }) > radiusKm) lo = mid;
    else hi = mid;
  }
  return { tdbSeconds: (lo + hi) / 2, bracketTdbSeconds };
}
function approachWithCoarserGrid(arc: ImportedSegment, radiusKm: number) {
  const nominal = inboundApproach(arc, radiusKm);
  if (!nominal) return null;
  const coarse = inboundApproach({
    ...arc,
    states: arc.states.filter((_, index) => index % 2 === 0 || index === arc.states.length - 1),
  }, radiusKm);
  return { ...nominal, coarseMinusNominalS: coarse ? coarse.tdbSeconds - nominal.tdbSeconds : null };
}
const modelApproach = approachWithCoarserGrid(segment, arrivalDiagnosticRadiusKm);
assert.ok(modelApproach, "Model arc does not bracket the Mars approach sphere");
const archiveApproach = approachWithCoarserGrid(reference, arrivalDiagnosticRadiusKm);
if (!tianwen) assert.ok(archiveApproach, "Mars 2020 archive does not bracket the expected approach sphere");
function mars2020EntryComparison() {
  // A spherical proxy for the planned 125 km entry interface, using the Mars equatorial radius.
  const equatorialRadiusKm = 3_396.19;
  const plannedEntryAltitudeKm = 125;
  const entryShellRadiusKm = equatorialRadiusKm + plannedEntryAltitudeKm;
  const crossing = approachWithCoarserGrid(segment, entryShellRadiusKm);
  assert.ok(crossing, "Mars 2020 model does not bracket the nominal entry shell");
  return {
    type: "spherical-proxy-for-geodetic-entry-interface",
    plannedEntryAltitudeKm, equatorialRadiusKm, entryShellRadiusKm,
    altitudeReference: "https://ntrs.nasa.gov/citations/20240015538",
    radiusReference: "https://ssd.jpl.nasa.gov/planets/phys_par.html",
    publishedEntryTdb: arrivalTdb,
    model: crossing,
    modelMinusPublishedEntryS: crossing.tdbSeconds - arrivalTdb.secondsSinceJ2000,
    archive: approachWithCoarserGrid(reference, entryShellRadiusKm),
  };
}
const first = reference.states[0]!;
const earth = evaluator.bodyState("earth", first.tdb, "ICRF", center);
const earthDistanceKm = distance(first.posKm, earth.posKm);
const earthSpeedKmPerSec = distance(first.velKmPerSec, earth.velKmPerSec);
const archiveFirstC3 = earthSpeedKmPerSec ** 2 - 2 * (DE440_GM[399]! / 1e9) / earthDistanceKm;
assert.ok(archiveFirstC3 > 0 && earthDistanceKm < 924_000, "First source state is not on Earth departure");

const metadataUrl = "https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND=" +
  mission.targetId + "&MAKE_EPHEM=NO&OBJ_DATA=YES";
const revisionDayEnd = tianwen ? importEpoch("2020-11-06T00:00:00", "TDB") : null;
const sourceInfo = {
  file: sourceName, url: request.href, metadataUrl, bytes: archive.length, sha256: sha256(archive),
  classification: tianwen ? "volunteer-ground-tracking-fit-and-extrapolation" : "JPL Navigation tracking fit",
  revisionDate: tianwen ? "2020-11-05" : "2021-02-18",
};
const { rows: referenceRows, ...deviations } = summarize(series);
const beforeArrivalS = arrivalTdb.secondsSinceJ2000 - series.at(-1)![0];
assert.ok(beforeArrivalS > 0, "Cruise archive must end before the published arrival event");
const comparison = {
  referenceRows, firstTdbSeconds: series[0]![0], lastTdbSeconds: series.at(-1)![0], ...deviations,
  lastVectorBeforePublishedArrivalS: beforeArrivalS,
  revisionDayEndTdb: revisionDayEnd,
  byReferenceRevision: revisionDayEnd === null ? null : {
    throughRevisionDay: summarize(series.filter(([tdb]) => tdb < revisionDayEnd.secondsSinceJ2000)),
    afterRevisionDay: summarize(series.filter(([tdb]) => tdb >= revisionDayEnd.secondsSinceJ2000)),
  },
  departure: { firstEpochTdbS: first.tdb.secondsSinceJ2000, earthDistanceKm, earthSpeedKmPerSec,
    archiveOsculatingC3Km2PerSec2: archiveFirstC3,
    minusPlannedC3Km2PerSec2: publishedC3 === null ? null : archiveFirstC3 - publishedC3 },
  entryInterfaceComparison: tianwen ? null : mars2020EntryComparison(),
  inboundApproach: {
    radiusKm: arrivalDiagnosticRadiusKm, model: modelApproach, archive: archiveApproach,
    modelMinusArchiveS: archiveApproach ? modelApproach.tdbSeconds - archiveApproach.tdbSeconds : null,
  },
};
const fixture = {
  missionId: mission.id, frame: "ICRF", center, timeScale: "TDB", source: sourceInfo,
  modelTrajectory: trajectory,
  revisionDayEndTdb: revisionDayEnd,
  referenceStates: reference.states,
  comparisonColumns: ["tdbSecondsSinceJ2000", "positionDifferenceKm", "velocityDifferenceKmPerSec", "referenceMarsDistanceKm"],
  comparisonRows: series,
};
const dataset = JSON.stringify(fixture) + "\n";
const datasetName = mission.id + "-transfer-comparison.json";
const report = JSON.stringify({
  published, model, source: sourceInfo, comparison,
  dataset: { file: datasetName, sha256: sha256(dataset), bytes: Buffer.byteLength(dataset) },
}, null, 2) + "\n";
const outputs = [
  [join(directory, datasetName), dataset],
  [join(root, "docs/handoff/f8-" + mission.id + "-transfer-report.json"), report],
] as const;
for (const [path, contents] of outputs) {
  if (process.argv.includes("--write")) writeFileSync(path, contents);
  else if (process.argv.includes("--check")) assert.equal(readFileSync(path, "utf8").replaceAll("\r\n", "\n"), contents);
}
console.log(report);
