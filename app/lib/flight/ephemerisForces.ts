import type { EphemerisEvaluator } from "../astro/contract";
import type { InertialFrame, ThirdBodyForce } from "./spacecraftDynamics";

const KILOMETERS_TO_METERS = 1000;

/** Adapt a prepared DE440 evaluator to the SI third-body force interface. */
export function thirdBodyForceFromEphemeris(
  evaluator: Pick<EphemerisEvaluator, "bodyState">,
  bodyId: string,
  centerId: string,
  muM3PerSec2: number,
  frame: InertialFrame = "ICRF",
  distanceSofteningM = 0,
  distanceExclusionRadiusM = 0,
): ThirdBodyForce {
  if (!(muM3PerSec2 >= 0) || !Number.isFinite(muM3PerSec2) || !(distanceSofteningM >= 0) || !Number.isFinite(distanceSofteningM) ||
      !(distanceExclusionRadiusM >= 0) || !Number.isFinite(distanceExclusionRadiusM)) {
    throw new RangeError("Third-body GM and distance boundary parameters must be finite and nonnegative");
  }
  return {
    id: bodyId,
    muM3PerSec2,
    frame,
    stateAt: (tdbSeconds) => {
      const state = evaluator.bodyState(
        bodyId,
        { scale: "TDB", secondsSinceJ2000: tdbSeconds },
        frame,
        { bodyId: centerId },
      );
      return {
        positionM: [
          state.posKm[0] * KILOMETERS_TO_METERS,
          state.posKm[1] * KILOMETERS_TO_METERS,
          state.posKm[2] * KILOMETERS_TO_METERS,
        ],
        velocityMPerSec: [
          state.velKmPerSec[0] * KILOMETERS_TO_METERS,
          state.velKmPerSec[1] * KILOMETERS_TO_METERS,
          state.velKmPerSec[2] * KILOMETERS_TO_METERS,
        ],
      };
    },
    distanceSofteningM,
    distanceExclusionRadiusM,
  };
}
