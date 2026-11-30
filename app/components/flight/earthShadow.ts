/**
 * Roadmap F4-e: geometry of Earth's shadow cones, for the display schematic on /flight.
 *
 * Same geometry as Codex's eclipse events (`app/lib/flight/eclipseEvents.ts`): spherical Earth and
 * Sun, finite solar disc, straight-line light (no refraction, no light-time). In a frame with Earth
 * at the origin and +x pointing away from the Sun, at Sun distance d:
 * - umbra: the cone of the external tangents, apex at x = L_u = R_E·d / (R_S − R_E), half-angle
 *   β with sin β = R_E / L_u; it touches Earth on the circle x = R_E·sin β, radius R_E·cos β.
 * - penumbra: the cone of the internal tangents, apex on the Sun side at x = −L_p,
 *   L_p = R_E·d / (R_S + R_E), half-angle α with sin α = R_E / L_p; it touches Earth on the circle
 *   x = −R_E·sin α, radius R_E·cos α, and widens behind Earth.
 * Behind the umbra apex the antumbra continues (not drawn). The cones are drawn as wireframes, from
 * their tangent circle to the umbra apex. The Sun distance is held at one value for the replay
 * (it changes by about 3% over a year, far less over a replay).
 */
export const SUN_RADIUS_KM = 695700;
export const EARTH_SHADOW_RADIUS_KM = 6378.137;

export type ShadowCones = {
  /** umbra apex distance behind Earth, km */
  umbraLengthKm: number;
  /** penumbra apex distance in front of Earth (Sun side), km */
  penumbraApexKm: number;
  /** half-angles, rad */
  umbraHalfAngle: number;
  penumbraHalfAngle: number;
};

export function shadowCones(sunDistanceKm: number, rSun = SUN_RADIUS_KM, rEarth = EARTH_SHADOW_RADIUS_KM): ShadowCones {
  const umbraLengthKm = (rEarth * sunDistanceKm) / (rSun - rEarth);
  const penumbraApexKm = (rEarth * sunDistanceKm) / (rSun + rEarth);
  return {
    umbraLengthKm,
    penumbraApexKm,
    umbraHalfAngle: Math.asin(rEarth / umbraLengthKm),
    penumbraHalfAngle: Math.asin(rEarth / penumbraApexKm),
  };
}

/** radius of each cone at distance x behind Earth (x along the anti-Sun axis, km); umbra 0 past its apex */
export function coneRadiiAt(c: ShadowCones, xKm: number): { umbraKm: number; penumbraKm: number } {
  return {
    umbraKm: Math.max(0, (c.umbraLengthKm - xKm) * Math.tan(c.umbraHalfAngle)),
    penumbraKm: (xKm + c.penumbraApexKm) * Math.tan(c.penumbraHalfAngle),
  };
}

/**
 * Line-segment vertices (x, y, z pairs, km, +x away from the Sun) of both cones: `generators` lines
 * along each cone from its tangent circle on Earth to x = umbra length, and rings at `ringsKm`.
 */
export function shadowConeSegments(
  c: ShadowCones,
  generators: number,
  ringsKm: readonly number[],
  ringSides = 64,
  rEarth = EARTH_SHADOW_RADIUS_KM,
): { umbra: Float32Array; penumbra: Float32Array } {
  const L = c.umbraLengthKm;
  const build = (x0: number, r0: number, x1: number, r1: number, radiusAt: (x: number) => number) => {
    const out: number[] = [];
    for (let i = 0; i < generators; i++) {
      const a = (2 * Math.PI * i) / generators, ca = Math.cos(a), sa = Math.sin(a);
      out.push(x0, r0 * ca, r0 * sa, x1, r1 * ca, r1 * sa);
    }
    for (const x of ringsKm) {
      const r = radiusAt(x);
      if (r <= 0) continue;
      for (let i = 0; i < ringSides; i++) {
        const a0 = (2 * Math.PI * i) / ringSides, a1 = (2 * Math.PI * (i + 1)) / ringSides;
        out.push(x, r * Math.cos(a0), r * Math.sin(a0), x, r * Math.cos(a1), r * Math.sin(a1));
      }
    }
    return new Float32Array(out);
  };
  const sb = Math.sin(c.umbraHalfAngle), sa = Math.sin(c.penumbraHalfAngle);
  return {
    umbra: build(rEarth * sb, rEarth * Math.cos(c.umbraHalfAngle), L, 0, (x) => coneRadiiAt(c, x).umbraKm),
    penumbra: build(-rEarth * sa, rEarth * Math.cos(c.penumbraHalfAngle), L, coneRadiiAt(c, L).penumbraKm, (x) => coneRadiiAt(c, x).penumbraKm),
  };
}
