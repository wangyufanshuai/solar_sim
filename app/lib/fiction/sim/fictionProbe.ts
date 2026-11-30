import {
  constantProperAccelerationFromCoordinateTime, flipProperAccelerationTrajectory,
  SPEED_OF_LIGHT_M_PER_S, STANDARD_GRAVITY_M_PER_S2,
} from "../../flight/relativisticFlight";
import { FICTION_SI, type FictionVector3 } from "./fictionReplayContract";
import type { FictionCivilizationId, FictionSignalSite } from "./fictionSignalReplay";

const c = SPEED_OF_LIGHT_M_PER_S;
const acceleration = STANDARD_GRAVITY_M_PER_S2;
const yearS = FICTION_SI.secondsPerJulianYear;
const lightYearM = c * yearS;

interface BeamBudget {
  readonly availableEnergyJ: number;
  readonly maxEmittedPowerW: number;
}

interface ProbeVehicle {
  readonly id: string;
  readonly ownerId: FictionCivilizationId;
  readonly loadedMassKg: number;
  readonly maxRapidityDelta: number;
}

export type FictionProbeVehicle = ProbeVehicle & (
  | { readonly propulsion: "nuclear-pulse"; readonly dryMassKg: number; readonly effectiveExhaustVelocityMPerSec: number }
  | {
      readonly propulsion: "light-sail";
      /** Dedicated energy and power reservations for this vehicle. */
      readonly launchBeam: BeamBudget;
      readonly brakeReservation: BeamBudget & {
        readonly siteId: FictionCivilizationId;
        readonly launchAtJulianYears: number;
      };
    }
);

export interface FictionProbeOperations {
  readonly origin: FictionSignalSite;
  readonly destinations: readonly FictionSignalSite[];
  readonly fleet: readonly FictionProbeVehicle[];
}

interface ProbeFlight {
  readonly counterfactual: true;
  readonly probeId: string;
  readonly frame: "FICTION_INTERSTELLAR";
  readonly origin: FictionSignalSite;
  readonly destination: FictionSignalSite;
  readonly launchAtJulianYears: number;
  readonly flipAtJulianYears: number;
  readonly arrivalAtJulianYears: number;
  readonly distanceLy: number;
  readonly coordinateDurationS: number;
  readonly properDurationS: number;
  readonly properAccelerationMPerSec2: number;
  readonly peakBeta: number;
  readonly deltaRapidity: number;
  /** Sum of the two speed changes expressed as c times rapidity. This can exceed c. */
  readonly deltaVRapidityMPerSec: number;
  readonly loadedMassKg: number;
  readonly arrivalMassKg: number;
  readonly fuelConsumedKg: number;
}

export type FictionProbeFlight = ProbeFlight & (
  | { readonly propulsion: "nuclear-pulse"; readonly effectiveExhaustVelocityMPerSec: number; readonly logMassRatio: number }
  | {
      readonly propulsion: "light-sail";
      readonly launchBeamEnergyJ: number;
      readonly launchBeamPeakPowerW: number;
      readonly brakeBeamEnergyJ: number;
      readonly brakeBeamPeakPowerW: number;
      readonly firstBrakeEmissionJulianYears: number;
    }
);

type ProbeRejection = "craft-unavailable" | "unsupported-observation" | "delta-v-limit" | "insufficient-fuel" | "insufficient-energy";

const positive = (value: number) => Number.isFinite(value) && value > 0;
const nonnegative = (value: number) => Number.isFinite(value) && value >= 0;
const validBeam = (beam: BeamBudget | null | undefined) =>
  Boolean(beam && nonnegative(beam.availableEnergyJ) && nonnegative(beam.maxEmittedPowerW));

export function validateFictionProbeVehicle(vehicle: FictionProbeVehicle): void {
  if (!vehicle.id || !positive(vehicle.loadedMassKg) || !positive(vehicle.maxRapidityDelta)) {
    throw new RangeError("Invalid fictional probe");
  }
  if (vehicle.propulsion === "nuclear-pulse") {
    if (!positive(vehicle.dryMassKg) || vehicle.dryMassKg > vehicle.loadedMassKg ||
        !positive(vehicle.effectiveExhaustVelocityMPerSec) || vehicle.effectiveExhaustVelocityMPerSec > c) {
      throw new RangeError("Invalid pulse-probe masses or effective exhaust velocity");
    }
  } else if (vehicle.propulsion !== "light-sail" || !validBeam(vehicle.launchBeam) || !validBeam(vehicle.brakeReservation) ||
      vehicle.brakeReservation.siteId === vehicle.ownerId || !Number.isFinite(vehicle.brakeReservation.launchAtJulianYears)) {
    throw new RangeError("Invalid light-sail beam reservations");
  }
}

