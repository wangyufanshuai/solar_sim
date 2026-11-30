import { BODY_NAIF_IDS } from "../astro/bodyCatalog";
import type { EphemerisEvaluator, TdbTime, Trajectory, TrajectorySample, Vec3 } from "../astro/contract";
import { DE440_GM } from "../astro/de440Constants";
import { transformInertialVector } from "../astro/frames";
import { attitudeForDirection } from "./attitude";
import { thirdBodyForceFromEphemeris } from "./ephemerisForces";
import { earthMarsRefinementJob, refineLambertTransfer } from "./lambertRefinement";
import {
  add, boundOrbitElements, cross, dot, hyperbolicApproachPosition, incomingBPlane, norm,
  osculatingConic, scale, subtract, unit,
} from "./planetaryConics";
import {
  integrateSpacecraftTrajectory, type IntegratedTrajectoryResult, type SpacecraftForceModel,
  type SpacecraftInitialState,
} from "./spacecraftDynamics";

const DAY = 86_400;
const EARTH = "earth";
const SUN = "sun";
const MARS = "mars-barycenter";
const CRAFT_ID = "earth-mars-2028";
const sunCenter = { bodyId: SUN } as const;
const eclipticPole = transformInertialVector([0, 0, 1], "ECLIPJ2000", "ICRF");
const gravityUnit = 9.80665;
const earthMu = DE440_GM[399]! / 1e9;
const marsMu = DE440_GM[4]! / 1e9;

export const EARTH_MARS_FORCE_BODIES = [
  "mercury-barycenter", "venus-barycenter", EARTH, "moon", MARS, "jupiter-barycenter",
  "saturn-barycenter", "uranus-barycenter", "neptune-barycenter", "pluto-barycenter",
] as const;

export const EARTH_MARS_2028_VEHICLE = {
  initialMassKg: 10_000,
  dryMassKg: 2_500,
  maxEarthThrustN: 200_000,
  earthBurnDurationS: 150,
  earthIspS: 450,
  marsThrustN: 35_000,
  marsIspS: 420,
} as const;

export const EARTH_MARS_2028_TARGET = {
  earthRadiusKm: 6_378.1366,
  parkingAltitudeKm: 300,
  marsRadiusKm: 3_396.19,
  periapsisAltitudeKm: 250,
  apoapsisAltitudeKm: 10_000,
} as const;

export interface EarthMarsMissionInputs {
  /** Payload added to the 2,500 kg reference dry mass. */
  readonly payloadMassKg?: number;
  readonly initialPropellantKg?: number;
  readonly earthThrustLimitN?: number;
  readonly marsCaptureThrustN?: number;
  readonly marsPeriapsisAltitudeKm?: number;
  readonly marsApoapsisAltitudeKm?: number;
}

export class EarthMarsMissionConstraintError extends RangeError {
  constructor(readonly constraint: "earth-thrust" | "propellant" | "planet-intersection", message: string) {
    super(message);
  }
}

export function resolveEarthMarsMissionInputs(input: EarthMarsMissionInputs = {}) {
  const base = EARTH_MARS_2028_VEHICLE;
  const referenceOrbit = EARTH_MARS_2028_TARGET;
  const {
    payloadMassKg = 0, initialPropellantKg = base.initialMassKg - base.dryMassKg,
    earthThrustLimitN = base.maxEarthThrustN, marsCaptureThrustN = base.marsThrustN,
    marsPeriapsisAltitudeKm = referenceOrbit.periapsisAltitudeKm, marsApoapsisAltitudeKm = referenceOrbit.apoapsisAltitudeKm,
  } = input;
  if (!(Number.isFinite(payloadMassKg) && payloadMassKg >= 0)) throw new RangeError("Payload mass must be finite and nonnegative");
  if (!(Number.isFinite(initialPropellantKg) && initialPropellantKg > 0)) throw new RangeError("Propellant mass must be finite and positive");
  if (![earthThrustLimitN, marsCaptureThrustN].every(value => Number.isFinite(value) && value > 0)) {
    throw new RangeError("Earth and Mars thrust must be finite and positive");
  }
  if (!(Number.isFinite(marsApoapsisAltitudeKm) && marsPeriapsisAltitudeKm > 0 && marsApoapsisAltitudeKm >= marsPeriapsisAltitudeKm)) {
    throw new RangeError("Invalid capture target altitudes: expected positive periapsis and apoapsis at or above it");
  }
  const dryMassKg = base.dryMassKg + payloadMassKg;
  const initialMassKg = dryMassKg + initialPropellantKg;
  if (!(Number.isFinite(initialMassKg) && initialMassKg > dryMassKg)) throw new RangeError("Propellant mass is outside the representable wet mass");
  return {
    inputs: { payloadMassKg, initialPropellantKg, earthThrustLimitN, marsCaptureThrustN,
      marsPeriapsisAltitudeKm, marsApoapsisAltitudeKm },
    vehicle: { ...base, dryMassKg, initialMassKg, maxEarthThrustN: earthThrustLimitN, marsThrustN: marsCaptureThrustN },
    target: { ...referenceOrbit, periapsisAltitudeKm: marsPeriapsisAltitudeKm, apoapsisAltitudeKm: marsApoapsisAltitudeKm },
  };
}

