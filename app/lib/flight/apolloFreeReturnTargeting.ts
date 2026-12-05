import type { EphemerisEvaluator } from "../astro/contract";
import type { ApolloFreeReturnFixture } from "./apolloFreeReturn";
import { buildApolloFreeReturnHighFidelityRequest } from "./apolloFreeReturnHighFidelity";
import {
  integrateSpacecraftTrajectory,
  type IntegratedTrajectoryRequest,
  type IntegratedTrajectoryResult,
  type Dop853Options,
} from "./spacecraftDynamics";
import type { TargetingEvaluator, TargetingControl, TargetingGoal } from "./missionTargeting";

const lunarRadiusKm = 1_737.4;
const earthRadiusKm = 6_378.137;
const defaultEncounterTimeS = 271_200;

export const APOLLO_FREE_RETURN_TARGETING_CONTROLS: readonly TargetingControl[] = [
  { name: "TLI Δvx", unit: "m/s", value: 1.4, lower: -10, upper: 10, step: 0.1, scale: 1 },
  { name: "TLI Δvy", unit: "m/s", value: 0.9, lower: -10, upper: 10, step: 0.1, scale: 1 },
] as const;

export const APOLLO_FREE_RETURN_TARGETING_GOALS: readonly TargetingGoal[] = [
  { name: "lunar altitude", unit: "km", target: 250, tolerance: 0.1, scale: 100 },
  { name: "Earth altitude", unit: "km", target: 45, tolerance: 0.1, scale: 100 },
] as const;

export interface ApolloFreeReturnTargetingTimes {
  readonly encounterTimeS: number;
  readonly returnEpochTdbSeconds: number;
}

export interface ApolloFreeReturnTargetingProblem {
  readonly controls: readonly TargetingControl[];
  readonly goals: readonly TargetingGoal[];
  readonly times: ApolloFreeReturnTargetingTimes;
  readonly sampleTimesS: readonly number[];
  readonly propagate: (controlValues: readonly number[], integrator?: Dop853Options) => IntegratedTrajectoryResult;
  readonly evaluate: TargetingEvaluator;
}

export function apolloFreeReturnTargetingTimes(
  replay: Pick<ApolloFreeReturnFixture, "events" | "frame">,
): ApolloFreeReturnTargetingTimes {
  const returnEvent = replay.events.find(event => event.kind === "earth-perigee");
  if (!returnEvent) throw new RangeError("Apollo design has no Earth perigee epoch");
  return {
    encounterTimeS: replay.frame.orientationEpochTdbSeconds + defaultEncounterTimeS,
    returnEpochTdbSeconds: replay.frame.orientationEpochTdbSeconds + returnEvent.timeS,
  };
}

function stateAt(result: IntegratedTrajectoryResult, tdbSeconds: number) {
  const sample = result.trajectory.samples.find((candidate) =>
    Math.abs(candidate.tdb.secondsSinceJ2000 - tdbSeconds) <= 1e-7,
  );
  if (!sample) throw new RangeError(`Missing targeting sample at TDB ${tdbSeconds} s`);
  return sample;
}

function normDifference(left: readonly number[], right: readonly number[]): number {
  return Math.hypot(...left.map((value, index) => value - right[index]!));
}

function addTliDeltaV(request: IntegratedTrajectoryRequest, controlValues: readonly number[]): IntegratedTrajectoryRequest {
  if (controlValues.length !== 2 || !controlValues.every(Number.isFinite)) {
    throw new RangeError("Apollo TLI targeting expects two finite velocity corrections in m/s");
  }
  return {
    ...request,
    initialState: {
      ...request.initialState,
      velocityMPerSec: [
        request.initialState.velocityMPerSec[0] + (controlValues[0] ?? 0),
        request.initialState.velocityMPerSec[1] + (controlValues[1] ?? 0),
        request.initialState.velocityMPerSec[2],
      ],
    },
  };
}

export function extractApolloFreeReturnTargetingObservables(
  result: IntegratedTrajectoryResult,
  ephemeris: Pick<EphemerisEvaluator, "bodyState">,
  times: ApolloFreeReturnTargetingTimes,
): readonly [lunarAltitudeKm: number, earthAltitudeKm: number] {
  const encounter = stateAt(result, times.encounterTimeS);
  const returnState = stateAt(result, times.returnEpochTdbSeconds);
  const moon = ephemeris.bodyState("moon", encounter.tdb, "ICRF", { bodyId: "earth" });
  return [
    normDifference(encounter.pos, moon.posKm) - lunarRadiusKm,
    Math.hypot(...returnState.pos) - earthRadiusKm,
  ];
}

export function buildApolloFreeReturnTargetingProblem(
  replay: ApolloFreeReturnFixture,
  ephemeris: Pick<EphemerisEvaluator, "bodyState">,
): ApolloFreeReturnTargetingProblem {
  const times = apolloFreeReturnTargetingTimes(replay);
  const base = buildApolloFreeReturnHighFidelityRequest(replay, ephemeris);
  const sampleTimesS = [0, times.encounterTimeS - base.epochTdbSeconds, times.returnEpochTdbSeconds - base.epochTdbSeconds];
  const propagate = (controlValues: readonly number[], integrator?: Dop853Options) =>
    integrateSpacecraftTrajectory({
      ...addTliDeltaV(base, controlValues),
      geometricEvents: base.geometricEvents?.filter(event => event.label !== "earth-interface-out"),
      sampleTimesS,
      integrator: integrator ?? {
        ...base.integrator,
        maxStepS: 120,
        relativeTolerance: 1e-8,
        absoluteTolerance: [0.1, 0.1, 0.1, 1e-6, 1e-6, 1e-6, 1e-7],
      },
    });
  const evaluate: TargetingEvaluator = (controlValues) =>
    extractApolloFreeReturnTargetingObservables(propagate(controlValues), ephemeris, times);
  return {
    controls: APOLLO_FREE_RETURN_TARGETING_CONTROLS,
    goals: APOLLO_FREE_RETURN_TARGETING_GOALS,
    times,
    sampleTimesS,
    propagate,
    evaluate,
  };
}
