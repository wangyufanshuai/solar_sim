import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { TdbTime, TrajectorySample, Vec3 } from "../app/lib/astro/contract";
import type { ArtemisReplay } from "../app/lib/flight/artemisReplay";
import type { Cr3bpState } from "../app/lib/flight/cr3bp";
import type { FlightPlayback, MarsCruiseArchive } from "../app/lib/flight/flightPlayback";

const require = createRequire(import.meta.url);
const {
  createArtemisPlayback, createEarthMarsPlayback, createMarsCruisePlayback,
  loadApolloFreeReturnPlayback, loadEarthMarsPlayback, loadSlsAscentPlayback,
} = require("../app/lib/flight/flightPlayback.ts") as typeof import("../app/lib/flight/flightPlayback");
const { integrateCr3bp, sampleCr3bpState } = require("../app/lib/flight/cr3bp.ts") as typeof import("../app/lib/flight/cr3bp");

const read = <T,>(path: string): T => JSON.parse(readFileSync(path, "utf8"));
const timeOf = (sample: { readonly tdb: TdbTime }) => sample.tdb.secondsSinceJ2000;
const positionAndVelocity = (sample: TrajectorySample) => [sample.pos, sample.vel] as const;
const distance = (a: Vec3, b: Vec3) => Math.hypot(...a.map((value, index) => value - b[index]!));

function checkKnots<Sample, Event>(
  reader: FlightPlayback<Sample, Event>, time: (sample: Sample) => number,
  vectors: (sample: Sample) => readonly [Vec3, Vec3],
) {
  let checked = 0;
  for (const segment of reader.segments) {
    for (const sample of segment.samples) {
      const query = reader.stateAt(time(sample), segment.id);
      assert.ok(query);
      assert.equal(query.exactSample, sample);
      const [position, velocity] = vectors(sample);
      assert.deepEqual(query.posKm, position);
      assert.deepEqual(query.velKmPerSec, velocity);
      assert.equal(query.clock, reader.clock);
      assert.equal(query.segmentId, segment.id);
      assert.equal(query.frame, segment.frame);
      assert.deepEqual(query.origin, segment.origin);
      checked++;
    }
  }
  assert.equal(reader.stateAt(reader.startS - 1), null);
  assert.equal(reader.stateAt(reader.endS + 1), null);
  return checked;
}

function checkEvents<Sample, Event>(reader: FlightPlayback<Sample, Event>, expected: readonly Event[]) {
  assert.equal(reader.events.length, expected.length);
  for (const event of expected) {
    const row = reader.events.find(({ source }) => source === event);
    assert.ok(row && reader.eventsAt(row.timeS).includes(row));
  }
  const first = reader.events[0]!.timeS, last = reader.events.at(-1)!.timeS;
  assert.deepEqual(reader.eventsBetween(first - 1, last), reader.events);
  assert.equal(reader.eventsBetween(first, first).length, 0);
  assert.deepEqual(reader.eventsBetween(first, last), reader.events.filter(event => event.timeS > first));
  return expected.length;
}

const [apollo, apolloRotating, sls, mars2028] = await Promise.all([
  loadApolloFreeReturnPlayback(), loadApolloFreeReturnPlayback("earth-moon-synodic"),
  loadSlsAscentPlayback(), loadEarthMarsPlayback(),
]);
const apolloTime = (sample: (typeof apollo.archive.samples)[number]) => sample.timeS;
const apolloKnots = checkKnots(apollo, apolloTime, sample => [sample.positionIcrfKm, sample.velocityIcrfKmPerSec]);
const { distanceKm, timeUnitS, velocityUnitKmPerSec } = apollo.archive.parameters;
const scale = ([x, y, z]: Vec3, factor: number): Vec3 => [x * factor, y * factor, z * factor];
const apolloRotatingKnots = checkKnots(apolloRotating, apolloTime, sample => [
  scale(sample.positionRotatingNormalized, distanceKm), scale(sample.velocityRotatingNormalized, velocityUnitKmPerSec),
]);
const apolloEvents = checkEvents(apollo, apollo.archive.events);
for (const event of apollo.archive.events) assert.equal(apollo.stateAt(event.timeS)?.exactSample, apollo.archive.samples[event.sampleIndex]);