function siteOffset(from: FictionSignalSite, to: FictionSignalSite): FictionVector3 {
  return [
    to.positionLy[0] - from.positionLy[0],
    to.positionLy[1] - from.positionLy[1],
    to.positionLy[2] - from.positionLy[2],
  ];
}

export function adjudicateFictionProbeLaunch(
  operations: FictionProbeOperations | undefined,
  probeId: string,
  destinationId: string,
  launchAtJulianYears: number,
): FictionProbeFlight | ProbeRejection {
  const vehicle = operations?.fleet.find(probe => probe.id === probeId);
  if (!operations || !vehicle || vehicle.ownerId !== operations.origin.id) return "craft-unavailable";
  const origin = operations.origin;
  const destination = operations.destinations.find(site => site.id === destinationId);
  if (!destination || destination.id === origin.id) return "unsupported-observation";
  const distanceLy = Math.hypot(...siteOffset(origin, destination));
  if (distanceLy === 0) return "unsupported-observation";
  const distanceM = distanceLy * lightYearM;
  const q = distanceM / 2 * (acceleration / c ** 2);
  const eta = 2 * Math.asinh(Math.sqrt(q / 2));
  const deltaRapidity = 2 * eta;
  if (!positive(distanceM) || !positive(deltaRapidity) || deltaRapidity > vehicle.maxRapidityDelta || c * Math.tanh(eta) >= c) {
    return "delta-v-limit";
  }

  const worldline = flipProperAccelerationTrajectory(distanceM, 2);
  const turn = worldline.samples[1]!;
  const end = worldline.samples[2]!;
  const flipAtJulianYears = launchAtJulianYears + turn.coordinateTimeS / yearS;
  const arrivalAtJulianYears = launchAtJulianYears + end.coordinateTimeS / yearS;
  if (!Number.isFinite(arrivalAtJulianYears) || !(launchAtJulianYears < flipAtJulianYears && flipAtJulianYears < arrivalAtJulianYears)) {
    return "delta-v-limit";
  }
  const base = {
    counterfactual: true, frame: "FICTION_INTERSTELLAR", probeId, origin, destination, distanceLy,
    launchAtJulianYears, flipAtJulianYears, arrivalAtJulianYears, peakBeta: turn.beta,
    coordinateDurationS: end.coordinateTimeS, properDurationS: end.properTimeS,
    properAccelerationMPerSec2: worldline.properAccelerationMPerSec2,
    deltaRapidity, deltaVRapidityMPerSec: c * deltaRapidity, loadedMassKg: vehicle.loadedMassKg,
  } as const;

  if (vehicle.propulsion === "nuclear-pulse") {
    // Effective exhaust speed is measured in the probe rest frame. Both burns expend propellant.
    const logMassRatio = base.deltaVRapidityMPerSec / vehicle.effectiveExhaustVelocityMPerSec;
    const logLoaded = Math.log(vehicle.loadedMassKg);
    if (logMassRatio > logLoaded - Math.log(vehicle.dryMassKg)) return "insufficient-fuel";
    return {
      ...base, propulsion: vehicle.propulsion,
      effectiveExhaustVelocityMPerSec: vehicle.effectiveExhaustVelocityMPerSec, logMassRatio,
      arrivalMassKg: Math.max(vehicle.dryMassKg, Math.exp(logLoaded - logMassRatio)),
      fuelConsumedKg: -vehicle.loadedMassKg * Math.expm1(-logMassRatio),
    };
  }

  const brake = vehicle.brakeReservation;
  // At interstellar distances a launch message arrives too late to initiate braking. The target
  // beam follows a slot that was agreed upon in advance in the common rest frame.
  if (brake.siteId !== destination.id || brake.launchAtJulianYears !== launchAtJulianYears) return "craft-unavailable";
  // For a perfect reflector, source power for constant proper acceleration is m a c/2 times
  // exp(±2 eta), including photon Doppler shift and the emission-to-interception time Jacobian.
  // Integration over the source clocks on the two legs gives m c^2/2 times (exp(eta)-1)
  // and (1-exp(-eta)). The accelerating leg sets its peak at the flip, the braking leg at rest.
  const energyScaleJ = vehicle.loadedMassKg * (c ** 2 / 2);
  const powerScaleW = vehicle.loadedMassKg * (acceleration * c / 2);
  const launchBeamEnergyJ = energyScaleJ * Math.expm1(eta);
  const launchBeamPeakPowerW = powerScaleW * Math.exp(deltaRapidity);
  const brakeBeamEnergyJ = -energyScaleJ * Math.expm1(-eta);
  const brakeBeamPeakPowerW = powerScaleW;
  if (launchBeamEnergyJ > vehicle.launchBeam.availableEnergyJ || launchBeamPeakPowerW > vehicle.launchBeam.maxEmittedPowerW ||
      brakeBeamEnergyJ > brake.availableEnergyJ || brakeBeamPeakPowerW > brake.maxEmittedPowerW) return "insufficient-energy";
  const firstBrakeEmissionJulianYears = launchAtJulianYears - (c / acceleration / yearS) * Math.expm1(-eta);
  return {
    ...base, propulsion: vehicle.propulsion, arrivalMassKg: vehicle.loadedMassKg, fuelConsumedKg: 0,
    launchBeamEnergyJ, launchBeamPeakPowerW, brakeBeamEnergyJ, brakeBeamPeakPowerW, firstBrakeEmissionJulianYears,
  };
}

