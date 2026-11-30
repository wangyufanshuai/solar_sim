import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import type { S6NearStarTable } from "../app/lib/flight/s6NearStars";

const require = createRequire(import.meta.url);
const {
  flipProperAccelerationTrajectory,
  SPEED_OF_LIGHT_M_PER_S: c,
  STANDARD_GRAVITY_M_PER_S2: g,
  validateLocalRelativisticTrajectory,
} = require("../app/lib/flight/relativisticFlight.ts") as typeof import("../app/lib/flight/relativisticFlight");
const {
  apparentVisualMagnitude, positionFromParallaxJ2000, proximaFromNearStarTable, S6_NEAR_STAR_COLUMNS,
  S6_NEAR_STAR_FILE, S6_PARSEC_M, S6_PROXIMA_GAIA_ID, S6_PROXIMA_NAME, S6_PROXIMA_PHOTOMETRY,
} = require("../app/lib/flight/s6NearStars.ts") as typeof import("../app/lib/flight/s6NearStars");

type WorldlineCatalog = Pick<S6NearStarTable, "columns" | "source" | "stars">;
const publishedReference = process.argv.includes("--published-proxima");
const directory = process.env.SOLAR_SIM_S6_DATA_DIR;
function publishedProximaRow(): WorldlineCatalog {
  // The printed EDR3 row in Reylé et al., Table 1. DR3 retains the EDR3 astrometry.
  const position = positionFromParallaxJ2000(217.392321472009, -62.6760751167667, 768.066539187357,
    -3781.74100826516, 769.465014647862, 2016);
  const distancePc = Math.hypot(...position);
  const teffK = 2980; // Ribas et al. (2017), Table 10, doi:10.1051/0004-6361/201730582.
  return {
    columns: S6_NEAR_STAR_COLUMNS,
    source: `Reylé et al. Table 1, published single Gaia EDR3 reference row (${S6_PROXIMA_PHOTOMETRY.reference}); the full archive catalog is a separate input.`,
    stars: [[...position, S6_PROXIMA_PHOTOMETRY.apparentV - 5 * Math.log10(distancePc / 10), teffK, S6_PROXIMA_NAME]],
  };
}
function catalogInput(): Buffer {
  if (publishedReference) return Buffer.from(JSON.stringify(publishedProximaRow()));
  assert.ok(directory, "Set SOLAR_SIM_S6_DATA_DIR to the generated S6 near-star catalog directory");
  return readFileSync(resolve(directory, S6_NEAR_STAR_FILE));
}
const sourceBytes = catalogInput();
const catalog = JSON.parse(sourceBytes.toString("utf8")) as WorldlineCatalog;
const target = proximaFromNearStarTable(catalog);
const distanceM = target.distancePc * S6_PARSEC_M;
const samplesPerLeg = 4097;
const turnaroundIndex = samplesPerLeg - 1;
const julianYearS = 365.25 * 86400;
const mode = "hypothetical-1g-flip";

// Independent expressions use sinh^2(eta/2) for distance and gamma = hypot(1, sinh eta).
const gammaMid = 1 + g * distanceM / (2 * c * c);
const halfRapidity = Math.acosh(gammaMid);
const halfProperTimeS = c / g * halfRapidity;
const halfCoordinateTimeS = c / g * Math.sqrt(gammaMid ** 2 - 1);
const betaMid = Math.sqrt(1 - 1 / gammaMid ** 2);
const properTotal = 2 * halfProperTimeS;
const coordinateTotal = 2 * halfCoordinateTimeS;

function restBranch(rapidity: number) {
  const sinh = Math.sinh(rapidity);
  const gamma = Math.hypot(1, sinh);
  return {
    positionM: 2 * c ** 2 / g * Math.sinh(rapidity / 2) ** 2,
    coordinateTimeS: c / g * sinh,
    properTimeS: c / g * rapidity,
    beta: sinh / gamma,
    gamma,
  };
}

