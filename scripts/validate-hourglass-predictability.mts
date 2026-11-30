import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { NewtonianBody } from "../app/lib/fiction/sim/regularizedChain";

const require = createRequire(import.meta.url);
const { HOURGLASS_BODIES, HOURGLASS_G, HOURGLASS_ID, HOURGLASS_ORBITS, hourglassInitialBodies } =
  require("../app/lib/fiction/sim/hourglassSystem.ts") as typeof import("../app/lib/fiction/sim/hourglassSystem");

import type {
  HourglassPredictabilityCompatibility,
  HourglassPredictabilityDirection,
  HourglassPredictabilityFixture,
  HourglassPredictabilityRun,
} from "../app/lib/fiction/sim/hourglassPredictability";

const seed = 55001;
const directionCount = 64;
const initialErrorAu = [1e-2, 1e-3, 1e-5, 1e-8];
const thresholdAu = [0.1, 1] as const;
const horizonYears = 200_000;
const sampleStepYears = 1_000;
const tolerances = [
  { name: "coarse", relative: 2e-13, nominalAbsolute: 2e-15, shadowAbsolute: 2e-24 },
  { name: "fine", relative: 1e-13, nominalAbsolute: 1e-15, shadowAbsolute: 1e-24 },
] as const;
const doubling = process.argv.includes("--double-directions");
const requestedDirectionCount = doubling ? directionCount * 2 : directionCount;
const requestedTolerances = doubling ? [tolerances[1]] : tolerances;

function hourglassPredictabilityThresholdKey(threshold: 0.1 | 1): "0.1" | "1.0" {
  return threshold === 1 ? "1.0" : "0.1";
}

function xorshift32(state: number): number {
  let value = state >>> 0;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  return value >>> 0;
}

function unitRandom(state: number): { state: number; value: number } {
  const next = xorshift32(state);
  return { state: next, value: (next + 0.5) / 4_294_967_296 };
}

function gaussian(state: number): { state: number; value: number } {
  const first = unitRandom(state);
  const second = unitRandom(first.state);
  return {
    state: second.state,
    value: Math.sqrt(-2 * Math.log(first.value)) * Math.cos(2 * Math.PI * second.value),
  };
}

function centered(values: number[][], masses: readonly number[]): number[][] {
  const total = masses.reduce((sum, mass) => sum + mass, 0);
  const center = [0, 0, 0];
  for (let body = 0; body < values.length; body++) {
    for (let axis = 0; axis < 3; axis++) center[axis] += masses[body]! * values[body]![axis]! / total;
  }
  return values.map(value => value.map((component, axis) => component - center[axis]!));
}

function norm(position: number[][], velocity: number[][], masses: readonly number[], velocityWeight: number): number {
  const centeredPosition = centered(position, masses);
  const centeredVelocity = centered(velocity, masses);
  const positionSquared = centeredPosition.flat().reduce((sum, value) => sum + value ** 2, 0);
  const velocitySquared = centeredVelocity.flat().reduce((sum, value) => sum + value ** 2, 0);
  return Math.sqrt(positionSquared + velocityWeight ** 2 * velocitySquared);
}

function createDirections(bodies: readonly NewtonianBody[], velocityWeight: number, count: number): HourglassPredictabilityDirection[] {
  const masses = bodies.map(body => body.mass);
  let state = seed;
  const directions: HourglassPredictabilityDirection[] = [];
  for (let id = 0; id < count; id++) {
    const position: number[][] = [];
    const velocity: number[][] = [];
    for (let body = 0; body < 3; body++) {
      const positionRow: number[] = [];
      const velocityRow: number[] = [];
      for (let axis = 0; axis < 3; axis++) {
        const positionGaussian = gaussian(state);
        state = positionGaussian.state;
        const velocityGaussian = gaussian(state);
        state = velocityGaussian.state;
        positionRow.push(positionGaussian.value);
        velocityRow.push(velocityGaussian.value);
      }
      position.push(positionRow);
      velocity.push(velocityRow);
    }
    const centeredPosition = centered(position, masses);
    const centeredVelocity = centered(velocity, masses);
    const scale = norm(centeredPosition, centeredVelocity, masses, velocityWeight);
    directions.push({
      id,
      position: centeredPosition.map(row => row.map(value => value / scale)) as HourglassPredictabilityDirection["position"],
      velocity: centeredVelocity.map(row => row.map(value => value / scale)) as HourglassPredictabilityDirection["velocity"],
    });
  }
  return directions;
}

function initialState(bodies: readonly NewtonianBody[]) {
  return bodies.map(body => ({
    mass: body.mass,
    position: [...body.position],
    velocity: [...body.velocity],
  }));
}

function readX1eReference() {
  const path = fileURLToPath(new URL("../docs/handoff/x1-hourglass-lyapunov.json", import.meta.url));
  const report = JSON.parse(readFileSync(path, "utf8")) as {
    x1e: {
      finiteTime: {
        cases: readonly {
          sample: string;
          tolerance: string;
          shadowCheckpoints: readonly { timeJulianYears: number; distanceAu: number }[];
        }[];
      };
    };
  };
  const row = report.x1e.finiteTime.cases.find(caseRow => caseRow.sample === "nominal" && caseRow.tolerance === "fine");
  if (!row) throw new Error("X1-e nominal fine shadow checkpoints are missing");
  return row.shadowCheckpoints;
}

