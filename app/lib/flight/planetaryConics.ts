import type { Vec3 } from "../astro/contract";

export function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale(v: Vec3, factor: number): Vec3 {
  return [v[0] * factor, v[1] * factor, v[2] * factor];
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function norm(v: Vec3): number {
  return Math.hypot(...v);
}

export function unit(v: Vec3): Vec3 {
  const length = norm(v);
  if (!(length > 0 && Number.isFinite(length))) throw new RangeError("Expected a finite nonzero direction");
  return scale(v, 1 / length);
}

export function osculatingConic(r: Vec3, v: Vec3, mu: number) {
  const distance = norm(r);
  if (!(distance > 0 && mu > 0) || ![distance, ...v, mu].every(Number.isFinite)) {
    throw new RangeError("Expected a finite planet-relative state and positive GM");
  }
  const h = cross(r, v);
  const eccentricityVector = subtract(scale(cross(v, h), 1 / mu), scale(r, 1 / distance));
  return {
    specificEnergyKm2PerSec2: dot(v, v) / 2 - mu / distance,
    eccentricity: norm(eccentricityVector),
    eccentricityVector,
    h,
  };
}

export function boundOrbitElements(r: Vec3, v: Vec3, mu: number) {
  const { specificEnergyKm2PerSec2, eccentricity, eccentricityVector, h } = osculatingConic(r, v, mu);
  if (!(specificEnergyKm2PerSec2 < 0 && eccentricity < 1 && norm(h) > 0)) {
    throw new RangeError("Expected a bound nonradial orbit");
  }
  const semimajorAxisKm = -mu / (2 * specificEnergyKm2PerSec2);
  return {
    semimajorAxisKm,
    eccentricity,
    eccentricityVector,
    inclinationDeg: Math.atan2(Math.hypot(h[0], h[1]), h[2]) * 180 / Math.PI,
    angularMomentumDirection: unit(h),
    periapsisRadiusKm: semimajorAxisKm * (1 - eccentricity),
    apoapsisRadiusKm: semimajorAxisKm * (1 + eccentricity),
    periodS: 2 * Math.PI * Math.sqrt(semimajorAxisKm ** 3 / mu),
  };
}

/** Two-body osculating B-plane of an inbound state. S follows the incoming velocity. */
export function incomingBPlane(r: Vec3, v: Vec3, mu: number, pole: Vec3) {
  const { specificEnergyKm2PerSec2, eccentricity, eccentricityVector, h } = osculatingConic(r, v, mu);
  const radialProduct = dot(r, v);
  if (!(radialProduct < 0 && specificEnergyKm2PerSec2 > 0 && eccentricity > 1 && norm(h) > 0)) {
    throw new RangeError("Expected an inbound hyperbolic state");
  }
  const periapsisDirection = unit(eccentricityVector);
  const transverse = cross(unit(h), periapsisDirection);
  const sHat = unit(add(scale(periapsisDirection, 1 / eccentricity),
    scale(transverse, Math.sqrt((eccentricity - 1) * (eccentricity + 1)) / eccentricity)));
  const tHat = unit(cross(sHat, pole));
  const rHat = cross(sHat, tHat);
  const excessSpeedKmPerSec = Math.sqrt(2 * specificEnergyKm2PerSec2);
  const bVectorKm = scale(cross(sHat, h), 1 / excessSpeedKmPerSec);
  const semimajorMagnitudeKm = mu / (excessSpeedKmPerSec ** 2);
  const sinhAnomaly = radialProduct / (eccentricity * Math.sqrt(mu * semimajorMagnitudeKm));
  return {
    sHat, tHat, rHat, bVectorKm,
    bDotTKm: dot(bVectorKm, tHat),
    bDotRKm: dot(bVectorKm, rHat),
    periapsisRadiusKm: dot(h, h) / (mu * (1 + eccentricity)),
    secondsToPeriapsis: Math.sqrt(semimajorMagnitudeKm ** 3 / mu) *
      (Math.asinh(sinhAnomaly) - eccentricity * sinhAnomaly),
    excessSpeedKmPerSec,
  };
}

/** Evaluate the incoming Kepler conic of a +T, zero-R target at elapsed time from its periapsis. */
export function hyperbolicApproachPosition(
  sHat: Vec3, excessSpeed: number, periapsisRadius: number, mu: number, pole: Vec3, sincePeriapsisS: number,
): Vec3 {
  if (!(excessSpeed > 0 && periapsisRadius > 0 && mu > 0 && sincePeriapsisS <= 0) ||
    ![excessSpeed, periapsisRadius, mu, sincePeriapsisS].every(Number.isFinite)) {
    throw new RangeError("Invalid incoming Kepler conic");
  }
  const axis = unit(sHat);
  const tHat = unit(cross(axis, pole));
  const normal = cross(tHat, axis);
  const lateral = cross(normal, axis);
  const semimajorMagnitude = mu / (excessSpeed ** 2);
  const eccentricity = 1 + periapsisRadius / semimajorMagnitude;
  const shape = Math.sqrt((eccentricity - 1) * (eccentricity + 1));
  const pHat = scale(subtract(axis, scale(lateral, shape)), 1 / eccentricity);
  const qHat = cross(normal, pHat);
  const meanAnomaly = sincePeriapsisS * Math.sqrt(mu / semimajorMagnitude ** 3);
  let anomaly = Math.asinh(meanAnomaly / eccentricity);
  for (let iteration = 0; iteration < 30; iteration++) {
    const correction = (eccentricity * Math.sinh(anomaly) - anomaly - meanAnomaly) /
      (eccentricity * Math.cosh(anomaly) - 1);
    anomaly -= correction;
    if (Math.abs(correction) < 1e-13) {
      return scale(add(scale(pHat, eccentricity - Math.cosh(anomaly)),
        scale(qHat, shape * Math.sinh(anomaly))), semimajorMagnitude);
    }
  }
  throw new RangeError("Hyperbolic Kepler solve did not converge");
}
