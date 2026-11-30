import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { simulateSlsAscent, SLS_ASCENT_REFERENCE, SLS_ASCENT_VEHICLE } =
  require("../app/lib/flight/slsMission.ts") as typeof import("../app/lib/flight/slsMission");
const root = resolve(import.meta.dirname, "..");
const fixturePath = join(root, "app/lib/flight/fixtures/sls-ascent-demonstrator.json");
const reportPath = join(root, "docs/handoff/f7-sls-finite-thrust-report.json");
const write = process.argv.includes("--write");
assert.ok(write || process.argv.includes("--check"), "Use --write or --check");

const nominal = simulateSlsAscent({ maxStepS: 2 });
const refined = simulateSlsAscent({ maxStepS: 1 });
const samples = nominal.trajectory.samples;
const final = samples.at(-1)!;
const insertion = samples[nominal.insertion.sampleIndex]!;
const reference = SLS_ASCENT_REFERENCE.publishedInsertion;
const radiusKm = 6_378.137;

const errors = {
  speedKmPerSec: nominal.insertion.speedKmPerSec - reference.speedKmPerSec,
  apogeeAltitudeKm: nominal.insertion.apogeeAltitudeKm - reference.apogeeAltitudeKm,
  perigeeAltitudeKm: nominal.insertion.perigeeAltitudeKm - reference.perigeeAltitudeKm,
};
const differences = samples.map((sample, i) => {
  const target = refined.trajectory.samples[i]!;
  assert.deepEqual(sample.tdb, target.tdb);
  return {
    positionKm: Math.hypot(...sample.pos.map((value, axis) => value - target.pos[axis]!)),
    velocityKmPerSec: Math.hypot(...sample.vel.map((value, axis) => value - target.vel[axis]!)),
    massKg: Math.abs(sample.massKg - target.massKg),
  };
});
const maxDifference = {
  positionKm: Math.max(...differences.map(sample => sample.positionKm)),
  velocityKmPerSec: Math.max(...differences.map(sample => sample.velocityKmPerSec)),
  massKg: Math.max(...differences.map(sample => sample.massKg)),
};
const minSampledAltitudeKm = Math.min(...samples.map(sample => Math.hypot(...sample.pos) - radiusKm));

assert.ok(minSampledAltitudeKm > 0, "Propagation penetrates the reference Earth");
assert.ok(Math.abs(errors.speedKmPerSec) < 0.002);
assert.ok(Math.abs(errors.apogeeAltitudeKm) < 5 && Math.abs(errors.perigeeAltitudeKm) < 5);
assert.ok(maxDifference.positionKm < 0.002 && maxDifference.massKg < 0.01, "Step halving changes the replay");
assert.equal(nominal.trajectory.events.filter(event => event.kind === "staging").length, 5);
assert.ok(samples.every((sample, i) => i === 0 || sample.massKg <= samples[i - 1]!.massKg + 1e-7));
assert.ok(final.massKg > SLS_ASCENT_VEHICLE.dryMassKg);

const fixture = {
  schema: "sls-ascent-demonstrator-v1",
  craftId: nominal.trajectory.craftId,
  frame: nominal.trajectory.frame,
  origin: nominal.trajectory.origin,
  provenance: {
    source: "integrated",
    interpretation: SLS_ASCENT_REFERENCE.interpretation,
    references: SLS_ASCENT_REFERENCE.sourceReferences,
  },
  reference: SLS_ASCENT_REFERENCE,
  vehicle: SLS_ASCENT_VEHICLE,
  trajectory: { ...nominal.trajectory, samples: [] },
  missionEvents: nominal.missionEvents,
  insertion: nominal.insertion,
};
const report = {
  schema: "f7-sls-finite-thrust-report-v1",
  interpretation: fixture.provenance.interpretation,
  sourceReferences: fixture.provenance.references,
  eventEpochsTdb: nominal.missionEvents,
  stagingMassDropsKg: nominal.request.staging,
  sampleCount: samples.length,
  integration: { nominalMaxStepS: 2, refinedMaxStepS: 1, maxDifference },
  insertion: {
    ...nominal.insertion, state: insertion, publishedComparators: reference, signedErrors: errors,
    comparisonBasis: "Guidance is calibrated to the scale of the published insertion. This is an endpoint comparison.",
  },
  finalState: {
    tdb: final.tdb, altitudeKm: Math.hypot(...final.pos) - radiusKm,
    speedKmPerSec: Math.hypot(...final.vel), massKg: final.massKg, minSampledAltitudeKm,
  },
};
const fixtureText = JSON.stringify(fixture, null, 2).replace('"samples": []',
  '"samples": [\n' + samples.map(sample => "      " + JSON.stringify(sample)).join(",\n") + "\n    ]") + "\n";
const reportText = JSON.stringify(report, null, 2) + "\n";
if (write) {
  writeFileSync(fixturePath, fixtureText);
  writeFileSync(reportPath, reportText);
} else {
  assert.equal(readFileSync(fixturePath, "utf8").replaceAll("\r\n", "\n"), fixtureText);
  assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), reportText);
}
console.log(JSON.stringify({ samples: samples.length, insertion: nominal.insertion, errors, maxDifference, final: report.finalState }));