const bodies = hourglassInitialBodies("stars", undefined, HOURGLASS_ORBITS.outerStar.semimajorAxisAu);
const innerMass = HOURGLASS_BODIES[0]!.massSolar + HOURGLASS_BODIES[1]!.massSolar;
const velocityWeight = Math.sqrt(HOURGLASS_ORBITS.innerStars.semimajorAxisAu ** 3 / (HOURGLASS_G * innerMass));
const directions = createDirections(bodies, velocityWeight, requestedDirectionCount);
const x1eCheckpoints = readX1eReference();
const request = {
  initial: initialState(bodies),
  gravity: HOURGLASS_G,
  velocityWeightJulianYears: velocityWeight,
  thresholdsAu: thresholdAu,
  sampleStepYears,
  horizonYears,
  initialErrorAu,
  directions,
  tolerances: requestedTolerances,
  compatibility: {
    initialErrorAu: 1e-8,
    relativeTolerance: 1e-13,
    absoluteTolerance: [...Array(18).fill(1e-15), ...Array(18).fill(1e-24)],
    checkpointsYears: x1eCheckpoints.map(checkpoint => checkpoint.timeJulianYears),
  },
};
const script = fileURLToPath(new URL("./validate-hourglass-predictability.py", import.meta.url));
const raw = execFileSync(process.env.SOLAR_SIM_REFERENCE_PYTHON ?? "python", [script], {
  input: JSON.stringify(request),
  encoding: "utf8",
  maxBuffer: 32 * 1024 * 1024,
  windowsHide: true,
});
const result = JSON.parse(raw) as {
  runs: HourglassPredictabilityRun[];
  compatibilityDistancesAu: number[];
};
const referenceDistances = x1eCheckpoints.map(checkpoint => checkpoint.distanceAu);
const relativeDifferences = result.compatibilityDistancesAu.map((value, index) =>
  Math.abs(value / referenceDistances[index]! - 1),
);
const compatibility: HourglassPredictabilityCompatibility = {
  label: "x1-e-position-only",
  tolerance: "fine",
  initialErrorAu: 1e-8,
  checkpointsYears: x1eCheckpoints.map(checkpoint => checkpoint.timeJulianYears),
  distancesAu: result.compatibilityDistancesAu,
  referenceDistancesAu: referenceDistances,
  maxRelativeDifference: Math.max(...relativeDifferences),
};
if (compatibility.maxRelativeDifference > 1e-4) {
  throw new Error(`X1-e compatibility drift is ${compatibility.maxRelativeDifference}`);
}

if (doubling) {
  const basePath = fileURLToPath(new URL("../app/lib/fiction/fixtures/hourglass-predictability.json", import.meta.url));
  const baseFixture = JSON.parse(readFileSync(basePath, "utf8")) as HourglassPredictabilityFixture;
  const fineRuns = result.runs.filter(run => run.tolerance === "fine");
  const changes = fineRuns.map(run => {
    const base = baseFixture.runs.find(candidate => candidate.tolerance === "fine" && candidate.initialErrorAu === run.initialErrorAu)!;
    const relativeMedianChangeByThreshold = Object.fromEntries(thresholdAu.map(threshold => {
      const key = hourglassPredictabilityThresholdKey(threshold);
      const baseMedian = base.summary.medianYearsByThreshold[key];
      const doubledMedian = run.summary.medianYearsByThreshold[key];
      return [key, baseMedian !== null && doubledMedian !== null ? Math.abs(doubledMedian / baseMedian - 1) : null];
    }));
    return { initialErrorAu: run.initialErrorAu, relativeMedianChangeByThreshold, doubledSummary: run.summary };
  });
  const report = {
    scenarioId: HOURGLASS_ID,
    seed,
    baseDirectionCount: directionCount,
    doubledDirectionCount: requestedDirectionCount,
    tolerance: "fine",
    changes,
    passed: changes.every(change => Object.values(change.relativeMedianChangeByThreshold).every(value => value !== null && value < 0.1)),
  };
  const output = fileURLToPath(new URL("../docs/handoff/x4-predictability-direction-doubling.json", import.meta.url));
  writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exitCode = 1;
} else {
  const fixture: HourglassPredictabilityFixture = {
    counterfactual: true,
    scenarioId: HOURGLASS_ID,
    epoch: "hourglass-era-zero",
    outerSemimajorAxisAu: 64,
    seed,
    directionGenerator: "xorshift32 + Box-Muller Gaussian, mass-centered and unit-normalized phase-space direction",
    directionCount,
    initialErrorAu,
    thresholdAu,
    horizonYears,
    sampleStepYears,
    velocityWeightJulianYears: velocityWeight,
    directions,
    runs: result.runs,
    compatibility,
  };
  const output = fileURLToPath(new URL("../app/lib/fiction/fixtures/hourglass-predictability.json", import.meta.url));
  writeFileSync(output, JSON.stringify(fixture, null, 2) + "\n");
  console.log(JSON.stringify({
    output,
    directionCount,
    runs: result.runs.length,
    compatibilityMaxRelativeDifference: compatibility.maxRelativeDifference,
    summaries: result.runs.map(run => ({ tolerance: run.tolerance, initialErrorAu: run.initialErrorAu, summary: run.summary })),
  }, null, 2));
}
