import { dop853Step, type Derivative } from "./dop853";
import type { Dop853Options, IntegrationDiagnostics, SpacecraftForceModel } from "./spacecraftDynamics";
import { spacecraftDerivative, validateForceModel } from "./spacecraftForces";

const DIMENSION = 6;
const MATRIX_SIZE = DIMENSION ** 2;
const AUGMENTED_SIZE = DIMENSION + MATRIX_SIZE;
const COVARIANCE_ROUNDOFF = 64 * Number.EPSILON;
const AXIS_90_HALF_WIDTH_SIGMA = 1.6448536;

/** Cartesian state [x, y, z, vx, vy, vz] in m and m/s. */
export type State6 = Float64Array;
/** Row-major 6×6 matrix in the same state ordering. */
export type Matrix6 = Float64Array;

/** Write all six entries of dx/dt. Input and output buffers are borrowed for the call. */
export type State6Derivative = (timeS: number, state: Readonly<State6>, out: State6) => void;
/** Write all 36 entries of ∂f/∂x at fixed time and mass. */
export type State6Jacobian = (timeS: number, state: Readonly<State6>, out: Matrix6) => void;

export interface SixStateDynamics {
  readonly derivative: State6Derivative;
  readonly jacobian?: State6Jacobian;
}

export interface FiniteDifferenceOptions {
  /** Fraction of the largest magnitude in the position or velocity block, with a unit floor on the scale. */
  readonly relativeStep?: number;
  /** Lower and upper bounds on the perturbation in SI, as scalars or six per-component values. */
  readonly absoluteStep?: number | readonly number[];
  readonly maxStep?: number | readonly number[];
}

export interface VariationalIntegratorOptions extends Omit<Dop853Options, "eventToleranceS"> {
  /** Scalar, six Cartesian tolerances in SI, or all 42 tolerances including the row-major STM. */
  readonly absoluteTolerance?: number | readonly number[];
  /** STM absolute tolerance when the last 36 tolerances are omitted. */
  readonly phiAbsoluteTolerance?: number;
}

export interface VariationalPropagationRequest {
  readonly initialState: ArrayLike<number>;
  /** Starting epoch in the time scale expected by the derivative. Defaults to zero. */
  readonly t0S?: number;
  readonly durationS: number;
  readonly dynamics: SixStateDynamics;
  /** Symmetric PSD covariance at t0S. Defaults to the zero matrix. */
  readonly initialCovariance?: ArrayLike<number>;
  readonly finiteDifference?: FiniteDifferenceOptions;
  readonly integrator?: VariationalIntegratorOptions;
}

export interface VariationalDiagnostics extends IntegrationDiagnostics {
  readonly derivativeEvaluations: number;
  readonly jacobianEvaluations: number;
  readonly analyticJacobianEvaluations: number;
  readonly finiteDifferenceJacobianEvaluations: number;
  readonly jacobianSource: "analytic" | "finite-difference";
  readonly initialTimeS: number;
  readonly finalTimeS: number;
}

export interface VariationalPropagationResult {
  readonly x: State6;
  readonly phi: Matrix6;
  readonly C: Matrix6;
  /** Alias for C = phi C0 phiᵀ. */
  readonly covariance: Matrix6;
  readonly diagnostics: VariationalDiagnostics;
}

function finiteVector(values: ArrayLike<number>, size: number, name: string): void {
  if (values.length !== size) throw new RangeError(name + " requires " + size + " entries");
  for (let i = 0; i < size; i++) {
    if (!Number.isFinite(values[i])) throw new RangeError(name + " must be finite");
  }
}

function positive(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(name + " must be finite and positive");
  return value;
}