const w = flipProperAccelerationTrajectory(distanceM, samplesPerLeg);
const fieldNames = ["positionM", "coordinateTimeS", "beta", "properTimeS", "gamma"] as const;
type PointError = {
  sampleIndex: number; properTimeS: number; leg: "acceleration" | "turnaround" | "deceleration";
  actual: number; expected: number; absolute: number; relative: number;
};
const maximumErrors: Partial<Record<(typeof fieldNames)[number], PointError>> = {};
let sampleAccuracy = true;
for (const [index, sample] of w.samples.entries()) {
  const leg = index < turnaroundIndex ? "acceleration" : index === turnaroundIndex ? "turnaround" : "deceleration";
  const decelerating = leg === "deceleration";
  const mirroredIndex = decelerating ? 2 * turnaroundIndex - index : index;
  const reference = restBranch(halfRapidity * (mirroredIndex / turnaroundIndex));
  if (decelerating) {
    reference.positionM = distanceM - reference.positionM;
    reference.coordinateTimeS = coordinateTotal - reference.coordinateTimeS;
    reference.properTimeS = properTotal - reference.properTimeS;
  }
  const actual = {
    positionM: sample.posM[0], coordinateTimeS: sample.coordinateTimeS,
    beta: sample.beta, properTimeS: sample.properTimeS, gamma: sample.gamma,
  };
  for (const field of fieldNames) {
    const expected = reference[field];
    const absolute = Math.abs(actual[field] - expected);
    if (expected === 0) {
      sampleAccuracy &&= absolute === 0;
      continue;
    }
    const relative = absolute / Math.abs(expected);
    sampleAccuracy &&= relative < 1e-9;
    if (relative > (maximumErrors[field]?.relative ?? -1)) {
      maximumErrors[field] = { sampleIndex: index, properTimeS: sample.properTimeS, leg, actual: actual[field], expected, absolute, relative };
    }
  }
}

function hermiteMidpoint(start: number, end: number, slopeStart: number, slopeEnd: number, step: number) {
  return (start + end) / 2 + step * (slopeStart - slopeEnd) / 8;
}

let maximumMidpointPositionErrorM = 0;
let maximumMidpointProperTimeErrorS = 0;
let maximumPositionInterval = 0;
let maximumProperTimeInterval = 0;
for (let index = 0; index < w.samples.length - 1; index++) {
  const a = w.samples[index]!;
  const b = w.samples[index + 1]!;
  const step = b.coordinateTimeS - a.coordinateTimeS;
  const t = a.coordinateTimeS + step / 2;
  const decelerating = index >= turnaroundIndex;
  const branchTime = decelerating ? coordinateTotal - t : t;
  const ref = restBranch(Math.asinh((g / c) * branchTime));
  const xReference = decelerating ? distanceM - ref.positionM : ref.positionM;
  const tauReference = decelerating ? properTotal - ref.properTimeS : ref.properTimeS;
  const positionError = Math.abs(hermiteMidpoint(a.posM[0], b.posM[0], a.velMPerSec[0], b.velMPerSec[0], step) - xReference);
  const properTimeError = Math.abs(hermiteMidpoint(a.properTimeS, b.properTimeS, 1 / a.gamma, 1 / b.gamma, step) - tauReference);
  if (positionError > maximumMidpointPositionErrorM) {
    maximumMidpointPositionErrorM = positionError;
    maximumPositionInterval = index;
  }
  if (properTimeError > maximumMidpointProperTimeErrorS) {
    maximumMidpointProperTimeErrorS = properTimeError;
    maximumProperTimeInterval = index;
  }
}

const data = {
  ...w,
  sampling: {
    sampleCount: w.samples.length, parameter: "proper-time", interpolation: "coordinate-time cubic Hermite",
    maximumMidpointPositionErrorM, maximumMidpointProperTimeErrorS,
  },
};
const { samples, ...metadata } = data;
const serializedSamples = samples.map((sample) => "    " + JSON.stringify(sample)).join(",\n");
const fixtureJson = `{\n  "samples": [\n${serializedSamples}\n  ],\n${JSON.stringify(metadata, null, 2).slice(2)}\n`;
const restored = validateLocalRelativisticTrajectory(JSON.parse(fixtureJson), { mode, requireSampling: true });
const mid = restored.samples[turnaroundIndex]!;
const end = restored.samples.at(-1)!;
const endPositionRelativeError = Math.abs(end.posM[0] - distanceM) / distanceM;
const turnaroundBetaError = Math.abs(mid.beta - betaMid);

