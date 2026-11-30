import { mul, transpose, type Mat3 } from "../skyFrame";
import type { Quaternion, StateVector, Vec3 } from "./contract";

export type InertialFrame = "ICRF" | "ECLIPJ2000";

/** Fixed SPICE ECLIPJ2000 obliquity, IAU 1976, in radians. */
export const ECLIPJ2000_OBLIQUITY = 84381.448 * Math.PI / (180 * 3600);
const cosine = Math.cos(ECLIPJ2000_OBLIQUITY);
const sine = Math.sin(ECLIPJ2000_OBLIQUITY);
const ECLIPTIC_FROM_ICRF: Mat3 = [1, 0, 0, 0, cosine, sine, 0, -sine, cosine];
const ICRF_FROM_ECLIPTIC = transpose(ECLIPTIC_FROM_ICRF);

/** Rotate a geometric vector between the two fixed inertial frames. */
export function transformInertialVector(vector: Vec3, from: InertialFrame, to: InertialFrame): Vec3 {
  if (from === to) return [...vector];
  return mul(to === "ECLIPJ2000" ? ECLIPTIC_FROM_ICRF : ICRF_FROM_ECLIPTIC, [...vector]);
}

/** Active quaternion for the same fixed rotation, in [x,y,z,w] order. */
export function inertialFrameQuaternion(from: InertialFrame, to: InertialFrame): Quaternion {
  if (from === to) return [0, 0, 0, 1];
  const halfAngle = (to === "ECLIPJ2000" ? -1 : 1) * ECLIPJ2000_OBLIQUITY / 2;
  return [Math.sin(halfAngle), 0, 0, Math.cos(halfAngle)];
}

/** Fixed-frame state rotation, retaining the reference centre and TDB epoch. */
export function transformInertialState(state: StateVector, to: InertialFrame): StateVector {
  if (state.frame !== "ICRF" && state.frame !== "ECLIPJ2000") {
    throw new RangeError("Inertial state rotation requires ICRF or ECLIPJ2000 input");
  }
  return {
    ...state,
    frame: to,
    posKm: transformInertialVector(state.posKm, state.frame, to),
    velKmPerSec: transformInertialVector(state.velKmPerSec, state.frame, to),
  };
}
