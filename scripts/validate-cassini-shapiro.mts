import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { TdbTime, Vec3 } from "../app/lib/astro/contract";
import type { CassiniBody, CassiniShapiroCurve, CassiniShapiroCurveRow, CassiniStateProvider, CassiniTwoWayLight } from "../app/lib/flight/cassiniShapiro";
import type { ImportedSegment, ImportedState } from "../app/lib/flight/importedEphemeris";

const require = createRequire(import.meta.url);
const {
  CASSINI_SHAPIRO_COLUMNS, SOLAR_GM_M3_PER_S2, SOLAR_RADIUS_M, cassiniShapiroFrequencyShift,
  integrateStraightLineShapiroDelaySeconds, solveCassiniTwoWayLight,
} = require("../app/lib/flight/cassiniShapiro.ts") as typeof import("../app/lib/flight/cassiniShapiro");
const { fromTdb } = require("../app/lib/astro/timeScales.ts") as typeof import("../app/lib/astro/timeScales");
const { sampleImportedSegment } = require("../app/lib/flight/importedEphemeris.ts") as typeof import("../app/lib/flight/importedEphemeris");
const { importHorizons } = require("../app/lib/flight/horizonsImport.ts") as typeof import("../app/lib/flight/horizonsImport");

type StateKm = readonly [number, number, number, number, number, number];
interface KernelIdentity { readonly name: string; readonly bytes: number; readonly sha256: string }
interface CassiniCspiceGeometry {
  readonly schema: "cassini-cspice-geometry-v1";
  readonly timeScale: "TDB";
  readonly frame: "ICRF";
  readonly center: "SSB";
  readonly source: {
    readonly toolkit: string;
    readonly cassiniNaifId: -82;
    readonly cassini: KernelIdentity;
    readonly cassiniCoverageTdbSeconds: readonly (readonly [number, number])[];
    readonly de440: KernelIdentity;
    readonly lightTimeCorrection: "CN";
  };
  readonly stateStartTdbSeconds: number;
  readonly stateStepS: number;
  readonly statesKmAndKmPerSec: Readonly<Record<CassiniBody, readonly StateKm[]>>;
  readonly receptionStepS: number;
  readonly experimentWindowTdbSeconds: readonly [number, number];
  readonly reference: readonly (readonly [receptionTdbSeconds: number, upS: number, downS: number])[];
}

const root = resolve(import.meta.dirname, "..");
const dir = process.env.SOLAR_SIM_CASSINI_DIR ?? "D:/SolarSimData/missions/cassini";
const inputPath = join(dir, "cassini-cspice-2002.json");
const horizonsPath = join(dir, "cassini-2002-horizons.txt");
const testOutput = process.env.SOLAR_SIM_CASSINI_CHECK_DIR;
const archive = readFileSync(inputPath);
const raw = JSON.parse(archive.toString("utf8")) as CassiniCspiceGeometry;
const tdb = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });
const sha = (file: Buffer) => createHash("sha256").update(file).digest("hex");
const dayS = 86_400;
const frequencyHalfStepS = 30;

assert.equal(raw.schema, "cassini-cspice-geometry-v1");
assert.equal(raw.timeScale, "TDB");
assert.equal(raw.frame, "ICRF");
assert.equal(raw.center, "SSB");
assert.equal(raw.source.cassiniNaifId, -82);
assert.equal(raw.source.lightTimeCorrection, "CN");
assert.ok(Number.isSafeInteger(raw.stateStepS) && raw.stateStepS > 0 && Number.isFinite(raw.stateStartTdbSeconds));
assert.equal(raw.receptionStepS, 600);
assert.ok(raw.reference.length > 100);
assert.ok(raw.reference.every(([t, up, down], i) => [t, up, down].every(Number.isFinite) && up > 0 && down > 0 &&
  (i === 0 || t - raw.reference[i - 1]![0] === raw.receptionStepS)));
const [experimentStart, experimentEnd] = raw.experimentWindowTdbSeconds;
assert.ok(raw.reference[0]![0] < experimentStart && experimentStart < experimentEnd && experimentEnd < raw.reference.at(-1)![0]);

