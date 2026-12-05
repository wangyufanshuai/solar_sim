import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { cartesianState, sampleDeepSpaceTable } = require("../app/lib/flight/deepSpaceData.ts") as typeof import("../app/lib/flight/deepSpaceData");
const { norm } = require("../app/lib/flight/planetaryConics.ts") as typeof import("../app/lib/flight/planetaryConics");

const root = resolve(import.meta.dirname, "..");
const fixturePath = join(root, "app/lib/flight/fixtures/voyager-flybys.json");
const reportPath = join(root, "docs/handoff/f9-voyager-flyby-diagnostics-report.json");
const fixtureBytes = readFileSync(fixturePath);
const data = JSON.parse(fixtureBytes.toString("utf8")) as {
  schema: string;
  source: string;
  craft: Record<string, { flybys: Array<Record<string, any>> }>;
};
assert.equal(data.schema, "voyager-flybys");
assert.equal(data.source, "NASA/JPL Horizons");

const dot = (left: readonly number[], right: readonly number[]) => left.reduce((sum, value, index) => sum + value * right[index]!, 0);
const norm3 = (value: readonly number[]) => Math.hypot(...value);

function stateAt(table: any, seconds: number) {
  const node = sampleDeepSpaceTable(table, { scale: "TDB", secondsSinceJ2000: seconds });
  assert.ok(node, "Closest-approach epoch must be inside the minute table");
  return cartesianState(node);
}

function radialRate(table: any, seconds: number) {
  const state = stateAt(table, seconds);
  return dot(state.posKm, state.velKmPerSec) / norm3(state.posKm);
}

function refineClosest(table: any, seedSeconds: number) {
  let halfWidth = 60;
  let left = seedSeconds - halfWidth;
  let right = seedSeconds + halfWidth;
  while (radialRate(table, left) > 0 || radialRate(table, right) < 0) {
    halfWidth *= 2;
    left = seedSeconds - halfWidth;
    right = seedSeconds + halfWidth;
    if (halfWidth > 3_600) throw new RangeError("Unable to bracket a closest approach");
  }
  for (let iteration = 0; iteration < 80; iteration++) {
    const middle = (left + right) / 2;
    if (radialRate(table, middle) < 0) left = middle;
    else right = middle;
  }
  const epoch = (left + right) / 2;
  const state = stateAt(table, epoch);
  return { epoch, state, distanceKm: norm3(state.posKm), radialRateKmPerSec: radialRate(table, epoch) };
}

const rows = Object.entries(data.craft).flatMap(([craftId, craft]) => craft.flybys.map((flyby) => {
  const refined = refineClosest(flyby.bodyCentered.minute, flyby.closestApproachTdb.secondsSinceJ2000);
  const storedState = flyby.closestApproachState;
  const storedSpeed = norm3(storedState.slice(3));
  const recomputedSpeed = norm3(refined.state.velKmPerSec);
  const bPlane = flyby.bPlane;
  assert.ok(bPlane && Number.isFinite(bPlane.bTKm) && Number.isFinite(bPlane.bRKm));
  const bMagnitudeKm = Math.hypot(bPlane.bTKm, bPlane.bRKm);
  const bThetaDeg = Math.atan2(bPlane.bRKm, bPlane.bTKm) * 180 / Math.PI;
  const normalizedThetaErrorDeg = Math.abs(((bThetaDeg - bPlane.thetaDeg + 180) % 360 + 360) % 360 - 180);
  assert.equal(flyby.nBodyCheck.positionDifferenceKm.length, 61);
  assert.equal(flyby.nBodyCheck.maxKm, Math.max(...flyby.nBodyCheck.positionDifferenceKm));
  assert.ok(Math.abs(refined.radialRateKmPerSec) < 1e-8);
  assert.ok(Math.abs(refined.epoch - flyby.closestApproachTdb.secondsSinceJ2000) < 1e-3);
  assert.ok(Math.abs(refined.distanceKm - flyby.closestApproachKm) < 1e-3);
  assert.ok(Math.abs(refined.distanceKm - flyby.published.distanceKm - flyby.differenceFromPublished.distanceKm) < 1e-6);
  assert.ok(Math.abs(recomputedSpeed - flyby.relativeSpeedKmPerSec) < 1e-6);
  assert.ok(normalizedThetaErrorDeg < 1e-9);
  return {
    craft: craftId,
    id: flyby.id,
    body: flyby.body,
    sourceClosestApproachTdbSeconds: flyby.closestApproachTdb.secondsSinceJ2000,
    refinedClosestApproachTdbSeconds: refined.epoch,
    closestApproachTimeDifferenceS: refined.epoch - flyby.closestApproachTdb.secondsSinceJ2000,
    sourceDistanceKm: flyby.closestApproachKm,
    refinedDistanceKm: refined.distanceKm,
    distanceDifferenceM: (refined.distanceKm - flyby.closestApproachKm) * 1000,
    radialRateKmPerSec: refined.radialRateKmPerSec,
    storedRelativeSpeedKmPerSec: flyby.relativeSpeedKmPerSec,
    recomputedRelativeSpeedKmPerSec: recomputedSpeed,
    publishedDistanceKm: flyby.published.distanceKm,
    differenceFromPublishedKm: flyby.differenceFromPublished.distanceKm,
    bPlane: { bTKm: bPlane.bTKm, bRKm: bPlane.bRKm, magnitudeKm: bMagnitudeKm, thetaDeg: bPlane.thetaDeg },
    bPlaneAngleRecomputedDeg: bThetaDeg,
    nBodyComparison: {
      samples: flyby.nBodyCheck.positionDifferenceKm.length,
      maxKm: flyby.nBodyCheck.maxKm,
      atClosestApproachKm: flyby.nBodyCheck.atClosestApproachKm,
    },
  };
}));

const report = {
  schema: "f9-voyager-flyby-diagnostics-v1",
  source: {
    fixture: fixturePath,
    fixtureBytes: fixtureBytes.length,
    fixtureSha256: createHash("sha256").update(fixtureBytes).digest("hex"),
    trajectorySource: "NASA/JPL Horizons patched-conic and tracking-data-refit tables",
    frame: "ICRF",
    timeScale: "TDB",
  },
  method: {
    closestApproach: "cubic Hermite interpolation of the body-centred minute table and bisection of r·v = 0",
    tableStepS: 60,
    rootToleranceS: 80 * Number.EPSILON,
    bPlane: "fixture T/R values rechecked through atan2(BR, BT)",
    nBody: "fixture 61-node DE440 comparison arrays rechecked for count, maximum and closest-point index",
  },
  rows,
  summary: {
    flybys: rows.length,
    maxAbsoluteClosestTimeDifferenceS: Math.max(...rows.map((row) => Math.abs(row.closestApproachTimeDifferenceS))),
    maxAbsoluteClosestDistanceDifferenceM: Math.max(...rows.map((row) => Math.abs(row.distanceDifferenceM))),
    maxAbsoluteRadialRateKmPerSec: Math.max(...rows.map((row) => Math.abs(row.radialRateKmPerSec))),
    maxAbsoluteBPlaneAngleDifferenceDeg: Math.max(...rows.map((row) => Math.abs(row.bPlaneAngleRecomputedDeg - row.bPlane.thetaDeg))),
  },
};
const output = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--write")) writeFileSync(reportPath, output);
else assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), output);
console.log(output);
