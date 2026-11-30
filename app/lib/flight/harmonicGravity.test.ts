import { describe, expect, it } from "vitest";
import sourceCoefficients from "./fixtures/gravity-coefficients.json";
import {
  evaluateHarmonicGravity,
  type BodyFixedAxes,
  type HarmonicGravityField,
  type Vec3,
} from "./harmonicGravity";

const EARTH_MU = 0.3986004415e15;
const EARTH_RADIUS = 0.63781363e7;
const EARTH_C20 = -0.484165143790815e-3;

function identityAxes(): BodyFixedAxes {
  return { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
}

function coefficientRows(entries: readonly [number, number, number][]): number[][] {
  const rows: number[][] = [];
  for (const [n, m, value] of entries) {
    rows[n] ??= [];
    rows[n]![m] = value;
  }
  return rows;
}

function field(entries: {
  readonly c?: readonly [number, number, number][];
  readonly s?: readonly [number, number, number][];
  readonly degree?: number;
  readonly order?: number;
  readonly axesAt?: (tdbSeconds: number) => BodyFixedAxes;
} = {}): HarmonicGravityField {
  return {
    muM3PerSec2: EARTH_MU,
    referenceRadiusM: EARTH_RADIUS,
    degree: entries.degree ?? 2,
    order: entries.order ?? 2,
    normalization: "fully-normalized",
    Cnm: coefficientRows(entries.c ?? []),
    Snm: coefficientRows(entries.s ?? []),
    poleAt: () => [0, 0, 1],
    bodyFixedAxesAt: entries.axesAt ?? identityAxes,
  };
}

function expectVectorClose(actual: readonly number[], expected: readonly number[], tolerance: number): void {
  expect(actual).toHaveLength(expected.length);
  for (let i = 0; i < expected.length; i += 1) {
    expect(Math.abs(actual[i]! - expected[i]!)).toBeLessThan(tolerance);
  }
}

function expectRelativeClose(actual: number, expected: number, relativeTolerance: number): void {
  expect(Math.abs(actual - expected) / Math.max(1, Math.abs(expected))).toBeLessThan(relativeTolerance);
}

function rotateZ(vector: Vec3, angle: number): Vec3 {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return [cosine * vector[0] - sine * vector[1], sine * vector[0] + cosine * vector[1], vector[2]];
}

function rotatedAxes(angle: number): BodyFixedAxes {
  return {
    x: [Math.cos(angle), Math.sin(angle), 0],
    y: [-Math.sin(angle), Math.cos(angle), 0],
    z: [0, 0, 1],
  };
}

function rotateMatrix(matrix: readonly (readonly number[])[], angle: number): number[][] {
  const a = rotatedAxes(angle);
  const columns = [a.x, a.y, a.z];
  return Array.from({ length: 3 }, (_, i) =>
    Array.from({ length: 3 }, (_, j) =>
      columns.reduce((sum, column, p) =>
        columns.reduce((inner, row, q) => inner + column[i]! * matrix[p]![q]! * row[j]!, sum), 0),
    ),
  );
}

function factorial(n: number): number {
  let result = 1;
  for (let i = 2; i <= n; i += 1) result *= i;
  return result;
}

/** Independent spherical expansion using the explicit Rodrigues polynomial. */
function referenceHarmonicPotential(model: HarmonicGravityField, [x, y, z]: Vec3): number {
  const radius = Math.hypot(x, y, z);
  const sinLatitude = z / radius;
  const cosLatitude = Math.hypot(x, y) / radius;
  const longitude = Math.atan2(y, x);
  let sum = 0;
  for (let n = 2; n <= model.degree; n += 1) {
    for (let m = 0; m <= Math.min(n, model.order); m += 1) {
      let derivative = 0;
      for (let k = 0; k <= Math.floor((n - m) / 2); k += 1) {
        const power = n - m - 2 * k;
        derivative += (-1) ** k * factorial(2 * n - 2 * k) * sinLatitude ** power /
          (2 ** n * factorial(k) * factorial(n - k) * factorial(power));
      }
      const norm = Math.sqrt((m === 0 ? 1 : 2) * (2 * n + 1) * factorial(n - m) / factorial(n + m));
      const longitudeTerm = model.Cnm[n]![m]! * Math.cos(m * longitude) + model.Snm[n]![m]! * Math.sin(m * longitude);
      sum += (model.referenceRadiusM / radius) ** n * norm * cosLatitude ** m * derivative * longitudeTerm;
    }
  }
  return model.muM3PerSec2 / radius * sum;
}

type PotentialAt = (position: Vec3) => number;

function offset(position: Vec3, axis: number, distanceM: number): Vec3 {
  const displaced: [number, number, number] = [...position];
  displaced[axis] += distanceM;
  return displaced;
}

function firstDerivative(at: PotentialAt, position: Vec3, axis: number, h: number): number {
  return (8 * (at(offset(position, axis, h)) - at(offset(position, axis, -h)))
    - (at(offset(position, axis, 2 * h)) - at(offset(position, axis, -2 * h)))) / (12 * h);
}

function secondDerivative(at: PotentialAt, position: Vec3, row: number, column: number, h: number): number {
  if (row !== column) {
    return firstDerivative((point) => firstDerivative(at, point, row, h), position, column, h);
  }
  const centre = at(position);
  const symmetricDifference = (displacement: number) =>
    (at(offset(position, row, displacement)) - centre) + (at(offset(position, row, -displacement)) - centre);
  return (16 * symmetricDifference(h) - symmetricDifference(2 * h)) / (12 * h * h);
}

describe("harmonic gravity core", () => {
  it("degenerates to the point-mass field with zero higher coefficients", () => {
    const position: Vec3 = [7.2e6, -1.1e6, 2.3e6];
    const radius = Math.hypot(...position);
    const expectedAcceleration = position.map((component) => -EARTH_MU * component / radius ** 3);
    const expectedGradient = position.flatMap((x, i) => position.map((y, j) =>
      EARTH_MU / radius ** 3 * (3 * (x / radius) * (y / radius) - Number(i === j))));

    for (const model of [field({ degree: 0, order: 0 }), field({ degree: 8, order: 8, c: [[0, 0, 0]] })]) {
      const result = evaluateHarmonicGravity(model, position, 0);
      expectRelativeClose(result.potentialM2PerSec2, -EARTH_MU / radius, 1e-14);
      expectVectorClose(result.accelerationMPerSec2, expectedAcceleration, 5e-15);
      expectVectorClose(result.accelerationGradientPerMPerSec2.flat(), expectedGradient, 5e-21);
    }
  });

  it("matches tilted J2 in normalized and unnormalized conventions using the source GM and radius", () => {
    const position: Vec3 = [7.2e6, -1.1e6, 2.3e6];
    const axes: BodyFixedAxes = { x: [1, 0, 0], y: [0, 0.8, -0.6], z: [0, 0.6, 0.8] };
    const bodyZ = 0.6 * position[1] + 0.8 * position[2];
    const radius = Math.hypot(...position);
    const s = bodyZ / radius;
    const j2 = -EARTH_C20 * Math.sqrt(5);
    const p2 = (3 * s * s - 1) / 2;
    const dp2 = 3 * s;
    const ratio = EARTH_RADIUS / radius;
    const expectedPotential = -EARTH_MU / radius * (1 - j2 * ratio ** 2 * p2);
    const expectedAcceleration = position.map((component, index) => {
      const central = -EARTH_MU * component / radius ** 3;
      const correction = EARTH_MU / radius ** 3 * j2 * ratio ** 2 *
        (3 * p2 * component + s * dp2 * component - radius * dp2 * axes.z[index]!);
      return central + correction;
    });
    const normalized = { ...field({ c: [[2, 0, EARTH_C20]], order: 0, axesAt: () => axes }), poleAt: () => axes.z };
    const unnormalized = { ...normalized, normalization: "unnormalized" as const, Cnm: coefficientRows([[2, 0, -j2]]) };

    for (const model of [normalized, unnormalized]) {
      const result = evaluateHarmonicGravity(model, position, 0);
      expect(result.bodyFixedPositionM[2]).toBe(bodyZ);
      expectRelativeClose(result.potentialM2PerSec2, expectedPotential, 1e-14);
      expectVectorClose(result.accelerationMPerSec2, expectedAcceleration, 5e-15);
    }
  });

  it("transforms m>0 harmonics through the explicit body-fixed axes callback", () => {
    const bodyPosition: Vec3 = [7.1e6, 1.3e6, 2.2e6];
    const tdbSeconds = 37;
    const angle = tdbSeconds / 100;
    const c22 = 2.1e-5;
    const s22 = -3.4e-5;
    const fieldInBodyFrame = field({
      c: [[2, 2, c22]],
      s: [[2, 2, s22]],
    });
    const fieldInRotatedFrame = { ...fieldInBodyFrame, bodyFixedAxesAt: (t: number) => rotatedAxes(t / 100) };
    const bodyResult = evaluateHarmonicGravity(fieldInBodyFrame, bodyPosition, tdbSeconds);
    const inertialPosition = rotateZ(bodyPosition, angle);
    const rotatedResult = evaluateHarmonicGravity(fieldInRotatedFrame, inertialPosition, tdbSeconds);
    const [x, y] = bodyPosition;
    const radius = Math.hypot(...bodyPosition);
    const angularTerm = Math.sqrt(15) * (c22 * (x * x - y * y) + 2 * s22 * x * y) / (2 * radius ** 2);
    const expectedPotential = -EARTH_MU / radius * (1 + (EARTH_RADIUS / radius) ** 2 * angularTerm);

    expectVectorClose(rotatedResult.bodyFixedPositionM, bodyPosition, 2e-9);
    expectRelativeClose(rotatedResult.potentialM2PerSec2, expectedPotential, 1e-14);
    expectVectorClose(rotatedResult.accelerationMPerSec2, rotateZ(bodyResult.accelerationMPerSec2, angle), 5e-15);
    expectVectorClose(rotatedResult.accelerationGradientPerMPerSec2.flat(), rotateMatrix(bodyResult.accelerationGradientPerMPerSec2, angle).flat(), 2e-21);
  });

  it.each([
    { data: sourceCoefficients.earth, body: "Earth", mu: EARTH_MU, referenceRadiusM: EARTH_RADIUS, c20: EARTH_C20 },
    { data: sourceCoefficients.moon, body: "Moon", mu: 4.9028003055554e12, referenceRadiusM: 1.738e6, c20: -9.088083466222e-5 },
    { data: sourceCoefficients.mars, body: "Mars", mu: 4.28283758157561e13, referenceRadiusM: 3.396e6, c20: -8.750220924537e-4 },
  ])("matches the independent $body 8×8 potential and Cartesian derivatives at and near both poles", ({ data, body, mu, referenceRadiusM, c20 }) => {
    expect(data.muM3PerSec2).toBe(mu);
    expect(data.referenceRadiusM).toBe(referenceRadiusM);
    expect(data.Cnm[2]![0]).toBe(c20);
    expect([data.degree, data.order]).toEqual([8, 8]);
    expect(data.Cnm.map((row) => row.length)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(data.Snm.map((row) => row.length)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    if (data.normalization !== "fully-normalized") throw new Error("Expected fully normalized source coefficients");
    const model: HarmonicGravityField = { ...data, normalization: data.normalization, poleAt: () => [0, 0, 1], bodyFixedAxesAt: identityAxes };
    const harmonicPotential: PotentialAt = (point) => referenceHarmonicPotential(model, point);
    const directions: Vec3[] = [[1.1, -0.23, 0.32], [1e-9, -2e-9, 1.1], [1e-9, 2e-9, -1.1], [0, 0, 1.1], [0, 0, -1.1]];
    let maxAccelerationError = 0;
    let maxNonpolarGradientError = 0;
    let maxPolarGradientError = 0;

    for (const [index, [x, y, z]] of directions.entries()) {
      const position: Vec3 = [x * referenceRadiusM, y * referenceRadiusM, z * referenceRadiusM];
      const radius = Math.hypot(...position);
      const accelerationScale = mu / radius ** 2;
      const gradientScale = accelerationScale / radius;
      // Difference the smaller harmonic correction and add the analytic monopole derivatives.
      const h = radius / 2000;
      const result = evaluateHarmonicGravity(model, position, 0);
      expectRelativeClose(result.potentialM2PerSec2, -(mu / radius + harmonicPotential(position)), 1e-14);
      for (const [i, component] of position.entries()) {
        const expectedAcceleration = -accelerationScale * (component / radius) + firstDerivative(harmonicPotential, position, i, h);
        const accelerationError = Math.abs(result.accelerationMPerSec2[i]! - expectedAcceleration);
        expect(accelerationError).toBeLessThan(5e-12 * accelerationScale);
        maxAccelerationError = Math.max(maxAccelerationError, accelerationError);
        for (const [j, other] of position.entries()) {
          const pointMassGradient = gradientScale * (3 * (component / radius) * (other / radius) - Number(i === j));
          const expectedGradient = pointMassGradient + secondDerivative(harmonicPotential, position, i, j, h);
          const gradientError = Math.abs(result.accelerationGradientPerMPerSec2[i]![j]! - expectedGradient);
          expect(gradientError).toBeLessThan(1e-10 * gradientScale);
          if (index === 0) maxNonpolarGradientError = Math.max(maxNonpolarGradientError, gradientError);
          else maxPolarGradientError = Math.max(maxPolarGradientError, gradientError);
        }
      }
    }
    console.info(`${body} max component errors: a ${maxAccelerationError.toExponential(4)} m/s², ∂a/∂r off-pole ${maxNonpolarGradientError.toExponential(4)} s⁻², near/at poles ${maxPolarGradientError.toExponential(4)} s⁻²`);
  });
});
