/** Run both X0 §4.5 standards against an independent physical-time Cartesian reference. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NewtonianBody, NewtonianSnapshot, Vector3 } from "../app/lib/fiction/sim/regularizedChain";

const require = createRequire(import.meta.url);
const {RegularizedChain} = require("../app/lib/fiction/sim/regularizedChain.ts") as typeof import("../app/lib/fiction/sim/regularizedChain");
const {BURRAU_INITIAL, BURRAU_END, BURRAU_INITIAL_ENERGY, FIGURE_EIGHT_INITIAL, FIGURE_EIGHT_PERIOD}
  = require("../app/lib/fiction/sim/benchmarkCases.ts") as typeof import("../app/lib/fiction/sim/benchmarkCases");

type Benchmark = "burrau" | "figure-eight";
type Pair = readonly [number, number];
type Pericenter = {readonly pair: Pair; readonly time: number; readonly distance: number};
interface ReferenceSample {
  readonly time: number;
  readonly positions: readonly Vector3[];
  readonly velocities: readonly Vector3[];
}
interface Reference {
  readonly case: Benchmark;
  readonly degree: number;
  readonly precisionBits: number;
  readonly tailTolerance: number;
  readonly steps: number;
  readonly maxRelativeEnergyError: number;
  readonly checkpoints: readonly ReferenceSample[];
  readonly pericenters?: readonly Pericenter[];
}

const pairs: readonly Pair[] = [[0, 1], [0, 2], [1, 2]];
const distance = (a: Vector3, b: Vector3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a: Vector3, b: Vector3) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const sub = (a: Vector3, b: Vector3): Vector3 => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];

function radial({bodies}: NewtonianSnapshot, [i, j]: Pair): number {
  const low = bodies[i]!, high = bodies[j]!;
  return dot(sub(high.position, low.position), sub(high.velocity, low.velocity));
}

function energyOutcome(bodies: readonly NewtonianBody[]) {
  const [escaper, a, b] = bodies as readonly [NewtonianBody, NewtonianBody, NewtonianBody];
  const binaryMass = a.mass + b.mass;
  const center = (key: "position" | "velocity") => a[key].map((value, i) =>
    (a.mass * value + b.mass * b[key][i]!) / binaryMass,
  ) as unknown as Vector3;
  const r = sub(escaper.position, center("position"));
  const v = sub(escaper.velocity, center("velocity"));
  const escaperDistance = Math.hypot(...r);
  const escaperSpecificEnergy = dot(v, v) / 2 - (binaryMass + escaper.mass) / escaperDistance;
  const binarySpecificEnergy = distance(a.velocity, b.velocity) ** 2 / 2 - binaryMass / distance(a.position, b.position);
  return {
    escaperMass: escaper.mass, binaryMasses: [a.mass, b.mass],
    escaperDistance, escaperRadialSpeed: dot(r, v) / escaperDistance,
    escaperSpecificEnergy, binarySpecificEnergy,
    outgoingEscaperAndBoundBinary: escaperDistance > 20 && dot(r, v) > 0 && escaperSpecificEnergy > 0 && binarySpecificEnergy < 0,
  };
}

function angularMomentum(bodies: readonly NewtonianBody[]): Vector3 {
  const out: [number, number, number] = [0, 0, 0];
  for (const {mass, position: [x,y,z], velocity: [vx,vy,vz]} of bodies) {
    out[0] += mass * (y*vz-z*vy);
    out[1] += mass * (z*vx-x*vz);
    out[2] += mass * (x*vy-y*vx);
  }
  return out;
}

function findPericenter(left: NewtonianSnapshot, right: NewtonianSnapshot, pair: Pair, relativeTolerance: number): Pericenter {
  // Restart from the left endpoint to evaluate each trial at the same physical clock.
  let lo = left.time, hi = right.time;
  let point = right;
  while (hi - lo > 5e-12) {
    const mid = lo + (hi - lo) / 2;
    const trial = new RegularizedChain(left.bodies, {gravitationalConstant: 1, relativeTolerance});
    point = {...trial.advanceTo(mid - left.time), time: mid};
    if (radial(point, pair) < 0) lo = mid;
    else hi = mid;
  }
  return {pair, time: point.time, distance: distance(point.bodies[pair[0]]!.position, point.bodies[pair[1]]!.position)};
}

function runEngine(reference: Reference, relativeTolerance: number) {
  const initial = reference.case === "burrau" ? BURRAU_INITIAL : FIGURE_EIGHT_INITIAL;
  const chain = new RegularizedChain(initial, {gravitationalConstant: 1, relativeTolerance});
  const initialEnergy = chain.energy();
  const initialAngularMomentum = angularMomentum(initial);
  let previous = chain.snapshot();
  let maxRelativeEnergyError = 0;
  let maxAngularMomentumDrift = 0;
  let maxPeriodReturnDistance = 0;
  const pericenters: (Pericenter | undefined)[] = [];
  const observe = (snapshot: NewtonianSnapshot, energy: number) => {
    maxRelativeEnergyError = Math.max(maxRelativeEnergyError, Math.abs((energy - initialEnergy) / initialEnergy));
    maxAngularMomentumDrift = Math.max(maxAngularMomentumDrift, distance(angularMomentum(snapshot.bodies), initialAngularMomentum));
    if (reference.case === "burrau") {
      for (const [index, pair] of pairs.entries()) {
        if (radial(previous, pair) < 0 && radial(snapshot, pair) >= 0) {
          const point = findPericenter(previous, snapshot, pair, relativeTolerance);
          if (point.distance < (pericenters[index]?.distance ?? Infinity)) pericenters[index] = point;
        }
      }
    }
    previous = snapshot;
  };

  const checkpoints = reference.checkpoints.map((target, i) => {
    const time = reference.case === "burrau" ? target.time : i * FIGURE_EIGHT_PERIOD;
    const {bodies} = chain.advanceTo(time, observe);
    if (reference.case === "figure-eight") {
      maxPeriodReturnDistance = Math.max(maxPeriodReturnDistance, ...bodies.map((body, index) => distance(body.position, initial[index]!.position)));
    }
    return {
      time, maxPositionDifference: Math.max(...bodies.map((body, index) => distance(body.position, target.positions[index]!))),
      maxVelocityDifference: Math.max(...bodies.map((body, index) => distance(body.velocity, target.velocities[index]!))),
    };
  });
  const metrics = {
    relativeTolerance, initialEnergy, initialAngularMomentum, maxRelativeEnergyError, maxAngularMomentumDrift,
    ...chain.statistics, checkpoints,
  };
  const isBurrau = reference.case === "burrau";
  return {
    ...metrics,
    pericenters: isBurrau ? pericenters : undefined,
    outcome: isBurrau ? energyOutcome(chain.snapshot().bodies) : undefined,
    maxPeriodReturnDistance: isBurrau ? undefined : maxPeriodReturnDistance,
  };
}

function referenceConvergence(coarse: Reference, fine: Reference) {
  if (coarse.checkpoints.length !== fine.checkpoints.length) throw new Error("Mismatched reference checkpoint count");
  let maximumPositionDifference = 0, maximumVelocityDifference = 0;
  for (const [index, sample] of fine.checkpoints.entries()) {
    const other = coarse.checkpoints[index]!;
    if (sample.time !== other.time) throw new Error("Mismatched reference epochs");
    for (let body = 0; body < 3; body++) {
      maximumPositionDifference = Math.max(maximumPositionDifference, distance(sample.positions[body]!, other.positions[body]!));
      maximumVelocityDifference = Math.max(maximumVelocityDifference, distance(sample.velocities[body]!, other.velocities[body]!));
    }
  }
  const metadata = ({degree, precisionBits, tailTolerance, steps, maxRelativeEnergyError}: Reference) =>
    ({degree, precisionBits, tailTolerance, steps, maxRelativeEnergyError});
  return {coarse: metadata(coarse), fine: metadata(fine), maximumPositionDifference, maximumVelocityDifference};
}

const compiler = process.env.ORBIT_X1_GXX || "g++";
const temporary = mkdtempSync(join(tmpdir(), "orbit-atlas-x1-"));
const executable = join(temporary, process.platform === "win32" ? "reference.exe" : "reference");
const referenceOptions = {encoding: "utf8" as const, windowsHide: true, maxBuffer: 4 * 1024 * 1024};
const tolerances = [2e-14, 1e-14] as const;
const thresholds = {
  burrauEnergy: 1e-10, figureEightEnergy: 1e-12, closestEncounterTime: 1e-6, periodReturnPosition: 1e-5,
  referenceConvergence: 1e-10,
};

try {
  execFileSync(compiler, ["-O3", "-std=c++20", "scripts/validate-x1-reference.cpp", "-o", executable], referenceOptions);
  const gcc = execFileSync(compiler, ["-dumpfullversion"], referenceOptions).trim();
  function benchmark(name: Benchmark) {
    const coarse = JSON.parse(execFileSync(executable, [name, "1e-25"], referenceOptions)) as Reference;
    const fine = JSON.parse(execFileSync(executable, [name, "1e-29"], referenceOptions)) as Reference;
    const reference = referenceConvergence(coarse, fine);
    if (reference.maximumPositionDifference > thresholds.referenceConvergence ||
        reference.maximumVelocityDifference > thresholds.referenceConvergence) throw new Error(`${name} independent reference did not converge`);
    return {fine, reference, simulations: tolerances.map(tolerance => runEngine(fine, tolerance))};
  }
  const burrau = benchmark("burrau");
  const figureEight = benchmark("figure-eight");
  const referencePericenters = burrau.fine.pericenters;
  if (!referencePericenters || referencePericenters.length !== pairs.length) {
    throw new Error("The Cartesian reference did not report three Burrau pericenters");
  }
  const closestIndex = referencePericenters.reduce((best, point, i) =>
    point.distance < referencePericenters[best]!.distance ? i : best, 0);
  const closestReference = referencePericenters[closestIndex]!;
  const [burrauFirst, burrauSecond] = burrau.simulations.map(run => run.pericenters?.[closestIndex]);
  if (!burrauFirst || !burrauSecond) throw new Error("The regularized chain missed the Burrau encounter");
  const timeChangeWhenHalved = Math.abs(burrauFirst.time - burrauSecond.time);
  const maxClosestTimeDifference = Math.max(...[burrauFirst, burrauSecond].map(point => Math.abs(point.time - closestReference.time)));
  const end = burrau.fine.checkpoints.at(-1)!;
  const referenceOutcome = energyOutcome(BURRAU_INITIAL.map((body, i) => ({
    ...body, position: end.positions[i]!, velocity: end.velocities[i]!,
  })));

  const checks = {
    burrauEnergy: burrau.simulations.every(e => Math.abs(e.initialEnergy - BURRAU_INITIAL_ENERGY) < 1e-13 &&
      e.checkpoints.at(-1)!.time === BURRAU_END && e.maxRelativeEnergyError < thresholds.burrauEnergy),
    burrauClosestEncounter: closestReference.pair[0] === 1 && closestReference.pair[1] === 2 &&
      timeChangeWhenHalved < thresholds.closestEncounterTime && maxClosestTimeDifference < thresholds.closestEncounterTime,
    burrauOutgoingMass3: referenceOutcome.outgoingEscaperAndBoundBinary &&
      burrau.simulations.every(e => e.outcome?.outgoingEscaperAndBoundBinary),
    figureEightEnergy: figureEight.simulations.every(e => e.maxRelativeEnergyError < thresholds.figureEightEnergy),
    figureEightPeriodicReturn: figureEight.simulations.every(e => e.checkpoints.length === 101 &&
      e.maxPeriodReturnDistance! < thresholds.periodReturnPosition),
  };
  const report = {
    passed: Object.values(checks).every(Boolean), checks, thresholds,
    units: "normalized Newtonian G = 1, benchmark length, mass, and physical time",
    implementation: "chain-coordinate logarithmic-Hamiltonian drift-kick-drift with even-power extrapolation",
    reference: {algorithm: "adaptive physical-time Cartesian Taylor of degree 28", gcc},
    burrau: {reference: burrau.reference, referencePericenters, timeChangeWhenHalved,
      maxClosestTimeDifference, referenceOutcome, runs: burrau.simulations},
    figureEight: {period: FIGURE_EIGHT_PERIOD, periods: 100, reference: figureEight.reference, runs: figureEight.simulations},
  };
  writeFileSync(new URL("../docs/handoff/x1-three-body-validation.json", import.meta.url), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({passed: report.passed, checks, timeChangeWhenHalved, maxClosestTimeDifference,
    burrau: burrau.simulations.map(x => ({tolerance:x.relativeTolerance, energy:x.maxRelativeEnergyError, pericenter:x.pericenters?.[closestIndex], maxPosition:Math.max(...x.checkpoints.map(p=>p.maxPositionDifference)), outcome:x.outcome})),
    figureEight: figureEight.simulations.map(x => ({tolerance:x.relativeTolerance, energy:x.maxRelativeEnergyError, closure:x.maxPeriodReturnDistance, maxPosition:Math.max(...x.checkpoints.map(p=>p.maxPositionDifference))}))}));
  if (!report.passed) process.exitCode = 1;
} finally {
  rmSync(executable, {force: true});
  rmdirSync(temporary);
}