type MissionVehicle = ReturnType<typeof resolveEarthMarsMissionInputs>["vehicle"];

type MissionCenter = typeof EARTH | typeof SUN | typeof MARS;

type Ephemeris = Pick<EphemerisEvaluator, "bodyState">;
type EndState = Pick<TrajectorySample, "pos" | "vel" | "massKg">;

export interface EarthMarsMissionDesign {
  readonly departureTdbS: number;
  readonly earthBurnEndTdbS: number;
  readonly earthThrustN: number;
  readonly cruiseStartTdbS: number;
  readonly marsApproachTdbS: number;
  readonly unpoweredPeriapsisTdbS: number;
  readonly captureStartTdbS: number;
  readonly captureEndTdbS: number;
  readonly orbitEndTdbS: number;
  readonly parkingStateEarthCentered: SpacecraftInitialState;
  /** Omitted by the original fixed-reference entry point. */
  readonly inputs?: EarthMarsMissionInputs;
}

export type EarthMarsLegId = "earth-departure" | "cruise" | "mars-approach" | "mars-capture" | "mars-orbit";

interface Burn {
  readonly start: number;
  readonly end: number;
  readonly bodyId: typeof EARTH | typeof MARS;
  readonly thrustN: number;
  readonly ispS: number;
  readonly direction: -1 | 1;
}

function tdb(secondsSinceJ2000: number): TdbTime {
  return { scale: "TDB", secondsSinceJ2000 };
}

function heliocentric(evaluator: Ephemeris, id: string, epoch: number) {
  return evaluator.bodyState(id, tdb(epoch), "ICRF", sunCenter);
}

function fromSample(sample: EndState): SpacecraftInitialState {
  return { positionM: scale(sample.pos, 1e3), velocityMPerSec: scale(sample.vel, 1e3), massKg: sample.massKg };
}

function last(result: IntegratedTrajectoryResult) {
  return result.trajectory.samples.at(-1)!;
}

function changeOrigin(evaluator: Ephemeris, sample: EndState, from: MissionCenter, to: MissionCenter, epoch: number): EndState {
  if (from === to) return sample;
  const offset = evaluator.bodyState(from, tdb(epoch), "ICRF", { bodyId: to });
  return { pos: add(sample.pos, offset.posKm), vel: add(sample.vel, offset.velKmPerSec), massKg: sample.massKg };
}

function earthBurn(start: number, end: number, thrustN: number): Burn {
  return { start, end, bodyId: EARTH, thrustN,
    ispS: EARTH_MARS_2028_VEHICLE.earthIspS, direction: 1 };
}

function marsBurn(start: number, end: number, vehicle: MissionVehicle): Burn {
  return { start, end, bodyId: MARS, thrustN: vehicle.marsThrustN,
    ispS: EARTH_MARS_2028_VEHICLE.marsIspS, direction: -1 };
}