function scaledCovarianceFactor(covariance: ArrayLike<number>, size: number) {
  finiteVector(covariance, size ** 2, "Row-major covariance");
  const sigma = Float64Array.from({ length: size }, (_, i) => {
    const variance = covariance[i * size + i]!;
    if (variance < 0) throw new RangeError("Covariance must have nonnegative variances");
    return Math.sqrt(variance);
  });
  const correlation = new Float64Array(size ** 2);
  for (let row = 0; row < size; row++) {
    correlation[row * size + row] = sigma[row]! > 0 ? 1 : 0;
    for (let column = 0; column < row; column++) {
      const lower = covariance[row * size + column]!;
      const upper = covariance[column * size + row]!;
      const large = Math.max(sigma[row]!, sigma[column]!);
      const small = Math.min(sigma[row]!, sigma[column]!);
      if (small === 0) {
        if (upper !== 0 || lower !== 0) throw new RangeError("A zero-variance axis requires zero cross-covariance");
        continue;
      }
      const a = (lower / large) / small;
      const b = (upper / large) / small;
      if (Math.abs(a - b) > COVARIANCE_ROUNDOFF) throw new RangeError("Covariance must be symmetric");
      const value = (a + b) / 2;
      if (!(Math.abs(value) <= 1 + COVARIANCE_ROUNDOFF)) {
        throw new RangeError("Covariance must be positive semidefinite");
      }
      correlation[row * size + column] = value;
      correlation[column * size + row] = value;
    }
  }

  // Pivoted Cholesky in dimensionless coordinates. The pivot tolerance handles
  // roundoff at rank deficiency without dropping small SI variances.
  const residual = correlation.slice();
  const factor = new Float64Array(size ** 2);
  const order = Array.from({ length: size }, (_, i) => i);
  let rank = 0;
  for (; rank < size; rank++) {
    let pivot = rank;
    for (let i = rank + 1; i < size; i++) {
      if (residual[order[i]! * size + order[i]!]! > residual[order[pivot]! * size + order[pivot]!]!) pivot = i;
    }
    [order[rank], order[pivot]] = [order[pivot]!, order[rank]!];
    const pivotRow = order[rank]!;
    const variance = residual[pivotRow * size + pivotRow]!;
    if (variance <= COVARIANCE_ROUNDOFF) {
      for (const row of order.slice(rank)) {
        for (const column of order.slice(rank)) {
          if (Math.abs(residual[row * size + column]!) > COVARIANCE_ROUNDOFF) {
            throw new RangeError("Covariance must be positive semidefinite");
          }
        }
      }
      break;
    }
    const root = Math.sqrt(variance);
    factor[pivotRow * size + rank] = root;
    const remaining = order.slice(rank + 1);
    for (const row of remaining) factor[row * size + rank] = residual[row * size + pivotRow]! / root;
    for (const row of remaining) {
      for (const column of remaining) {
        residual[row * size + column] -= factor[row * size + rank]! * factor[column * size + rank]!;
      }
    }
  }
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < rank; column++) factor[row * size + column] *= sigma[row]!;
  }
  return { factor, sigma, correlation, rank };
}

function multiplyByMatrix6(left: ArrayLike<number>, right: Matrix6, out: Float64Array): void {
  for (let row = 0; row < left.length / DIMENSION; row++) {
    for (let column = 0; column < DIMENSION; column++) {
      let value = 0;
      for (let inner = 0; inner < DIMENSION; inner++) {
        value += left[row * DIMENSION + inner]! * right[inner * DIMENSION + column]!;
      }
      out[row * DIMENSION + column] = value;
    }
  }
}

function transportCovariance(jacobian: ArrayLike<number>, factor: Matrix6): Float64Array {
  // C = L Lᵀ, so the projected covariance is the Gram matrix of J L.
  const mapped = new Float64Array(jacobian.length);
  multiplyByMatrix6(jacobian, factor, mapped);
  const size = jacobian.length / DIMENSION;
  const covariance = new Float64Array(size ** 2);
  for (let row = 0; row < size; row++) {
    for (let column = 0; column <= row; column++) {
      let value = 0;
      for (let k = 0; k < DIMENSION; k++) value += mapped[row * DIMENSION + k]! * mapped[column * DIMENSION + k]!;
      covariance[row * size + column] = value;
      covariance[column * size + row] = value;
    }
  }
  if (!covariance.every(Number.isFinite)) throw new RangeError("Transported covariance must be finite");
  return covariance;
}

