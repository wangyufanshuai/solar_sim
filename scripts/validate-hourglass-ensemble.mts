/** Freeze the X1-c initial conditions before starting the serial experiment. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Vector3 } from "../app/lib/fiction/sim/regularizedChain";

const require = createRequire(import.meta.url);
const { HOURGLASS_G, HOURGLASS_ORBITS, hourglassInitialBodies } =
  require("../app/lib/fiction/sim/hourglassSystem.ts") as typeof import("../app/lib/fiction/sim/hourglassSystem");

function frozenInputs(outerSemimajorAxisAu = HOURGLASS_ORBITS.outerStar.semimajorAxisAu) {
  const fixtureUrl = new URL("./fixtures/hourglass-ensemble.json", import.meta.url);
  const { seed, generator, perturbationNormAu, fiveBodySampleIds, outerPositionOffsetsAu } =
    JSON.parse(readFileSync(fixtureUrl, "utf8")) as {
      seed: number;
      generator: string;
      perturbationNormAu: number;
      fiveBodySampleIds: number[];
      outerPositionOffsetsAu: Vector3[];
    };
  if (outerPositionOffsetsAu.length !== 16 || new Set(fiveBodySampleIds).size !== 4 ||
      outerPositionOffsetsAu.some(offset => Math.abs(Math.hypot(...offset) / perturbationNormAu - 1) > 1e-14) ||
      fiveBodySampleIds.some(id => !Number.isInteger(id) || !outerPositionOffsetsAu[id])) {
    throw new Error("Invalid frozen ensemble fixture");
  }
  const samples = outerPositionOffsetsAu.map((offset, id) => ({
    id,
    outerPositionOffsetAu: offset,
    stars: hourglassInitialBodies("stars", offset, outerSemimajorAxisAu),
    fiveBody: fiveBodySampleIds.includes(id) ? hourglassInitialBodies("all", offset, outerSemimajorAxisAu) : undefined,
  }));
  const innerMass = samples[0]!.stars[0]!.mass + samples[0]!.stars[1]!.mass;
  return {
    seed, generator, perturbationNormAu, fiveBodySampleIds, samples,
    outerSemimajorAxisAu,
    gravity: HOURGLASS_G,
    velocityWeightJulianYears: Math.sqrt(HOURGLASS_ORBITS.innerStars.semimajorAxisAu ** 3 / (HOURGLASS_G * innerMass)),
    initialShadowDistanceAu: 1e-8,
    renormalizationYears: 100,
    escapeRadiusAu: 1000,
    lyapunovLimitYears: 20_000,
    stellarLimitYears: 200_000,
    fiveBodyLimitYears: 100_000,
    tolerances: [
      { name: "coarse", relative: 2e-13, nominalAbsolute: 2e-15, shadowAbsolute: 2e-24 },
      { name: "fine", relative: 1e-13, nominalAbsolute: 1e-15, shadowAbsolute: 1e-24 },
    ],
  };
}

interface StellarReceipt {
  readonly caseId: string;
  readonly sampleId: number;
  readonly fingerprint: string;
  readonly tolerance: string;
  readonly status: "completed" | "failed";
  readonly reason?: string;
  readonly measurementYears?: number;
  readonly integratedThroughYears?: number;
  readonly inverseYears?: number;
  readonly lyapunovYears?: number | null;
  readonly escape?: { readonly elapsedJulianYears: number; readonly lowerBracketJulianYears: number } | null;
}

interface FiveBodyReceipt {
  readonly sampleId: number;
  readonly fingerprint: string;
  readonly durationLimitYears: number;
  readonly durationJulianYears: number;
  readonly escape: {
    readonly elapsedJulianYears: number;
    readonly lowerBracketJulianYears: number;
    readonly outerOrbit: { readonly distanceAu: number; readonly specificEnergyAu2PerYear2: number };
  } | null;
  readonly checkedSteps: number;
  readonly maxRelativeEnergyError: number;
  readonly terminalPlanetSpecificEnergy: number;
  readonly terminalLunarSpecificEnergy: number;
  readonly planetBoundAtEnd: boolean;
  readonly moonBoundAtEnd: boolean;
  readonly planetaryEccentricity: readonly [number, number];
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function finiteOrNull(value: number) {
  return Number.isFinite(value) ? value : null;
}

function medianOfSorted(values: readonly number[]): number {
  if (values.length === 0) return Infinity;
  const lower = values[Math.floor((values.length - 1) / 2)]!;
  const upper = values[Math.floor(values.length / 2)]!;
  return (lower + upper) / 2;
}

function runFiveBody(directory: string, sampleId: number, durationYears?: number) {
  const script = fileURLToPath(new URL("./validate-hourglass-long.mts", import.meta.url));
  const args = ["node_modules/tsx/dist/cli.mjs", script, "--sample", directory, String(sampleId)];
  if (durationYears !== undefined) args.push(String(durationYears));
  const result = spawnSync(process.execPath, args, { stdio: "inherit", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error(JSON.stringify({ sampleId, exit: result.status, signal: result.signal }));
    return false;
  }
  return true;
}

function checkFiveBody(directory: string, manifest: ReturnType<typeof frozenInputs>) {
  const sample = manifest.samples[manifest.fiveBodySampleIds[0]!]!;
  assert(sample.fiveBody);
  const tag = String(sample.id).padStart(2, "0");
  const shortArcYears = 2;
  assert(runFiveBody(directory, sample.id, shortArcYears));
  const measured = readJson<FiveBodyReceipt>(join(directory, `five-${tag}-smoke.json`));
  assert.equal(measured.durationJulianYears, shortArcYears);
  assert.equal(measured.escape, null);

  // Move the exterior star onto an outgoing trajectory that crosses a nearby
  // radius within the same short run. Its nominal sample remains untouched.
  const innerBodies = sample.fiveBody.filter((_, index) => index !== 2);
  const innerMass = innerBodies.reduce((sum, body) => sum + body.mass, 0);
  const relativePosition = sample.fiveBody[2]!.position.map((coordinate, axis) =>
    coordinate - innerBodies.reduce((sum, body) => sum + body.mass * body.position[axis]!, 0) / innerMass,
  );
  const escapingInput = {
    ...manifest,
    escapeRadiusAu: Math.hypot(...relativePosition) + 0.1,
    samples: manifest.samples.map(entry => entry.id !== sample.id ? entry : {
      ...entry,
      fiveBody: entry.fiveBody!.map((body, index) => index !== 2 ? body : {
        ...body, velocity: [body.velocity[0] - 2, body.velocity[1], body.velocity[2]],
      }),
    }),
  };
  const escapingDirectory = join(directory, "five-escape-smoke");
  mkdirSync(escapingDirectory, { recursive: true });
  const escapingManifest = join(escapingDirectory, "manifest.json");
  if (existsSync(escapingManifest)) {
    assert.deepEqual(readJson(escapingManifest), JSON.parse(JSON.stringify(escapingInput)));
  } else {
    writeFileSync(escapingManifest, JSON.stringify(escapingInput) + "\n", { flag: "wx" });
  }
  assert(runFiveBody(escapingDirectory, sample.id, shortArcYears));
  const escaped = readJson<FiveBodyReceipt>(join(escapingDirectory, `five-${tag}-smoke.json`));
  const event = escaped.escape;
  assert(event && event.lowerBracketJulianYears < escaped.durationJulianYears &&
    escaped.durationJulianYears === event.elapsedJulianYears && escaped.durationJulianYears < shortArcYears &&
    event.outerOrbit.distanceAu > escapingInput.escapeRadiusAu && event.outerOrbit.specificEnergyAu2PerYear2 > 0);

  const referenceScript = fileURLToPath(new URL("./validate-hourglass-reference.py", import.meta.url));
  const reference = JSON.parse(execFileSync(process.env.SOLAR_SIM_REFERENCE_PYTHON ?? "python", [referenceScript], {
    encoding: "utf8",
    windowsHide: true,
    input: JSON.stringify({ bodies: sample.fiveBody, gravity: manifest.gravity, epochs: [0, shortArcYears] }),
  })) as {
    terminalBindingEnergyAu2PerYear2: [number, number];
    terminalBindingConvergenceAu2PerYear2: [number, number];
  };
  const [planet, moon] = reference.terminalBindingEnergyAu2PerYear2;
  const planetError = Math.abs(planet - measured.terminalPlanetSpecificEnergy);
  const moonError = Math.abs(moon - measured.terminalLunarSpecificEnergy);
  assert(planetError <= 1e-7 && moonError <= 1e-9, "Five-body binding diagnostics exceed the short-arc reference tolerances");
  const result = {
    sampleId: sample.id,
    shortArcYears,
    reference: "SciPy solve_ivp Cartesian DOP853, rtol 5e-14; independent 4e-13 convergence check",
    planetTerminalSpecificEnergyErrorAu2PerYear2: planetError,
    moonTerminalSpecificEnergyErrorAu2PerYear2: moonError,
    referenceToleranceChangeAu2PerYear2: reference.terminalBindingConvergenceAu2PerYear2,
    earlyStopCheckedWithOutgoingSyntheticCase: true,
    earlyStopBracketYears: event.elapsedJulianYears - event.lowerBracketJulianYears,
  };
  const text = JSON.stringify(result);
  writeFileSync(join(directory, "five-smoke.json"), text + "\n");
  console.log(text);
}

function aggregate(directory: string) {
  const inputBytes = readFileSync(join(directory, "manifest.json"));
  const manifest = JSON.parse(inputBytes.toString("utf8")) as ReturnType<typeof frozenInputs>;
  assert.deepEqual(manifest, JSON.parse(JSON.stringify(frozenInputs(manifest.outerSemimajorAxisAu))), "Manifest drifted from the pinned inputs");
  const stellarFingerprint = createHash("sha256").update(inputBytes)
    .update(readFileSync(new URL("./validate-hourglass-lyapunov-reference.py", import.meta.url))).digest("hex");
  const fiveBodyFingerprint = createHash("sha256").update(inputBytes)
    .update(readFileSync(new URL("./validate-hourglass-long.mts", import.meta.url)))
    .update(readFileSync(new URL("../app/lib/fiction/sim/regularizedChain.ts", import.meta.url))).digest("hex");
  const checkpoints = [10_000, 100_000, manifest.stellarLimitYears];
  const groups = manifest.tolerances.map(tolerance => {
    const receipts = manifest.samples.map(({ id }) => {
      const caseId = `stars-${String(id).padStart(2, "0")}-${tolerance.name}`;
      const path = join(directory, caseId + ".json");
      if (!existsSync(path)) return { caseId, sampleId: id, status: "missing" } as const;
      const row = readJson<StellarReceipt>(path);
      assert(row.fingerprint === stellarFingerprint && row.tolerance === tolerance.name &&
        row.caseId === caseId && row.sampleId === id, `Receipt identity mismatch for ${caseId}`);
      return row;
    });
    const completed = receipts.filter((row): row is StellarReceipt => row.status === "completed");
    const complete = completed.length === manifest.samples.length;
    for (const row of completed) {
      assert(Number.isFinite(row.inverseYears) && row.measurementYears === Math.min(
        manifest.lyapunovLimitYears, row.escape?.elapsedJulianYears ?? manifest.stellarLimitYears,
      ));
      assert.equal(row.integratedThroughYears, row.escape?.elapsedJulianYears ?? manifest.stellarLimitYears);
      if (row.escape) assert(row.escape.lowerBracketJulianYears < row.escape.elapsedJulianYears);
    }
    const positiveTimes = completed.map(row => row.lyapunovYears ?? Infinity).sort((a,b) => a-b);
    const half = Math.floor(positiveTimes.length / 2);
    const q1 = medianOfSorted(positiveTimes.slice(0, half));
    const q3 = medianOfSorted(positiveTimes.slice(half));
    const escapeTimes = completed.flatMap(row => row.escape ? [row.escape.elapsedJulianYears] : []).sort((a,b) => a-b);
    const medianEscape = escapeTimes[Math.ceil(manifest.samples.length / 2) - 1];
    return {
      tolerance,
      complete,
      completedCount: completed.length,
      nonpositiveExponentCount: completed.filter(row => row.inverseYears! <= 0).length,
      lyapunovYears: complete ? {
        median: finiteOrNull(medianOfSorted(positiveTimes)),
        q1: finiteOrNull(q1),
        q3: finiteOrNull(q3),
        interquartileRange: finiteOrNull(q3-q1),
      } : null,
      escapeFractions: complete ? checkpoints.map(elapsedJulianYears => {
        const count = escapeTimes.filter(time => time <= elapsedJulianYears).length;
        return { elapsedJulianYears, confirmedCount: count, total: manifest.samples.length, fraction: count / manifest.samples.length };
      }) : null,
      earliestEscapeJulianYears: complete ? escapeTimes[0] ?? null : null,
      medianEscape: complete ? {
        elapsedJulianYears: medianEscape ?? null,
        rightCensoringLowerBoundJulianYears: medianEscape === undefined ? manifest.stellarLimitYears : null,
      } : null,
      receipts,
    };
  });
  const fiveBodies = manifest.fiveBodySampleIds.map(sampleId => {
    const path = join(directory, "five-" + String(sampleId).padStart(2, "0") + ".json");
    if (!existsSync(path)) return { sampleId, status: "missing" } as const;
    const row = readJson<FiveBodyReceipt>(path);
    assert(row.fingerprint === fiveBodyFingerprint && row.sampleId === sampleId &&
      row.durationLimitYears === manifest.fiveBodyLimitYears, "Five-body receipt identity mismatch");
    assert.equal(row.durationJulianYears, row.escape?.elapsedJulianYears ?? manifest.fiveBodyLimitYears);
    return { status: "completed", ...row } as const;
  });
  const [coarse, fine] = groups;
  const coarseMedian = coarse?.lyapunovYears?.median;
  const fineMedian = fine?.lyapunovYears?.median;
  const medianRelativeChange = coarseMedian && fineMedian ? Math.abs(fineMedian/coarseMedian - 1) : null;
  const checks = {
    allStellarRunsCompleted: groups.every(group => group.complete),
    lyapunovMedianChangeBelow20Percent: medianRelativeChange !== null && medianRelativeChange < 0.2,
    allFiveBodyRunsCompleted: fiveBodies.every(row => row.status === "completed"),
    fiveBodyConservation: fiveBodies.every(row => row.status === "completed" && row.maxRelativeEnergyError < 1e-9),
    fiveBodyPlanetAndMoonBoundAtEnd: fiveBodies.every(row => row.status === "completed" && row.planetBoundAtEnd && row.moonBoundAtEnd),
  };
  const complete = checks.allStellarRunsCompleted && checks.allFiveBodyRunsCompleted;
  const report = {
    complete, passed: Object.values(checks).every(Boolean), checks, medianRelativeChange,
    noEscapeThroughStellarLimit: groups.every(group => group.escapeFractions?.at(-1)?.confirmedCount === 0),
    initialConditions: manifest,
    stellarReferenceCheck: readJson(join(directory, "stellar-smoke.json")),
    fiveBodyReferenceCheck: readJson(join(directory, "five-smoke.json")),
    groups, fiveBodies,
  };
  console.log(JSON.stringify({
    complete, passed: report.passed, checks, medianRelativeChange,
    groups: groups.map(({ receipts: _, ...group }) => group),
    fiveBodies,
  }));
  return report;
}

const [mode, directory, outerArgument] = process.argv.slice(2);
if (!directory) throw new Error("Use prepare|five-smoke|five|report RUN_DIRECTORY [outerSemimajorAxisAu]");
const outerSemimajorAxisAu = outerArgument === undefined ? HOURGLASS_ORBITS.outerStar.semimajorAxisAu : Number(outerArgument);
if (!(outerSemimajorAxisAu > 0) || !Number.isFinite(outerSemimajorAxisAu)) throw new RangeError("Invalid outer semimajor axis");
const runDirectory = resolve(directory);
const manifestPath = join(runDirectory, "manifest.json");

if (mode === "prepare") {
  mkdirSync(runDirectory, { recursive: true });
  const manifest = frozenInputs(outerSemimajorAxisAu);
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ runDirectory, stellarInitialConditions: manifest.samples.length, fiveBodySampleIds: manifest.fiveBodySampleIds }));
} else if (mode === "five-smoke") {
  checkFiveBody(runDirectory, readJson<ReturnType<typeof frozenInputs>>(manifestPath));
} else if (mode === "five") {
  const manifest = readJson<ReturnType<typeof frozenInputs>>(manifestPath);
  for (const sampleId of manifest.fiveBodySampleIds) {
    if (!runFiveBody(runDirectory, sampleId)) process.exitCode = 1;
  }
} else if (mode === "report") {
  const output = new URL("../docs/handoff/x1-hourglass-lyapunov.json", import.meta.url);
  const existing = readJson<{ ensemble?: ReturnType<typeof aggregate>; previousSingleTrackDiagnostic?: unknown }>(fileURLToPath(output));
  const ensemble = aggregate(runDirectory);
  if (ensemble.complete) {
    const destination = ensemble.initialConditions.outerSemimajorAxisAu === HOURGLASS_ORBITS.outerStar.semimajorAxisAu
      ? fileURLToPath(output)
      : join(runDirectory, "report.json");
    const publication = {
      complete: ensemble.complete,
      passed: ensemble.passed,
      ensemble,
      previousSingleTrackDiagnostic: existing.previousSingleTrackDiagnostic ?? existing,
    };
    const temporary = destination + ".tmp";
    writeFileSync(temporary, JSON.stringify(publication, null, 2) + "\n");
    renameSync(temporary, destination);
  }
  if (!ensemble.passed) process.exitCode = 1;
} else {
  throw new Error("Use prepare|five-smoke|five|report RUN_DIRECTORY");
}
