/**
 * Roadmap S8 ③: the numbers shown by the Mercury and GPS tabs of /flight/gr. Nothing here is a new
 * physics model: each value is read from the existing function that already produces it elsewhere
 * (the atlas relativity sheet, F6), so the panel cannot drift from those values (grPanelValues.test.ts).
 *
 * Mercury: mercuryPrecessionValidation (app/lib/relativityValidation.ts) on the J2000 initial state of
 * SolarSystemPhysics: 1PN advance Δϖ = 6πGM☉/(a(1 − e²)c²) per orbit from the osculating a, e, times
 * the orbits per Julian century. The orbit drawn uses the same osculating a, e and the longitude of
 * perihelion Ω + ω (ecliptic J2000); the plane is drawn face-on (approximation: the 7° inclination is
 * not projected).
 *
 * GPS: gpsGeoidClockRate (app/lib/flight/relativisticFlight.ts, Ashby & Nelson eq. 2.5): orbit-averaged
 * rate of a clock in a circular orbit of radius a relative to a clock on the geoid,
 *   Δf/f = −(3/2)GM⊕/(a c²) + W₀/c².
 * The split shown is that same expression regrouped: gravitational −GM⊕/(a c²) + W₀/c², motion
 * −GM⊕/(2a c²) (the geoid clock's rotation speed is inside W₀).
 */
import { MERCURY_BODY_INDEX, SOLAR_SYSTEM_BODIES } from "../../data/planetsJ2000";
import { gpsGeoidClockRate, SPEED_OF_LIGHT_M_PER_S } from "../../lib/flight/relativisticFlight";
import { heliocentricOsculatingElements, reducedMassMu } from "../../lib/osculatingElements";
import { MERCURY_GR_TARGET_ARCSEC_PER_CENTURY, mercuryPrecessionValidation } from "../../lib/relativityValidation";
import { SolarSystemPhysics } from "../../lib/solarSystemPhysics";

export const JULIAN_CENTURY_S = 100 * 365.25 * 86400;

export type MercuryPanelValues = {
  arcsecPerCentury: number;
  targetArcsecPerCentury: number;
  errorPercent: number;
  arcsecPerOrbit: number;
  orbitsPerCentury: number;
  aM: number;
  e: number;
  perihelionLongitudeDeg: number;
};

export function mercuryPanelValues(): MercuryPanelValues {
  const physics = new SolarSystemPhysics(); // as the atlas (useSolarSystem.ts) builds it
  const v = mercuryPrecessionValidation(physics);
  const sunMass = physics.mass[0] ?? SOLAR_SYSTEM_BODIES[0]!.massKg;
  const mu = reducedMassMu(physics.G, sunMass, physics.mass[MERCURY_BODY_INDEX] ?? SOLAR_SYSTEM_BODIES[MERCURY_BODY_INDEX]!.massKg);
  const el = heliocentricOsculatingElements(physics.posM, physics.velM, 0, MERCURY_BODY_INDEX, mu);
  if (v.status !== "ready" || v.onePnArcsecPerCentury == null || !el) throw new Error("Mercury osculating state unavailable");
  const orbitsPerCentury = JULIAN_CENTURY_S / el.periodSeconds;
  return {
    arcsecPerCentury: v.onePnArcsecPerCentury,
    targetArcsecPerCentury: MERCURY_GR_TARGET_ARCSEC_PER_CENTURY,
    errorPercent: v.errorPercent ?? NaN,
    arcsecPerOrbit: v.onePnArcsecPerCentury / orbitsPerCentury,
    orbitsPerCentury,
    aM: el.a,
    e: el.e,
    perihelionLongitudeDeg: ((el.longitudeAscendingNodeDeg ?? 0) + (el.argumentOfPeriapsisDeg ?? 0)) % 360,
  };
}

export type GpsBudget = {
  radiusM: number;
  /** µs per day, clock in orbit minus clock on the geoid */
  netUsPerDay: number;
  gravityUsPerDay: number;
  motionUsPerDay: number;
  fractionalRate: number;
  /** range error after one day if the offset were not removed, km (c · net) */
  rangeKmPerDay: number;
};

const US_PER_DAY = 86400 * 1e6;

export function gpsBudget(radiusM: number): GpsBudget {
  const r = gpsGeoidClockRate(radiusM);
  const third = r.orbitalRate / 3; // −GM/(2a c²)
  const motion = third;
  const gravity = r.fractionalRate - motion;
  return {
    radiusM,
    netUsPerDay: r.driftUsPerDay,
    gravityUsPerDay: gravity * US_PER_DAY,
    motionUsPerDay: motion * US_PER_DAY,
    fractionalRate: r.fractionalRate,
    rangeKmPerDay: (r.driftUsPerDay * 1e-6 * SPEED_OF_LIGHT_M_PER_S) / 1000,
  };
}

/** radius where the orbiting clock runs at the geoid rate: (3/2)GM/(a c²) = W₀/c² */
export function gpsBreakEvenRadiusM(): number {
  const ref = gpsGeoidClockRate();
  return (1.5 * ref.centralMuM3PerSec2) / (SPEED_OF_LIGHT_M_PER_S ** 2 * ref.geoidPotentialOverC2);
}

/** reference orbits for the GPS chart, circular-orbit radii in m (approximate published values) */
export const GPS_REFERENCE_ORBITS = [
  { id: "iss", label: "国际空间站", radiusM: 6_778_000 },
  { id: "gps", label: "GPS", radiusM: 26_561_750 },
  { id: "galileo", label: "伽利略", radiusM: 29_600_000 },
  { id: "geo", label: "地球静止轨道", radiusM: 42_164_000 },
] as const;
