import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fixtureUrl, readJwstHorizons } from "./flight/jwst-l2-assets.mts";
import type { Vec3 } from "../app/lib/astro/contract";
import type { JwstHaloData } from "../app/lib/flight/jwstHaloData";

const fixtureText = readFileSync(fixtureUrl, "utf8");
const data = JSON.parse(fixtureText) as JwstHaloData;
const { model, comparison } = data;
assert.deepEqual(data.reference, readJwstHorizons(), "Frozen ICRF nodes differ from the archived Horizons pair");

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};
let maxProjectionErrorKm = 0, maxResidualErrorKm = 0, maxErrorIndex = 0, squared = 0;
let fitSquared = 0, holdoutSquared = 0;
for (const [i, row] of comparison.nodes.entries()) {
  const [x, y, z, vx, vy, vz] = data.reference.embNodes[i]!;
  const [sx, sy, sz] = data.reference.jwstNodes[i]!;
  const radial = unit([x, y, z]);
  const radialVelocity = dot(radial, [vx, vy, vz]);
  // Gram–Schmidt on velocity gives the transverse direction for this independent projection.
  const transverse = unit([vx - radialVelocity * radial[0], vy - radialVelocity * radial[1], vz - radialVelocity * radial[2]]);
  const normal: Vec3 = [
    radial[1] * transverse[2] - radial[2] * transverse[1],
    radial[2] * transverse[0] - radial[0] * transverse[2],
    radial[0] * transverse[1] - radial[1] * transverse[0],
  ];
  const displacement: Vec3 = [sx - x, sy - y, sz - z];
  const expectedX = dot(radial, displacement), expectedY = dot(transverse, displacement), expectedZ = dot(normal, displacement);
  maxProjectionErrorKm = Math.max(maxProjectionErrorKm, Math.hypot(expectedX - row[3], expectedY - row[4], expectedZ - row[5]));
  const expectedErrorKm = Math.hypot(row[0] - expectedX, row[1] - expectedY, row[2] - expectedZ);
  maxResidualErrorKm = Math.max(maxResidualErrorKm, Math.abs(expectedErrorKm - row[6]));
  squared += expectedErrorKm ** 2;
  if (i < comparison.phaseFitNodeCount) fitSquared += expectedErrorKm ** 2;
  else holdoutSquared += expectedErrorKm ** 2;
  if (row[6] > comparison.nodes[maxErrorIndex]![6]) maxErrorIndex = i;
}
assert.equal(comparison.nodes.length, data.reference.jwstNodes.length);
assert.equal(comparison.maxErrorIndex, maxErrorIndex);
assert.ok(Math.abs(comparison.maxErrorKm - comparison.nodes[maxErrorIndex]![6]) < 1e-8);
assert.ok(Math.abs(comparison.rmsKm - Math.sqrt(squared / comparison.nodes.length)) < 1e-8);
assert.ok(Math.abs(comparison.phaseFitRmsKm - Math.sqrt(fitSquared / comparison.phaseFitNodeCount)) < 1e-8);
assert.ok(Math.abs(comparison.holdoutRmsKm - Math.sqrt(holdoutSquared / (comparison.nodes.length - comparison.phaseFitNodeCount))) < 1e-8);
assert.ok(maxProjectionErrorKm < 1e-8 && maxResidualErrorKm < 1e-8);

const diagnostics = model.diagnostics;
assert.equal(model.nodes.length, 2048);
assert.ok(diagnostics.l2AccelerationResidualNormalized < 1e-12);
assert.ok(Math.hypot(...diagnostics.halfPeriodResidualNormalized) < 1e-11);
assert.ok(diagnostics.closurePositionKm < 0.001 && diagnostics.closureVelocityKmPerSec < 1e-8);
assert.ok(diagnostics.maxJacobiDrift < 1e-12);
assert.ok(diagnostics.maxInterpolationPositionKm < 0.001 && diagnostics.maxInterpolationVelocityKmPerSec < 1e-7);
const referenceScript = fileURLToPath(new URL("./validate-cr3bp-reference.py", import.meta.url));
const compare = spawnSync(process.env.SOLAR_SIM_PYTHON ?? "python", [referenceScript], {
  input: fixtureText, encoding: "utf8",
});
if (compare.error) throw compare.error;
assert.equal(compare.status, 0, compare.stderr);
const independentCr3bp = JSON.parse(compare.stdout) as unknown;
console.log(JSON.stringify({
  referenceNodes: data.reference.jwstNodes.length, modelNodes: model.nodes.length, maxProjectionErrorKm, maxResidualErrorKm,
  independentCr3bp, diagnostics,
}, null, 2));