/** Project a symmetric PSD 6×6 covariance to the rows of an observable Jacobian, both row-major. */
export function projectStateCovariance(covariance: ArrayLike<number>, jacobian: ArrayLike<number>): Float64Array {
  if (jacobian.length === 0 || jacobian.length % DIMENSION !== 0) {
    throw new RangeError("Observable Jacobian needs six columns and at least one row");
  }
  finiteVector(jacobian, jacobian.length, "Observable Jacobian");
  return transportCovariance(jacobian, scaledCovarianceFactor(covariance, DIMENSION).factor);
}

function evaluateDerivative(dynamics: SixStateDynamics, time: number, state: State6, out: State6): void {
  out.fill(NaN);
  dynamics.derivative(time, state, out);
  if (!out.every(Number.isFinite)) throw new RangeError("Six-state derivative must write six finite entries");
}

function finiteDifferenceJacobian(dynamics: SixStateDynamics, options: FiniteDifferenceOptions): State6Jacobian {
  const relative = positive(options.relativeStep ?? 1e-6, "Finite-difference relative step");
  const lower = options.absoluteStep ?? 1e-8;
  const upper = options.maxStep ?? [1e3, 1e3, 1e3, 1, 1, 1];
  const bounds = (input: number | readonly number[], name: string) => {
    const values = typeof input === "number" ? Array<number>(DIMENSION).fill(input) : input;
    finiteVector(values, DIMENSION, name);
    return values.map(value => positive(value, name));
  };
  const minimum = bounds(lower, "Minimum perturbation");
  const maximum = bounds(upper, "Maximum perturbation");
  if (minimum.some((value, i) => value > maximum[i]!)) throw new RangeError("Minimum perturbation exceeds maximum");

  const perturbed = new Float64Array(DIMENSION);
  const forward = new Float64Array(DIMENSION);
  const backward = new Float64Array(DIMENSION);
  return (time, state, out) => {
    const positionScale = Math.max(1, Math.abs(state[0]!), Math.abs(state[1]!), Math.abs(state[2]!));
    const velocityScale = Math.max(1, Math.abs(state[3]!), Math.abs(state[4]!), Math.abs(state[5]!));
    perturbed.set(state);
    for (let column = 0; column < DIMENSION; column++) {
      const scale = column < 3 ? positionScale : velocityScale;
      const delta = Math.min(maximum[column]!, Math.max(minimum[column]!, relative * scale));
      const center = state[column]!;
      const plus = center + delta;
      const minus = center - delta;
      const span = plus - minus;
      if (plus === center || minus === center || !Number.isFinite(span)) {
        throw new RangeError("Finite-difference perturbation is outside representable precision");
      }
      perturbed[column] = plus;
      evaluateDerivative(dynamics, time, perturbed, forward);
      perturbed[column] = minus;
      evaluateDerivative(dynamics, time, perturbed, backward);
      perturbed[column] = center;
      for (let row = 0; row < DIMENSION; row++) {
        out[row * DIMENSION + column] = (forward[row]! - backward[row]!) / span;
      }
    }
  };
}

function augmentedTolerances(options: VariationalIntegratorOptions): number[] {
  const input = options.absoluteTolerance ?? [1e-3, 1e-3, 1e-3, 1e-6, 1e-6, 1e-6];
  const tolerances = typeof input === "number" ? Array<number>(DIMENSION).fill(input) : [...input];
  if (tolerances.length === DIMENSION) {
    tolerances.push(...Array<number>(MATRIX_SIZE).fill(options.phiAbsoluteTolerance ?? 1e-12));
  }
  finiteVector(tolerances, AUGMENTED_SIZE, "Augmented absolute tolerances");
  tolerances.forEach(value => positive(value, "Absolute tolerance"));
  return tolerances;
}