function sampleOffsets(start: number, end: number, step: number, extra: readonly number[] = []): number[] {
  const duration = end - start;
  const interior = Array.from({ length: Math.ceil(duration / step) - 1 }, (_, i) => (i + 1) * step);
  return [...new Set([0, ...interior, ...extra.map(epoch => epoch - start), duration])].sort((a, b) => a - b);
}

function earthSampling(start: number, cutoff: number, getaway: number): number[] {
  const burn = sampleOffsets(start, cutoff, 5);
  const nearEarth = sampleOffsets(start, Math.min(getaway, start + 3_600), 30).filter(offset => offset > cutoff - start);
  const escape = sampleOffsets(start, getaway, 1_200);
  return [...new Set([...burn, ...nearEarth, ...escape])].sort((a, b) => a - b);
}

/** Point-mass forces plus DE440 differential tides are present on both sides of a change of origin. */
function makePropagator(evaluator: Ephemeris, dryMassKg: number, tight = false) {
  const centers = {
    [EARTH]: { muM3PerSec2: DE440_GM[399]!, radiusM: EARTH_MARS_2028_TARGET.earthRadiusKm * 1e3 },
    [SUN]: { muM3PerSec2: DE440_GM[10]!, radiusM: 695_700_000 },
    [MARS]: { muM3PerSec2: DE440_GM[4]!, radiusM: EARTH_MARS_2028_TARGET.marsRadiusKm * 1e3 },
  };
  const thirdBodies = (centerId: MissionCenter) => ([SUN, ...EARTH_MARS_FORCE_BODIES] as const)
    .filter(id => id !== centerId).map(id => thirdBodyForceFromEphemeris(
      evaluator, id, centerId, DE440_GM[BODY_NAIF_IDS[id]]!,
    ));
  const forces = { [EARTH]: thirdBodies(EARTH), [SUN]: thirdBodies(SUN), [MARS]: thirdBodies(MARS) };

  return (
    center: MissionCenter, start: number, end: number, initialState: SpacecraftInitialState, maxStepS: number,
    burn?: Burn, sampleTimesS: readonly number[] = [0, end - start],
  ) => {
    if (burn && burn.bodyId !== center) throw new RangeError("Thrust guidance requires the burn's planet-centred frame");
    const velocityOfState = (state: Readonly<Float64Array>): Vec3 => [state[3]!, state[4]!, state[5]!];
    const steer = (state: Readonly<Float64Array>) => scale(unit(velocityOfState(state)), burn!.direction);
    const active = (epoch: number) => burn !== undefined && epoch >= burn.start && epoch < burn.end;
    const model: SpacecraftForceModel = {
      central: centers[center], thirdBodies: forces[center],
      dryMassKg,
      thrust: (epoch, state) => active(epoch)
        ? { thrustN: scale(steer(state), burn!.thrustN), ispS: burn!.ispS }
        : { thrustN: [0, 0, 0], ispS: 0 },
      attitude: (epoch, state) => attitudeForDirection(active(epoch) ? steer(state) : velocityOfState(state)),
    };
    return integrateSpacecraftTrajectory({
      craftId: CRAFT_ID, epochTdbSeconds: start, initialState, model, frame: "ICRF", origin: { bodyId: center },
      sampleTimesS, maneuverTimesS: burn === undefined ? [] : [burn.start, burn.end]
        .filter(epoch => epoch > start && epoch <= end).map(epoch => epoch - start),
      integrator: {
        relativeTolerance: tight ? 4e-14 : 3e-13,
        absoluteTolerance: [1e-4, 1e-4, 1e-4, 1e-9, 1e-9, 1e-9, 1e-8],
        maxStepS: tight ? maxStepS / 2 : maxStepS,
      },
    });
  };
}

function durationForDeltaV(deltaV: number, massKg: number, burn: Burn): number {
  const exhaustSpeed = burn.ispS * gravityUnit;
  return -massKg * Math.expm1(-deltaV / exhaustSpeed) * exhaustSpeed / burn.thrustN;
}

