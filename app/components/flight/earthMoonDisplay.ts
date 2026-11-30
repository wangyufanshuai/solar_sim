/**
 * Roadmap F7-c: display math for /flight/earth-moon, the Earth–Moon CR3BP view of Codex's southern
 * L2 9:2 NRHO (app/lib/flight/cr3bp.ts, fixture earth-moon-cr3bp.json).
 *
 * Frames. "rotating" is the CR3BP synodic frame (x from the barycentre toward the Moon, z along the
 * model orbit's angular momentum), in which Earth, Moon and the L points are fixed and the NRHO is a
 * closed loop. "inertial" is the non-rotating frame that coincides with the rotating one at the
 * reference epoch: a point (x, y, z) of the rotating frame at canonical time t is at Rz(t)·(x, y, z),
 * since the model's mean motion is 1 rad per time unit. Its axes are the fixture's `epochIcrfAxes`
 * expressed in ICRF, so displayInertialToIcrfKm reproduces the fixture's `positionIcrfKm` (tested);
 * the page draws it with the model orbit plane horizontal rather than in ICRF orientation.
 *
 * Interpolation. The fixture gives one period at 513 equally spaced instants. Interpolating those
 * directly is too coarse at perilune, where the craft turns ~0.6 rad per fixture interval (cubic
 * Hermite: Jacobi error 5×10⁻³). The flight library decodes a precomputed DOP853 period and samples
 * it with the same quintic interpolation. Error bounds against a tighter DOP853 run are in
 * earthMoonDisplay.test.ts. One period closes to 0.125 mm.
 *
 * Scene units: 1 unit = KM_PER_UNIT km, origin at the model Earth–Moon barycentre.
 */
import fixture from "../../lib/flight/fixtures/earth-moon-cr3bp.json";
import type { Cr3bpIcrfAxes, EarthMoonCr3bpReplay } from "../../lib/flight/cr3bp";
import { nrhoRotatingState } from "../../lib/flight/nrhoPlayback";

export { cr3bpAcceleration, DENSE_PER_SAMPLE } from "../../lib/flight/nrhoDenseTable";
export { nrhoRotatingState, type NrhoState } from "../../lib/flight/nrhoPlayback";

export type Vec3 = readonly [number, number, number];
export type EarthMoonFrame = "rotating" | "inertial";

export const EARTH_MOON_REPLAY = fixture as unknown as EarthMoonCr3bpReplay;
export const KM_PER_UNIT = 1000;
/** the time slider spans this many NRHO periods (≈ 59.06 days, the 9:2 cycle's nine revolutions) */
export const NRHO_REVOLUTIONS_SHOWN = 9;
/** sub-points per fixture interval for the drawn polyline; its chord sag, largest at perilune, is bounded in the test */
export const PATH_SUBDIVISIONS = 16;
export function rotateAboutZ([x, y, z]: Vec3, theta: number): Vec3 {
  const c = Math.cos(theta), s = Math.sin(theta);
  return [c * x - s * y, s * x + c * y, z];
}

/** rotation angle of the rotating frame relative to the drawn frame at canonical time t */
export function frameAngle(frame: EarthMoonFrame, t: number): number {
  return frame === "inertial" ? t : 0;
}

/** a rotating-frame position (DU) drawn in `frame` at canonical time t, in km */
export function toDisplayKm(replay: EarthMoonCr3bpReplay, posDu: Vec3, t: number, frame: EarthMoonFrame): Vec3 {
  const [x, y, z] = rotateAboutZ(posDu, frameAngle(frame, t));
  const du = replay.parameters.distanceKm;
  return [x * du, y * du, z * du];
}

/** inertial display coordinates (km) to ICRF km about the model barycentre */
export function displayInertialToIcrfKm([a, b, c]: Vec3, axes: Cr3bpIcrfAxes): Vec3 {
  const [i, j, k] = axes;
  return [a * i[0] + b * j[0] + c * k[0], a * i[1] + b * j[1] + c * k[1], a * i[2] + b * j[2] + c * k[2]];
}

/**
 * The NRHO path in scene units: in the rotating frame one closed period, in the inertial frame
 * `revolutions` periods from t = 0; `times` holds each vertex's canonical time.
 */
export function nrhoPath(replay: EarthMoonCr3bpReplay, frame: EarthMoonFrame, revolutions = NRHO_REVOLUTIONS_SHOWN): { positions: Float32Array; times: Float32Array } {
  const intervals = replay.nrho.samples.length - 1;
  const period = replay.nrho.periodNormalized;
  const revs = frame === "rotating" ? 1 : revolutions;
  const n = revs * intervals * PATH_SUBDIVISIONS + 1;
  const positions = new Float32Array(n * 3);
  const times = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const t = (k / (n - 1)) * revs * period;
    const p = toDisplayKm(replay, nrhoRotatingState(replay, t).pos, t, frame);
    positions[3 * k] = p[0] / KM_PER_UNIT;
    positions[3 * k + 1] = p[1] / KM_PER_UNIT;
    positions[3 * k + 2] = p[2] / KM_PER_UNIT;
    times[k] = t;
  }
  return { positions, times };
}

export type NrhoReadout = {
  revolution: number;
  moonDistanceKm: number;
  earthDistanceKm: number;
  rotatingSpeedKmPerSec: number;
  inertialSpeedKmPerSec: number;
  /** Jacobi constant C = 2Ω − v² of the interpolated state (constant along an exact model orbit) */
  jacobiFromInterpolation: number;
};

export function nrhoReadout(replay: EarthMoonCr3bpReplay, t: number): NrhoReadout {
  const { pos, vel } = nrhoRotatingState(replay, t);
  const mu = replay.parameters.massParameter;
  const du = replay.parameters.distanceKm, vu = replay.parameters.velocityUnitKmPerSec;
  const [x, y, z] = pos;
  const rE = Math.hypot(x + mu, y, z), rM = Math.hypot(x - 1 + mu, y, z);
  // inertial velocity = rotating velocity + ω × r with ω = ẑ (the frame rotation is the same for any orientation)
  const vin: Vec3 = [vel[0] - y, vel[1] + x, vel[2]];
  const v2 = vel[0] ** 2 + vel[1] ** 2 + vel[2] ** 2;
  return {
    revolution: Math.floor(t / replay.nrho.periodNormalized) + 1,
    moonDistanceKm: rM * du,
    earthDistanceKm: rE * du,
    rotatingSpeedKmPerSec: Math.sqrt(v2) * vu,
    inertialSpeedKmPerSec: Math.hypot(...vin) * vu,
    jacobiFromInterpolation: x * x + y * y + 2 * ((1 - mu) / rE + mu / rM) - v2,
  };
}

export const daysFromCanonical = (replay: EarthMoonCr3bpReplay, t: number) => (t * replay.parameters.timeUnitS) / 86400;
export const canonicalFromDays = (replay: EarthMoonCr3bpReplay, days: number) => (days * 86400) / replay.parameters.timeUnitS;
