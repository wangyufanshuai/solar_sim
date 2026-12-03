/**
 * Roadmap 美 12-a: geometry of the Mars arrival close-up (MarsArrivalCloseUp.tsx).
 *
 * - horizonFrame: from a point r (Mars-centred, km) moving with velocity v, the direction of the
 *   horizon straight ahead. The forward horizontal is h = unit(v − (v·r̂) r̂); a ray from r touches
 *   the sphere of radius R at angle α = asin(R / |r|) from the nadir −r̂, so the tangent direction in
 *   the plane of −r̂ and h is t = cos α (−r̂) + sin α h. "up" is r̂ made perpendicular to t.
 * - marsBodyBasis: Mars's body axes in ICRF from the IAU WGCCRE 2009 rotation model
 *   (Archinal et al. 2011): pole α0 = 317.68143 − 0.1061 T, δ0 = 52.88650 − 0.0609 T (degrees,
 *   T in Julian centuries of TDB from J2000), prime meridian W = 176.630 + 350.89198226 d (d in days).
 *   An approximation: the 2015 report's revised constants and periodic terms are not used; the
 *   difference is a fraction of a degree, which only moves the surface map.
 *   The prime meridian points along cos W · Q + sin W · (p × Q), with Q = ẑ × p the ascending node of
 *   Mars's equator on the ICRF equator.
 */
export type Vec3 = readonly [number, number, number];

export const MARS_RADIUS_KM = 3389.5;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: Vec3): Vec3 => scale(a, 1 / Math.sqrt(dot(a, a)));
const rad = (deg: number) => (deg * Math.PI) / 180;

export type HorizonFrame = {
  /** unit vector from the point to Mars's centre */
  nadir: Vec3;
  /** forward horizontal (the velocity with its radial part removed) */
  forward: Vec3;
  /** the ray that grazes the sphere straight ahead */
  tangent: Vec3;
  /** perpendicular to the tangent ray, away from Mars */
  up: Vec3;
  /** asin(R / |r|), Mars's angular radius, radians */
  angularRadius: number;
};

export function horizonFrame(rKm: Vec3, vKmPerSec: Vec3, radiusKm = MARS_RADIUS_KM): HorizonFrame {
  const rn = Math.sqrt(dot(rKm, rKm));
  if (rn <= radiusKm) throw new RangeError("the point is inside the sphere");
  const rHat = scale(rKm, 1 / rn), nadir = scale(rHat, -1);
  const vh = add(vKmPerSec, scale(rHat, -dot(vKmPerSec, rHat)));
  // a purely radial velocity has no forward direction; any horizontal one then serves
  const forward = dot(vh, vh) > 1e-18 ? unit(vh) : unit(cross(rHat, Math.abs(rHat[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  const angularRadius = Math.asin(radiusKm / rn);
  const tangent = add(scale(nadir, Math.cos(angularRadius)), scale(forward, Math.sin(angularRadius)));
  const up = unit(add(rHat, scale(tangent, -dot(rHat, tangent))));
  return { nadir, forward, tangent, up, angularRadius };
}

/** Mars's pole and prime-meridian direction in ICRF at TDB seconds from J2000 (IAU 2009, see above) */
export function marsBodyBasis(tdbS: number): { pole: Vec3; primeMeridian: Vec3; wDeg: number } {
  const d = tdbS / 86400, T = d / 36525;
  const a0 = rad(317.68143 - 0.1061 * T), d0 = rad(52.8865 - 0.0609 * T);
  const pole: Vec3 = [Math.cos(d0) * Math.cos(a0), Math.cos(d0) * Math.sin(a0), Math.sin(d0)];
  const q = unit(cross([0, 0, 1], pole));
  const wDeg = (((176.63 + 350.89198226 * d) % 360) + 360) % 360;
  const w = rad(wDeg);
  const primeMeridian = add(scale(q, Math.cos(w)), scale(cross(pole, q), Math.sin(w)));
  return { pole, primeMeridian, wDeg };
}

/** angle between two vectors, radians */
export const angleBetween = (a: Vec3, b: Vec3) => Math.acos(Math.min(1, Math.max(-1, dot(unit(a), unit(b)))));
