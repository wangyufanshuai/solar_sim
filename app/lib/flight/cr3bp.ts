import type { Vec3 } from "../astro/contract";
import { dop853Step, type Derivative } from "./dop853";

export type Cr3bpState = readonly [number, number, number, number, number, number];
export type Cr3bpIcrfAxes = readonly [x: Vec3, y: Vec3, z: Vec3];

const distanceKm = 384_400;
const earthMuKm3PerSec2 = 398_600.436233;
const moonMuKm3PerSec2 = 4_902.800076;
const totalMuKm3PerSec2 = earthMuKm3PerSec2 + moonMuKm3PerSec2;
const timeUnitS = Math.sqrt(distanceKm ** 3 / totalMuKm3PerSec2);

/** AAS 17-267, table 2. Using the paper's units allows a like-for-like NRHO comparison. */
export const EARTH_MOON_CR3BP_PARAMETERS = Object.freeze({
  massParameter: moonMuKm3PerSec2 / totalMuKm3PerSec2,
  distanceKm,
  earthMuKm3PerSec2,
  moonMuKm3PerSec2,
  timeUnitS,
  velocityUnitKmPerSec: distanceKm / timeUnitS,
});
const mu = EARTH_MOON_CR3BP_PARAMETERS.massParameter;

export const EARTH_MOON_PRIMARY_POSITIONS = {
  earth: [-mu, 0, 0],
  moon: [1 - mu, 0, 0],
} as const;

export interface LagrangePoint {
  readonly id: "L1" | "L2" | "L3" | "L4" | "L5";
  readonly positionNormalized: Vec3;
  readonly positionKm: Vec3;
  readonly jacobiConstant: number;
  readonly equilibriumResidual: number;
}

export interface Cr3bpSample {
  readonly timeNormalized: number;
  readonly timeS: number;
  readonly positionRotatingNormalized: Vec3;
  readonly velocityRotatingNormalized: Vec3;
  readonly positionIcrfKm: Vec3;
  readonly velocityIcrfKmPerSec: Vec3;
  readonly jacobiConstant: number;
}

export interface NrhoCorrection {
  readonly initialState: Cr3bpState;
  readonly periodNormalized: number;
  /** Final y, vx, vz at the opposite symmetry crossing, in canonical units. */
  readonly halfPeriodResidual: Vec3;
  readonly iterations: number;
}

export interface EarthMoonCr3bpReplay {
  readonly schema: "earth-moon-cr3bp-v1";
  readonly frame: {
    readonly rotating: "earth-moon-synodic";
    readonly inertial: "ICRF";
    readonly origin: "Earth-Moon barycenter (circular model)";
    readonly epochTdbSeconds: number;
    readonly epochIcrfAxes: Cr3bpIcrfAxes;
    readonly orientationSource: "DE440s";
  };
  readonly units: {
    readonly timeS: "s";
    readonly positionRotatingNormalized: "DU";
    readonly velocityRotatingNormalized: "DU/TU";
    readonly positionIcrfKm: "km";
    readonly velocityIcrfKmPerSec: "km/s";
  };
  readonly parameters: typeof EARTH_MOON_CR3BP_PARAMETERS;
  readonly primaryPositionsNormalized: typeof EARTH_MOON_PRIMARY_POSITIONS;
  readonly lagrangePoints: readonly LagrangePoint[];
  readonly nrho: {
    readonly family: "L2-southern";
    readonly resonance: "9:2";
    readonly periodDays: number;
    readonly periodNormalized: number;
    readonly samples: readonly Cr3bpSample[];
  };
}

type ReadableState = readonly number[] | Float64Array;
type MutableTriple = [number, number, number];

function validateState(value: ReadableState): void {
  if (value.length !== 6 || !value.every(Number.isFinite)) throw new RangeError("Expected six finite CR3BP state components");
}

function distances([x, y, z]: Vec3) {
  const earth = Math.hypot(x + mu, y, z);
  const moon = Math.hypot(x - 1 + mu, y, z);
  if (!(earth > 0 && moon > 0)) throw new RangeError("CR3BP is singular at a primary");
  return { earth, moon };
}

/** Twice the effective potential minus C is the squared speed allowed at this position. */
export function zeroVelocitySurfaceValue(position: Vec3, jacobi: number): number {
  if (!Number.isFinite(jacobi) || !position.every(Number.isFinite)) throw new RangeError("Expected finite CR3BP geometry and Jacobi constant");
  const [x, y] = position;
  const { earth, moon } = distances(position);
  return x * x + y * y + 2 * ((1 - mu) / earth + mu / moon) - jacobi;
}

export function jacobiConstant(state: Cr3bpState): number {
  validateState(state);
  const [x, y, z, vx, vy, vz] = state;
  return zeroVelocitySurfaceValue([x, y, z], vx * vx + vy * vy + vz * vz);
}