const firstApollo = apollo.archive.samples[0]!;
const initial: Cr3bpState = [...firstApollo.positionRotatingNormalized, ...firstApollo.velocityRotatingNormalized];
const mids = apollo.archive.samples.slice(1).map((sample, index) => (sample.timeS + apollo.archive.samples[index]!.timeS) / 2);
const times = mids.map(time => time / timeUnitS);
const reference = integrateCr3bp(initial, [0, ...times], 0.0002).slice(1);
let apolloMidpointMaxPositionErrorKm = 0, apolloMidpointMaxVelocityErrorKmPerSec = 0;
let apolloWorstMidpointS = 0;
for (const [i, state] of reference.entries()) {
  const expected = sampleCr3bpState(state, times[i]!, apollo.archive.frame.axesAtOrientationEpoch);
  const query = apollo.stateAt(mids[i]!);
  assert.ok(query && query.exactSample === null);
  const positionErrorKm = distance(query.posKm, expected.positionIcrfKm);
  if (positionErrorKm > apolloMidpointMaxPositionErrorKm) {
    apolloMidpointMaxPositionErrorKm = positionErrorKm;
    apolloWorstMidpointS = mids[i]!;
  }
  apolloMidpointMaxVelocityErrorKmPerSec = Math.max(apolloMidpointMaxVelocityErrorKmPerSec,
    distance(query.velKmPerSec, expected.velocityIcrfKmPerSec));
}

const slsKnots = checkKnots(sls, timeOf, positionAndVelocity);
const slsEvents = checkEvents(sls, sls.archive.missionEvents);
const insertion = sls.events.find(({ source }) => source.id === "orbit-insertion")!;
assert.equal(sls.stateAt(insertion.timeS)?.exactSample, sls.archive.trajectory.samples[sls.archive.insertion.sampleIndex]);

const orionDir = process.env.SOLAR_SIM_ARTEMIS_DIR ?? "D:/SolarSimData/missions/artemis-i";
const orion = createArtemisPlayback(read<ArtemisReplay>(join(orionDir, "artemis-i-replay.json")));
const orionKnots = checkKnots(orion, timeOf, positionAndVelocity);
const orionEvents = checkEvents(orion, orion.archive.missionTimeline);
const { eventAlignment } = read<{ eventAlignment: { tdbSeconds: number; positionKm: Vec3; velocityKmPerSec: Vec3 }[] }>(
  "docs/handoff/f7-artemis-i-report.json",
);
for (const row of eventAlignment) {
  const query = orion.stateAt(row.tdbSeconds);
  assert.ok(query);
  assert.deepEqual(query.posKm, row.positionKm);
  assert.deepEqual(query.velKmPerSec, row.velocityKmPerSec);
}
const orionOutside = orion.events.filter(({ timeS, source }) => {
  const covered = orion.stateAt(timeS) !== null;
  assert.equal(covered, source.coverage === "covered");
  return !covered;
}).length;

