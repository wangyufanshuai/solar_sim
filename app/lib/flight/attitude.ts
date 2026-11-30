import type { Quaternion, Vec3 } from "../astro/contract";

/** Minimal active rotation taking the craft's +X thrust axis to an inertial direction.
 * Roll is unconstrained; a glTF's model axes are handled by the visual adapter.
 */
export function attitudeForDirection(direction: Vec3): Quaternion {
  const length=Math.hypot(...direction);
  if (!(length > 0) || !Number.isFinite(length)) throw new RangeError("Attitude direction must be finite and nonzero");
  const [x,y,z]=direction.map(value=>value/length) as [number,number,number];
  if (x < -1+1e-14) return [0,1,0,0];
  const q=[0,-z,y,1+x] as const;
  const norm=Math.hypot(...q);
  return q.map(value=>value/norm) as [number,number,number,number];
}

/** Rotate a vector by an active unit quaternion in [x, y, z, w] order. */
export function rotateByQuaternion(q: readonly number[], v: Vec3): Vec3 {
  if (q.length !== 4 || !q.every(Number.isFinite)) throw new RangeError("Quaternion must be finite");
  const norm = Math.hypot(...q);
  if (!(norm > 0)) throw new RangeError("Quaternion must be nonzero");
  const x=q[0]!/norm, y=q[1]!/norm, z=q[2]!/norm, w=q[3]!/norm;
  const tx=2*(y*v[2]-z*v[1]), ty=2*(z*v[0]-x*v[2]), tz=2*(x*v[1]-y*v[0]);
  return [v[0]+w*tx+(y*tz-z*ty), v[1]+w*ty+(z*tx-x*tz), v[2]+w*tz+(x*ty-y*tx)];
}