/** Integrate dx/dt = f(t,x) and dphi/dt = (∂f/∂x) phi from phi(t0) = I on a smooth arc. */
export function propagateVariational(request: VariationalPropagationRequest): VariationalPropagationResult {
  finiteVector(request.initialState, DIMENSION, "Initial state");
  const initialTimeS = request.t0S ?? 0;
  const duration = request.durationS;
  const finalTimeS = initialTimeS + duration;
  if (![initialTimeS, duration, finalTimeS].every(Number.isFinite) ||
      (duration !== 0 && finalTimeS === initialTimeS)) {
    throw new RangeError("Propagation interval must have finite, representable endpoints");
  }
  const options = request.integrator ?? {};
  const relativeTolerance = positive(options.relativeTolerance ?? 1e-11, "Relative tolerance");
  const absoluteTolerance = augmentedTolerances(options);
  const maxStep = positive(options.maxStepS ?? 60, "Maximum step");
  const minStep = positive(options.minStepS ?? 1e-9, "Minimum step");
  if (minStep > maxStep) throw new RangeError("Minimum step exceeds maximum step");
  let step = Math.min(maxStep, Math.max(minStep, positive(options.initialStepS ?? 1, "Initial step")));
  const acceptedLimit = options.maxAcceptedSteps ?? 2_000_000;
  const rejectedLimit = options.maxRejectedSteps ?? 100_000;
  if (!Number.isSafeInteger(acceptedLimit) || acceptedLimit <= 0 ||
      !Number.isSafeInteger(rejectedLimit) || rejectedLimit < 0) {
    throw new RangeError("Invalid DOP853 step limits");
  }

  const c0 = request.initialCovariance ?? new Float64Array(MATRIX_SIZE);
  const { factor } = scaledCovarianceFactor(c0, DIMENSION);
  let augmented = new Float64Array(AUGMENTED_SIZE);
  augmented.set(request.initialState);
  for (let i = 0; i < DIMENSION; i++) augmented[DIMENSION + i * (DIMENSION + 1)] = 1;

  const { dynamics } = request;
  const analytic = dynamics.jacobian !== undefined;
  const fallback = analytic ? undefined : finiteDifferenceJacobian(dynamics, request.finiteDifference ?? {});
  const jacobian = new Float64Array(MATRIX_SIZE);
  let jacobianEvaluations = 0;
  const rhs: Derivative = (elapsed, state, out) => {
    const time = initialTimeS + elapsed;
    const x = state.subarray(0, DIMENSION);
    evaluateDerivative(dynamics, time, x, out.subarray(0, DIMENSION));
    if (dynamics.jacobian) {
      jacobian.fill(NaN);
      dynamics.jacobian(time, x, jacobian);
    } else {
      fallback!(time, x, jacobian);
    }
    if (!jacobian.every(Number.isFinite)) throw new RangeError("State Jacobian must write 36 finite entries");
    multiplyByMatrix6(jacobian, state.subarray(DIMENSION), out.subarray(DIMENSION));
    jacobianEvaluations++;
  };

  let elapsed = 0;
  let acceptedSteps = 0;
  let rejectedSteps = 0;
  let minStepS = Infinity;
  let maxStepS = 0;
  let maxNormalizedError = 0;
  while (elapsed !== duration) {
    if (acceptedSteps >= acceptedLimit) throw new Error("Variational DOP853 accepted-step limit exceeded");
    const remaining = duration - elapsed;
    const magnitude = Math.min(step, Math.abs(remaining));
    const h = Math.sign(remaining) * magnitude;
    const next = magnitude === Math.abs(remaining) ? duration : elapsed + h;
    if (next === elapsed) throw new Error("Variational DOP853 cannot advance representable time");
    const trial = dop853Step(rhs, elapsed, augmented, h, relativeTolerance, absoluteTolerance);
    const multiplier = trial.error === 0 ? 10 : Math.min(10, Math.max(0.2, 0.9 * trial.error ** (-1 / 8)));
    step = Math.min(maxStep, Math.max(minStep, magnitude * multiplier));
    if (trial.error > 1) {
      if (++rejectedSteps > rejectedLimit) throw new Error("Variational DOP853 rejected-step limit exceeded");
      if (magnitude <= minStep) throw new Error("Variational DOP853 tolerance cannot be met at the minimum step");
      continue;
    }
    augmented = trial.state;
    elapsed = next;
    acceptedSteps++;
    minStepS = Math.min(minStepS, magnitude);
    maxStepS = Math.max(maxStepS, magnitude);
    maxNormalizedError = Math.max(maxNormalizedError, trial.error);
  }

  const phi = augmented.slice(DIMENSION);
  const covariance = transportCovariance(phi, factor);
  return {
    x: augmented.slice(0, DIMENSION),
    phi,
    C: covariance,
    covariance,
    diagnostics: {
      acceptedSteps, rejectedSteps, minStepS: acceptedSteps ? minStepS : 0, maxStepS, maxNormalizedError,
      derivativeEvaluations: jacobianEvaluations * (analytic ? 1 : 1 + 2 * DIMENSION),
      jacobianEvaluations,
      analyticJacobianEvaluations: analytic ? jacobianEvaluations : 0,
      finiteDifferenceJacobianEvaluations: analytic ? 0 : jacobianEvaluations,
      jacobianSource: analytic ? "analytic" : "finite-difference",
      initialTimeS, finalTimeS,
    },
  };
}