function importStateRows(rows: readonly StateKm[]): ImportedSegment {
  assert.ok(rows.length >= 4 && rows.length === raw.statesKmAndKmPerSec.cassini.length);
  const states: ImportedState[] = rows.map(([x, y, z, vx, vy, vz], i) => {
    assert.ok([x, y, z, vx, vy, vz].every(Number.isFinite), "Nonfinite CSPICE state");
    return { tdb: tdb(raw.stateStartTdbSeconds + i * raw.stateStepS), posKm: [x, y, z], velKmPerSec: [vx, vy, vz] };
  });
  return { states, frame: "ICRF", center: "SSB", timeSystem: "TDB", usableStart: states[0]!.tdb, usableEnd: states.at(-1)!.tdb };
}
const segments = {
  earth: importStateRows(raw.statesKmAndKmPerSec.earth),
  cassini: importStateRows(raw.statesKmAndKmPerSec.cassini),
  sun: importStateRows(raw.statesKmAndKmPerSec.sun),
};
assert.ok(raw.source.cassiniCoverageTdbSeconds.some(([lo, hi]) =>
  lo <= segments.cassini.usableStart.secondsSinceJ2000 && hi >= segments.cassini.usableEnd.secondsSinceJ2000),
  "Archived states must lie within the spacecraft kernel coverage",
);
function stateAt(body: CassiniBody, epoch: number) {
  return sampleImportedSegment(segments[body], tdb(epoch), { method: "guarded-Hermite-7" });
}
const provider: CassiniStateProvider = {
  stateAt(body, epoch): Vec3 {
    const [x, y, z] = stateAt(body, epoch).posKm;
    return [1000 * x, 1000 * y, 1000 * z];
  },
};
const solve = (t: number) => solveCassiniTwoWayLight(provider, t);

const results = raw.reference.map(([receive]) => solve(receive));
const lightTimeErrors = results.map((row, i) => {
  const [, refUp, refDown] = raw.reference[i]!;
  return {
    tdbSeconds: row.receptionTdbSeconds,
    uplinkNs: (row.outbound.geometricLightTimeS - refUp) * 1e9,
    downlinkNs: (row.returnLink.geometricLightTimeS - refDown) * 1e9,
    roundTripNs: (row.twoWayGeometricLightTimeS - (refUp + refDown)) * 1e9,
  };
});
function extremum<T>(values: readonly T[], score: (row: T) => number): T {
  return values.reduce((best, row) => score(row) > score(best) ? row : best);
}
const maxUp = extremum(lightTimeErrors, row => Math.abs(row.uplinkNs));
const maxDown = extremum(lightTimeErrors, row => Math.abs(row.downlinkNs));
const maxRoundTrip = extremum(lightTimeErrors, row => Math.abs(row.roundTripNs));
const lightTimeMaxNs = Math.max(Math.abs(maxUp.uplinkNs), Math.abs(maxDown.downlinkNs), Math.abs(maxRoundTrip.roundTripNs));
const maxEpochRoundoffNs = 1e9 * Math.max(...results.map(row =>
  Math.max(row.outbound.epochRoundoffSeconds, row.returnLink.epochRoundoffSeconds)));

function refineExtremum(score: (result: CassiniTwoWayLight) => number): CassiniTwoWayLight {
  const coarse = extremum(results, score);
  const left = results[0]!.receptionTdbSeconds;
  const right = results.at(-1)!.receptionTdbSeconds;
  assert.ok(left < coarse.receptionTdbSeconds && coarse.receptionTdbSeconds < right);
  let lo = coarse.receptionTdbSeconds - raw.receptionStepS;
  let hi = coarse.receptionTdbSeconds + raw.receptionStepS;
  const ratio = (Math.sqrt(5) - 1) / 2;
  let a = solve(hi - ratio * (hi - lo)), b = solve(lo + ratio * (hi - lo));
  while (hi - lo > 0.01) {
    if (score(a) < score(b)) {
      lo = a.receptionTdbSeconds;
      a = b;
      b = solve(lo + ratio * (hi - lo));
    } else {
      hi = b.receptionTdbSeconds;
      b = a;
      a = solve(hi - ratio * (hi - lo));
    }
  }
  return solve((lo + hi) / 2);
}

const conjunction = refineExtremum(row => -row.impactParameterSolarRadii);
const peakDelay = refineExtremum(row => row.twoWayShapiroDelayS.gamma1);
const y = (epoch: number, halfStepS = frequencyHalfStepS) => cassiniShapiroFrequencyShift(provider, epoch, halfStepS);
const frequencyNodes = results.map(row => ({ tdbSeconds: row.receptionTdbSeconds, y: y(row.receptionTdbSeconds) }));
const yBefore = extremum(frequencyNodes, row => row.y);
const yAfter = extremum(frequencyNodes, row => -row.y);

