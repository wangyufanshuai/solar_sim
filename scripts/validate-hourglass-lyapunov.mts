/** Finite-time stellar-subsystem sensitivity from two-trajectory renormalization. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { NewtonianBody, Vector3 } from "../app/lib/fiction/sim/regularizedChain";

const require = createRequire(import.meta.url);
const { RegularizedChain } = require("../app/lib/fiction/sim/regularizedChain.ts") as typeof import("../app/lib/fiction/sim/regularizedChain");
const { HOURGLASS_G, HOURGLASS_ORBITS, hourglassInitialBodies } = require("../app/lib/fiction/sim/hourglassSystem.ts") as typeof import("../app/lib/fiction/sim/hourglassSystem");

const historicalOuterSemimajorAxisAu = 55;
const initial = hourglassInitialBodies("stars", undefined, historicalOuterSemimajorAxisAu);
const spanYears = 200_000;
const renormalizeYears = 100;
const initialDistanceAu = 1e-8;
const tolerances = [2e-13, 1e-13];
const mass = initial.reduce((sum, body) => sum + body.mass, 0);
const innerMass = initial[0]!.mass + initial[1]!.mass;
const timeScaleYears = Math.sqrt(HOURGLASS_ORBITS.innerStars.semimajorAxisAu ** 3 / (HOURGLASS_G * innerMass));
const observedAges = new Set([20_000, 50_000, 100_000, 200_000]);
const vector = (f: (axis: number) => number): Vector3 => [f(0), f(1), f(2)];

function separation(base: readonly NewtonianBody[], other: readonly NewtonianBody[]) {
  return base.map((body, index) => ({
    mass: body.mass,
    position: vector(axis => other[index]!.position[axis]! - body.position[axis]!),
    velocity: vector(axis => other[index]!.velocity[axis]! - body.velocity[axis]!),
  }));
}

function centeredOffset(offset: readonly NewtonianBody[]) {
  // Remove common motion. Scale velocity so the Euclidean norm has units of AU.
  const mean = (key: "position" | "velocity") => vector(axis =>
    offset.reduce((sum, body) => sum + body.mass * body[key][axis]!, 0) / mass,
  );
  const position = mean("position");
  const velocity = mean("velocity");
  const centered = offset.map(row => ({
    mass: row.mass,
    position: vector(axis => row.position[axis]! - position[axis]!),
    velocity: vector(axis => row.velocity[axis]! - velocity[axis]!),
  }));
  const components = centered.flatMap(row => [...row.position, ...row.velocity.map(value => value * timeScaleYears)]);
  return { length: Math.hypot(...components), centered };
}

function rescale(base: readonly NewtonianBody[], offset: readonly NewtonianBody[]) {
  const { centered, length } = centeredOffset(offset);
  if (!(length > 0) || !Number.isFinite(length)) throw new Error("Lost Lyapunov shadow separation");
  const scale = initialDistanceAu / length;
  return base.map((body, index) => ({
    mass: body.mass,
    position: vector(axis => body.position[axis]! + centered[index]!.position[axis]! * scale),
    velocity: vector(axis => body.velocity[axis]! + centered[index]!.velocity[axis]! * scale),
  }));
}

function outerOrbit(bodies: readonly NewtonianBody[]) {
  const [a, b, outer] = bodies as readonly [NewtonianBody, NewtonianBody, NewtonianBody];
  const relative = (key: "position" | "velocity") => vector(axis =>
    outer[key][axis]! - (a.mass * a[key][axis]! + b.mass * b[key][axis]!) / innerMass,
  );
  const position = relative("position");
  const velocity = relative("velocity");
  const distanceAu = Math.hypot(...position);
  return {
    distanceAu,
    radialVelocityAuPerYear: position.reduce((sum, value, axis) => sum + value * velocity[axis]!, 0) / distanceAu,
    specificEnergyAu2PerYear2: velocity.reduce((sum, value) => sum + value ** 2, 0) / 2 - HOURGLASS_G * mass / distanceAu,
  };
}

function run(relativeTolerance: number) {
  const options = { gravitationalConstant: HOURGLASS_G, relativeTolerance, minimumOrder: 12 } as const;
  const nominal = new RegularizedChain(initial, options);
  const initialOffset: NewtonianBody[] = initial.map((body, index) => ({
    mass: body.mass, position: [index === 1 ? 1 : 0, 0, 0], velocity: [0, 0, 0],
  }));
  let shadowInitial = rescale(initial, initialOffset);
  let logSum = 0;
  let maxRenormalizationNormAu = 0;
  let maxZeroPerturbationNormAu = 0;
  let restartNoiseExceedsInitialOffsetCount = 0;
  const windows = [];

  for (let time = renormalizeYears; time <= spanYears; time += renormalizeYears) {
    const first = nominal.snapshot().bodies;
    const initialNorm = centeredOffset(separation(first, shadowInitial)).length;
    const main = nominal.advanceTo(time).bodies;
    const shifted = new RegularizedChain(shadowInitial, options).advanceTo(renormalizeYears).bodies;
    // Restart from the unperturbed state with the same policy as the shadow.
    // The exact separation should be zero at the end of this interval.
    const restarted = new RegularizedChain(first, options).advanceTo(renormalizeYears).bodies;
    const restartNoise = centeredOffset(separation(main, restarted)).length;
    maxZeroPerturbationNormAu = Math.max(maxZeroPerturbationNormAu, restartNoise);
    if (restartNoise >= initialDistanceAu) restartNoiseExceedsInitialOffsetCount++;
    const offset = separation(main, shifted);
    const distance = centeredOffset(offset).length;
    logSum += Math.log(distance / initialNorm);
    maxRenormalizationNormAu = Math.max(maxRenormalizationNormAu, distance);
    shadowInitial = rescale(main, offset);
    if (observedAges.has(time)) {
      windows.push({
        durationJulianYears: time,
        inverseYears: logSum / time,
        lyapunovYears: logSum > 0 ? time / logSum : null,
        outerOrbit: outerOrbit(main),
      });
    }
  }
  return {
    relativeTolerance, windows, maxRenormalizationNormAu, maxZeroPerturbationNormAu,
    restartNoiseExceedsInitialOffsetCount, statistics: nominal.statistics,
  };
}

type ReferenceOutput = {
  scipyVersion: string;
  method: string;
  runs: readonly {
    relativeTolerance: number;
    windows: readonly { durationJulianYears: number; inverseYears: number; lyapunovYears: number | null }[];
  }[];
};

function toleranceChange(coarse: number | null, fine: number | null) {
  return coarse !== null && fine !== null ? Math.abs(fine / coarse - 1) : null;
}

const runs = tolerances.map(run);
const referenceScript = fileURLToPath(new URL("./validate-hourglass-lyapunov-reference.py", import.meta.url));
const independent = JSON.parse(execFileSync(process.env.SOLAR_SIM_REFERENCE_PYTHON ?? "python", [referenceScript], {
  encoding: "utf8",
  windowsHide: true,
  maxBuffer: 2 * 1024 * 1024,
  input: JSON.stringify({
    initial, gravity: HOURGLASS_G, initialDistanceAu, renormalizeYears, spanYears,
    observedAges: [...observedAges], velocityWeightJulianYears: timeScaleYears, tolerances,
  }),
})) as ReferenceOutput;
const terminal = [...runs, ...independent.runs].map(result => result.windows.at(-1)!.lyapunovYears);
const chainToleranceChange = toleranceChange(terminal[0]!, terminal[1]!);
const matchedStepToleranceChange = toleranceChange(terminal[2]!, terminal[3]!);
const checks = {
  positiveFiniteTimeExponent: [...runs, ...independent.runs].every(result =>
    result.windows.every(window => Number.isFinite(window.inverseYears) && window.inverseYears > 0)),
  finalToleranceChangeBelow20Percent: [chainToleranceChange, matchedStepToleranceChange].every(change => change !== null && change < 0.2),
  matchesX0SuggestedRangeAt200k: terminal.every(value => value !== null && value >= 300 && value <= 700),
  chainRestartNoiseBelowInitialPerturbation: runs.every(result => result.restartNoiseExceedsInitialOffsetCount === 0),
};
const report = {
  passed: Object.values(checks).every(Boolean),
  checks,
  scope: "three stellar masses in the historical 55 AU hierarchy",
  method: "finite-time two-trajectory Benettin renormalization",
  initialDistanceAu, renormalizeYears, velocityWeightJulianYears: timeScaleYears,
  chainToleranceChange, matchedStepToleranceChange, runs, independent,
};
const output = new URL("../docs/handoff/x1-hourglass-lyapunov.json", import.meta.url);
const existing = existsSync(output) ? JSON.parse(readFileSync(output, "utf8")) as { ensemble?: unknown } : null;
const publication = existing?.ensemble ? { ...existing, previousSingleTrackDiagnostic: report } : report;
writeFileSync(output, JSON.stringify(publication, null, 2) + "\n");
console.log(JSON.stringify({ passed: report.passed, checks, terminal, chainToleranceChange, matchedStepToleranceChange }));
if (!report.passed) process.exitCode = 1;
