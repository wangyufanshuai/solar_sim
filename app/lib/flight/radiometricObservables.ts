import type { Vec3 } from "../astro/contract";

export const C_LIGHT_M_PER_S = 299_792_458;

export interface RadiometricState {
  readonly positionM: Vec3;
  readonly velocityMPerSec: Vec3;
}

export interface RadiometricStateProvider {
  readonly stateAt: (bodyId: string, tdbSeconds: number) => RadiometricState;
}

export interface RadiometricObservationOptions {
  readonly toleranceSeconds?: number;
  readonly maxIterations?: number;
  /** Centered-difference half-step used for the geometric range rate. */
  readonly rangeRateHalfStepS?: number;
}

export interface RadiometricLeg {
  readonly emitterId: string;
  readonly receiverId: string;
  readonly emissionTdbSeconds: number;
  readonly receptionTdbSeconds: number;
  readonly rangeM: number;
  readonly lightTimeS: number;
  readonly iterations: number;
  readonly residualSeconds: number;
}

export interface TwoWayRangeObservation {
  readonly observerId: string;
  readonly targetId: string;
  readonly receptionTdbSeconds: number;
  readonly turnaroundTdbSeconds: number;
  readonly outbound: RadiometricLeg;
  readonly returnLeg: RadiometricLeg;
  readonly twoWayLightTimeS: number;
  readonly rangeM: number;
  /** Positive means the geometric two-way range increases with reception time. */
  readonly rangeRateMPerSec: number;
  readonly rangeRateHalfStepS: number;
  readonly maxGeometricResidualS: number;
  readonly model: "geometric-two-way-retarded";
}

type SolvedObservation = Omit<TwoWayRangeObservation, "rangeRateMPerSec" | "rangeRateHalfStepS">;

function finite(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new RangeError(`${label} must be finite`);
  return value;
}

function positive(value: number, label: string): number {
  if (!(finite(value, label) > 0)) throw new RangeError(`${label} must be positive`);
  return value;
}

function stateAt(provider: RadiometricStateProvider, bodyId: string, tdbSeconds: number): RadiometricState {
  if (!bodyId.trim()) throw new RangeError("Body ID must be non-empty");
  const state = provider.stateAt(bodyId, finite(tdbSeconds, "TDB epoch"));
  if (!state || state.positionM.length !== 3 || state.velocityMPerSec.length !== 3 ||
      !state.positionM.every(Number.isFinite) || !state.velocityMPerSec.every(Number.isFinite)) {
    throw new RangeError(`Radiometric state for ${bodyId} must contain finite position and velocity`);
  }
  return state;
}

function distanceM(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function solveOneWay(
  provider: RadiometricStateProvider,
  emitterId: string,
  receiverId: string,
  receptionTdbSeconds: number,
  toleranceSeconds: number,
  maxIterations: number,
): RadiometricLeg {
  const receiver = stateAt(provider, receiverId, receptionTdbSeconds);
  let delay = 0;
  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    const emissionTdbSeconds = receptionTdbSeconds - delay;
    const emitter = stateAt(provider, emitterId, emissionTdbSeconds);
    const range = distanceM(emitter.positionM, receiver.positionM);
    const evaluatedDelay = range / C_LIGHT_M_PER_S;
    const residualSeconds = Math.abs(evaluatedDelay - delay);
    if (residualSeconds <= toleranceSeconds) {
      return {
        emitterId,
        receiverId,
        emissionTdbSeconds,
        receptionTdbSeconds,
        rangeM: range,
        lightTimeS: evaluatedDelay,
        iterations: iteration,
        residualSeconds,
      };
    }
    delay = evaluatedDelay;
  }
  throw new RangeError(`Radiometric light time did not converge within ${maxIterations} iterations`);
}

function solveWithoutRate(
  provider: RadiometricStateProvider,
  observerId: string,
  targetId: string,
  receptionTdbSeconds: number,
  toleranceSeconds: number,
  maxIterations: number,
): SolvedObservation {
  const returnLeg = solveOneWay(provider, targetId, observerId, receptionTdbSeconds, toleranceSeconds, maxIterations);
  const outbound = solveOneWay(
    provider,
    observerId,
    targetId,
    returnLeg.emissionTdbSeconds,
    toleranceSeconds,
    maxIterations,
  );
  const twoWayLightTimeS = receptionTdbSeconds - outbound.emissionTdbSeconds;
  const maxGeometricResidualS = Math.max(outbound.residualSeconds, returnLeg.residualSeconds);
  return {
    observerId,
    targetId,
    receptionTdbSeconds,
    turnaroundTdbSeconds: returnLeg.emissionTdbSeconds,
    outbound,
    returnLeg,
    twoWayLightTimeS,
    rangeM: C_LIGHT_M_PER_S * twoWayLightTimeS / 2,
    maxGeometricResidualS,
    model: "geometric-two-way-retarded",
  };
}

export function solveTwoWayRangeObservation(
  provider: RadiometricStateProvider,
  observerId: string,
  targetId: string,
  receptionTdbSeconds: number,
  options: RadiometricObservationOptions = {},
): TwoWayRangeObservation {
  const toleranceSeconds = options.toleranceSeconds ?? 1e-10;
  const maxIterations = options.maxIterations ?? 20;
  const rangeRateHalfStepS = options.rangeRateHalfStepS ?? 1;
  positive(toleranceSeconds, "Light-time tolerance");
  if (!Number.isSafeInteger(maxIterations) || maxIterations < 1) {
    throw new RangeError("Light-time iteration count must be a positive safe integer");
  }
  positive(rangeRateHalfStepS, "Range-rate half-step");
  finite(receptionTdbSeconds, "Reception TDB epoch");

  const nominal = solveWithoutRate(
    provider, observerId, targetId, receptionTdbSeconds, toleranceSeconds, maxIterations,
  );
  const before = solveWithoutRate(
    provider, observerId, targetId, receptionTdbSeconds - rangeRateHalfStepS, toleranceSeconds, maxIterations,
  );
  const after = solveWithoutRate(
    provider, observerId, targetId, receptionTdbSeconds + rangeRateHalfStepS, toleranceSeconds, maxIterations,
  );
  return {
    ...nominal,
    rangeRateMPerSec: (after.rangeM - before.rangeM) / (2 * rangeRateHalfStepS),
    rangeRateHalfStepS,
  };
}