const mars2028Knots = checkKnots(mars2028, timeOf, positionAndVelocity);
const mars2028Events = checkEvents(mars2028, mars2028.archive.milestones);
for (const [i, next] of mars2028.segments.entries()) {
  if (i === 0) continue;
  const prior = mars2028.segments[i - 1]!;
  assert.equal(prior.endS, next.startS);
  assert.equal(mars2028.stateAt(next.startS)?.exactSample, next.samples[0]);
  assert.equal(mars2028.stateAt(next.startS, prior.id)?.exactSample, prior.samples.at(-1));
  assert.equal(mars2028.stateAt(next.startS - 1)?.segmentId, prior.id);
  assert.equal(mars2028.stateAt(next.startS + 1)?.segmentId, next.id);
}
const gapArchive = {
  ...mars2028.archive, legs: mars2028.archive.legs.map((leg, index) => index === 1
    ? { ...leg, trajectory: { ...leg.trajectory, samples: leg.trajectory.samples.slice(1) } } : leg),
};
const gap = createEarthMarsPlayback(gapArchive);
assert.equal(gap.stateAt((gap.segments[0]!.endS + gap.segments[1]!.startS) / 2), null);
const coincident = { ...mars2028.archive.milestones[0]!, kind: "same-epoch-check" };
const sameEpoch = createEarthMarsPlayback({
  ...mars2028.archive, milestones: [...mars2028.archive.milestones, coincident],
});
assert.deepEqual(sameEpoch.eventsAt(timeOf(coincident)).map(({ source }) => source),
  [mars2028.archive.milestones[0], coincident]);
assert.throws(() => mars2028.stateAt(NaN), RangeError);
assert.throws(() => mars2028.stateAt(mars2028.startS, "unknown"), RangeError);
assert.throws(() => mars2028.eventsBetween(mars2028.endS, mars2028.startS), RangeError);

const cruise = [];
for (const [name, directory] of [
  ["mars2020", process.env.SOLAR_SIM_MARS2020_DIR ?? "D:/SolarSimData/missions/mars2020"],
  ["tianwen-1", process.env.SOLAR_SIM_TIANWEN_DIR ?? "D:/SolarSimData/missions/tianwen-1"],
] as const) {
  const archive = read<MarsCruiseArchive>(join(directory, name + "-transfer-comparison.json"));
  const overlay = createMarsCruisePlayback(archive);
  const referenceKnots = checkKnots(overlay.reference, timeOf, sample => [sample.posKm, sample.velKmPerSec]);
  const modelKnots = checkKnots(overlay.model, timeOf, positionAndVelocity);
  const report = read<{ model: { launchEpochTdb: TdbTime; targetedArrivalEpochTdb: TdbTime } }>(
    "docs/handoff/f8-" + name + "-transfer-report.json",
  );
  assert.equal(overlay.model.startS, timeOf({ tdb: report.model.launchEpochTdb }));
  assert.equal(overlay.model.endS, timeOf({ tdb: report.model.targetedArrivalEpochTdb }));
  assert.equal(overlay.stateAt(overlay.model.startS).reference, null);
  assert.equal(overlay.stateAt(overlay.model.endS).reference, null);
  for (const [time, positionKm, velocityKmPerSec] of archive.comparisonRows) {
    const { model, reference: tracked } = overlay.stateAt(time);
    assert.ok(model && tracked?.exactSample);
    assert.equal(distance(model.posKm, tracked.posKm), positionKm);
    assert.equal(distance(model.velKmPerSec, tracked.velKmPerSec), velocityKmPerSec);
  }
  const events = checkEvents(overlay.reference, overlay.model.events.map(event => event.source));
  cruise.push({ name, referenceKnots, modelKnots, comparisonRows: archive.comparisonRows.length, events });
}
console.log(JSON.stringify({
  apollo: { knots: apolloKnots, rotatingKnots: apolloRotatingKnots, events: apolloEvents, midpoints: mids.length,
    midpointMaxPositionErrorKm: apolloMidpointMaxPositionErrorKm, worstPositionMidpointS: apolloWorstMidpointS,
    midpointMaxVelocityErrorKmPerSec: apolloMidpointMaxVelocityErrorKmPerSec },
  sls: { knots: slsKnots, events: slsEvents },
  orion: { knots: orionKnots, events: orionEvents, outsideCoverage: orionOutside, matchingEventStates: eventAlignment.length },
  mars2028: { knots: mars2028Knots, events: mars2028Events, sharedEndpoints: mars2028.segments.length - 1, gapNotInterpolated: true },
  cruise,
}, null, 2));
