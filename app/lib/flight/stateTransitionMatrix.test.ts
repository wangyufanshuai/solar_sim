import { describe, expect, it } from "vitest";
import {
  compareLinearAndMonteCarlo,
  createFixedMassSpacecraftModel,
  createPointMassModel,
  projectStateCovariance,
  propagateVariational,
  type Matrix6,
  type State6,
} from "./stateTransitionMatrix";

const MU_EARTH = 3.986004418e14;
const CIRCULAR_RADIUS_M = 7_000_000;
const CIRCULAR_RATE = Math.sqrt(MU_EARTH / CIRCULAR_RADIUS_M ** 3);
const CIRCULAR_STATE: State6 = new Float64Array([
  CIRCULAR_RADIUS_M,
  0,
  0,
  0,
  CIRCULAR_RADIUS_M * CIRCULAR_RATE,
  0,
]);

function maxAbsoluteDifference(left: ArrayLike<number>, right: ArrayLike<number>): number {
  let maximum = 0;
  for (let index = 0; index < left.length; index++) {
    maximum = Math.max(maximum, Math.abs(left[index]! - right[index]!));
  }
  return maximum;
}

function multiplyMatrixVector(matrix: Matrix6, vector: State6): State6 {
  const result = new Float64Array(6);
  for (let row = 0; row < 6; row++) {
    for (let column = 0; column < 6; column++) {
      result[row] += matrix[row * 6 + column]! * vector[column]!;
    }
  }
  return result;
}

function circularHillInertialStm(durationS: number): Matrix6 {
  // The Clohessy–Wiltshire solution is in rotating axes. Transform each
  // inertial basis perturbation into those axes and back at the endpoint.
  const angle = CIRCULAR_RATE * durationS;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const n = CIRCULAR_RATE;
  const result = new Float64Array(36);

  for (let column = 0; column < 6; column++) {
    const position0 = [0, 0, 0];
    const rotatingVelocity0 = [0, 0, 0];
    if (column < 3) {
      position0[column] = 1;
      if (column === 0) rotatingVelocity0[1] = -n;
      if (column === 1) rotatingVelocity0[0] = n;
    } else {
      rotatingVelocity0[column - 3] = 1;
    }

    const x0 = position0[0]!;
    const y0 = position0[1]!;
    const z0 = position0[2]!;
    const vx0 = rotatingVelocity0[0]!;
    const vy0 = rotatingVelocity0[1]!;
    const vz0 = rotatingVelocity0[2]!;
    const nt = n * durationS;
    const position = [
      (4 - 3 * cosine) * x0 + sine / n * vx0 + 2 * (1 - cosine) / n * vy0,
      6 * (sine - nt) * x0 + y0 - 2 * (1 - cosine) / n * vx0 + (4 * sine - 3 * nt) / n * vy0,
      cosine * z0 + sine / n * vz0,
    ];
    const rotatingVelocity = [
      3 * n * sine * x0 + cosine * vx0 + 2 * sine * vy0,
      6 * n * (cosine - 1) * x0 - 2 * sine * vx0 + (4 * cosine - 3) * vy0,
      -n * sine * z0 + cosine * vz0,
    ];
    const inertialVelocityLocal = [
      rotatingVelocity[0]! - n * position[1]!,
      rotatingVelocity[1]! + n * position[0]!,
      rotatingVelocity[2]!,
    ];
    const inertialPosition = [
      cosine * position[0]! - sine * position[1]!,
      sine * position[0]! + cosine * position[1]!,
      position[2]!,
    ];
    const inertialVelocity = [
      cosine * inertialVelocityLocal[0]! - sine * inertialVelocityLocal[1]!,
      sine * inertialVelocityLocal[0]! + cosine * inertialVelocityLocal[1]!,
      inertialVelocityLocal[2]!,
    ];
    result[column] = inertialPosition[0]!;
    result[6 + column] = inertialPosition[1]!;
    result[12 + column] = inertialPosition[2]!;
    result[18 + column] = inertialVelocity[0]!;
    result[24 + column] = inertialVelocity[1]!;
    result[30 + column] = inertialVelocity[2]!;
  }

  return result;
}

