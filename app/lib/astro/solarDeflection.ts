import type { Vec3 } from "./contract";

/** First-order static Schwarzschild/PPN solar light-deflection model. */
export const SOLAR_GM_M3_PER_S2 = 132_712_440_041.279419e9;
export const SPEED_OF_LIGHT_M_PER_S = 299_792_458;
export const SOLAR_GRAVITATIONAL_RADIUS_M = SOLAR_GM_M3_PER_S2 / SPEED_OF_LIGHT_M_PER_S ** 2;
export const SOLAR_RADIUS_M = 6.957e8;
export const RAD_TO_ARCSEC = 180 / Math.PI * 3600;

function normalize(vector: Vec3): Vec3 {
  const length = Math.hypot(...vector);
  if (!(length > 0) || !Number.isFinite(length)) throw new RangeError("Direction must be finite and nonzero");
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

function finitePositive(value: number, label: string): number {
  if (!(Number.isFinite(value) && value > 0)) throw new RangeError(`${label} must be positive and finite`);
  return value;
}

/** First-order apparent deflection for a star at infinity and observer distance d. */
export function deflectionRad(apparentElongationRad: number, observerSunDistanceM: number, gamma = 1): number {
  if (!(Number.isFinite(apparentElongationRad) && apparentElongationRad > 0 && apparentElongationRad < Math.PI)) {
    throw new RangeError("Apparent elongation must lie in (0, pi)");
  }
  finitePositive(observerSunDistanceM, "Observer-Sun distance");
  if (!Number.isFinite(gamma)) throw new RangeError("PPN gamma must be finite");
  return (1 + gamma) * (SOLAR_GRAVITATIONAL_RADIUS_M / observerSunDistanceM) /
    Math.tan(apparentElongationRad / 2);
}

/** Solve true elongation + deflection = apparent elongation by Newton iteration. */
export function apparentElongationRad(trueElongationRad: number, observerSunDistanceM: number, gamma = 1): number {
  if (!(Number.isFinite(trueElongationRad) && trueElongationRad > 0 && trueElongationRad < Math.PI)) {
    throw new RangeError("True elongation must lie in (0, pi)");
  }
  finitePositive(observerSunDistanceM, "Observer-Sun distance");
  if (!Number.isFinite(gamma)) throw new RangeError("PPN gamma must be finite");
  const coefficient = (1 + gamma) * SOLAR_GRAVITATIONAL_RADIUS_M / observerSunDistanceM;
  let apparent = trueElongationRad;
  for (let iteration = 0; iteration < 4; iteration += 1) {
    const tangent = Math.tan(apparent / 2);
    const residual = apparent - coefficient / tangent - trueElongationRad;
    const derivative = 1 + coefficient / (2 * Math.sin(apparent / 2) ** 2);
    apparent -= residual / derivative;
    if (!(apparent > 0 && apparent < Math.PI) || !Number.isFinite(apparent)) {
      throw new RangeError("Solar deflection Newton solve left the angular domain");
    }
  }
  return apparent;
}

export function angleBetween(a: Vec3, b: Vec3): number {
  const cross: Vec3 = [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  return Math.atan2(Math.hypot(...cross), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
}

export interface DeflectedStar {
  readonly trueElongation: number;
  readonly apparentElongation: number;
  readonly deflection: number;
  readonly shownDir: Vec3;
}

/** Rotate a catalogue direction away from the Sun for a display-only magnification. */
export function deflectStar(
  starDir: Vec3,
  sunDir: Vec3,
  observerSunDistanceM: number,
  magnify = 1,
  gamma = 1,
): DeflectedStar {
  if (!(Number.isFinite(magnify) && magnify > 0)) throw new RangeError("Deflection magnification must be positive and finite");
  const star = starDir;
  const sun = sunDir;
  if (Math.abs(Math.hypot(...star) - 1) > 1e-10 || Math.abs(Math.hypot(...sun) - 1) > 1e-10) {
    throw new RangeError("Star and Sun directions must be unit vectors");
  }
  const trueElongation = angleBetween(star, sun);
  const apparentElongation = apparentElongationRad(trueElongation, observerSunDistanceM, gamma);
  const deflection = apparentElongation - trueElongation;
  const cosine = star[0] * sun[0] + star[1] * sun[1] + star[2] * sun[2];
  const away = normalize([
    star[0] * cosine - sun[0],
    star[1] * cosine - sun[1],
    star[2] * cosine - sun[2],
  ]);
  const displayAngle = magnify * deflection;
  return {
    trueElongation,
    apparentElongation,
    deflection,
    shownDir: [
      star[0] * Math.cos(displayAngle) + away[0] * Math.sin(displayAngle),
      star[1] * Math.cos(displayAngle) + away[1] * Math.sin(displayAngle),
      star[2] * Math.cos(displayAngle) + away[2] * Math.sin(displayAngle),
    ],
  };
}
