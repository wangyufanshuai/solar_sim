export type Vec3 = readonly [number, number, number];

export interface BodyFixedAxes {
  /** Body-fixed axes expressed as unit vectors in the inertial frame. */
  readonly x: Vec3;
  readonly y: Vec3;
  readonly z: Vec3;
}

export type HarmonicNormalization = "fully-normalized" | "unnormalized";

export interface HarmonicGravitySource {
  readonly name: string;
  readonly sha256?: string;
  /** Source/header orientation caveats are kept with the field instead of inferred. */
  readonly orientationNote?: string;
}

export interface HarmonicGravityField {
  readonly muM3PerSec2: number;
  readonly referenceRadiusM: number;
  readonly degree: number;
  readonly order: number;
  readonly normalization: HarmonicNormalization;
  /** Rows are indexed by degree n, then order m. Missing entries are zero. */
  readonly Cnm: readonly (readonly number[])[];
  /** Rows are indexed by degree n, then order m. Missing entries are zero. */
  readonly Snm: readonly (readonly number[])[];
  /** The body-fixed +Z pole, expressed in inertial axes at the epoch. */
  readonly poleAt: (tdbSeconds: number) => Vec3;
  /**
   * Returns body-fixed +X, +Y, +Z as inertial vectors. The callback is required
   * because a coefficient prefix does not establish the prime meridian or an
   * inertial epoch orientation. The returned axes define both coordinate
   * transforms, so Earth/Moon axes are never silently approximated.
   */
  readonly bodyFixedAxesAt: (tdbSeconds: number) => BodyFixedAxes;
  readonly source?: HarmonicGravitySource;
}

export interface HarmonicGravityEvaluation {
  /** Conventional negative gravitational potential. */
  readonly potentialM2PerSec2: number;
  /** Inertial-frame acceleration, equal to the Cartesian gradient of -potential. */
  readonly accelerationMPerSec2: Vec3;
  /** Cartesian Jacobian d(acceleration_i) / d(position_j) in the inertial frame. */
  readonly accelerationGradientPerMPerSec2: readonly (readonly number[])[];
  readonly bodyFixedPositionM: Vec3;
}

type Gradient3 = [number, number, number];
type Matrix3 = [Gradient3, Gradient3, Gradient3];

interface Jet {
  readonly value: number;
  readonly gradient: Gradient3;
  readonly hessian: Matrix3;
}

type JetTable = Array<Array<Jet | undefined>>;

const ZERO_GRADIENT: Gradient3 = [0, 0, 0];

