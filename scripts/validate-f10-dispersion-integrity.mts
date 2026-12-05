import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const sourcePath = join(root, "docs/handoff/f10-d-dispersion-report.json");
const navigationPath = join(root, "docs/handoff/mars2020-navigation-report.json");
const reportPath = join(root, "docs/handoff/f10-d-dispersion-integrity-report.json");
const sourceText = readFileSync(sourcePath, "utf8").replaceAll("\r\n", "\n");
const source = JSON.parse(sourceText) as any;
const abs = (value: number) => Math.abs(value);
const maxAbs = (values: readonly number[]) => Math.max(...values.map(abs));
const relativeTolerance = 128 * Number.EPSILON;

function matrixDiagnostics(values: unknown, size: number, label: string) {
  assert.ok(Array.isArray(values) && values.length === size * size, `${label} size`);
  const matrix = values as number[];
  assert.ok(matrix.every(Number.isFinite), `${label} finite`);
  let maxAsymmetry = 0;
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      maxAsymmetry = Math.max(maxAsymmetry, abs(matrix[row * size + column]! - matrix[column * size + row]!));
    }
  }
  const eigenvalues = matrix.slice();
  for (let iteration = 0; iteration < 100 * size * size; iteration++) {
    let p = 0, q = 1, maximum = 0;
    for (let row = 0; row < size; row++) {
      for (let column = row + 1; column < size; column++) {
        if (abs(eigenvalues[row * size + column]!) > maximum) {
          maximum = abs(eigenvalues[row * size + column]!);
          p = row;
          q = column;
        }
      }
    }
    if (maximum <= 1e-12 * Math.max(1, maxAbs(eigenvalues))) break;
    const angle = 0.5 * Math.atan2(2 * eigenvalues[p * size + q]!, eigenvalues[q * size + q]! - eigenvalues[p * size + p]!);
    const cosine = Math.cos(angle), sine = Math.sin(angle);
    for (let row = 0; row < size; row++) {
      const pr = eigenvalues[row * size + p]!, qr = eigenvalues[row * size + q]!;
      eigenvalues[row * size + p] = cosine * pr - sine * qr;
      eigenvalues[row * size + q] = sine * pr + cosine * qr;
    }
    for (let column = 0; column < size; column++) {
      const pc = eigenvalues[p * size + column]!, qc = eigenvalues[q * size + column]!;
      eigenvalues[p * size + column] = cosine * pc - sine * qc;
      eigenvalues[q * size + column] = sine * pc + cosine * qc;
    }
  }
  const minimumEigenvalue = Math.min(...eigenvalues.filter((_, index) => index % (size + 1) === 0));
  const scale = Math.max(1, maxAbs(matrix));
  assert.ok(maxAsymmetry <= relativeTolerance * scale, `${label} symmetry`);
  assert.ok(minimumEigenvalue >= -1e-9 * scale, `${label} positive semidefinite`);
  return { size, maxAsymmetry, minimumEigenvalue, scale };
}

function checkDistribution(axis: any) {
  const empirical = axis.empirical;
  const equivalentSigma = (empirical.p95 - empirical.p05) / (2 * source.halfWidthSigma);
  const relativeDifference = Math.abs(axis.linear.sigma / equivalentSigma - 1);
  assert.ok(empirical.p05 <= empirical.p50 && empirical.p50 <= empirical.p95);
  assert.ok(Math.abs(empirical.width - (empirical.p95 - empirical.p05)) < 1e-10);
  assert.ok(Math.abs(axis.empiricalEquivalentSigma - equivalentSigma) < 1e-10);
  assert.ok(Math.abs(axis.relativeSigmaDifference - relativeDifference) < 1e-10);
  return { observable: axis.observable, relativeSigmaDifference: relativeDifference, equivalentSigma };
}

assert.equal(source.maneuver, "TCM-3");
assert.equal(source.seed, 20201115);
assert.equal(source.trials, 256);
assert.equal(source.entry.hits, source.trials);
assert.ok(source.entry.radialSpeedMPerSec < 0);
assert.ok(source.entry.radiusSigmaM < 1e-6);
assert.equal(source.bPlane.oneSigmaEllipse.coveredCount, 99);
assert.equal(source.bPlane.central90Ellipse.coveredCount, 230);
assert.equal(source.bPlane.oneSigmaEllipse.sampleCount, 256);
assert.equal(source.bPlane.central90Ellipse.sampleCount, 256);
assert.ok(Math.abs(source.bPlane.oneSigmaEllipse.fraction - 99 / 256) < 1e-15);
assert.ok(Math.abs(source.bPlane.central90Ellipse.fraction - 230 / 256) < 1e-15);

const covariance = {
  initialSi: matrixDiagnostics(source.covariance.initialSi, 6, "initial covariance"),
  impulseVelocitySi: matrixDiagnostics(source.covariance.impulseVelocitySi, 3, "impulse covariance"),
  archivedPostSi: matrixDiagnostics(source.covariance.archivedPostSi, 6, "post covariance"),
  atMarsHandoffSi: matrixDiagnostics(source.covariance.atMarsHandoffSi, 6, "handoff covariance"),
  bPlaneKm2: matrixDiagnostics(source.bPlane.linearCovarianceKm2, 2, "B-plane covariance"),
  entry: matrixDiagnostics(source.entry.linearCovariance, 5, "entry covariance"),
};
const bAxes = source.bPlane.axes.map(checkDistribution);
const entryAxes = source.entry.axes.map(checkDistribution);
const probeSigmaErrors = source.diagnostics.probe.responses.map((row: any, index: number) => {
  const sigma = [...source.bPlane.axes, ...source.entry.axes][index].linear.sigma;
  return { observable: row.observable, absoluteError: row.absoluteError, sigma, normalized: row.absoluteError / sigma };
});
const maxProbeErrorSigma = Math.max(...probeSigmaErrors.map(row => row.normalized));
assert.ok(Math.abs(maxProbeErrorSigma - source.acceptance.maxProbeErrorSigma) < 1e-15);
assert.ok(maxProbeErrorSigma < 0.005);
assert.ok(source.acceptance.bPlaneMeetsGoal && source.acceptance.entryMeetsGoal);

const navigationText = readFileSync(navigationPath, "utf8").replaceAll("\r\n", "\n");
const navigationSha256 = createHash("sha256").update(navigationText).digest("hex");
assert.equal(navigationSha256, source.source.navigationReportSha256);

const report = {
  schema: "f10-d-dispersion-integrity-v1",
  source: {
    dispersionReport: sourcePath,
    dispersionReportSha256: createHash("sha256").update(sourceText).digest("hex"),
    navigationReport: navigationPath,
    navigationReportSha256: navigationSha256,
  },
  checks: {
    trials: source.trials,
    entryHits: source.entry.hits,
    covariance,
    bPlaneCoverage: {
      oneSigma: source.bPlane.oneSigmaEllipse.fraction,
      central90: source.bPlane.central90Ellipse.fraction,
    },
    bPlaneAxes: bAxes,
    entryAxes,
    probeSigmaErrors,
    maxProbeErrorSigma,
  },
  acceptance: {
    symmetricAndPositiveSemidefinite: true,
    quantilesClosed: true,
    sourceHashClosed: true,
    maxProbeErrorSigmaLimit: 0.005,
  },
};
const output = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--write")) writeFileSync(reportPath, output);
else assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), output);
console.log(output);
