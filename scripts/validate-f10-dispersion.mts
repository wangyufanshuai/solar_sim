import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const {
  buildMars2020Tcm3Dispersion, mars2020NavigationBodies, mars2020ForecastEndTdbSeconds,
} = require("../app/lib/flight/mars2020Navigation.ts") as typeof import("../app/lib/flight/mars2020Navigation");
type Benchmark = ReturnType<typeof import("../app/lib/flight/mars2020Navigation").buildMars2020NavigationBenchmark>;

const mode = process.argv[2] ?? "--print";
if (!["--print", "--write", "--check"].includes(mode) || process.argv.length > 3) {
  throw new RangeError("Use --print, --write or --check");
}

const root = resolve(import.meta.dirname, "..");
const baselinePath = join(root, "docs/handoff/mars2020-navigation-report.json");
const baselineText = readFileSync(baselinePath, "utf8").replaceAll("\r\n", "\n");
const { source, benchmark } = JSON.parse(baselineText) as {
  source: { archiveSha256: string; kernelSha256: string };
  benchmark: Benchmark;
};
const sha256 = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const archive = join(process.env.SOLAR_SIM_MARS2020_DIR ?? "D:/SolarSimData/missions/mars2020", "mars2020-cruise-horizons.txt");
const kernel = process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const kernelBytes = readFileSync(kernel);
assert.equal(sha256(readFileSync(archive)), source.archiveSha256, "Horizons archive SHA-256");
assert.equal(sha256(kernelBytes), source.kernelSha256, "DE440s kernel SHA-256");

const { monteCarlo } = benchmark;
assert.equal(monteCarlo.seed, 20201115);
assert.equal(monteCarlo.trials, 256);
assert.deepEqual(monteCarlo.outcomes.map(row => row.trial), Array.from({ length: 256 }, (_, i) => i));
const evaluator = new De440Evaluator(parseDe440Kernel(kernelBytes), {
  start: monteCarlo.initialStateTdb,
  end: { scale: "TDB", secondsSinceJ2000: mars2020ForecastEndTdbSeconds },
  bodyIds: mars2020NavigationBodies,
  frame: "ICRF", center: { bodyId: "sun" },
}, "de440s-local");

const dispersion = buildMars2020Tcm3Dispersion(benchmark, evaluator);
const { bPlane, entry, diagnostics } = dispersion;
const axes = [...bPlane.axes, ...entry.axes];
const limit = 0.1;
const meetsGoal = (axis: typeof axes[number]) => axis.relativeSigmaDifference !== null && axis.relativeSigmaDifference <= limit;
const maxProbeErrorSigma = Math.max(...diagnostics.probe.responses.map((probe, i) => probe.absoluteError / axes[i]!.linear.sigma));
const acceptance = {
  relativeSigmaDifferenceLimit: limit,
  bPlaneMeetsGoal: bPlane.axes.every(meetsGoal),
  entryMeetsGoal: entry.axes.every(meetsGoal),
  axesAboveGoal: axes.filter(axis => !meetsGoal(axis)).map(axis => axis.observable),
  maxProbeErrorSigma,
};
console.log(JSON.stringify({
  maneuver: dispersion.maneuver, seed: dispersion.seed, trials: dispersion.trials, entryHits: entry.hits,
  bPlaneCoverage: { oneSigma: bPlane.oneSigmaEllipse.fraction, central90: bPlane.central90Ellipse.fraction },
  axes: axes.map(({ observable, linear, empiricalEquivalentSigma, relativeSigmaDifference }) => ({
    observable, linearSigma: linear.sigma, empiricalEquivalentSigma, relativeSigmaDifference,
  })),
  acceptance, diagnostics,
}, null, 2));

assert.equal(entry.hits, monteCarlo.entryHits);
assert.equal(entry.hits, 256);
for (const axis of axes) {
  const original = monteCarlo.distributions[axis.observable];
  assert.ok(original, "Missing saved percentiles for " + axis.observable);
  for (const p of ["p05", "p50", "p95"] as const) {
    const tolerance = 8 * Number.EPSILON * Math.max(1, Math.abs(original[p]));
    assert.ok(Math.abs(axis.empirical[p] - original[p]) <= tolerance, axis.observable + " " + p);
  }
}
assert.ok(entry.radialSpeedMPerSec < 0 && entry.radiusSigmaM < 1e-6, "Entry covariance must be tangent to the sphere");
assert.ok(diagnostics.bVectorDifferenceM < 0.1, "Nominal B-vector difference in metres");
assert.ok(diagnostics.entryPositionDifferenceM < 0.1, "Nominal entry position difference in metres");
assert.ok(diagnostics.entryVelocityDifferenceMPerSec < 1e-4, "Nominal entry velocity difference in m/s");
assert.ok(maxProbeErrorSigma < 0.005, "Paired nonlinear trajectory residual exceeds 0.5% of a linear sigma");
assert.ok(acceptance.bPlaneMeetsGoal, "B-plane central spreads exceed the 10% goal");
assert.ok(acceptance.entryMeetsGoal, "Entry central spreads exceed the 10% goal");

const report = {
  source: { navigationReportSha256: sha256(baselineText), archiveSha256: source.archiveSha256, kernelSha256: source.kernelSha256 },
  ...dispersion, acceptance,
};
const output = JSON.stringify(report, null, 2) + "\n";
const reportPath = join(root, "docs/handoff/f10-d-dispersion-report.json");
if (mode === "--write") writeFileSync(reportPath, output);
if (mode === "--check") assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), output);
