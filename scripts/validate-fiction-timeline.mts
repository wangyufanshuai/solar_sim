import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { FictionTimelineOrbitExtension } from "../app/lib/fiction/sim/fictionTimeline";

const require = createRequire(import.meta.url);
const { createHourglassReplay, HOURGLASS_KNOTS_PER_YEAR } =
  require("../app/lib/fiction/sim/hourglassReplay.ts") as typeof import("../app/lib/fiction/sim/hourglassReplay");
const { loadHourglassReplay, sampleFictionReplay } =
  require("../app/lib/fiction/sim/fictionReplay.ts") as typeof import("../app/lib/fiction/sim/fictionReplay");
const { extendHourglassOrbit, loadFictionTimeline, loadFictionTimelineOrbit } =
  require("../app/lib/fiction/sim/fictionTimeline.ts") as typeof import("../app/lib/fiction/sim/fictionTimeline");
const { loadHanhaiCivilizationDemo, observationsFor } =
  require("../app/lib/fiction/sim/fictionCivilizationReplay.ts") as typeof import("../app/lib/fiction/sim/fictionCivilizationReplay");
const { FICTION_NARRATIVE_SEED, FICTION_NARRATIVE_END_JULIAN_YEARS, loadFictionNarrativeDemo } =
  require("../app/lib/fiction/sim/fictionNarrativeAgents.ts") as typeof import("../app/lib/fiction/sim/fictionNarrativeAgents");
const { loadHourglassClimate } =
  require("../app/lib/fiction/sim/hourglassClimate.ts") as typeof import("../app/lib/fiction/sim/hourglassClimate");
const { loadFictionSignalDemo } =
  require("../app/lib/fiction/sim/fictionSignalReplay.ts") as typeof import("../app/lib/fiction/sim/fictionSignalReplay");
const { FICTION_SI } = require("../app/lib/fiction/sim/fictionReplayContract.ts") as typeof import("../app/lib/fiction/sim/fictionReplayContract");
const { wavefrontRadiusLy, wavefrontRingRadius } = require("../app/components/fiction/signalsDisplay.ts") as typeof import("../app/components/fiction/signalsDisplay");
const { snapshotIndexAt } = require("../app/components/fiction/civilizationDisplay.ts") as typeof import("../app/components/fiction/civilizationDisplay");

const root = join(import.meta.dirname, "..");
const path = join(root, "app/lib/fiction/fixtures/hourglass-timeline-extension.json");
const reportPath = join(root, "docs/handoff/x5-fiction-timeline-report.json");
const write = process.argv.includes("--write");
const full = write || process.argv.includes("--regenerate-orbit");
const published = await loadHourglassReplay();
const originalLast = published.samples.at(-1)!.elapsedJulianYears;
const { scripted, model } = await loadFictionNarrativeDemo("deepseek");
const durationYears = model.window.endJulianYears;
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function serialized(value: unknown): string { return JSON.stringify(value, null, 2) + "\n"; }

const climatePath = join(root, "app/lib/fiction/fixtures/fiction-narrative-climate.json");
const fullClimate = await loadHourglassClimate();
const { startJulianYears: climateStart } = (await loadFictionSignalDemo()).window;
const offset = fullClimate.nodes.findIndex(node => node.elapsedJulianYears === climateStart);
assert.ok(offset >= 0, "The narrative start must be a node of the X2 climate archive");
const narrativeClimate = {
  ...fullClimate, sourceNodeOffset: (fullClimate.sourceNodeOffset ?? 0) + offset,
  nodes: fullClimate.nodes.slice(offset).filter(node => node.elapsedJulianYears <= FICTION_NARRATIVE_END_JULIAN_YEARS),
};
assert.equal(narrativeClimate.nodes.at(-1)!.elapsedJulianYears, FICTION_NARRATIVE_END_JULIAN_YEARS);
const climateText = JSON.stringify(narrativeClimate) + "\n";
if (write || process.argv.includes("--write-narrative-climate")) writeFileSync(climatePath, climateText);
else assert.equal(readFileSync(climatePath, "utf8").replaceAll("\r\n", "\n"), climateText);
assert.deepEqual(await loadHourglassClimate("narrative"), narrativeClimate);