describe("six-dimensional variational propagation", () => {
  it("matches the closed-form circular Hill STM and a finite nonlinear perturbation", () => {
    const model = createPointMassModel(MU_EARTH);
    const durationS = 420;
    const integrator = {
      relativeTolerance: 2e-12,
      absoluteTolerance: [1e-6, 1e-6, 1e-6, 1e-9, 1e-9, 1e-9],
      phiAbsoluteTolerance: 1e-12,
    };
    const result = propagateVariational({
      initialState: CIRCULAR_STATE,
      durationS,
      dynamics: model,
      integrator,
    });

    const closedForm = circularHillInertialStm(durationS);
    expect(maxAbsoluteDifference(result.phi, closedForm)).toBeLessThan(2e-8);
    const angle = CIRCULAR_RATE * durationS;
    const speed = CIRCULAR_RADIUS_M * CIRCULAR_RATE;
    expect(maxAbsoluteDifference(result.x.subarray(0, 3), [
      CIRCULAR_RADIUS_M * Math.cos(angle), CIRCULAR_RADIUS_M * Math.sin(angle), 0,
    ])).toBeLessThan(1e-5);
    expect(maxAbsoluteDifference(result.x.subarray(3), [
      -speed * Math.sin(angle), speed * Math.cos(angle), 0,
    ])).toBeLessThan(1e-8);
    expect(result.diagnostics.jacobianEvaluations).toBeGreaterThan(0);
    expect(result.diagnostics.finiteDifferenceJacobianEvaluations).toBe(0);

    const perturbation: State6 = new Float64Array([2, -1, 0.5, 0.002, -0.001, 0.0005]);
    const perturbed = propagateVariational({
      initialState: CIRCULAR_STATE.map((value, index) => value + perturbation[index]!),
      durationS,
      dynamics: model,
      integrator,
    });
    const predictedDifference = multiplyMatrixVector(result.phi, perturbation);
    const actualDifference = perturbed.x.map((value, index) => value - result.x[index]!);
    expect(maxAbsoluteDifference(actualDifference.subarray(0, 3), predictedDifference.subarray(0, 3)))
      .toBeLessThan(2e-5);
    expect(maxAbsoluteDifference(actualDifference.subarray(3), predictedDifference.subarray(3)))
      .toBeLessThan(1e-8);
  });

  it("transports rank-one covariance, retaining position–velocity correlations", () => {
    const initialDeviation = [1e6, 2e6, 0, -1e-4, 2e-4, 0];
    const result = propagateVariational({
      initialState: [0, 0, 0, 0, 0, 0],
      durationS: 10,
      dynamics: {
        derivative: (_time, state, out) => {
          out.fill(0);
          out.set(state.subarray(3));
        },
      },
      initialCovariance: initialDeviation.flatMap(left => initialDeviation.map(right => left * right)),
    });

    // For rectilinear motion, δr(t) = δr(0) + t δv(0).
    const expectedDeviation = [999_999.999, 2_000_000.002, 0, -1e-4, 2e-4, 0];
    expect(result.C).toBe(result.covariance);
    for (let row = 0; row < 6; row++) {
      for (let column = 0; column < 6; column++) {
        const expected = expectedDeviation[row]! * expectedDeviation[column]!;
        const actual = result.C[row * 6 + column]!;
        expect(actual).toBe(result.C[column * 6 + row]);
        if (expected === 0) expect(actual).toBe(0);
        else expect(actual / expected).toBeCloseTo(1, 12);
      }
    }
  });

  it("rejects negative variance even beside large position variances", () => {
    const covariance = new Float64Array(36);
    covariance[0] = 1e12;
    covariance[21] = -1e-8;
    expect(() => propagateVariational({
      initialState: CIRCULAR_STATE,
      durationS: 0,
      dynamics: createPointMassModel(MU_EARTH),
      initialCovariance: covariance,
    })).toThrow(/covariance/i);
  });

  it("projects cross-covariance between different observables", () => {
    const c = new Float64Array(36);
    c[0] = 4;
    c[3] = c[18] = -2;
    c[21] = 9;
    // First observable is x + 2 vx. Second is -vx.
    const projected = projectStateCovariance(c, [1, 0, 0, 2, 0, 0, 0, 0, 0, -1, 0, 0]);
    expect(maxAbsoluteDifference(projected, [32, -16, -16, 9])).toBeLessThan(1e-13);
  });

  it("starts with identity STM and preserves a zero covariance", () => {
    const initial = propagateVariational({
      initialState: CIRCULAR_STATE,
      durationS: 0,
      dynamics: createPointMassModel(MU_EARTH),
    });
    expect(initial.x).toEqual(CIRCULAR_STATE);
    expect(initial.phi).toEqual(Float64Array.from({ length: 36 }, (_, i) => i % 7 === 0 ? 1 : 0));
    expect(initial.diagnostics.acceptedSteps).toBe(0);
    const zero = propagateVariational({
      initialState: CIRCULAR_STATE,
      durationS: 120,
      dynamics: createPointMassModel(MU_EARTH),
      initialCovariance: new Float64Array(36),
      integrator: { maxStepS: 20 },
    });
    expect(Math.max(...zero.C.map(Math.abs))).toBe(0);
  });

  it("uses the epoch and fixed mass of the spacecraft force adapter", () => {
    const result = propagateVariational({
      initialState: [10, 0, 0, 0, 0, 0],
      t0S: 100,
      durationS: 2,
      dynamics: createFixedMassSpacecraftModel({
        central: { muM3PerSec2: 0, radiusM: 1 },
        dryMassKg: 1,
        thrust: time => ({ thrustN: [2 * (time - 100), 0, 0], ispS: 300 }),
      }, 2),
    });
    expect(result.x[0]).toBeCloseTo(10 + 8 / 6, 11);
    expect(result.x[3]).toBeCloseTo(2, 11);
    expect(result.diagnostics.finalTimeS).toBe(102);
  });

  it("uses the bounded finite-difference fallback for a custom six-state model", () => {
    const result = propagateVariational({
      initialState: new Float64Array([1, 2, 3, 4, 5, 6]),
      durationS: 0.5,
      dynamics: {
        derivative: (_time, state, out) => {
          out[0] = state[3]!;
          out[1] = state[4]!;
          out[2] = state[5]!;
          out[3] = -state[0]!;
          out[4] = -state[1]!;
          out[5] = -state[2]!;
        },
      },
      finiteDifference: { relativeStep: 1e-6, absoluteStep: 1e-8, maxStep: 1e-2 },
      integrator: { relativeTolerance: 1e-11, maxStepS: 0.1 },
    });

    expect(result.diagnostics.finiteDifferenceJacobianEvaluations).toBeGreaterThan(0);
    expect(result.phi[0]).toBeCloseTo(Math.cos(0.5), 8);
    expect(result.phi[3]).toBeCloseTo(Math.sin(0.5), 8);
    expect(result.phi[18]).toBeCloseTo(-Math.sin(0.5), 8);
    expect(result.phi[21]).toBeCloseTo(Math.cos(0.5), 8);
  });

  it("reports empirical axis quantiles against the central 90% Gaussian interval", () => {
    const covariance = new Float64Array(36);
    for (let index = 0; index < 6; index++) covariance[index * 6 + index] = 1;
    const samples: State6[] = [
      new Float64Array([0, 0, 0, 0, 0, 0]),
      new Float64Array([1, 0, 0, 0, 0, 0]),
      new Float64Array([-1, 0, 0, 0, 0, 0]),
      new Float64Array([4, 0, 0, 0, 0, 0]),
      new Float64Array([0, 1, 0, 0, 0, 0]),
    ];
    const comparison = compareLinearAndMonteCarlo({
      nominalState: new Float64Array(6),
      covariance,
      samples,
    });
    const xAxis = comparison.axes[0]!;
    expect(xAxis.empirical.p05).toBeCloseTo(-0.8, 12);
    expect(xAxis.empirical.p50).toBe(0);
    expect(xAxis.empirical.p95).toBeCloseTo(3.4, 12);
    expect(xAxis.linear.halfWidth).toBe(1.6448536);
    expect(xAxis.linear.width).toBe(3.2897072);
    expect(comparison.ellipseCoverage.coveredCount).toBe(4);
    expect(comparison.ellipseCoverage.sampleCount).toBe(5);
    expect(comparison.ellipseCoverage.fraction).toBe(0.8);
  });

  it("measures coverage against a correlated ellipse in projected coordinates", () => {
    const result = compareLinearAndMonteCarlo({
      nominalState: [0, 0],
      covariance: [1e12, 0.75, 0.75, 1e-12],
      samples: [[0, 0], [2e6, 2e-6], [1e6, -1e-6], [0, 3e-6]],
    });
    expect(result.ellipseCoverage.threshold).toBeCloseTo(4.605170185988092, 12);
    expect(result.ellipseCoverage.coveredCount).toBe(2);
    expect(result.ellipseCoverage.fraction).toBe(0.5);
  });

  it("checks support for a degenerate ellipse", () => {
    const result = compareLinearAndMonteCarlo({
      nominalState: [0, 0],
      covariance: [1, 1, 1, 1],
      samples: [[2, 2], [3, 3], [1, -1], [0, 0]],
    });
    expect(result.ellipseCoverage.coveredCount).toBe(2);
  });

  it("can draw a repeatable, nondegenerate Gaussian ensemble from a zero seed", () => {
    const input = { nominalState: [0, 0], covariance: [1, 0, 0, 1], sampleCount: 4096, seed: 0 };
    const generated = compareLinearAndMonteCarlo(input);
    expect(generated).toEqual(compareLinearAndMonteCarlo(input));
    expect(Math.abs(generated.axes[0]!.empirical.p95 - 1.6448536)).toBeLessThan(0.1);
    expect(Math.abs(generated.ellipseCoverage.fraction - 0.9)).toBeLessThan(0.02);
  });
});
