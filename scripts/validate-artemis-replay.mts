import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import type { Vec3 } from "../app/lib/astro/contract";
import type { ImportedSegment } from "../app/lib/flight/importedEphemeris";

const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { importEpoch } = require("../app/lib/flight/importTime.ts") as typeof import("../app/lib/flight/importTime");
const { sampleImportedSegment } = require("../app/lib/flight/importedEphemeris.ts") as typeof import("../app/lib/flight/importedEphemeris");
const { importMission, derivePeriapsisEvents } = require("../app/lib/flight/missionReplay.ts") as typeof import("../app/lib/flight/missionReplay");
const { createArtemisReplay } = require("../app/lib/flight/artemisReplay.ts") as typeof import("../app/lib/flight/artemisReplay");

const endpoint = "https://ssd.jpl.nasa.gov/api/horizons.api";
const startTdb = "2022-11-16T08:48:00";
const endTdb = "2022-12-11T17:18:00";
const stepS = 120;
const request = new URL(endpoint);
const parameters = {
  COMMAND: "-1023", CENTER: "500@399", MAKE_EPHEM: "YES", OBJ_DATA: "YES",
  EPHEM_TYPE: "VECTORS", REF_PLANE: "FRAME", REF_SYSTEM: "ICRF", TIME_TYPE: "TDB",
  VEC_CORR: "NONE", OUT_UNITS: "KM-S", VEC_TABLE: "2", CSV_FORMAT: "YES",
  START_TIME: startTdb.replace("T", " "), STOP_TIME: endTdb.replace("T", " "), STEP_SIZE: "2 min",
};
request.searchParams.set("format", "text");
for (const [key, value] of Object.entries(parameters)) request.searchParams.set(key, `'${value}'`);
if (process.argv.includes("--request")) {
  console.log(request.href);
  process.exit(0);
}

const root = resolve(import.meta.dirname, "..");
const directory = process.env.SOLAR_SIM_ARTEMIS_DIR ?? "D:/SolarSimData/missions/artemis-i";
const sourceName = "artemis-i-orion-horizons.txt";
const replayName = "artemis-i-replay.json";
const archive = readFileSync(join(directory, sourceName));
assert.ok(archive.length <= 6 * 1024 ** 2, "Orion response exceeds the approved 6 MiB limit");
const text = archive.toString("utf8");
const ephemeris = importMission({ format: "Horizons", content: text, sourceReference: request.href });
const replay = createArtemisReplay(ephemeris);
const replayBytes = JSON.stringify(replay) + "\n";
const restored = JSON.parse(replayBytes) as typeof replay;
const segment = ephemeris.segments[0]!;
const startS = importEpoch(startTdb, "TDB").secondsSinceJ2000;
const endS = importEpoch(endTdb, "TDB").secondsSinceJ2000;
const count = (endS - startS) / stepS + 1;
assert.equal(segment.states.length, count);
assert.equal(restored.trajectory.samples.length, count);
const sha256 = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