/** Standard outgoing two-body asymptote seed, advanced with the finite-burn dynamics during targeting. */
function earthDeparture(start: number, aim: Vec3, vehicle: MissionVehicle, duration: number) {
  const sHat = unit(aim);
  const parkingRadius = EARTH_MARS_2028_TARGET.earthRadiusKm + EARTH_MARS_2028_TARGET.parkingAltitudeKm;
  const circularSpeed = Math.sqrt(earthMu / parkingRadius);
  const perigeeSpeed = Math.sqrt(2 * earthMu / parkingRadius + dot(aim, aim));
  const eccentricity = 1 + parkingRadius * dot(aim, aim) / earthMu;
  const normal = unit(subtract(eclipticPole, scale(sHat, dot(eclipticPole, sHat))));
  const transverse = cross(normal, sHat);
  const shape = Math.sqrt((eccentricity - 1) * (eccentricity + 1));
  const perigee = scale(add(sHat, scale(transverse, shape)), -1 / eccentricity);
  const tangent = cross(normal, perigee);
  const massKg = vehicle.initialMassKg;
  const exhaustSpeed = vehicle.earthIspS * gravityUnit;
  const propellantKg = -massKg * Math.expm1(-1e3 * (perigeeSpeed - circularSpeed) / exhaustSpeed);
  if (propellantKg >= massKg - vehicle.dryMassKg) {
    throw new EarthMarsMissionConstraintError("propellant", "Earth departure requires more than the available propellant");
  }
  const thrustN = propellantKg * exhaustSpeed / duration;
  // The seed assumes a localized burn around perigee in the 300 km parking orbit.
  const quarterPeriodS = Math.PI * parkingRadius / (2 * circularSpeed);
  if (!(duration < quarterPeriodS)) {
    throw new EarthMarsMissionConstraintError("earth-thrust", "Earth injection exceeds one quarter of the parking orbit");
  }
  // Start ahead of the estimated perigee in time so the burn is centered near the seed's perigee.
  const angle = -duration * (circularSpeed + perigeeSpeed) / (4 * parkingRadius);
  const rHat = add(scale(perigee, Math.cos(angle)), scale(tangent, Math.sin(angle)));
  return {
    burn: earthBurn(start, start + duration, thrustN),
    parkingState: {
      positionM: scale(rHat, parkingRadius * 1e3),
      velocityMPerSec: scale(cross(normal, rHat), circularSpeed * 1e3),
      massKg,
    },
  };
}

/** Solve three independent finite-difference corrections by scalar triple products. */
function shootingCorrection(a: Vec3, b: Vec3, c: Vec3, residual: Vec3): Vec3 {
  const denominator = dot(a, cross(b, c));
  if (Math.abs(denominator) < 1e-9 * norm(a) * norm(b) * norm(c) || denominator === 0) {
    throw new RangeError("Earth–Mars targeting Jacobian is singular");
  }
  return [
    -dot(residual, cross(b, c)) / denominator,
    -dot(residual, cross(c, a)) / denominator,
    -dot(residual, cross(a, b)) / denominator,
  ];
}