/** Read the S6 worldline in the static X2 frame. After arrival the probe remains at rest. */
export function sampleFictionProbeFlight(flight: FictionProbeFlight, timeJulianYears: number) {
  if (!Number.isFinite(timeJulianYears)) throw new RangeError("Probe playback time must be finite");
  if (timeJulianYears < flight.launchAtJulianYears) return null;
  const offset = siteOffset(flight.origin, flight.destination);
  const atFlip = timeJulianYears === flight.flipAtJulianYears;
  const arrived = timeJulianYears >= flight.arrivalAtJulianYears;
  const braking = timeJulianYears >= flight.flipAtJulianYears;
  const halfS = flight.coordinateDurationS / 2;
  const t = arrived ? flight.coordinateDurationS : atFlip ? halfS : Math.min(
    flight.coordinateDurationS, (timeJulianYears - flight.launchAtJulianYears) * yearS,
  );
  const branchTime = braking ? flight.coordinateDurationS - t : t;
  const phase = constantProperAccelerationFromCoordinateTime(branchTime, flight.properAccelerationMPerSec2);
  const properTimeS = braking ? flight.properDurationS - phase.properTimeS : phase.properTimeS;
  const branchFraction = phase.positionM / (flight.distanceLy * lightYearM);
  const fraction = atFlip ? 0.5 : braking ? 1 - branchFraction : branchFraction;
  const positionLy: FictionVector3 = arrived ? flight.destination.positionLy : [
    flight.origin.positionLy[0] + fraction * offset[0],
    flight.origin.positionLy[1] + fraction * offset[1],
    flight.origin.positionLy[2] + fraction * offset[2],
  ];
  const v = phase.velocityMPerSec / flight.distanceLy;
  const velocityMPerSec: FictionVector3 = v === 0 ? [0, 0, 0] : [v * offset[0], v * offset[1], v * offset[2]];
  const massKg = arrived ? flight.arrivalMassKg : flight.propulsion === "light-sail" ? flight.loadedMassKg :
    Math.min(flight.loadedMassKg, Math.max(flight.arrivalMassKg, Math.exp(
      Math.log(flight.loadedMassKg) - flight.properAccelerationMPerSec2 * properTimeS / flight.effectiveExhaustVelocityMPerSec,
    )));
  return {
    probeId: flight.probeId,
    phase: arrived ? "arrived" as const : braking ? "braking" as const : "accelerating" as const,
    coordinateTimeS: t, properTimeS, beta: phase.beta, gamma: phase.gamma,
    positionLy, velocityMPerSec, massKg,
  };
}