export function createPointMassModel(muM3PerSec2: number): SixStateDynamics {
  const mu = positive(muM3PerSec2, "Point-mass GM");
  const radius = (state: Readonly<State6>) => positive(Math.hypot(state[0]!, state[1]!, state[2]!), "Point-mass radius");
  return {
    derivative: (_time, state, out) => {
      const r = radius(state);
      const acceleration = -(mu / r) / r;
      for (let i = 0; i < 3; i++) {
        out[i] = state[i + 3]!;
        out[i + 3] = acceleration * (state[i]! / r);
      }
    },
    jacobian: (_time, state, out) => {
      const r = radius(state);
      const scale = ((mu / r) / r) / r;
      out.fill(0);
      for (let i = 0; i < 3; i++) {
        out[i * DIMENSION + i + 3] = 1;
        for (let j = 0; j < 3; j++) {
          out[(i + 3) * DIMENSION + j] = scale * (3 * (state[i]! / r) * (state[j]! / r) - (i === j ? 1 : 0));
        }
      }
    },
  };
}

/** Adapt the existing force model at a constant mass. Use a smooth force branch for the arc. */
export function createFixedMassSpacecraftModel(
  model: SpacecraftForceModel,
  massKg: number,
  fuel = massKg > model.dryMassKg,
): SixStateDynamics {
  validateForceModel(model);
  positive(massKg, "Fixed spacecraft mass");
  if (massKg < model.dryMassKg) throw new RangeError("Fixed spacecraft mass is below dry mass");
  const state7 = new Float64Array(7);
  const rate7 = new Float64Array(7);
  const cartesianRate = rate7.subarray(0, DIMENSION);
  return {
    derivative: (time, state, out) => {
      state7.set(state);
      state7[6] = massKg;
      spacecraftDerivative(time, state7, rate7, model, fuel);
      out.set(cartesianRate);
    },
  };
}

export interface LinearMonteCarloComparisonRequest {
  /** Six-state or projected coordinates (2–6 entries). Covariance and samples use the same order and units. */
  readonly nominalState: ArrayLike<number>;
  readonly covariance: ArrayLike<number>;
  /** Absolute coordinates from the caller's ensemble. Omit to draw from the supplied Gaussian. */
  readonly samples?: readonly ArrayLike<number>[];
  readonly sampleCount?: number;
  readonly seed?: number;
  /** Axes for the marginal quantiles. Defaults to every coordinate. */
  readonly axes?: readonly number[];
  /** Axes for the joint 2D ellipse. Defaults to [0, 1]. */
  readonly ellipseAxes?: readonly [number, number];
  /** Nominal 2D Gaussian probability. A singular covariance gives a collapsed ellipse at the same χ²₂ cutoff. */
  readonly ellipseProbability?: number;
}

function quantile(sorted: Float64Array, probability: number): number {
  const index = (sorted.length - 1) * probability;
  const lower = Math.floor(index);
  const weight = index - lower;
  return (1 - weight) * sorted[lower]! + weight * sorted[Math.ceil(index)]!;
}

function seededNormal(seed: number): () => number {
  let state = seed;
  // Mulberry32 uniforms on (0, 1), then Box–Muller.
  const uniform = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let z = Math.imul(state ^ (state >>> 15), state | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return (((z ^ (z >>> 14)) >>> 0) + 0.5) / 2 ** 32;
  };
  return () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}