// Audit regularly spaced nodes plus the closest ray, delay peak and Doppler extrema.
const auditEpochs = [...new Set([
  ...results.filter((_, i) => i % 90 === 0).map(row => row.receptionTdbSeconds), results.at(-1)!.receptionTdbSeconds,
  conjunction.receptionTdbSeconds, peakDelay.receptionTdbSeconds, yBefore.tdbSeconds, yAfter.tdbSeconds,
])].sort((a, b) => a - b);
const integralErrors = auditEpochs.flatMap(epoch => {
  const row = solve(epoch);
  return [row.outbound, row.returnLink].map(leg => {
    const e = provider.stateAt(leg.emitter, leg.emissionTdbSeconds);
    const r = provider.stateAt(leg.receiver, leg.receptionTdbSeconds);
    const s = provider.stateAt("sun", (leg.emissionTdbSeconds + leg.receptionTdbSeconds) / 2);
    const integral = integrateStraightLineShapiroDelaySeconds(SOLAR_GM_M3_PER_S2, e, r, s, 1, 32768);
    const coarse = integrateStraightLineShapiroDelaySeconds(SOLAR_GM_M3_PER_S2, e, r, s, 1, 16384);
    return {
      tdbSeconds: epoch, leg: leg.emitter === "earth" ? "uplink" : "downlink",
      relativeError: Math.abs(integral - leg.shapiroDelayS.gamma1) / integral,
      refinementRelativeChange: Math.abs(integral - coarse) / integral,
    };
  });
});
const integralWorst = extremum(integralErrors, row => row.relativeError);
const integralMaxRefinement = extremum(integralErrors, row => row.refinementRelativeChange).refinementRelativeChange;
const derivativeMaxRefinement = Math.max(...auditEpochs.map(epoch => Math.abs(y(epoch) - y(epoch, frequencyHalfStepS / 2))));
assert.ok(results.every(row => row.twoWayShapiroDelayS.gamma1 === 2 * row.twoWayShapiroDelayS.gamma0));

function calendarTdb(epoch: number) {
  return new Date(Date.UTC(2000, 0, 1, 12) + epoch * 1000).toISOString().replace("Z", " TDB");
}
const eventEpoch = conjunction.receptionTdbSeconds;
assert.ok(conjunction.impactParameterSolarRadii > 1, "The minimum ray distance intersects the photosphere");
const curveNodes = results.filter((row, i) =>
  (row.receptionTdbSeconds >= experimentStart && row.receptionTdbSeconds < experimentEnd) || i % 6 === 0);
curveNodes.push(conjunction);
curveNodes.sort((a, b) => a.receptionTdbSeconds - b.receptionTdbSeconds);
const rows = curveNodes.map((row): CassiniShapiroCurveRow => {
  const delayUs = Number((row.twoWayShapiroDelayS.gamma1 * 1e6).toFixed(6));
  const frequency = Number(y(row.receptionTdbSeconds).toPrecision(9));
  return [
    Number(((row.receptionTdbSeconds - eventEpoch) / dayS).toFixed(10)),
    Number(row.twoWayGeometricLightTimeS.toFixed(8)),
    delayUs, delayUs / 2, frequency, frequency / 2,
    Number(row.impactParameterSolarRadii.toFixed(7)), Number(row.solarElongationDeg.toFixed(7)),
  ];
});
const paper = {
  doi: "10.1038/nature01997",
  observationDates: ["2002-06-06", "2002-07-07"],
  conjunctionDate: "2002-06-21",
  minimumImpactParameterSolarRadii: 1.6,
  peakAbsoluteFrequencyShift: 6e-10,
};
const timings = {
  conjunction: {
    definition: "Earth receive time of minimum solar impact parameter over either retarded leg",
    tdbSeconds: eventEpoch, calendarTdb: calendarTdb(eventEpoch), utc: fromTdb(tdb(eventEpoch)).utc,
    minimumImpactParameterSolarRadii: conjunction.impactParameterSolarRadii,
    uplinkImpactParameterSolarRadii: conjunction.outbound.impactParameterSolarRadii,
    downlinkImpactParameterSolarRadii: conjunction.returnLink.impactParameterSolarRadii,
    solarElongationDeg: conjunction.solarElongationDeg,
  },
  peakDelay: {
    tdbSeconds: peakDelay.receptionTdbSeconds, gamma1Us: peakDelay.twoWayShapiroDelayS.gamma1 * 1e6,
    gamma0Us: peakDelay.twoWayShapiroDelayS.gamma0 * 1e6,
  },
  yExtremaAtTenMinuteNodes: { beforeConjunction: yBefore, afterConjunction: yAfter },
};

