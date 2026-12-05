import type { EphemerisEvaluator, Vec3 } from "../astro/contract";
import { APOLLO_FREE_RETURN_RADII_KM, type ApolloFreeReturnFixture } from "./apolloFreeReturn";
import { buildApolloFreeReturnHighFidelityRequest } from "./apolloFreeReturnHighFidelity";
import { solveTargetedMission } from "./missionTargeting";
import { integrateSpacecraftTrajectory, type SpacecraftInitialState } from "./spacecraftDynamics";

const origin: Vec3 = [0, 0, 0];
const integrator = {
  maxStepS: 30,
  relativeTolerance: 2e-14,
  absoluteTolerance: [1e-6, 1e-6, 1e-6, 1e-9, 1e-9, 1e-9, 1e-9],
};

export function apsisObservables(
  positionKm: Vec3,
  velocityKmPerSec: Vec3,
  radiusKm: number,
  centerKm: Vec3 = origin,
  centerVelocityKmPerSec: Vec3 = origin,
): [altitudeKm: number, radialSpeedMPerSec: number] {
  const relativePosition = positionKm.map((value, i) => value - centerKm[i]!);
  const distance = Math.hypot(...relativePosition);
  if (!(distance > 0) || !Number.isFinite(distance)) throw new RangeError("Invalid apsis distance");
  const dot = relativePosition.reduce((sum, value, i) =>
    sum + value * (velocityKmPerSec[i]! - centerVelocityKmPerSec[i]!), 0);
  return [distance - radiusKm, 1000 * dot / distance];
}

export function applyApolloTliCorrection(state: SpacecraftInitialState, deltaVMPerSec: Vec3): SpacecraftInitialState {
  const [vx, vy, vz] = state.velocityMPerSec;
  const [dx, dy, dz] = deltaVMPerSec;
  return { ...state, velocityMPerSec: [vx + dx, vy + dy, vz + dz] };
}

export interface ApolloFreeReturnApsisSeed {
  readonly deltaVMPerSec: Vec3;
  readonly lunarTimeS: number;
  readonly earthTimeS: number;
}

/** Solve the two altitudes and two zero-radial-speed conditions with free event times.
 * The seed fixes the Z correction, selecting one member of the local solution family.
 */
export async function targetApolloFreeReturnApsides(
  replay: ApolloFreeReturnFixture,
  ephemeris: Pick<EphemerisEvaluator, "bodyState">,
  seed: ApolloFreeReturnApsisSeed,
) {
  const base = buildApolloFreeReturnHighFidelityRequest(replay, ephemeris);
  const [vx, vy, vz] = seed.deltaVMPerSec;
  const { lunarTimeS, earthTimeS } = seed;
  const lunarWindowS = Math.min(3600, lunarTimeS / 2, (earthTimeS - lunarTimeS) / 3);
  if (!(lunarWindowS > 0)) throw new RangeError("Expected positive, ordered apsis seed times");
  const { earth, moon } = APOLLO_FREE_RETURN_RADII_KM;
  const goals = [
    { name: "lunar altitude", unit: "km", target: replay.design.target.lunarPeriluneAltitudeKm, tolerance: 1e-5 },
    { name: "lunar radial speed", unit: "m/s", target: 0, tolerance: 1e-5 },
    { name: "Earth altitude", unit: "km", target: replay.design.target.vacuumEarthPerigeeAltitudeKm, tolerance: 1e-5 },
    { name: "Earth radial speed", unit: "m/s", target: 0, tolerance: 1e-5 },
  ];
  const propagate = (deltaVMPerSec: Vec3, sampleTimesS: readonly number[]) =>
    integrateSpacecraftTrajectory({
      ...base,
      craftId: "apollo-free-return-de440",
      initialState: applyApolloTliCorrection(base.initialState, deltaVMPerSec),
      sampleTimesS,
      integrator,
      geometricEvents: [{ kind: "periapsis", label: "earth-periapsis" }],
    });
  const targeting = await solveTargetedMission(
    ([dx, dy, lunarTime, earthTime]) => {
      const { trajectory } = propagate([dx!, dy!, vz], [0, lunarTime!, earthTime!]);
      const [, lunar, returning] = trajectory.samples;
      const lunarCenter = ephemeris.bodyState("moon", lunar!.tdb, "ICRF", { bodyId: "earth" });
      return [
        ...apsisObservables(lunar!.pos, lunar!.vel, moon, lunarCenter.posKm, lunarCenter.velKmPerSec),
        ...apsisObservables(returning!.pos, returning!.vel, earth),
      ];
    },
    [
      { name: "TLI Δvx", unit: "m/s", value: vx, lower: vx - 1, upper: vx + 1, step: 1e-5 },
      { name: "TLI Δvy", unit: "m/s", value: vy, lower: vy - 1, upper: vy + 1, step: 1e-5 },
      { name: "lunar elapsed time", unit: "s", value: lunarTimeS, lower: lunarTimeS - lunarWindowS, upper: lunarTimeS + lunarWindowS, step: 0.02 },
      { name: "Earth elapsed time", unit: "s", value: earthTimeS, lower: earthTimeS - lunarWindowS, upper: earthTimeS + lunarWindowS, step: 0.02 },
    ],
    goals,
  );
  const [dx, dy, lunarApsisTimeS, earthApsisTimeS] = targeting.controlValues;
  const deltaVMPerSec: Vec3 = [dx!, dy!, vz];
  return { targeting, goals, deltaVMPerSec, lunarApsisTimeS: lunarApsisTimeS!, earthApsisTimeS: earthApsisTimeS!, propagate, integrator };
}