async function orbitComparison() {
  const stride = 2;
  const reference = createHourglassReplay({ durationYears });
  assert.equal(JSON.stringify(reference.samples.slice(0, published.samples.length)), JSON.stringify(published.samples),
    "Extending the integration must reproduce the existing X1 trajectory prefix");
  const position = (value: number) => Number(value.toFixed(11));
  const extension: FictionTimelineOrbitExtension = {
    startJulianYears: originalLast, knotsPerYear: HOURGLASS_KNOTS_PER_YEAR / stride,
    rows: reference.samples.slice(published.samples.length).flatMap(({ states, planetEnvironment }, i) => (
      (i + 1) % stride !== 0 ? [] : [[
        states.map(({ posAu: [x, y, z], velAuPerJulianYear: [vx, vy, vz] }) =>
          [position(x), position(y), position(z), position(vx), position(vy), position(vz)] as const),
        planetEnvironment!.spinAngleRad,
        planetEnvironment!.temperatureK.map(value => Number(value.toFixed(6))),
      ] as const]
    )),
  };
  const body = JSON.stringify({ ...extension, rows: [] }, null, 2).replace('"rows": []',
    '"rows": [\n' + extension.rows.map(row => "    " + JSON.stringify(row)).join(",\n") + "\n  ]") + "\n";
  const dense = extendHourglassOrbit(published, extension);
  const errorKm: Record<string, number> = {};
  let temperatureErrorK = 0;
  for (const referenceSample of reference.samples.slice(published.samples.length)) {
    const sample = sampleFictionReplay(dense, referenceSample.elapsedJulianYears);
    for (const [i, target] of referenceSample.states.entries()) {
      const positionKm = Math.hypot(...sample.states[i]!.posAu.map((value, axis) => value - target.posAu[axis]!))
        * FICTION_SI.metresPerAu / 1000;
      errorKm[target.id] = Math.max(errorKm[target.id] ?? 0, positionKm);
    }
    for (const [band, value] of sample.planetEnvironment!.temperatureK.entries()) {
      temperatureErrorK = Math.max(temperatureErrorK, Math.abs(value - referenceSample.planetEnvironment!.temperatureK[band]!));
    }
  }
  assert.equal(dense.samples.at(-1)!.elapsedJulianYears, durationYears);
  assert.ok(Object.values(errorKm).every(value => value < 300), `Extended orbit interpolation errors: ${JSON.stringify(errorKm)} km`);
  assert.ok(temperatureErrorK < 0.02, `Extended climate interpolation error: ${temperatureErrorK} K`);
  if (write) writeFileSync(path, body);
  else assert.equal(readFileSync(path, "utf8").replaceAll("\r\n", "\n"), body);
  return {
    sha256: sha256(body), extensionBytes: Buffer.byteLength(body),
    denseReferenceKnots: reference.samples.length, originalKnotsExactlyMatched: published.samples.length,
    archivedExtensionKnots: extension.rows.length, maxPositionErrorKmByBody: errorKm, maxTemperatureErrorK: temperatureErrorK,
  };
}

const previous = write ? null : JSON.parse(readFileSync(reportPath, "utf8"));
const orbit = full ? await orbitComparison() : previous.orbit;
assert.equal(sha256(readFileSync(path, "utf8").replaceAll("\r\n", "\n")), orbit.sha256);

const canonical = await loadFictionTimeline();
const recorded = await loadFictionTimeline({ mode: "recorded-model" });
const latter = await loadFictionTimeline({ seed: FICTION_NARRATIVE_SEED + 1 });
const latterAgain = await loadFictionTimeline({ seed: FICTION_NARRATIVE_SEED + 1 });
assert.deepEqual(canonical.window, { startJulianYears: 0, endJulianYears: 32 });
assert.equal(canonical.counterfactual, true);
const hanhai = await loadHanhaiCivilizationDemo();