function compareHorizons() {
  if (!existsSync(horizonsPath)) {
    assert.ok(testOutput, "The archived Horizons vector table is required for the repository fixture");
    return null;
  }
  const source = readFileSync(horizonsPath);
  const horizon = importHorizons(source.toString("utf8"), "JPL Horizons geometric ICRF SSB vectors");
  const segment = horizon.segments[0]!;
  assert.equal(horizon.craftId, "naif:-82");
  assert.equal(segment.center, "SSB");
  assert.equal(segment.frame, "ICRF");
  // A JD printed with nine decimal places can round a whole-minute epoch by 43.2 μs.
  const epochToleranceS = 1e-4;
  const diffs = segment.states.filter(row => row.tdb.secondsSinceJ2000 >= raw.reference[0]![0] - epochToleranceS &&
    row.tdb.secondsSinceJ2000 <= raw.reference.at(-1)![0] + epochToleranceS).map(row => {
    const t = row.tdb.secondsSinceJ2000;
    const comparison = stateAt("cassini", t);
    return {
      tdbSeconds: t,
      positionDifferenceKm: Math.hypot(...row.posKm.map((x, i) => x - comparison.posKm[i]!)),
      velocityDifferenceKmPerSec: Math.hypot(...row.velKmPerSec.map((x, i) => x - comparison.velKmPerSec[i]!)),
    };
  });
  assert.ok(
    diffs.length > 0 && diffs[0]!.tdbSeconds <= experimentStart + epochToleranceS &&
    diffs.at(-1)!.tdbSeconds >= experimentEnd - raw.receptionStepS - epochToleranceS &&
    diffs.every((row, i) => i === 0 ||
      Math.abs(row.tdbSeconds - diffs[i - 1]!.tdbSeconds - raw.receptionStepS) <= epochToleranceS),
    "Horizons comparison must cover the experiment window without missing ten-minute nodes",
  );
  return {
    sourceSha256: sha(source), sourceBytes: source.length, comparedNodes: diffs.length,
    firstTdbSeconds: diffs[0]!.tdbSeconds, lastTdbSeconds: diffs.at(-1)!.tdbSeconds,
    maxPositionDifference: extremum(diffs, row => row.positionDifferenceKm),
    maxVelocityDifference: extremum(diffs, row => row.velocityDifferenceKmPerSec),
  };
}

const horizons = compareHorizons();
const curve: CassiniShapiroCurve = {
  schema: "cassini-shapiro-2002-v1",
  timeScale: "TDB",
  experimentWindowTdbSeconds: raw.experimentWindowTdbSeconds,
  ...timings,
  columns: CASSINI_SHAPIRO_COLUMNS,
  samples: [],
};
const fixture = {
  ...curve,
  geometry: "two retarded geocentre–Cassini legs, instantaneous turnaround, first-order solar monopole",
  source: { ...raw.source, horizons },
  paper,
  solarGmM3PerS2: SOLAR_GM_M3_PER_S2,
  solarRadiusM: SOLAR_RADIUS_M,
  frequencyDifferenceHalfStepS: frequencyHalfStepS,
};
const fixtureText = JSON.stringify(fixture, null, 2).replace('"samples": []',
  '"samples": [\n' + rows.map(row => "    " + JSON.stringify(row)).join(",\n") + "\n  ]") + "\n";
const report = {
  fixtureSha256: sha(Buffer.from(fixtureText)),
  fixtureBytes: Buffer.byteLength(fixtureText),
  stateArchiveSha256: sha(archive),
  stateCadenceS: raw.stateStepS,
  publishedNodes: rows.length,
  ...timings,
  paper,
  paperDifference: {
    impactParameterSolarRadii: conjunction.impactParameterSolarRadii - paper.minimumImpactParameterSolarRadii,
    peakFrequencyToReportedPeakRatio: Math.max(yBefore.y, -yAfter.y) / paper.peakAbsoluteFrequencyShift,
  },
  horizons,
  cspice: { comparedNodes: results.length, maxUp, maxDown, maxRoundTrip, lightTimeMaxNs, maxEpochRoundoffNs, thresholdNs: 1 },
  straightLineIntegral: { comparedLegs: integralErrors.length, integralWorst, integralMaxRefinement, subdivisions: 32768 },
  frequencyDifference: { halfStepS: frequencyHalfStepS, derivativeMaxRefinement },
};
console.log(JSON.stringify(report, null, 2));
assert.ok(lightTimeMaxNs < 1, "Geometric light-time error reaches 1 ns");
assert.ok(integralWorst.relativeError < 1e-8 && integralMaxRefinement < 1e-8, "Shapiro quadrature did not converge to its reference");
assert.ok(yBefore.tdbSeconds < eventEpoch && yAfter.tdbSeconds > eventEpoch);
assert.ok(yBefore.y > 0 && yAfter.y < 0, "Expected oppositely signed delay slopes");
assert.ok(report.fixtureBytes < 650_000, "Cassini curve exceeds its size budget");

const outputs = [
  [testOutput ? join(testOutput, "cassini-shapiro-2002.json") : join(root, "app/lib/flight/fixtures/cassini-shapiro-2002.json"), fixtureText],
  [testOutput ? join(testOutput, "s8-cassini-shapiro-report.json") : join(root, "docs/handoff/s8-cassini-shapiro-report.json"),
    JSON.stringify(report, null, 2) + "\n"],
] as const;
for (const [path, content] of outputs) {
  if (process.argv.includes("--write")) writeFileSync(path, content);
  else if (process.argv.includes("--check")) assert.equal(readFileSync(path, "utf8").replaceAll("\r\n", "\n"), content);
}
