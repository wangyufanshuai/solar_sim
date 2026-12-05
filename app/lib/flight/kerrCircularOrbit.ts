export type KerrCircularBranch = 1 | -1;

export interface KerrCircularOrbitConstants {
  readonly energy: number;
  readonly angularMomentum: number;
  readonly coordinateAngularVelocity: number;
  readonly precessionFactor: number;
}

/**
 * Closed-form equatorial timelike circular orbit in geometric units M = 1.
 * The branch sign selects the direction of dφ/dt. It is independent of the
 * sign of the dimensionless Kerr spin, so both directions remain explicit.
 */
export function circularOrbitConstants(spin: number, radius: number, branch: KerrCircularBranch): KerrCircularOrbitConstants {
  if (!Number.isFinite(spin) || Math.abs(spin) >= 1 || !(radius > 0)) {
    throw new RangeError("Circular orbit spin and radius are invalid");
  }
  const rootRadius = Math.sqrt(radius);
  const normalizationSquared = radius ** 1.5 - 3 * rootRadius + 2 * branch * spin;
  const precessionSquared = 1 - 3 / radius + (2 * branch * spin) / radius ** 1.5;
  if (!(normalizationSquared > 0) || !(precessionSquared > 0)) {
    throw new RangeError("Circular orbit is not timelike at this radius");
  }
  const normalization = radius ** 0.75 * Math.sqrt(normalizationSquared);
  return {
    energy: (radius ** 1.5 - 2 * rootRadius + branch * spin) / normalization,
    angularMomentum: branch * (radius * radius - 2 * branch * spin * rootRadius + spin * spin) / normalization,
    coordinateAngularVelocity: branch / (radius ** 1.5 + branch * spin),
    precessionFactor: Math.sqrt(precessionSquared),
  };
}

/** Signed gyro rotation relative to the comoving radial direction in one orbit. */
export function circularOrbitPrecession(spin: number, radius: number, branch: KerrCircularBranch): number {
  return branch * 2 * Math.PI * (1 - circularOrbitConstants(spin, radius, branch).precessionFactor);
}
