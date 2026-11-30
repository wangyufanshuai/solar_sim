/**
 * North-pole directions of solar-system bodies in the scene frame (heliocentric
 * J2000 ecliptic: +Z = ecliptic north, +X = vernal equinox).
 *
 * Source: IAU WGCCRE 2015 report (Archinal et al. 2018), pole right ascension α0
 * and declination δ0 at J2000.0 in ICRF. Only the constant terms are used; the
 * slow precession terms (≤ ~0.1°/century for the planets) and the Moon's and
 * satellites' periodic terms are dropped, an approximation that is invisible at
 * display scale. The equatorial direction is rotated to the ecliptic by the
 * J2000 obliquity ε = 23.439291°.
 *
 * Convention: the IAU "north" pole lies on the north side of the invariable plane,
 * so Venus, Uranus and Pluto (retrograde rotators) spin clockwise about it.
 */
import * as THREE from "three";

const OBLIQUITY_J2000_RAD = (23.439291111 * Math.PI) / 180;

/** [α0, δ0] in degrees (ICRF, J2000.0). */
export const IAU_POLE_RA_DEC_DEG: Readonly<Record<string, readonly [number, number]>> = {
  sun: [286.13, 63.87],
  mercury: [281.0103, 61.4155],
  venus: [272.76, 67.16],
  earth: [0, 90],
  moon: [269.9949, 66.5392],
  mars: [317.269202, 54.432516],
  jupiter: [268.056595, 64.495303],
  saturn: [40.589, 83.537],
  uranus: [257.311, -15.175],
  neptune: [299.36, 43.46],
  pluto: [132.993, -6.163],
  ceres: [291.418, 66.764],
  io: [268.05, 64.5],
  europa: [268.08, 64.51],
  ganymede: [268.2, 64.57],
  callisto: [268.72, 64.83],
  titan: [39.4827, 83.4279],
  enceladus: [40.66, 83.52],
  mimas: [40.66, 83.52],
  tethys: [40.66, 83.52],
};

/** Unit pole vector in the scene's ecliptic frame, or null for bodies without data. */
export function bodyPoleEcliptic(id: string, target = new THREE.Vector3()): THREE.Vector3 | null {
  const p = IAU_POLE_RA_DEC_DEG[id];
  if (!p) return null;
  const a = (p[0] * Math.PI) / 180;
  const d = (p[1] * Math.PI) / 180;
  const x = Math.cos(d) * Math.cos(a);
  const y = Math.cos(d) * Math.sin(a);
  const z = Math.sin(d);
  const c = Math.cos(OBLIQUITY_J2000_RAD);
  const s = Math.sin(OBLIQUITY_J2000_RAD);
  return target.set(x, c * y + s * z, -s * y + c * z).normalize();
}

/** Rotation taking the mesh's local +Y (its spin axis) onto the body's pole; identity if unknown. */
export function bodyPoleQuaternion(id: string, target = new THREE.Quaternion()): THREE.Quaternion {
  const pole = bodyPoleEcliptic(id);
  return pole ? target.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pole) : target.identity();
}

/**
 * Photographic view direction (unit, from the body toward the camera) for a focus shot:
 * the camera sits `elevationRad` above the body's equator and `phaseAzimuthRad` away
 * from the sub-solar meridian, so the disc is mostly lit with a visible terminator.
 * `sunDir` is the unit vector from the body toward the Sun.
 */
export function bodyFocusViewDirection(
  pole: THREE.Vector3,
  sunDir: THREE.Vector3,
  phaseAzimuthRad: number,
  elevationRad: number,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  const h = sunDir.clone().addScaledVector(pole, -sunDir.dot(pole));
  if (h.lengthSq() < 1e-10) h.set(1, 0, 0).addScaledVector(pole, -pole.x); // Sun over the pole
  if (h.lengthSq() < 1e-10) h.set(0, 0, 1).addScaledVector(pole, -pole.z);
  h.normalize().applyAxisAngle(pole, phaseAzimuthRad);
  return target.copy(h).multiplyScalar(Math.cos(elevationRad)).addScaledVector(pole, Math.sin(elevationRad)).normalize();
}