// Check the exported replay using the calendar column and a separate decode of the six archived vector fields.
const archiveRows = text.slice(text.indexOf("$$SOE") + 5, text.indexOf("$$EOE")).trim().split(/\r?\n/u);
assert.equal(archiveRows.length, count);
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
let maxCalendarDifferenceS = 0;
let maxPositionKm = 0;
let maxVelocityKmPerSec = 0;
for (const [i, row] of archiveRows.entries()) {
  const [, civil, x, y, z, vx, vy, vz] = row.split(",").map((field) => field.trim());
  const match = /^A\.D\. (\d{4})-([A-Za-z]{3})-(\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/u.exec(civil ?? "");
  assert.ok(match, `Invalid calendar column at row ${i}`);
  const month = months.indexOf(match[2]!) + 1;
  assert.ok(month > 0);
  const expected = importEpoch(`${match[1]}-${String(month).padStart(2, "0")}-${match[3]}T${match[4]}`, "TDB");
  assert.ok(Math.abs(expected.secondsSinceJ2000 - (startS + i * stepS)) < 1e-6, `Orion cadence changed at row ${i}`);
  const sample = restored.trajectory.samples[i]!;
  maxCalendarDifferenceS = Math.max(maxCalendarDifferenceS, Math.abs(sample.tdb.secondsSinceJ2000 - expected.secondsSinceJ2000));
  maxPositionKm = Math.max(maxPositionKm, distance(sample.pos, [Number(x), Number(y), Number(z)]));
  maxVelocityKmPerSec = Math.max(maxVelocityKmPerSec, distance(sample.vel, [Number(vx), Number(vy), Number(vz)]));
}
assert.ok(maxCalendarDifferenceS < 5e-5, "Replay epochs disagree with the Horizons TDB calendar");
assert.equal(maxPositionKm, 0);
assert.equal(maxVelocityKmPerSec, 0);

const eventAlignment = replay.missionTimeline.filter(({ coverage }) => coverage === "covered").map(event => {
  const eventEpoch = event.tdb.secondsSinceJ2000;
  const upperIndex = segment.states.findIndex(node => node.tdb.secondsSinceJ2000 >= eventEpoch);
  assert.ok(upperIndex >= 0, "Covered event does not have an upper archive node");
  const upperEpoch = segment.states[upperIndex]!.tdb.secondsSinceJ2000;
  const lowerIndex = upperEpoch === eventEpoch ? upperIndex : Math.max(0, upperIndex - 1);
  const lowerEpoch = segment.states[lowerIndex]!.tdb.secondsSinceJ2000;
  const nearestNodeDifferenceS = Math.min(eventEpoch - lowerEpoch, upperEpoch - eventEpoch);
  assert.ok(lowerEpoch <= eventEpoch && eventEpoch <= upperEpoch && nearestNodeDifferenceS <= stepS / 2 + 5e-5);
  assert.ok(restored.trajectory.events.some(candidate =>
    candidate.kind === event.kind && candidate.tdb.secondsSinceJ2000 === eventEpoch &&
    candidate.bodyId === event.bodyId && candidate.label === event.label),
  "Replay event must retain its published TDB epoch and identity");
  const state = sampleImportedSegment(segment, event.tdb);
  assert.equal(state.tdb.secondsSinceJ2000, eventEpoch);
  return {
    eventId: event.id, tdbSeconds: eventEpoch, archiveNodeIndices: [lowerIndex, upperIndex],
    archiveBracketTdbSeconds: [lowerEpoch, upperEpoch], nearestNodeDifferenceS,
    interpolation: lowerIndex === upperIndex ? "source-node" : "cubic-Hermite",
    positionKm: state.posKm, velocityKmPerSec: state.velKmPerSec,
  };
});
assert.equal(eventAlignment.length, restored.trajectory.events.length);


// Thin to four minutes for a real holdout test. Production keeps all original two-minute nodes.
const holdoutSegment: ImportedSegment = {
  ...segment, states: segment.states.filter((_, i) => i % 2 === 0 || i === segment.states.length - 1),
};
const holdout: { tdbSeconds: number; positionKm: number; velocityKmPerSec: number }[] = [];
for (let i = 1; i < segment.states.length - 1; i += 2) {
  const node = segment.states[i]!;
  const estimate = sampleImportedSegment(holdoutSegment, node.tdb);
  holdout.push({
    tdbSeconds: node.tdb.secondsSinceJ2000, positionKm: distance(node.posKm, estimate.posKm),
    velocityKmPerSec: distance(node.velKmPerSec, estimate.velKmPerSec),
  });
}
holdout.sort((a, b) => a.positionKm - b.positionKm);

const largestPosition = holdout.at(-1)!;
const largestHoldoutIndex = segment.states.findIndex(
  node => node.tdb.secondsSinceJ2000 === largestPosition.tdbSeconds,
);
const nearbySourceIntervals = segment.states.slice(Math.max(0, largestHoldoutIndex - 2), largestHoldoutIndex + 2)
  .map((right, offset) => {
    const rightIndex = Math.max(0, largestHoldoutIndex - 2) + offset;
    const left = segment.states[rightIndex - 1];
    if (!left) return undefined;
    const dt = right.tdb.secondsSinceJ2000 - left.tdb.secondsSinceJ2000;
    const displacement = subtract(right.posKm, left.posKm);
    const meanComponent = (axis: 0 | 1 | 2) => dt * (left.velKmPerSec[axis] + right.velKmPerSec[axis]) / 2;
    const trapezoid: Vec3 = [meanComponent(0), meanComponent(1), meanComponent(2)];
    return {
      endRow: rightIndex,
      endCalendarTdb: archiveRows[rightIndex]!.split(",")[1]!.trim(),
      velocityChangeKmPerSec: distance(left.velKmPerSec, right.velKmPerSec),
      displacementMinusVelocityTrapezoidKm: distance(displacement, trapezoid),
    };
  }).filter(interval => interval !== undefined);

const kernelPath = process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const kernelBytes = readFileSync(kernelPath);
const kernel = parseDe440Kernel(kernelBytes);
const lunarRadiusKm = 1737.4;
const flybys = replay.missionTimeline.filter(({ id }) => id.endsWith("closest-approach")).map((event) => {
  assert.equal(event.coverage, "covered");
  const publishedTdbSeconds = event.tdb.secondsSinceJ2000;
  const states = segment.states.filter((node) => Math.abs(node.tdb.secondsSinceJ2000 - publishedTdbSeconds) <= 3_600).map((node) => {
    const moon = kernel.evaluateBodyRelative("moon", "earth", node.tdb.secondsSinceJ2000);
    return { tdb: node.tdb, posKm: subtract(node.posKm, moon.posKm), velKmPerSec: subtract(node.velKmPerSec, moon.velKmPerSec) };
  });
  assert.ok(states.length >= 4);
  const lunarSegment: ImportedSegment = {
    ...segment, center: { bodyId: "moon" }, states, usableStart: states[0]!.tdb, usableEnd: states.at(-1)!.tdb,
  };
  function minimumOn(arc: ImportedSegment, cadenceS: number) {
    const candidates = derivePeriapsisEvents({ ...ephemeris, segments: [arc] }, 0);
    assert.equal(candidates.length, 1, "Expected one lunar distance minimum at " + event.id + " with " + cadenceS + " s sampling");
    return sampleImportedSegment(arc, candidates[0]!.tdb);
  }
  const closest = minimumOn(lunarSegment, stepS);
  const coarse = minimumOn({ ...lunarSegment, states: states.filter((_, i) => i % 2 === 0 || i === states.length - 1) }, 2 * stepS);
  const tdb = closest.tdb;
  const distanceKm = Math.hypot(...closest.posKm);
  const residualS = tdb.secondsSinceJ2000 - publishedTdbSeconds;
  assert.ok(Math.abs(residualS) <= 120, `Lunar minimum differs from the NASA minute at ${event.id}`);
  return {
    eventId: event.id, nasaUtc: event.utc, nasaReportedPrecisionS: event.precisionS, tdbSeconds: tdb.secondsSinceJ2000,
    residualS, altitudeAboveMeanRadiusKm: distanceKm - lunarRadiusKm,
    coarserGrid: {
      cadenceS: 2 * stepS,
      timeShiftS: coarse.tdb.secondsSinceJ2000 - tdb.secondsSinceJ2000,
      altitudeShiftKm: Math.hypot(...coarse.posKm) - distanceKm,
    },
  };
});
assert.equal(flybys.length, 2);

const report = {
  source: { file: sourceName, url: request.href, bytes: archive.length, sha256: sha256(archive) },
  replay: { file: replayName, bytes: Buffer.byteLength(replayBytes), sha256: sha256(replayBytes), nodes: count, cadenceS: stepS },
  trajectoryCoverage: { startTdb, endTdb },
  roundTripAgainstArchivedVectors: { maxCalendarDifferenceS, maxPositionKm, maxVelocityKmPerSec },
  heldOutAtTwoMinuteMidpoints: {
    trainingCadenceS: 2 * stepS, count: holdout.length, positionMedian: holdout[Math.floor(holdout.length / 2)],
    positionP95: holdout[Math.floor((holdout.length - 1) * 0.95)], largestPosition, nearbySourceIntervals,
  },
  flybys: { lunarRadiusKm, ephemeris: "DE440s", ephemerisSha256: sha256(kernelBytes), values: flybys },
  eventAlignment, missionTimeline: replay.missionTimeline,
};
const reportBytes = JSON.stringify(report, null, 2) + "\n";
const outputs = [
  [join(directory, replayName), replayBytes],
  [join(root, "docs/handoff/f7-artemis-i-report.json"), reportBytes],
] as const;
for (const [path, contents] of outputs) {
  if (process.argv.includes("--write")) writeFileSync(path, contents);
  else if (process.argv.includes("--check")) assert.equal(readFileSync(path, "utf8").replaceAll("\r\n", "\n"), contents);
}
if (process.argv.includes("--check") || process.argv.includes("--write") || process.argv.includes("--write-browser")) {
  const { artemisReplayAssetPath, artemisReplayRowBytes } =
    require("../app/lib/flight/artemisReplayAsset.ts") as typeof import("../app/lib/flight/artemisReplayAsset");
  const output = Buffer.alloc(count * artemisReplayRowBytes);
  for (const [index, {tdb, pos, vel}] of replay.trajectory.samples.entries()) {
    [tdb.secondsSinceJ2000, ...pos, ...vel].forEach((value, column) =>
      output.writeDoubleLE(value, index * artemisReplayRowBytes + column * Float64Array.BYTES_PER_ELEMENT));
  }
  const metadata = {
    frame: "ICRF", center: "earth", timeScale: "TDB",
    columns: ["tdbSecondsSinceJ2000", "xKm", "yKm", "zKm", "vxKmPerSec", "vyKmPerSec", "vzKmPerSec"],
    encoding: "float64-little-endian",
    count, byteLength: output.length, sha256: sha256(output),
    sourceReference: request.href, horizonsSha256: sha256(archive), replaySha256: sha256(replayBytes),
    notes: replay.importInfo.notes,
  };
  const payloadPath = join(root, "public", artemisReplayAssetPath.slice(1));
  const metadataPath = join(root, "app/lib/flight/fixtures/artemis-i-browser.json");
  const metadataText = JSON.stringify(metadata, null, 2) + "\n";
  if (process.argv.includes("--write") || process.argv.includes("--write-browser")) {
    mkdirSync(dirname(payloadPath), { recursive: true });
    writeFileSync(payloadPath, output);
    writeFileSync(metadataPath, metadataText);
  }
  const bytes = Uint8Array.from(readFileSync(payloadPath));
  assert.deepEqual(Buffer.from(bytes), output);
  assert.equal(readFileSync(metadataPath, "utf8").replaceAll("\r\n", "\n"), metadataText);
  const { loadArtemisPlayback } = require("../app/lib/flight/flightPlayback.ts") as typeof import("../app/lib/flight/flightPlayback");
  const result = await loadArtemisPlayback({
    fetcher: async input => {
      assert.equal(input, artemisReplayAssetPath + "?sha256=" + metadata.sha256);
      return new Response(bytes);
    },
  });
  assert.deepEqual(result.archive, replay);
  for (const sample of replay.trajectory.samples) {
    assert.deepEqual(result.stateAt(sample.tdb.secondsSinceJ2000)?.exactSample, sample);
  }
  for (const event of replay.missionTimeline) {
    const epoch = event.tdb.secondsSinceJ2000;
    assert.deepEqual(result.eventsAt(epoch).find(row => row.source.id === event.id)?.source, event);
    assert.equal(result.stateAt(epoch) !== null, event.coverage === "covered");
  }
  await assert.rejects(loadArtemisPlayback({ fetcher: async () => new Response(null, { status: 404 }) }), /404/);
  await assert.rejects(loadArtemisPlayback({ fetcher: async () => new Response(bytes.slice(0, -1)) }), /incomplete/);
  bytes[0] = bytes[0]! ^ 1;
  await assert.rejects(loadArtemisPlayback({ fetcher: async () => new Response(bytes) }), /SHA-256/);
  console.log(JSON.stringify({ browserAsset: artemisReplayAssetPath, bytes: output.length, nodes: result.archive.trajectory.samples.length,
    events: result.events.length, sha256: metadata.sha256 }));
}

console.log(reportBytes);
