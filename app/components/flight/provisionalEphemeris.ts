/**
 * Roadmap F / C1: geocentric Sun and Moon, and Earth's rotation, for the flight view until F2's
 * DE440 `EphemerisService` replaces this file. Display placeholder only — every function here is a
 * published low-precision approximation, and the view labels it as such.
 *
 * Sun: Astronomical Almanac low-precision formula (accuracy about 0.01° in 1950–2050).
 * Moon: Astronomical Almanac low-precision series (about 0.3° in longitude, 0.2° in latitude,
 *   0.003° in horizontal parallax, so ≈ 0.3 % in distance).
 * Both give ecliptic coordinates of date; they are moved to the J2000 ecliptic by subtracting the
 * general precession in longitude, 1.39697°/century (approximation: the ecliptic's own motion,
 * ≈ 47″/century, is neglected).
 * Earth rotation: IAU 2000 Earth rotation angle with UT1 ≈ TDB − 69.184 s (TT − UTC since 2017,
 * |UT1 − UTC| < 0.9 s and TDB − TT < 2 ms are neglected), about the J2000 pole (precession and
 * nutation of the pole, ≈ 0.3° by 2022, neglected).
 */
import type { Vec3 } from "../../lib/astro/contract";

const D2R = Math.PI / 180;
const sinD = (x: number) => Math.sin(x * D2R);
const cosD = (x: number) => Math.cos(x * D2R);
export const AU_KM = 149597870.7;
export const EARTH_EQUATORIAL_RADIUS_KM = 6378.14;
const PRECESSION_DEG_PER_CENTURY = 1.39697;
const DAY_S = 86400;

export type EclipticOfDate = { lonDeg: number; latDeg: number; distKm: number };

/** Sun, geocentric, ecliptic and equinox of date; `tdbSec` is TDB seconds since J2000 */
export function sunOfDate(tdbSec: number): EclipticOfDate {
  const n = tdbSec / DAY_S;
  const L = 280.46 + 0.9856474 * n;
  const g = 357.528 + 0.9856003 * n;
  const lon = L + 1.915 * sinD(g) + 0.02 * sinD(2 * g);
  const rAu = 1.00014 - 0.01671 * cosD(g) - 0.00014 * cosD(2 * g);
  return { lonDeg: ((lon % 360) + 360) % 360, latDeg: 0, distKm: rAu * AU_KM };
}

/** Moon, geocentric, ecliptic and equinox of date; `tdbSec` is TDB seconds since J2000 */
export function moonOfDate(tdbSec: number): EclipticOfDate {
  const T = tdbSec / DAY_S / 36525;
  const lon = 218.32 + 481267.881 * T
    + 6.29 * sinD(135.0 + 477198.87 * T) - 1.27 * sinD(259.3 - 413335.36 * T)
    + 0.66 * sinD(235.7 + 890534.22 * T) + 0.21 * sinD(269.9 + 954397.74 * T)
    - 0.19 * sinD(357.5 + 35999.05 * T) - 0.11 * sinD(186.5 + 966404.03 * T);
  const lat = 5.13 * sinD(93.3 + 483202.02 * T) + 0.28 * sinD(228.2 + 960400.89 * T)
    - 0.28 * sinD(318.3 + 6003.15 * T) - 0.17 * sinD(217.6 - 407332.21 * T);
  const parallax = 0.9508 + 0.0518 * cosD(135.0 + 477198.87 * T) + 0.0095 * cosD(259.3 - 413335.36 * T)
    + 0.0078 * cosD(235.7 + 890534.22 * T) + 0.0028 * cosD(269.9 + 954397.74 * T);
  return { lonDeg: ((lon % 360) + 360) % 360, latDeg: lat, distKm: EARTH_EQUATORIAL_RADIUS_KM / sinD(parallax) };
}

/** ecliptic of date → J2000 ecliptic Cartesian (km); precession in longitude only (approximate) */
export function toEclipJ2000(e: EclipticOfDate, tdbSec: number): Vec3 {
  const lon = e.lonDeg - PRECESSION_DEG_PER_CENTURY * (tdbSec / DAY_S / 36525);
  return [e.distKm * cosD(e.latDeg) * cosD(lon), e.distKm * cosD(e.latDeg) * sinD(lon), e.distKm * sinD(e.latDeg)];
}

export const sunGeocentricEclipJ2000 = (tdbSec: number) => toEclipJ2000(sunOfDate(tdbSec), tdbSec);
export const moonGeocentricEclipJ2000 = (tdbSec: number) => toEclipJ2000(moonOfDate(tdbSec), tdbSec);

/** TT − UTC = 32.184 s + 37 leap seconds, valid from 2017-01-01 */
export const TT_MINUS_UTC_S = 69.184;

/** Earth rotation angle (rad, [0, 2π)) at TDB seconds since J2000; see the file header for the approximations */
export function earthRotationAngle(tdbSec: number): number {
  const us = tdbSec - TT_MINUS_UTC_S; // UT1 seconds since J2000, approximately
  const du = us / DAY_S;
  // the day fraction from the seconds directly, so whole turns never cost precision
  const frac = (((us % DAY_S) + DAY_S) % DAY_S) / DAY_S + 0.779057273264 + 0.00273781191135448 * du;
  return 2 * Math.PI * (((frac % 1) + 1) % 1);
}