/** Compare central 90% marginal intervals and count samples inside a projected covariance ellipse. */
export function compareLinearAndMonteCarlo(request: LinearMonteCarloComparisonRequest) {
  const { nominalState, samples } = request;
  const size = nominalState.length;
  if (!Number.isInteger(size) || size < 2 || size > DIMENSION) throw new RangeError("Expected two to six coordinates");
  finiteVector(nominalState, size, "Nominal state");
  const { factor, sigma, correlation, rank } = scaledCovarianceFactor(request.covariance, size);
  const allAxes = Array.from({ length: size }, (_, i) => i);
  const axes = request.axes ?? allAxes;
  const plane: readonly [number, number] = request.ellipseAxes ?? [0, 1];
  const validAxes = (indices: readonly number[]) =>
    new Set(indices).size === indices.length && indices.every(index => allAxes.includes(index));
  if (plane.length !== 2 || !validAxes(plane) || !validAxes(axes)) throw new RangeError("Invalid comparison axes");
  const [i, j] = plane;
  const probability = request.ellipseProbability ?? 0.9;
  if (!(probability > 0 && probability < 1)) throw new RangeError("Ellipse probability must be between zero and one");
  const threshold = -2 * Math.log1p(-probability);
  const rho = Math.max(-1, Math.min(1, correlation[i * size + j]!));
  const conditionalVariance = (1 - rho) * (1 + rho);

  const sampleCount = samples?.length ?? request.sampleCount ?? 4096;
  if (!Number.isSafeInteger(sampleCount) || sampleCount <= 0) throw new RangeError("At least one sample is required");
  const seed = samples ? null : (request.seed ?? 0x6d2b79f5);
  if (seed !== null && (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)) {
    throw new RangeError("Seed must be an unsigned 32-bit integer");
  }
  const normal = seededNormal(seed ?? 0);
  const draws = new Float64Array(rank);
  const generated = new Float64Array(size);
  const values = axes.map(() => new Float64Array(sampleCount));
  const standardized = (sample: ArrayLike<number>, axis: number) => {
    const delta = sample[axis]! - nominalState[axis]!;
    return sigma[axis]! > 0 ? delta / sigma[axis]! : delta === 0 ? 0 : Infinity;
  };

  let coveredCount = 0;
  for (let n = 0; n < sampleCount; n++) {
    if (!samples) {
      for (let k = 0; k < rank; k++) draws[k] = normal();
      for (let row = 0; row < size; row++) {
        let delta = 0;
        for (let k = 0; k < rank; k++) delta += factor[row * size + k]! * draws[k]!;
        generated[row] = nominalState[row]! + delta;
      }
    }
    const sample = samples ? samples[n]! : generated;
    finiteVector(sample, size, "Monte Carlo sample");
    axes.forEach((axis, k) => { values[k]![n] = sample[axis]!; });

    const first = standardized(sample, i);
    const second = standardized(sample, j);
    if (!Number.isFinite(first) || !Number.isFinite(second)) continue;
    const residual = second - rho * first;
    if (conditionalVariance <= COVARIANCE_ROUNDOFF) {
      // A sample in the collapsed ellipse must lie on its support.
      if (first ** 2 <= threshold && Math.abs(residual) <=
          COVARIANCE_ROUNDOFF * Math.max(1, Math.abs(first), Math.abs(second))) coveredCount++;
    } else if (first ** 2 + residual ** 2 / conditionalVariance <= threshold) {
      coveredCount++;
    }
  }

  return {
    axes: axes.map((index, k) => {
      const sorted = values[k]!.sort();
      const mean = nominalState[index]!;
      const sd = sigma[index]!;
      const halfWidth = AXIS_90_HALF_WIDTH_SIGMA * sd;
      const p05 = quantile(sorted, 0.05);
      const p95 = quantile(sorted, 0.95);
      return {
        index,
        linear: { mean, sigma: sd, p05: mean - halfWidth, p50: mean, p95: mean + halfWidth, halfWidth, width: 2 * halfWidth },
        empirical: { p05, p50: quantile(sorted, 0.5), p95, width: p95 - p05 },
      };
    }),
    linearProbability: 0.9,
    linearWidthSigma: AXIS_90_HALF_WIDTH_SIGMA,
    ellipseCoverage: { axes: [i, j] as const, probability, threshold, coveredCount, sampleCount, fraction: coveredCount / sampleCount },
    sampleCount,
    seed,
  };
}