// Static photometric control for the arrival camera, with a nonzero distance to the star centre.
const referenceRangePc = 0.01;
const cameraPc = target.positionPc.map((value) => value * (1 - referenceRangePc / target.distancePc));
const rangePc = Math.hypot(...target.positionPc.map((value, axis) => value - cameraPc[axis]!));
const apparentV = apparentVisualMagnitude(target.absMagV, rangePc);
const referenceRelativeFlux = 10 ** (-0.4 * target.absMagV) * (10 / referenceRangePc) ** 2;
const referenceApparentV = -2.5 * Math.log10(referenceRelativeFlux);
const checks = {
  sampleAccuracy,
  sampleCount: restored.samples.length === 2 * samplesPerLeg - 1,
  arrival: endPositionRelativeError < 1e-9 && Math.abs(end.beta) < 1e-12,
  turnaround: mid.posM[0] === distanceM / 2 && mid.properTimeS === end.properTimeS / 2
    && mid.coordinateTimeS === end.coordinateTimeS / 2 && turnaroundBetaError < 1e-12,
  velocitySymmetry: restored.samples.every((sample, index, samples) =>
    sample.velMPerSec[0] === samples[samples.length - index - 1]?.velMPerSec[0]),
  finiteRangePhotometry: Math.abs(referenceApparentV - apparentV) < 1e-12
    && Math.abs(apparentVisualMagnitude(target.absMagV, target.distancePc) - S6_PROXIMA_PHOTOMETRY.apparentV) < 1e-10,
};
const report = {
  checks, passed: Object.values(checks).every(Boolean),
  fixtureSha256: createHash("sha256").update(fixtureJson).digest("hex"),
  target: {
    gaiaDr3SourceId: S6_PROXIMA_GAIA_ID,
    inputKind: publishedReference ? "published-single-row-reference" : "complete-gaia-hipparcos-table",
    table: publishedReference ? null : S6_NEAR_STAR_FILE,
    inputSha256: createHash("sha256").update(sourceBytes).digest("hex"),
    tableSource: catalog.source, positionPc: target.positionPc,
    parallaxMas: 1000 / target.distancePc, distancePc: target.distancePc, distanceM,
    distanceLy: distanceM / (c * julianYearS), absMagV: target.absMagV,
    photometry: S6_PROXIMA_PHOTOMETRY,
  },
  model: {
    reference: "Two analytic flat-spacetime hyperbolae, joined at equal forward velocity",
    standardGravityMPerSec2: g, samplesPerLeg, turnaroundIndex,
    properTimeS: end.properTimeS, coordinateTimeS: end.coordinateTimeS,
    properTimeJulianYears: end.properTimeS / julianYearS,
    coordinateTimeJulianYears: end.coordinateTimeS / julianYearS,
    betaMid, gammaMid, turnaroundPositionM: mid.posM[0], turnaroundBetaError,
    endPositionRelativeError, endBeta: end.beta, maximumErrors,
    zeroReferenceRule: "At analytic zeros, the check requires absolute error zero.",
  },
  interpolation: { ...data.sampling, maximumPositionInterval, maximumProperTimeInterval },
  arrivalCameraReference: {
    beta: 0, observerIcrsPc: cameraPc, rangePc: referenceRangePc, measuredRangePc: rangePc,
    apparentV, referenceApparentV, referenceRelativeFlux,
    exactTrajectoryEndpoint: { rangePc: 0, apparentV: null, reason: "Point-source model is singular at the star centre." },
  },
};

console.log(JSON.stringify(report, null, 2));
assert.ok(report.passed, "S6 numerical or photometric reference comparison failed");
if (!process.argv.includes("--dry-run")) {
  writeFileSync(new URL("../app/lib/flight/fixtures/hypothetical-1g-flip-to-proxima.json", import.meta.url), fixtureJson);
  writeFileSync(new URL("../docs/handoff/s6-proxima-worldline.json", import.meta.url), JSON.stringify(report, null, 2) + "\n");
}