const derivative: Derivative = (_time, state, out) => {
  const x = state[0]!, y = state[1]!, z = state[2]!;
  const vx = state[3]!, vy = state[4]!, vz = state[5]!;
  const { earth, moon } = distances([x, y, z]);
  const gEarth = (1 - mu) / earth ** 3;
  const gMoon = mu / moon ** 3;
  out[0] = vx;
  out[1] = vy;
  out[2] = vz;
  out[3] = 2 * vy + x - gEarth * (x + mu) - gMoon * (x - 1 + mu);
  out[4] = -2 * vx + y - (gEarth + gMoon) * y;
  out[5] = -(gEarth + gMoon) * z;
};

function collinearAcceleration(x: number): number {
  const earth = x + mu, moon = x - 1 + mu;
  return x - (1 - mu) * Math.sign(earth) / earth ** 2 - mu * Math.sign(moon) / moon ** 2;
}

/** The axial acceleration is strictly increasing between primaries, giving one root per bracket. */
function collinearRoot(lo: number, hi: number): number {
  for (let i = 0; i < 55; i++) {
    const mid = (lo + hi) / 2;
    if (collinearAcceleration(mid) > 0) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

function multiply([x, y, z]: Vec3, factor: number): MutableTriple {
  return [factor * x, factor * y, factor * z];
}

export function computeLagrangePoints(): readonly LagrangePoint[] {
  const [earthX] = EARTH_MOON_PRIMARY_POSITIONS.earth;
  const [moonX] = EARTH_MOON_PRIMARY_POSITIONS.moon;
  const gap = 1e-12;
  const points: readonly (readonly [LagrangePoint["id"], Vec3])[] = [
    ["L1", [collinearRoot(earthX + gap, moonX - gap), 0, 0]],
    ["L2", [collinearRoot(moonX + gap, 2), 0, 0]],
    ["L3", [collinearRoot(-2, earthX - gap), 0, 0]],
    ["L4", [0.5 - mu, Math.sqrt(3) / 2, 0]],
    ["L5", [0.5 - mu, -Math.sqrt(3) / 2, 0]],
  ];
  return points.map(([id, positionNormalized]) => {
    const state: Cr3bpState = [...positionNormalized, 0, 0, 0];
    const change = new Float64Array(6);
    derivative(0, new Float64Array(state), change);
    return {
      id,
      positionNormalized,
      positionKm: multiply(positionNormalized, distanceKm),
      jacobiConstant: jacobiConstant(state),
      equilibriumResidual: Math.hypot(change[3]!, change[4]!, change[5]!),
    };
  });
}

function unit(vector: Vec3): Vec3 {
  const length = Math.hypot(...vector);
  if (!(length > 0) || !Number.isFinite(length)) throw new RangeError("Cannot orient CR3BP frame from these vectors");
  return multiply(vector, 1 / length);
}

function cross([a, b, c]: Vec3, [x, y, z]: Vec3): Vec3 {
  return [b * z - c * y, c * x - a * z, a * y - b * x];
}

/** r and v are the Moon's geocentric ICRF state at the model epoch. */
export function earthMoonIcrfAxes(relativePositionKm: Vec3, relativeVelocityKmPerSec: Vec3): Cr3bpIcrfAxes {
  const x = unit(relativePositionKm);
  const z = unit(cross(x, unit(relativeVelocityKmPerSec)));
  return [x, unit(cross(z, x)), z];
}

function rotate([x, y, z]: Vec3, theta: number, axes: Cr3bpIcrfAxes): Vec3 {
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const a = cos * x - sin * y, b = sin * x + cos * y;
  const [i, j, k] = axes;
  return [a * i[0] + b * j[0] + z * k[0], a * i[1] + b * j[1] + z * k[1], a * i[2] + b * j[2] + z * k[2]];
}

/** Rotate at the circular model's mean motion, including the transport velocity ω × r. */
export function sampleCr3bpState(state: Cr3bpState, timeNormalized: number, axes: Cr3bpIcrfAxes): Cr3bpSample {
  const [x, y, z, vx, vy, vz] = state;
  return {
    timeNormalized,
    timeS: timeNormalized * timeUnitS,
    positionRotatingNormalized: [x, y, z],
    velocityRotatingNormalized: [vx, vy, vz],
    positionIcrfKm: multiply(rotate([x, y, z], timeNormalized, axes), distanceKm),
    velocityIcrfKmPerSec: multiply(rotate([vx - y, vy + x, vz], timeNormalized, axes), EARTH_MOON_CR3BP_PARAMETERS.velocityUnitKmPerSec),
    jacobiConstant: jacobiConstant(state),
  };
}

/** Adaptive DOP853 with dense output, so the integration is independent of the output cadence. */
export function integrateCr3bp(initial: Cr3bpState, times: readonly number[], maxStep = 0.002): Cr3bpState[] {
  validateState(initial);
  if (!(Number.isFinite(maxStep) && maxStep >= 1e-9) || times[0] !== 0 ||
      times.some((value, index) => !Number.isFinite(value) || (index > 0 && value <= times[index - 1]!))) {
    throw new RangeError("CR3BP sample times must increase from zero and the step ceiling must be valid");
  }
  const absoluteTolerance = Array<number>(6).fill(3e-16);
  const result = [initial];
  const end = times.at(-1)!;
  let state = new Float64Array(initial);
  let t = 0, step = maxStep;
  for (let n = 0; t < end; n++) {
    if (n === 250_000) throw new RangeError("CR3BP propagation exceeded its step budget");
    const remaining = end - t;
    const h = Math.min(step, remaining);
    const trial = dop853Step(derivative, t, state, h, 4e-14, absoluteTolerance);
    if (trial.error <= 1) {
      const next = h === remaining ? end : t + h;
      if (next === t) throw new RangeError("CR3BP integration step cannot advance time");
      while (result.length < times.length && times[result.length]! <= next) {
        const y = trial.interpolate(Math.min(1, (times[result.length]! - t) / h));
        result.push([y[0]!, y[1]!, y[2]!, y[3]!, y[4]!, y[5]!]);
      }
      state = trial.state;
      t = next;
    } else if (h <= 1e-9) {
      throw new RangeError("CR3BP integration cannot meet tolerance at the minimum step");
    }
    const factor = Math.min(4, Math.max(0.2, 0.9 * trial.error ** (-1 / 8)));
    step = Math.min(maxStep, Math.max(1e-9, h * factor));
  }
  return result;
}

function solve3x3(matrix: readonly number[][], rhs: Vec3): Vec3 {
  const a = matrix.map((row, i) => [...row, rhs[i]!]);
  for (let column = 0; column < 3; column++) {
    let pivot = column;
    for (let row = column + 1; row < 3; row++) {
      if (Math.abs(a[row]![column]!) > Math.abs(a[pivot]![column]!)) pivot = row;
    }
    [a[column], a[pivot]] = [a[pivot]!, a[column]!];
    const divisor = a[column]![column]!;
    if (!(Math.abs(divisor) > 1e-13)) throw new RangeError("Singular NRHO shooting Jacobian");
    for (let j = column; j < 4; j++) a[column]![j] /= divisor;
    for (let row = 0; row < 3; row++) {
      if (row === column) continue;
      const factor = a[row]![column]!;
      for (let j = column; j < 4; j++) a[row]![j] -= factor * a[column]![j]!;
    }
  }
  return [a[0]![3]!, a[1]![3]!, a[2]![3]!];
}

export const NRHO_9_2_REFERENCE = { periluneKm: 3_249, periodDays: 6.5624, approximateApoluneKm: 71_000 } as const;

/** Fix the published perilune radius and solve for angle, transverse velocity and half-period. */
export function correctNrho92(): NrhoCorrection {
  const { periluneKm } = NRHO_9_2_REFERENCE;
  const radius = periluneKm / distanceKm;
  const stateAtPerilune = ([angle, vy]: Vec3): Cr3bpState =>
    [1 - mu + radius * Math.sin(angle), 0, radius * Math.cos(angle), 0, vy, 0];
  const evaluate = (variables: Vec3): Vec3 => {
    const half = integrateCr3bp(stateAtPerilune(variables), [0, variables[2]])[1]!;
    return [half[1], half[3], half[5]];
  };
  // Scale the published 4,500 km south-family seed speed by the near-Keplerian sqrt(r) ratio.
  const seedAngle = Math.atan2(-247.122, 4_493.209);
  const seedVy = 1.444467 / EARTH_MOON_CR3BP_PARAMETERS.velocityUnitKmPerSec * Math.sqrt(4_500 / periluneKm);
  let variables: Vec3 = [seedAngle, seedVy, 6.5 * 86_400 / timeUnitS / 2];
  let residual = evaluate(variables);
  for (let iteration = 0; iteration < 24; iteration++) {
    const error = Math.hypot(...residual);
    if (error < 3e-13) return {
      initialState: stateAtPerilune(variables),
      periodNormalized: 2 * variables[2],
      halfPeriodResidual: residual,
      iterations: iteration,
    };

    const jacobian: number[][] = [[], [], []];
    const perturbation = 1e-6;
    for (let column = 0; column < 3; column++) {
      const plus: MutableTriple = [...variables], minus: MutableTriple = [...variables];
      plus[column] += perturbation;
      minus[column] -= perturbation;
      const right = evaluate(plus), left = evaluate(minus);
      for (let row = 0; row < 3; row++) jacobian[row]![column] = (right[row]! - left[row]!) / (2 * perturbation);
    }
    const correction = solve3x3(jacobian, multiply(residual, -1));
    let improved = false;
    for (let damping = 1; damping >= 1 / 256; damping /= 2) {
      const guess: Vec3 = [
        variables[0] + damping * correction[0],
        variables[1] + damping * correction[1],
        variables[2] + damping * correction[2],
      ];
      if (!(guess[2] > 0)) continue;
      const next = evaluate(guess);
      if (Math.hypot(...next) >= error) continue;
      variables = guess;
      residual = next;
      improved = true;
      break;
    }
    if (!improved) break;
  }
  throw new RangeError("NRHO differential correction did not converge");
}