let matchingOrbitKnots = 0;
for (const sample of published.samples) {
  assert.deepEqual(canonical.frameAt(sample.elapsedJulianYears).orbit, sample);
  matchingOrbitKnots++;
}
const eagerOrbit = await loadFictionTimelineOrbit();
let matchingArchiveQueries = 0;
function checkArchiveQuery(time: number) {
  assert.deepEqual(canonical.frameAt(time).orbit, sampleFictionReplay(eagerOrbit, time));
  matchingArchiveQueries++;
}
for (const [i, sample] of eagerOrbit.samples.entries()) {
  checkArchiveQuery(sample.elapsedJulianYears);
  if (i > 0) checkArchiveQuery((eagerOrbit.samples[i - 1]!.elapsedJulianYears + sample.elapsedJulianYears) / 2);
}
// Check both sides of the archive join and its first extension knot at float64 precision.
const nextKnot = eagerOrbit.samples[published.samples.length]!.elapsedJulianYears;
for (const time of [originalLast - Number.EPSILON, originalLast + 2 * Number.EPSILON,
  nextKnot - 2 * Number.EPSILON, nextKnot + 2 * Number.EPSILON]) checkArchiveQuery(time);
assert.deepEqual(canonical.snapshots, hanhai.snapshots.slice(0, canonical.snapshots.length));
assert.deepEqual(canonical.snapshots, scripted.snapshots);
assert.deepEqual(recorded.snapshots, model.snapshots);
assert.deepEqual(canonical.events.filter(event => event.kind === "agent-ruling").map(event => event.source), scripted.log.entries);
assert.deepEqual(recorded.events.filter(event => event.kind === "agent-ruling").map(event => event.source), model.log.entries);
assert.deepEqual(
  canonical.events.filter(event => event.kind === "signal-emitted").map(event => event.source),
  hanhai.signalReplay.emissions.filter(emission => emission.emittedAtJulianYears <= durationYears),
);
const times = [...new Set([0, 0.125, 1.5, 1.999, 2, 2.001, 11.2999, 11.3, 11.3001, 32,
  ...canonical.events.map(event => event.elapsedJulianYears)])].sort((a, b) => a - b);
let matchingWavefronts = 0;
let matchingDeliveries = 0;
for (const time of times) {
  const frame = canonical.frameAt(time);
  assert.equal(frame.snapshot, canonical.snapshots[snapshotIndexAt(canonical, time)]);
  assert.ok(frame.decisions.every(entry => entry.timeJulianYears === frame.snapshot.timeJulianYears));
  const expectedFronts = hanhai.signalReplay.emissions.flatMap(emission => {
    const radiusLy = wavefrontRadiusLy(emission, time);
    return radiusLy === null ? [] : [{
      signalId: emission.id, centerLy: emission.positionLy, radiusLy, planeRingRadiusLy: wavefrontRingRadius(emission, time),
    }];
  });
  assert.deepEqual(frame.wavefronts, expectedFronts);
  matchingWavefronts += expectedFronts.length;
  for (const site of canonical.sites) {
    assert.deepEqual(canonical.deliveredAt(site.id, time).map(delivery => delivery.signalId),
      observationsFor(hanhai, site.id, time).map(event => event.signalId));
    matchingDeliveries++;
  }
  assert.deepEqual(latter.frameAt(time), latterAgain.frameAt(time));
}
assert.notDeepEqual(latter.snapshots, canonical.snapshots);
assert.equal(canonical.frameAt(32).orbit.elapsedJulianYears, 32);
assert.throws(() => canonical.frameAt(32.00001), RangeError);
assert.ok(new Set(canonical.events.map(event => event.id)).size === canonical.events.length);

const report = {
  seed: canonical.seed, window: canonical.window, orbit,
  exactSourceChecks: {
    orbitKnots: matchingOrbitKnots,
    civilizationFrames: canonical.snapshots.length, decisionsPerPolicy: model.log.entries.length,
    wavefronts: matchingWavefronts, observerTimePairs: matchingDeliveries,
    alternateSeedFrames: times.length, timelineEvents: canonical.events.length, recordedEvents: recorded.events.length,
  },
};
if (write) writeFileSync(reportPath, serialized(report));
else assert.deepEqual(report, previous);
console.log(serialized({
  ...report, matchingArchiveQueries,
  narrativeClimate: {
    fullNodes: fullClimate.nodes.length, narrativeNodes: narrativeClimate.nodes.length,
    fullBytes: statSync(join(root, "app/lib/fiction/fixtures/hourglass-climate.json")).size,
    narrativeBytes: Buffer.byteLength(climateText), sha256: sha256(climateText),
  },
}));
