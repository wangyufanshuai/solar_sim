import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { NewtonianBody, NewtonianSnapshot } from "../app/lib/fiction/sim/regularizedChain";

const require = createRequire(import.meta.url);
const { HOURGLASS_G, hourglassInitialBodies } = require("../app/lib/fiction/sim/hourglassSystem.ts") as typeof import("../app/lib/fiction/sim/hourglassSystem");
const { RegularizedChain } = require("../app/lib/fiction/sim/regularizedChain.ts") as typeof import("../app/lib/fiction/sim/regularizedChain");

const startHanhaiYears = -5_000;
const julianYearsPerHanhaiYear = 0.734;
const startYears = startHanhaiYears * julianYearsPerHanhaiYear;
const endYears = 0;
const nodeStepYears = 2;
const threshold = 0.04;
const initial = hourglassInitialBodies();
const reversedInitial = initial.map(body => ({
  mass: body.mass,
  position: body.position,
  velocity: body.velocity.map(value => -value) as [number, number, number],
}));

function eccentricity(a: NewtonianBody, b: NewtonianBody): number {
  const rx = b.position[0] - a.position[0], ry = b.position[1] - a.position[1], rz = b.position[2] - a.position[2];
  const vx = b.velocity[0] - a.velocity[0], vy = b.velocity[1] - a.velocity[1], vz = b.velocity[2] - a.velocity[2];
  const distance = Math.hypot(rx, ry, rz);
  const mu = HOURGLASS_G * (a.mass + b.mass);
  const radial = rx * vx + ry * vy + rz * vz;
  const scale = vx * vx + vy * vy + vz * vz - mu / distance;
  return Math.hypot(scale * rx - radial * vx, scale * ry - radial * vy, scale * rz - radial * vz) / mu;
}

function sampleChain(): { years: number[]; eccentricities: number[]; energyError: number } {
  const chain = new RegularizedChain(reversedInitial, { gravitationalConstant: HOURGLASS_G, relativeTolerance: 2e-13, minimumOrder: 10 });
  const initialEnergy = chain.energy();
  const years: number[] = [];
  const eccentricities: number[] = [];
  for (let index = 0; index <= Math.abs(startYears) / nodeStepYears; index += 1) {
    const snapshot = chain.advanceTo(index * nodeStepYears);
    const reversed: NewtonianSnapshot = {
      time: -snapshot.time,
      bodies: snapshot.bodies.map(body => ({ ...body, velocity: body.velocity.map(value => -value) as [number, number, number] })),
    };
    years.push(startYears + index * nodeStepYears);
    eccentricities.push(eccentricity(reversed.bodies[0]!, reversed.bodies[3]!));
  }
  return { years, eccentricities, energyError: Math.abs(chain.energy() / initialEnergy - 1) };
}

function toHanhaiYear(julianYear: number): number {
  return Number((julianYear / julianYearsPerHanhaiYear).toFixed(3));
}

function contiguousIntervals(years: readonly number[], values: readonly number[]) {
  const intervals: { startYear: number; endYear: number; maxEccentricity: number }[] = [];
  let active: { startYear: number; endYear: number; maxEccentricity: number } | null = null;
  for (let index = 0; index < years.length; index += 1) {
    const value = values[index]!;
    if (value > threshold) {
      if (!active) active = { startYear: years[index]!, endYear: years[index]!, maxEccentricity: value };
      else active.endYear = years[index]!;
      active.maxEccentricity = Math.max(active.maxEccentricity, value);
    } else if (active) {
      intervals.push(active);
      active = null;
    }
  }
  if (active) intervals.push(active);
  return intervals;
}

const local = sampleChain();
const referenceScript = fileURLToPath(new URL("./validate-hourglass-reference.py", import.meta.url));
const referenceRequest = {
  bodies: reversedInitial,
  gravity: HOURGLASS_G,
  epochs: local.years.filter((_, index) => index % 50 === 0).map(year => Math.abs(year)),
};
const reference = JSON.parse(execFileSync(process.env.SOLAR_SIM_REFERENCE_PYTHON ?? "python", [referenceScript], {
  input: JSON.stringify(referenceRequest), encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024,
})) as { states: number[][][][] };
const referenceEccentricities = reference.states.map((state, index) => {
  const bodies = state[0].map((position, bodyIndex) => ({
    mass: reversedInitial[bodyIndex]!.mass,
    position: position as [number, number, number],
    velocity: state[1][bodyIndex] as [number, number, number],
  }));
  return eccentricity(bodies[0]!, bodies[3]!);
});
const referenceIndices = local.years.map((_, index) => index).filter(index => index % 50 === 0);
const maxReferenceDifference = Math.max(...referenceEccentricities.map((value, index) => Math.abs(local.eccentricities[referenceIndices[index]!]! - value)));
const rawIntervals = contiguousIntervals(local.years, local.eccentricities);
const intervals = rawIntervals.map(interval => ({
  ...interval,
  startJulianYear: interval.startYear,
  endJulianYear: interval.endYear,
  startHanhaiYear: toHanhaiYear(interval.startYear),
  endHanhaiYear: toHanhaiYear(interval.endYear),
}));
const x0LargeBiasHanhaiYears = [-1_600, -1_100] as const;
const x0LargeBiasJulianYears = x0LargeBiasHanhaiYears.map(year => year * julianYearsPerHanhaiYear) as [number, number];
const intervalDistance = (start: number, end: number, windowStart: number, windowEnd: number) =>
  end < windowStart ? windowStart - end : start > windowEnd ? start - windowEnd : 0;
const nearestInterval = intervals.reduce((nearest, interval) => {
  const distance = intervalDistance(interval.startJulianYear, interval.endJulianYear,
    x0LargeBiasJulianYears[0], x0LargeBiasJulianYears[1]);
  return !nearest || distance < nearest.distance ? { distance, interval } : nearest;
}, null as { distance: number; interval: typeof intervals[number] } | null);
const x0Overlap = intervals.some(interval =>
  interval.startJulianYear <= x0LargeBiasJulianYears[1] && interval.endJulianYear >= x0LargeBiasJulianYears[0]);
const output = fileURLToPath(new URL("../docs/handoff/x2-history-eccentricity.json", import.meta.url));
const report = {
  scenarioId: "fiction:system/hourglass",
  outerSemimajorAxisAu: 64,
  sourceWindowHanhaiYears: [startHanhaiYears, 0],
  julianYearsPerHanhaiYear,
  sourceWindowJulianYears: [startYears, endYears],
  nodeStepJulianYears: nodeStepYears,
  thresholdEccentricity: threshold,
  chronology: "historical Julian years are the negative of a forward integration from the time-reversed 0-year state; temperatures are equilibrium reconstructions at the two-year orbital nodes",
  intervals,
  x0LargeBiasWindow: {
    hanhaiYears: x0LargeBiasHanhaiYears,
    julianYears: x0LargeBiasJulianYears,
    overlaps: x0Overlap,
    nearestInterval: nearestInterval ? { ...nearestInterval.interval, distanceJulianYears: nearestInterval.distance } : null,
  },
  maximumEccentricity: Math.max(...local.eccentricities),
  minimumEccentricity: Math.min(...local.eccentricities),
  localEnergyError: local.energyError,
  independentReference: "SciPy solve_ivp Cartesian DOP853, rtol 5e-14; same reversed initial state",
  independentReferenceMaxEccentricityDifference: maxReferenceDifference,
  independentReferenceSampleCount: referenceEccentricities.length,
  independentReferenceSpacingYears: 100,
  historicalNodes: local.years.length,
};
writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