function bracketRoot(lo: number, hi: number, f: (x: number) => number, tolerance: number): number {
  const sign = Math.sign(f(lo));
  if (sign === 0) return lo;
  const upperSign = Math.sign(f(hi));
  if (upperSign === 0) return hi;
  if (sign === upperSign) throw new RangeError("Earth–Mars correction root was not bracketed");
  while (hi - lo > tolerance) {
    const mid = (lo + hi) / 2;
    if (mid === lo || mid === hi) break;
    const value = f(mid);
    if (value === 0) return mid;
    if (Math.sign(value) === sign) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function designEarthMarsMission(
  evaluator: Ephemeris, departureTdbS: number, nominalArrivalTdbS: number, inputs?: EarthMarsMissionInputs,
) {
  const { inputs: resolvedInputs, vehicle, target } = resolveEarthMarsMissionInputs(inputs);
  const targetRp = target.marsRadiusKm + target.periapsisAltitudeKm;
  const targetRa = target.marsRadiusKm + target.apoapsisAltitudeKm;
  const targetA = (targetRp + targetRa) / 2;
  const circularTarget = targetRp === targetRa;
  const cruiseStartTdbS = departureTdbS + 4 * DAY;
  const marsApproachTdbS = nominalArrivalTdbS - 1.5 * DAY;
  if (![departureTdbS, nominalArrivalTdbS].every(Number.isFinite) || marsApproachTdbS <= cruiseStartTdbS) {
    throw new RangeError("Earth–Mars window must include departure, cruise and approach");
  }
  const propagate = makePropagator(evaluator, vehicle.dryMassKg);
  // Trial burns can go below the real dry mass, without approaching zero mass.
  const trialDryMassKg = vehicle.dryMassKg / 2;
  let propagateCaptureTrial: ReturnType<typeof makePropagator> | undefined;
  const job = earthMarsRefinementJob(0, { departureTdb: tdb(departureTdbS), arrivalTdb: tdb(nominalArrivalTdbS) });
  const refinement = refineLambertTransfer({
    ...job.refinement, evaluator, ephemerisRevision: "DE440s", sampleStepS: DAY,
  });
  const departurePlanet = heliocentric(evaluator, EARTH, departureTdbS);
  let aim = subtract(refinement.trajectory.samples[0]!.vel, departurePlanet.velKmPerSec);
  const seedMars = heliocentric(evaluator, MARS, nominalArrivalTdbS);
  const seedIncomingVelocity = subtract(refinement.trajectory.samples.at(-1)!.vel, seedMars.velKmPerSec);
  let aimRadius = targetRp;
  let departureCorrections = 0;
  let earthDurationS: number = vehicle.earthBurnDurationS;

  function matchDepartureThrust(requiredThrustN: number): boolean {
    if (inputs === undefined || requiredThrustN <= vehicle.maxEarthThrustN) return false;
    // Hold the cutoff epoch fixed during Newton shooting. Perturbing an absolute TDB cutoff
    // otherwise quantizes the delivered delta-v, which is amplified over a 320-day cruise.
    earthDurationS = Math.ceil(earthDurationS * requiredThrustN / vehicle.maxEarthThrustN);
    return true;
  }
  if (inputs !== undefined) {
    matchDepartureThrust(earthDeparture(departureTdbS, aim, vehicle, earthDurationS).burn.thrustN);
  }

  function targetApproach(fitIncomingConic: boolean, toleranceKm: number) {
    function shot(launchAim: Vec3) {
      const launch = earthDeparture(departureTdbS, launchAim, vehicle, earthDurationS);
      const escape = last(propagate(EARTH, departureTdbS, cruiseStartTdbS, launch.parkingState, 1_800, launch.burn,
        earthSampling(departureTdbS, launch.burn.end, cruiseStartTdbS)));
      const solarInitial = changeOrigin(evaluator, escape, EARTH, SUN, cruiseStartTdbS);
      const arrival = last(propagate(SUN, cruiseStartTdbS, marsApproachTdbS, fromSample(solarInitial), 21_600,
        undefined, sampleOffsets(cruiseStartTdbS, marsApproachTdbS, 21_600)));
      const sample = { ...arrival, ...changeOrigin(evaluator, arrival, SUN, MARS, marsApproachTdbS) };
      const inbound = fitIncomingConic
        ? incomingBPlane(sample.pos, sample.vel, marsMu, eclipticPole)
        : { sHat: unit(seedIncomingVelocity), excessSpeedKmPerSec: norm(seedIncomingVelocity) };
      const target = hyperbolicApproachPosition(inbound.sHat, inbound.excessSpeedKmPerSec,
        aimRadius, marsMu, eclipticPole, marsApproachTdbS - nominalArrivalTdbS);
      return { launch, sample, residual: subtract(sample.pos, target) };
    }

    let candidate = shot(aim);
    const step = 2e-5; // km/s
    for (let i = 0; i < 10 && norm(candidate.residual) > toleranceKm; i++) {
      const jacobian = ([[step, 0, 0], [0, step, 0], [0, 0, step]] as const).map(delta =>
        scale(subtract(shot(add(aim, delta)).residual, candidate.residual), 1 / step));
      aim = add(aim, shootingCorrection(jacobian[0]!, jacobian[1]!, jacobian[2]!, candidate.residual));
      candidate = shot(aim);
      departureCorrections++;
    }
    if (norm(candidate.residual) > toleranceKm) {
      throw new RangeError("Earth–Mars departure targeting residual is " + norm(candidate.residual) + " km");
    }
    return candidate;
  }

  function targetCapture(approach: TrajectorySample) {
    const before = nominalArrivalTdbS - 7_200;
    const after = nominalArrivalTdbS + 7_200;
    const startingSample = last(propagate(MARS, marsApproachTdbS, before, fromSample(approach), 1_800));
    const coast = (epoch: number) => last(propagate(MARS, before, epoch, fromSample(startingSample), 60));
    const periapsisTdbS = bracketRoot(before + 1, after, epoch => {
      const relative = coast(epoch);
      return dot(relative.pos, relative.vel);
    }, 1e-5);
    const periapsis = coast(periapsisTdbS);
    const periapsisRadius = norm(periapsis.pos);
    const captureSpeed = Math.sqrt(marsMu * (2 / periapsisRadius - 2 / (periapsisRadius + targetRa)));
    const seedDuration = durationForDeltaV(1e3 * (Math.hypot(...periapsis.vel) - captureSpeed),
      periapsis.massKg, marsBurn(periapsisTdbS, periapsisTdbS, vehicle));

    function solveBurn(midpointTdbS: number) {
      const burnFor = (duration: number) => marsBurn(midpointTdbS - duration / 2, midpointTdbS + duration / 2, vehicle);
      const secondsPerKg = vehicle.marsIspS * gravityUnit / vehicle.marsThrustN;
      const fuelDurationS = (periapsis.massKg - vehicle.dryMassKg) * vehicle.marsIspS * gravityUnit / vehicle.marsThrustN;
      const burnResult = (burn: Burn) => {
        const integrate = inputs !== undefined && burn.end - burn.start > fuelDurationS
          ? (propagateCaptureTrial ??= makePropagator(evaluator, trialDryMassKg))
          : propagate;
        return last(integrate(MARS, burn.start, burn.end, fromSample(coast(burn.start)), 12, burn));
      };
      const energyResidual = (duration: number) => {
        const state = duration === 0 ? coast(midpointTdbS) : burnResult(burnFor(duration));
        const conic = osculatingConic(state.pos, state.vel, marsMu);
        // Circular targets use energy and radial velocity. Apses become degenerate as e tends to zero.
        const targetEnergy = circularTarget ? -marsMu / (2 * targetA) : -marsMu * (1 + conic.eccentricity) / (2 * targetRa);
        return conic.specificEnergyKm2PerSec2 - targetEnergy;
      };
      const geometryDurationS = 2 * Math.min(midpointTdbS - before - 1, after - midpointTdbS);
      const durationLimitS = Math.min(fuelDurationS, geometryDurationS);
      if (!(durationLimitS > 0)) throw new RangeError("Mars capture trial lies outside the approach window");
      let lower = seedDuration * 0.8, upper = seedDuration * 1.2;
      if (inputs !== undefined) {
        upper = Math.min(upper, durationLimitS);
        lower = Math.min(lower, upper / 2);
        if (energyResidual(lower) < 0) lower = 0;
        if (energyResidual(upper) > 0) {
          upper = durationLimitS;
          if (fuelDurationS < geometryDurationS && energyResidual(upper) > 0) {
            // Finish targeting this branch before deciding whether the fuel limit prevents capture.
            const trialDurationS = (periapsis.massKg - trialDryMassKg) * secondsPerKg;
            upper = Math.max(upper, Math.min(seedDuration * 1.2, geometryDurationS, trialDurationS));
          }
        }
      }
      const duration = bracketRoot(lower, upper, energyResidual, inputs === undefined ? 1e-5 : 2e-7);
      const burn = burnFor(duration);
      return { burn, final: burnResult(burn) };
    }

    let midpointTdbS = periapsisTdbS;
    if (circularTarget) {
      const phaseRangeS = Math.min(seedDuration, (periapsisTdbS - before) / 2, (after - periapsisTdbS) / 2);
      // Time the burn to null radial motion at cutoff, then correct the approach radius in the outer loop.
      midpointTdbS = bracketRoot(periapsisTdbS - phaseRangeS, periapsisTdbS + phaseRangeS, epoch => {
        const { final } = solveBurn(epoch);
        return dot(final.pos, final.vel);
      }, 1e-6);
    }
    const { burn, final } = solveBurn(midpointTdbS);
    return {
      periapsisTdbS, burn, finalRadiusKm: norm(final.pos), cutoffMassKg: final.massKg,
      elements: boundOrbitElements(final.pos, final.vel, marsMu),
    };
  }

  // First close a Cartesian target. The centre-to-centre seed may miss even the inbound branch.
  targetApproach(false, 25);
  for (let captureCorrections = 0; captureCorrections < 6; captureCorrections++) {
    const approach = targetApproach(true, 0.0001);
    if (matchDepartureThrust(approach.launch.burn.thrustN)) {
      targetApproach(false, 25);
      continue;
    }
    const capture = targetCapture(approach.sample);
    if (capture.elements.periapsisRadiusKm < EARTH_MARS_2028_TARGET.marsRadiusKm) {
      throw new EarthMarsMissionConstraintError("planet-intersection", "Capture solution intersects Mars");
    }
    const periapsisErrorKm = capture.elements.periapsisRadiusKm - targetRp;
    const apoapsisErrorKm = capture.elements.apoapsisRadiusKm - targetRa;
    const apoapsisToleranceKm = circularTarget ? 0.0003 : 0.001;
    if (Math.abs(periapsisErrorKm) < 0.0003 && (inputs === undefined || Math.abs(apoapsisErrorKm) < apoapsisToleranceKm)) {
      if (inputs !== undefined && capture.cutoffMassKg <= vehicle.dryMassKg) {
        const shortageKg = vehicle.dryMassKg - capture.cutoffMassKg;
        throw new EarthMarsMissionConstraintError("propellant",
          "Modeled Mars capture ends " + shortageKg.toFixed(6) + " kg below dry mass");
      }
      if (approach.launch.burn.thrustN > vehicle.maxEarthThrustN) {
        throw new EarthMarsMissionConstraintError("earth-thrust", "Earth departure thrust exceeds the vehicle limit");
      }
      const design: EarthMarsMissionDesign = {
        departureTdbS, earthBurnEndTdbS: approach.launch.burn.end, earthThrustN: approach.launch.burn.thrustN,
        cruiseStartTdbS, marsApproachTdbS,
        unpoweredPeriapsisTdbS: capture.periapsisTdbS,
        captureStartTdbS: capture.burn.start, captureEndTdbS: capture.burn.end,
        orbitEndTdbS: capture.burn.end + 2 * Math.PI * Math.sqrt(targetA ** 3 / marsMu),
        parkingStateEarthCentered: approach.launch.parkingState,
        ...(inputs === undefined ? {} : { inputs: resolvedInputs }),
      };
      return {
        design, aimPeriapsisRadiusKm: aimRadius, departureAimKmPerSec: aim,
        approachPositionResidualKm: norm(approach.residual), departureCorrections, captureCorrections,
        seed: {
          lambertDepartureC3Km2PerSec2: refinement.lambertDepartureC3Km2PerSec2,
          refinedDepartureC3Km2PerSec2: refinement.refinedDepartureC3Km2PerSec2,
          refinedArrivalSpeedKmPerSec: refinement.arrivalVInfKmPerSec,
        },
      };
    }
    aimRadius += targetRp - (circularTarget ? capture.finalRadiusKm : capture.elements.periapsisRadiusKm);
  }
  throw new RangeError("Earth–Mars capture periapsis targeting did not converge");
}

export function propagateEarthMarsMission(evaluator: Ephemeris, design: EarthMarsMissionDesign, tight = false) {
  const {
    departureTdbS, earthBurnEndTdbS, earthThrustN, cruiseStartTdbS, marsApproachTdbS, unpoweredPeriapsisTdbS,
    captureStartTdbS, captureEndTdbS, orbitEndTdbS,
  } = design;
  const epochs = [departureTdbS, earthBurnEndTdbS, cruiseStartTdbS, marsApproachTdbS, captureStartTdbS, captureEndTdbS, orbitEndTdbS];
  if (epochs.some((epoch, i) => !Number.isFinite(epoch) || (i > 0 && epoch <= epochs[i - 1]!)) ||
      !(marsApproachTdbS < unpoweredPeriapsisTdbS && unpoweredPeriapsisTdbS < orbitEndTdbS) ||
      (!design.inputs && !(captureStartTdbS < unpoweredPeriapsisTdbS && unpoweredPeriapsisTdbS < captureEndTdbS))) {
    throw new RangeError("Earth–Mars mission epochs must be finite and ordered");
  }
  const { vehicle } = resolveEarthMarsMissionInputs(design.inputs);
  if (!(earthThrustN > 0 && earthThrustN <= vehicle.maxEarthThrustN)) {
    throw new RangeError("Invalid Earth departure thrust");
  }
  if (design.inputs && design.parkingStateEarthCentered.massKg !== vehicle.initialMassKg) {
    throw new RangeError("Parking mass does not match the payload and propellant configuration");
  }
  const propagate = makePropagator(evaluator, vehicle.dryMassKg, tight);
  const legs: { id: EarthMarsLegId; trajectory: Trajectory; diagnostics: IntegratedTrajectoryResult["diagnostics"] }[] = [];
  let state = design.parkingStateEarthCentered;
  let center: MissionCenter = EARTH;

  function leg(id: EarthMarsLegId, bodyId: MissionCenter, start: number, end: number,
    maxStepS: number, samples: readonly number[], burn?: Burn) {
    const previous = legs.at(-1)?.trajectory.samples.at(-1);
    if (previous) state = fromSample(changeOrigin(evaluator, previous, center, bodyId, start));
    const result = propagate(bodyId, start, end, state, maxStepS, burn, samples);
    center = bodyId;

    legs.push({
      id, diagnostics: result.diagnostics,
      trajectory: {
        ...result.trajectory,
        events: burn === undefined ? [] : [
          { tdb: tdb(burn.start), kind: "burn-start", bodyId },
          { tdb: tdb(burn.end), kind: "burn-end", bodyId },
        ],
      },
    });
    return legs.at(-1)!.trajectory.samples;
  }

  const earthSamples = earthSampling(departureTdbS, earthBurnEndTdbS, cruiseStartTdbS);
  const earth = leg("earth-departure", EARTH, departureTdbS, cruiseStartTdbS, 1_800,
    earthSamples, earthBurn(departureTdbS, earthBurnEndTdbS, earthThrustN));
  leg("cruise", SUN, cruiseStartTdbS, marsApproachTdbS, 21_600,
    sampleOffsets(cruiseStartTdbS, marsApproachTdbS, 21_600));
  const finalHourSamples = Array.from({ length: 120 }, (_, i) => captureStartTdbS - (i + 1) * 30)
    .filter(epoch => epoch > marsApproachTdbS);
  const approachSamples = sampleOffsets(marsApproachTdbS, captureStartTdbS, 900, finalHourSamples);
  const approach = leg("mars-approach", MARS, marsApproachTdbS, captureStartTdbS, 1_800, approachSamples);
  const capture = leg("mars-capture", MARS, captureStartTdbS, captureEndTdbS, 12,
    sampleOffsets(captureStartTdbS, captureEndTdbS, 4), marsBurn(captureStartTdbS, captureEndTdbS, vehicle));
  const orbit = leg("mars-orbit", MARS, captureEndTdbS, orbitEndTdbS, 120,
    sampleOffsets(captureEndTdbS, orbitEndTdbS, 120));

  const earthExit = earth.at(-1)!;
  const incoming = approach[0]!;
  const insertion = capture.at(-1)!;
  const orbitEnd = orbit.at(-1)!;
  return {
    legs,
    departureC3Km2PerSec2: 2 * osculatingConic(earthExit.pos, earthExit.vel, earthMu).specificEnergyKm2PerSec2,
    bPlane: { tdb: incoming.tdb, ...incomingBPlane(incoming.pos, incoming.vel, marsMu, eclipticPole) },
    insertionElements: boundOrbitElements(insertion.pos, insertion.vel, marsMu),
    onePeriodLaterElements: boundOrbitElements(orbitEnd.pos, orbitEnd.vel, marsMu),
  };
}