function zeroMatrix(): Matrix3 {
  return [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
}

function jet(value: number, gradient: Gradient3 = [...ZERO_GRADIENT]): Jet {
  return { value, gradient, hessian: zeroMatrix() };
}

function variable(value: number, axis: number): Jet {
  const gradient: Gradient3 = [...ZERO_GRADIENT];
  gradient[axis] = 1;
  return jet(value, gradient);
}

function add(left: Jet, right: Jet): Jet {
  const gradient: Gradient3 = [0, 0, 0];
  const hessian = zeroMatrix();
  for (let i = 0; i < 3; i += 1) {
    gradient[i] = left.gradient[i]! + right.gradient[i]!;
    for (let j = 0; j < 3; j += 1) {
      hessian[i]![j] = left.hessian[i]![j]! + right.hessian[i]![j]!;
    }
  }
  return { value: left.value + right.value, gradient, hessian };
}

function negate(value: Jet): Jet {
  return scale(value, -1);
}

function subtract(left: Jet, right: Jet): Jet {
  return add(left, negate(right));
}

function scale(value: Jet, factor: number): Jet {
  const gradient: Gradient3 = [0, 0, 0];
  const hessian = zeroMatrix();
  for (let i = 0; i < 3; i += 1) {
    gradient[i] = value.gradient[i]! * factor;
    for (let j = 0; j < 3; j += 1) {
      hessian[i]![j] = value.hessian[i]![j]! * factor;
    }
  }
  return { value: value.value * factor, gradient, hessian };
}

function multiply(left: Jet, right: Jet): Jet {
  const gradient: Gradient3 = [0, 0, 0];
  const hessian = zeroMatrix();
  for (let i = 0; i < 3; i += 1) {
    gradient[i] = left.gradient[i]! * right.value + left.value * right.gradient[i]!;
    for (let j = 0; j < 3; j += 1) {
      hessian[i]![j] = left.hessian[i]![j]! * right.value
        + left.gradient[i]! * right.gradient[j]!
        + left.gradient[j]! * right.gradient[i]!
        + left.value * right.hessian[i]![j]!;
    }
  }
  return { value: left.value * right.value, gradient, hessian };
}

function unary(value: Jet, functionValue: number, firstDerivative: number, secondDerivative: number): Jet {
  const gradient: Gradient3 = [0, 0, 0];
  const hessian = zeroMatrix();
  for (let i = 0; i < 3; i += 1) {
    gradient[i] = firstDerivative * value.gradient[i]!;
    for (let j = 0; j < 3; j += 1) {
      hessian[i]![j] = secondDerivative * value.gradient[i]! * value.gradient[j]!
        + firstDerivative * value.hessian[i]![j]!;
    }
  }
  return { value: functionValue, gradient, hessian };
}

function dot(left: Vec3, right: Vec3): number {
  return left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
}

function norm(value: Vec3): number {
  return Math.hypot(value[0], value[1], value[2]);
}

function finiteVector(value: Vec3, name: string): void {
  if (value.length !== 3 || !value.every(Number.isFinite)) throw new RangeError(`${name} must be a finite three-vector`);
}

function validateAxes(axes: BodyFixedAxes): void {
  const vectors: Vec3[] = [axes.x, axes.y, axes.z];
  vectors.forEach((value, index) => {
    finiteVector(value, `Body-fixed axis ${index}`);
    if (Math.abs(norm(value) - 1) > 1e-10) throw new RangeError("Body-fixed axes must be unit vectors");
  });
  if (Math.abs(dot(axes.x, axes.y)) > 1e-10
    || Math.abs(dot(axes.x, axes.z)) > 1e-10
    || Math.abs(dot(axes.y, axes.z)) > 1e-10) {
    throw new RangeError("Body-fixed axes must be orthogonal");
  }
  const cross: Vec3 = [
    axes.x[1] * axes.y[2] - axes.x[2] * axes.y[1],
    axes.x[2] * axes.y[0] - axes.x[0] * axes.y[2],
    axes.x[0] * axes.y[1] - axes.x[1] * axes.y[0],
  ];
  if (Math.max(...cross.map((value, index) => Math.abs(value - axes.z[index]))) > 1e-10) {
    throw new RangeError("Body-fixed axes must be right-handed");
  }
}

function validateField(field: HarmonicGravityField, tdbSeconds: number): void {
  if (!Number.isFinite(field.muM3PerSec2) || !(field.muM3PerSec2 > 0)) throw new RangeError("GM must be positive and finite");
  if (!Number.isFinite(field.referenceRadiusM) || !(field.referenceRadiusM > 0)) throw new RangeError("Reference radius must be positive and finite");
  if (!Number.isInteger(field.degree) || field.degree < 0) throw new RangeError("Degree must be a nonnegative integer");
  if (!Number.isInteger(field.order) || field.order < 0 || field.order > field.degree) throw new RangeError("Order must lie between zero and degree");
  if (field.normalization !== "fully-normalized" && field.normalization !== "unnormalized") throw new RangeError("Unsupported coefficient normalization");
  if (!Number.isFinite(tdbSeconds)) throw new RangeError("Epoch must be finite");
  for (const rows of [field.Cnm, field.Snm]) {
    rows.forEach((row, n) => row?.forEach((value, m) => {
      if (n > field.degree || m > field.order || !Number.isFinite(value)) throw new RangeError("Coefficient is outside the field or nonfinite");
    }));
  }
}

function normalizationFactor(n: number, m: number, normalization: HarmonicNormalization): number {
  if (normalization === "unnormalized") return 1;
  let factorialRatio = 1;
  for (let k = n - m + 1; k <= n + m; k += 1) factorialRatio /= k;
  return Math.sqrt((m === 0 ? 1 : 2) * (2 * n + 1) * factorialRatio);
}

function coefficient(rows: readonly (readonly number[])[], n: number, m: number): number {
  return rows[n]?.[m] ?? 0;
}

function transformVector(axes: BodyFixedAxes, vector: Vec3): Vec3 {
  return [
    axes.x[0] * vector[0] + axes.y[0] * vector[1] + axes.z[0] * vector[2],
    axes.x[1] * vector[0] + axes.y[1] * vector[1] + axes.z[1] * vector[2],
    axes.x[2] * vector[0] + axes.y[2] * vector[1] + axes.z[2] * vector[2],
  ];
}

function transformPositionToBodyFixed(axes: BodyFixedAxes, position: Vec3): Vec3 {
  return [dot(axes.x, position), dot(axes.y, position), dot(axes.z, position)];
}

function transformHessianToInertial(axes: BodyFixedAxes, bodyHessian: Matrix3): Matrix3 {
  const columns: Vec3[] = [axes.x, axes.y, axes.z];
  return Array.from({ length: 3 }, (_, i) =>
    Array.from({ length: 3 }, (_, j) =>
      columns.reduce((sum, left, p) =>
        columns.reduce((inner, right, q) => inner + left[i] * bodyHessian[p]![q]! * right[j], sum), 0),
    ),
  ) as Matrix3;
}

function evaluatePositivePotential(field: HarmonicGravityField, position: Vec3): Jet {
  const x = variable(position[0], 0);
  const y = variable(position[1], 1);
  const z = variable(position[2], 2);
  const radiusSquared = add(add(multiply(x, x), multiply(y, y)), multiply(z, z));
  if (!(radiusSquared.value > 0)) throw new RangeError("Gravity position must be outside the origin");
  const inverseRadius = unary(
    radiusSquared,
    radiusSquared.value ** -0.5,
    -0.5 * radiusSquared.value ** -1.5,
    0.75 * radiusSquared.value ** -2.5,
  );
  const inverseRadiusSquared = multiply(inverseRadius, inverseRadius);
  const inverseRadiusCubed = multiply(inverseRadiusSquared, inverseRadius);
  const cosine: JetTable = Array.from({ length: field.degree + 1 }, () => []);
  const sine: JetTable = Array.from({ length: field.degree + 1 }, () => []);
  cosine[0]![0] = inverseRadius;
  sine[0]![0] = jet(0);
  if (field.degree >= 1) {
    cosine[1]![0] = multiply(z, inverseRadiusCubed);
    sine[1]![0] = jet(0);
    cosine[1]![1] = multiply(x, inverseRadiusCubed);
    sine[1]![1] = multiply(y, inverseRadiusCubed);
  }
  for (let n = 2; n <= field.degree; n += 1) {
    for (let m = 0; m <= n; m += 1) {
      if (m === n) {
        cosine[n]![m] = scale(
          multiply(
            subtract(multiply(x, cosine[n - 1]![n - 1]!), multiply(y, sine[n - 1]![n - 1]!)),
            inverseRadiusSquared,
          ),
          2 * n - 1,
        );
        sine[n]![m] = scale(
          multiply(
            add(multiply(x, sine[n - 1]![n - 1]!), multiply(y, cosine[n - 1]![n - 1]!)),
            inverseRadiusSquared,
          ),
          2 * n - 1,
        );
        continue;
      }
      const numeratorCosine = scale(multiply(z, cosine[n - 1]![m]!), 2 * n - 1);
      const numeratorSine = scale(multiply(z, sine[n - 1]![m]!), 2 * n - 1);
      const lowerCosine = n - 2 >= m
        ? scale(cosine[n - 2]![m]!, n + m - 1)
        : jet(0);
      const lowerSine = n - 2 >= m
        ? scale(sine[n - 2]![m]!, n + m - 1)
        : jet(0);
      cosine[n]![m] = scale(
        multiply(subtract(numeratorCosine, lowerCosine), inverseRadiusSquared),
        1 / (n - m),
      );
      sine[n]![m] = scale(
        multiply(subtract(numeratorSine, lowerSine), inverseRadiusSquared),
        1 / (n - m),
      );
    }
  }

  const sourceCentralCoefficient = field.Cnm[0]?.[0] ?? 0;
  const centralCoefficient = sourceCentralCoefficient === 0 ? 1 : sourceCentralCoefficient;
  let potential = scale(cosine[0]![0]!, centralCoefficient);
  for (let n = 1; n <= field.degree; n += 1) {
    const radialScale = field.referenceRadiusM ** n;
    const maximumOrder = Math.min(n, field.order);
    for (let m = 0; m <= maximumOrder; m += 1) {
      const factor = normalizationFactor(n, m, field.normalization) * radialScale;
      const c = coefficient(field.Cnm, n, m);
      const s = coefficient(field.Snm, n, m);
      if (c !== 0) potential = add(potential, scale(cosine[n]![m]!, factor * c));
      if (s !== 0) potential = add(potential, scale(sine[n]![m]!, factor * s));
    }
  }
  return scale(potential, field.muM3PerSec2);
}

export function evaluateHarmonicGravity(
  field: HarmonicGravityField,
  positionM: Vec3,
  tdbSeconds: number,
): HarmonicGravityEvaluation {
  validateField(field, tdbSeconds);
  finiteVector(positionM, "Gravity position");
  const axes = field.bodyFixedAxesAt(tdbSeconds);
  validateAxes(axes);
  const pole = field.poleAt(tdbSeconds);
  finiteVector(pole, "Gravity pole");
  if (Math.abs(norm(pole) - 1) > 1e-10 || Math.max(...pole.map((value, index) => Math.abs(value - axes.z[index]))) > 1e-10) {
    throw new RangeError("Gravity pole must equal the body-fixed +Z axis");
  }
  const bodyFixedPosition = transformPositionToBodyFixed(axes, positionM);
  const positivePotential = evaluatePositivePotential(field, bodyFixedPosition);
  const bodyAcceleration: Vec3 = [
    positivePotential.gradient[0],
    positivePotential.gradient[1],
    positivePotential.gradient[2],
  ];
  const inertialAcceleration = transformVector(axes, bodyAcceleration);
  const inertialGradient = transformHessianToInertial(axes, positivePotential.hessian);
  const output: HarmonicGravityEvaluation = {
    potentialM2PerSec2: -positivePotential.value,
    accelerationMPerSec2: inertialAcceleration,
    accelerationGradientPerMPerSec2: inertialGradient,
    bodyFixedPositionM: bodyFixedPosition,
  };
  if (!Number.isFinite(output.potentialM2PerSec2)
    || !output.accelerationMPerSec2.every(Number.isFinite)
    || !output.accelerationGradientPerMPerSec2.flat().every(Number.isFinite)) {
    throw new RangeError("Harmonic gravity evaluation is nonfinite");
  }
  return output;
}
