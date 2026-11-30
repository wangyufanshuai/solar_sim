import { BODY_NAIF_IDS } from "../astro/bodyCatalog";
import type { EphemerisEvaluator, TdbTime, TrajectorySample, Vec3 } from "../astro/contract";
import { DE440_GM } from "../astro/de440Constants";
import { transformInertialVector } from "../astro/frames";
import { iauRotation, toIauState } from "../astro/iauOrientation";
import { EARTH_MARS_FORCE_BODIES } from "./earthMarsMission";
import { thirdBodyForceFromEphemeris } from "./ephemerisForces";
import { importEpoch } from "./importTime";
import type { ImportedSegment, ImportedState } from "./importedEphemeris";
import { add, cross, dot, incomingBPlane, norm, scale, subtract, unit } from "./planetaryConics";
import { integrateSpacecraftTrajectory, type SpacecraftForceModel } from "./spacecraftDynamics";
import {
  compareLinearAndMonteCarlo, createFixedMassSpacecraftModel, projectStateCovariance, propagateVariational,
  type State6,
} from "./stateTransitionMatrix";

const dayS = 86_400;
const sun = "sun";
const mars = "mars-barycenter";
const marsMu = DE440_GM[4]! / 1e9;
const sunPressureNPerM2 = 1361 / 299_792_458;
const auM = 149_597_870_700;
const eclipticNorth = transformInertialVector([0, 0, 1], "ECLIPJ2000", "ICRF");
const tdb = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });
const utcSeconds = (iso: string) => importEpoch(iso, "UTC").secondsSinceJ2000;
const tdbSeconds = (iso: string) => importEpoch(iso, "TDB").secondsSinceJ2000;
export const mars2020NavigationBodies = [sun, ...EARTH_MARS_FORCE_BODIES] as const;
export const mars2020Entry = {
  utc: "2021-02-18T20:36:50Z",
  radiusKm: 3_522.2,
  publishedInertialFlightPathAngleDeg: -15.48,
  publishedMarsFixedSpeedKmPerSec: 5.3336,
  publishedMarsFixedFlightPathAngleDeg: -16.18,
} as const;

const cruiseStart = "2020-11-15T12:55:00";
const radiationProbeM2PerKg = 0.004;
const initialBudget = {
  initialWetMassKg: 4_000,
  hypotheticalCruisePropellantKg: 70,
  ispS: 220,
  standardGravityMPerSec2: 9.80665,
} as const;
const correctionBrackets = [
  { id: "TCM-1", first: "2020-08-14T23:55:00", last: "2020-08-15T01:55:00" },
  { id: "TCM-2", first: "2020-09-30T21:55:00", last: "2020-09-30T22:55:00" },
  { id: "TCM-3", first: "2020-12-18T18:55:00", last: "2020-12-18T19:55:00" },
] as const;
const covarianceAssumptions = {
  positionSigmaKm: 0.1,
  velocitySigmaKmPerSec: 1e-7,
  thrustMagnitudeFractionSigma: 0.005,
  thrustPointingSigmaDegPerAxis: 0.25,
};
const approachSeconds = utcSeconds(mars2020Entry.utc) - dayS;
export const mars2020ForecastEndTdbSeconds = utcSeconds(mars2020Entry.utc) + dayS;

type Evaluator = Pick<EphemerisEvaluator, "bodyState">;
type Center = typeof sun | typeof mars;

/** Estimate a coasting-position discontinuity and the first-order equivalent impulse timing. */
export function characterizeCorrection(expectedPost: ImportedState, sourcePost: ImportedState, bracketS: number) {
  const deltaPositionKm = subtract(sourcePost.posKm, expectedPost.posKm);
  const deltaVelocityKmPerSec = subtract(sourcePost.velKmPerSec, expectedPost.velKmPerSec);
  const deltaV2 = dot(deltaVelocityKmPerSec, deltaVelocityKmPerSec);
  const lead = deltaV2 > 0 ? dot(deltaPositionKm, deltaVelocityKmPerSec) / deltaV2 : null;
  const transverse = lead === null ? deltaPositionKm : subtract(deltaPositionKm, scale(deltaVelocityKmPerSec, lead));
  return {
    deltaPositionKm, deltaVelocityKmPerSec, deltaVMPerSec: 1000 * Math.sqrt(deltaV2),
    positionGapKm: norm(deltaPositionKm), transversePositionGapKm: norm(transverse),
    leadBeforePostStateS: lead, fitsInsideSourceBracket: lead !== null && lead >= 0 && lead <= bracketS,
  };
}

type AdvanceCoast = (initial: ImportedState, end: TdbTime) => ImportedState;

function coastAfterImpulse(initial: ImportedState, deltaVelocityKmPerSec: Vec3, end: TdbTime, coast: AdvanceCoast) {
  const kicked = { ...initial, velKmPerSec: add(initial.velKmPerSec, deltaVelocityKmPerSec) };
  return initial.tdb.secondsSinceJ2000 === end.secondsSinceJ2000 ? kicked : coast(kicked, end);
}

/** Fit the best in-bracket instantaneous impulse with the archived final velocity held fixed. */
export function fitImpulseInBracket(before: ImportedState, after: ImportedState, coast: AdvanceCoast) {
  const start = before.tdb.secondsSinceJ2000, end = after.tdb.secondsSinceJ2000;
  if (!(Number.isFinite(start) && Number.isFinite(end) && start < end)) {
    throw new RangeError("Impulse fit requires ordered pre- and post-maneuver epochs");
  }
  const estimatedDeltaV = subtract(after.velKmPerSec, coast(before, after.tdb).velKmPerSec);
  const epochToleranceS = 0.01;
  const velocityToleranceKmPerSec = 1e-10;

  function at(seconds: number) {
    const epoch = tdb(seconds);
    const preImpulse = seconds === start ? before : coast(before, epoch);
    let deltaVelocityKmPerSec = estimatedDeltaV;
    // For these short heliocentric arcs the change in gravity from the kick is small.
    // Iterating the delivery error closes the post velocity without fitting any position components.
    for (let i = 0; i < 8; i++) {
      const post = coastAfterImpulse(preImpulse, deltaVelocityKmPerSec, after.tdb, coast);
      const velocityError = subtract(after.velKmPerSec, post.velKmPerSec);
      if (norm(velocityError) <= velocityToleranceKmPerSec) {
        const deltaPositionKm = subtract(after.posKm, post.posKm);
        const boundary = seconds === start ? "start" : seconds === end ? "end" : "interior";
        return {
          epoch, boundary, post, deltaVelocityKmPerSec, deltaVMPerSec: 1000 * norm(deltaVelocityKmPerSec),
          deltaPositionKm, positionErrorKm: norm(deltaPositionKm), velocityErrorMPerSec: 1000 * norm(velocityError),
        };
      }
      deltaVelocityKmPerSec = add(deltaVelocityKmPerSec, velocityError);
    }
    throw new RangeError("In-bracket impulse fit did not close on the post-maneuver velocity");
  }

  // Minimize the position residual over the recorded interval with a bounded golden-section search.
  // The endpoints are explicit candidates when the equivalent epoch lies outside the interval.
  const ratio = (Math.sqrt(5) - 1) / 2;
  let lo = start, hi = end;
  let left = at(hi - ratio * (hi - lo)), right = at(lo + ratio * (hi - lo));
  while (hi - lo > epochToleranceS) {
    if (left.positionErrorKm < right.positionErrorKm) {
      hi = right.epoch.secondsSinceJ2000;
      right = left;
      left = at(hi - ratio * (hi - lo));
    } else {
      lo = left.epoch.secondsSinceJ2000;
      left = right;
      right = at(lo + ratio * (hi - lo));
    }
  }
  return [at(start), at(end), left, right].reduce((best, candidate) =>
    candidate.positionErrorKm < best.positionErrorKm ? candidate : best);
}

type CorrectionSample = {
  readonly initialPositionErrorKm: Vec3;
  readonly initialVelocityErrorKmPerSec: Vec3;
  readonly deliveredDeltaVelocityKmPerSec: Vec3;
};

/** Propagate a dispersed maneuver and apply its post-state error to the archived state at the same epoch. */
export function propagateCorrectionSample(
  before: ImportedState, after: ImportedState, fit: Pick<ReturnType<typeof fitImpulseInBracket>, "epoch" | "post">,
  sample: CorrectionSample, coast: AdvanceCoast,
): ImportedState {
  const start = {
    tdb: before.tdb,
    posKm: add(before.posKm, sample.initialPositionErrorKm),
    velKmPerSec: add(before.velKmPerSec, sample.initialVelocityErrorKmPerSec),
  };
  const preImpulse = start.tdb.secondsSinceJ2000 === fit.epoch.secondsSinceJ2000 ? start : coast(start, fit.epoch);
  const delivered = coastAfterImpulse(preImpulse, sample.deliveredDeltaVelocityKmPerSec, after.tdb, coast);
  // Carry the propagated error onto the archive, keeping the nominal fit residual fixed.
  return {
    tdb: after.tdb,
    posKm: add(after.posKm, subtract(delivered.posKm, fit.post.posKm)),
    velKmPerSec: add(after.velKmPerSec, subtract(delivered.velKmPerSec, fit.post.velKmPerSec)),
  };
}

export function marsEntryConditions(state: ImportedState) {
  const radiusKm = norm(state.posKm), speed = norm(state.velKmPerSec);
  if (!(radiusKm > 0 && speed > 0)) throw new RangeError("Invalid Mars entry state");
  const radialSpeedKmPerSec = dot(state.posKm, state.velKmPerSec) / radiusKm;
  const tangentialSpeedKmPerSec = norm(cross(state.posKm, state.velKmPerSec)) / radiusKm;
  const fixed = toIauState(state.posKm, state.velKmPerSec, iauRotation("mars", state.tdb.secondsSinceJ2000));
  const fixedRadial = dot(fixed.posKm, fixed.velKmPerSec) / radiusKm;
  const fixedTangent = norm(cross(fixed.posKm, fixed.velKmPerSec)) / radiusKm;
  return {
    ...state, radiusKm, radialSpeedKmPerSec, inertialSpeedKmPerSec: speed,
    inertialFlightPathAngleDeg: Math.atan2(radialSpeedKmPerSec, tangentialSpeedKmPerSec) * 180 / Math.PI,
    marsFixedSpeedKmPerSec: norm(fixed.velKmPerSec),
    marsFixedFlightPathAngleDeg: Math.atan2(fixedRadial, fixedTangent) * 180 / Math.PI,
  };
}

const toState = (sample: TrajectorySample): ImportedState => ({
  tdb: sample.tdb, posKm: sample.pos, velKmPerSec: sample.vel,
});

function coastModel(evaluator: Evaluator, center: Center, radiationM2PerKg: number): SpacecraftForceModel {
  const thirdBodies = mars2020NavigationBodies.filter(id => id !== center).map(id =>
    thirdBodyForceFromEphemeris(evaluator, id, center, DE440_GM[BODY_NAIF_IDS[id]]!),
  );
  return {
    central: center === sun ? {
      // Inverse-square radial SRP with constant effective Cr*A/m is equivalent to reducing solar GM.
      muM3PerSec2: DE440_GM[10]! - sunPressureNPerM2 * auM * auM * radiationM2PerKg, radiusM: 695_700_000,
    } : {
      muM3PerSec2: DE440_GM[4]!, radiusM: 3_396_190, soiRadiusM: mars2020Entry.radiusKm * 1000,
    },
    thirdBodies,
    dryMassKg: 1, thrust: () => ({ thrustN: [0, 0, 0], ispS: 0 }),
    ...(center === mars && radiationM2PerKg > 0 ? { sun: {
      positionAt: (time: number) => scale(evaluator.bodyState(sun, tdb(time), "ICRF", { bodyId: mars }).posKm, 1000),
      areaM2: radiationM2PerKg,
    } } : {}),
  };
}

function propagate(initial: ImportedState, times: readonly TdbTime[], center: Center, model: SpacecraftForceModel, maxStepS: number) {
  const start = initial.tdb.secondsSinceJ2000;
  return integrateSpacecraftTrajectory({
    craftId: "naif:-168", frame: "ICRF", origin: { bodyId: center }, epochTdbSeconds: start,
    initialState: { positionM: scale(initial.posKm, 1000), velocityMPerSec: scale(initial.velKmPerSec, 1000), massKg: 1 },
    sampleTimesS: [0, ...times.map(time => time.secondsSinceJ2000 - start)],
    integrator: { maxStepS, relativeTolerance: 3e-13 },
    model,
  }).trajectory;
}

function forecastApproach(
  evaluator: Evaluator, initial: ImportedState, models: { cruise: SpacecraftForceModel; terminal: SpacecraftForceModel },
  maxCruiseStepS: number,
) {
  const startS = initial.tdb.secondsSinceJ2000;
  const cruise = startS < approachSeconds ?
    toState(propagate(initial, [tdb(approachSeconds)], sun, models.cruise, maxCruiseStepS).samples.at(-1)!) : initial;
  const origin = evaluator.bodyState(sun, cruise.tdb, "ICRF", { bodyId: mars });
  const relative = { tdb: cruise.tdb, posKm: add(cruise.posKm, origin.posKm),
    velKmPerSec: add(cruise.velKmPerSec, origin.velKmPerSec) };
  const plane = incomingBPlane(relative.posKm, relative.velKmPerSec, marsMu, eclipticNorth);
  const startApproachS = relative.tdb.secondsSinceJ2000;
  const cadenceS = 1200;
  const count = Math.ceil((mars2020ForecastEndTdbSeconds - startApproachS) / cadenceS);
  const times = Array.from({ length: count }, (_, i) => tdb(Math.min(startApproachS + (i + 1) * cadenceS, mars2020ForecastEndTdbSeconds)));
  const approach = propagate(relative, times, mars, models.terminal, 240);

  function stateAt(time: TdbTime) {
    const previous = approach.samples.findLast(sample => sample.tdb.secondsSinceJ2000 <= time.secondsSinceJ2000)!;
    if (previous.tdb.secondsSinceJ2000 === time.secondsSinceJ2000) return toState(previous);
    return toState(propagate(toState(previous), [time], mars, models.terminal, 20).samples.at(-1)!);
  }
  const entryEvent = approach.events.find(event => event.kind === "soi");
  const closestEvent = approach.events.find(event => event.kind === "periapsis");
  const entry = entryEvent ? marsEntryConditions(stateAt(entryEvent.tdb)) : null;
  if (entry && !(entry.radialSpeedKmPerSec < 0 && Math.abs(entry.radiusKm - mars2020Entry.radiusKm) < 1e-3)) {
    throw new RangeError("Mars entry sphere did not resolve an inward root");
  }
  const closest = closestEvent ? stateAt(closestEvent.tdb) : null;
  return {
    bPlane: { tdb: relative.tdb, bDotTKm: plane.bDotTKm, bDotRKm: plane.bDotRKm,
      bVectorKm: plane.bVectorKm, tHat: plane.tHat, rHat: plane.rHat, sHat: plane.sHat,
      vInfinityKmPerSec: plane.excessSpeedKmPerSec, twoBodyPeriapsisRadiusKm: plane.periapsisRadiusKm },
    entry,
    vacuumClosest: closest && { tdb: closest.tdb, radiusKm: norm(closest.posKm) },
  };
}

function navigationWithRadiation(evaluator: Evaluator, radiationM2PerKg: number) {
  const models = { cruise: coastModel(evaluator, sun, radiationM2PerKg),
    terminal: coastModel(evaluator, mars, radiationM2PerKg) };
  return {
    coast: (initial: ImportedState, end: TdbTime) => toState(propagate(initial, [end], sun, models.cruise, 600).samples.at(-1)!),
    forecast: (initial: ImportedState, stepS = 21_600) => forecastApproach(evaluator, initial, models, stepS),
  };
}

type Navigation = ReturnType<typeof navigationWithRadiation>;

function compareCorrection(navigation: Navigation, before: ImportedState, after: ImportedState) {
  const { coast, forecast } = navigation;
  const coastAcross = coast(before, after.tdb);
  const effectiveImpulse = characterizeCorrection(coastAcross, after, after.tdb.secondsSinceJ2000 - before.tdb.secondsSinceJ2000);
  const noCorrection = forecast(before), withCorrection = forecast(after);
  const fit = fitImpulseInBracket(before, after, coast);
  const impulseForecast = forecast(fit.post);
  const basis = noCorrection.bPlane;
  function bShift(from: typeof basis, to: typeof basis) {
    const vector = subtract(to.bVectorKm, from.bVectorKm);
    return { t: dot(vector, basis.tHat), r: dot(vector, basis.rHat) };
  }
  function eventShift(from: { tdb: TdbTime } | null, to: { tdb: TdbTime } | null) {
    return from && to ? to.tdb.secondsSinceJ2000 - from.tdb.secondsSinceJ2000 : null;
  }
  return {
    before, after, coastAcross, effectiveImpulse, noCorrection, withCorrection,
    bPlaneShiftInPreBurnBasisKm: bShift(basis, withCorrection.bPlane),
    vacuumClosestShiftS: eventShift(noCorrection.vacuumClosest, withCorrection.vacuumClosest),
    entryShiftS: eventShift(noCorrection.entry, withCorrection.entry),
    reconstructedImpulse: {
      ...fit, forecast: impulseForecast,
      bPlaneShiftInPreBurnBasisKm: bShift(basis, impulseForecast.bPlane),
      remainingBPlaneShiftInPreBurnBasisKm: bShift(impulseForecast.bPlane, withCorrection.bPlane),
      vacuumClosestShiftS: eventShift(noCorrection.vacuumClosest, impulseForecast.vacuumClosest),
      remainingVacuumClosestShiftS: eventShift(impulseForecast.vacuumClosest, withCorrection.vacuumClosest),
      entryShiftS: eventShift(noCorrection.entry, impulseForecast.entry),
      remainingEntryShiftS: eventShift(impulseForecast.entry, withCorrection.entry),
    },
  };
}

/** Re-run the same forecasts and impulse fit using independently sampled maneuver brackets. */
export function forecastMars2020ReferenceBrackets(
  brackets: readonly { id: string; before: ImportedState; after: ImportedState }[],
  evaluator: Evaluator,
  radiationM2PerKg: number,
) {
  const navigation = navigationWithRadiation(evaluator, radiationM2PerKg);
  return brackets.map(({ id, before, after }) => ({ id, ...compareCorrection(navigation, before, after) }));
}

function calibrateRadiation(states: readonly ImportedState[], evaluator: Evaluator) {
  const initial = states[0]!;
  const times = states.slice(1).map(state => state.tdb);
  const baseline = propagate(initial, times, sun, coastModel(evaluator, sun, 0), 3600);
  const probe = propagate(initial, times, sun, coastModel(evaluator, sun, radiationProbeM2PerKg), 3600);
  const calibrationHours = 72;
  let correlation = 0, power = 0;
  for (let i = 1; i <= calibrationHours; i++) {
    const offset = subtract(probe.samples[i]!.pos, baseline.samples[i]!.pos);
    correlation += dot(offset, subtract(states[i]!.posKm, baseline.samples[i]!.pos));
    power += dot(offset, offset);
  }
  const radiationM2PerKg = radiationProbeM2PerKg * correlation / power;
  if (!(radiationM2PerKg >= 0 && radiationM2PerKg < 0.03)) {
    throw new RangeError("Fitted cruise Cr*A/m is outside the modeled range: " + radiationM2PerKg);
  }
  const fitted = propagate(initial, times, sun, coastModel(evaluator, sun, radiationM2PerKg), 3600);
  return {
    radiationM2PerKg, initial, calibrationHours, holdoutHours: states.length - 1 - calibrationHours,
    rows: states.slice(1).map((state, i) => ({
      tdbSeconds: state.tdb.secondsSinceJ2000, role: i < calibrationHours ? "fit" : "holdout",
      pointMassPositionKm: norm(subtract(baseline.samples[i + 1]!.pos, state.posKm)),
      radiationPositionKm: norm(subtract(fitted.samples[i + 1]!.pos, state.posKm)),
      radiationVelocityKmPerSec: norm(subtract(fitted.samples[i + 1]!.vel, state.velKmPerSec)),
    })),
  };
}

function randomNormal(seed: number) {
  let state = seed | 0;
  function uniform() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) + 0.5) / 4294967296;
  }
  return () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}

function percentile(values: readonly number[]) {
  if (values.length === 0) return null;
  const ordered = [...values].sort((a, b) => a - b);
  function at(fraction: number) {
    const index = fraction * (ordered.length - 1), lower = Math.floor(index);
    return ordered[lower]! + (index - lower) * (ordered[Math.ceil(index)]! - ordered[lower]!);
  }
  return { count: values.length, p05: at(0.05), p50: at(0.50), p95: at(0.95) };
}

function spendPropellant(mass: number, deltaV: number): number {
  return -mass * Math.expm1(-deltaV / (initialBudget.ispS * initialBudget.standardGravityMPerSec2));
}

/** Evaluate the two one-sided forecasts at each TCM, then disperse the final correction and its initial state. */
export function buildMars2020NavigationBenchmark(
  archive: ImportedSegment, evaluator: Evaluator, { seed, trials }: { seed: number; trials: number },
) {
  if (archive.center === "SSB" || archive.center.bodyId !== sun || archive.frame !== "ICRF" || archive.timeSystem !== "TDB") {
    throw new RangeError("Mars 2020 navigation benchmark needs a heliocentric ICRF/TDB archive");
  }
  if (!Number.isInteger(seed) || (seed | 0) === 0 || !Number.isInteger(trials) || trials < 1) {
    throw new RangeError("Monte Carlo needs a nonzero seed and positive trial count");
  }
  function recordIndex(label: string): number {
    const expected = tdbSeconds(label);
    const index = archive.states.findIndex(state => Math.abs(state.tdb.secondsSinceJ2000 - expected) < 5e-5);
    if (index < 0) throw new RangeError("Archive missing Mars 2020 vector at " + label);
    return index;
  }
  const firstCruise = recordIndex(cruiseStart);
  const cruise = calibrateRadiation(archive.states.slice(firstCruise, firstCruise + 7 * 24 + 1), evaluator);
  const navigation = navigationWithRadiation(evaluator, cruise.radiationM2PerKg);
  const { coast, forecast } = navigation;
  let initialMassKg: number = initialBudget.initialWetMassKg;

  const maneuvers = correctionBrackets.map(bracket => {
    const first = recordIndex(bracket.first), last = recordIndex(bracket.last);
    const before = archive.states[first]!, after = archive.states[last]!;
    const correction = compareCorrection(navigation, before, after);
    const components = archive.states.slice(first + 1, last + 1).map((right, i) => {
      const left = archive.states[first + i]!;
      const predicted = coast(left, right.tdb);
      return characterizeCorrection(predicted, right, right.tdb.secondsSinceJ2000 - left.tdb.secondsSinceJ2000).deltaVMPerSec;
    });
    const modelCostMPerSec = components.reduce((total, component) => total + component, 0);
    const modelFuelUsedKg = spendPropellant(initialMassKg, modelCostMPerSec);
    const massBeforeKg = initialMassKg;
    initialMassKg -= modelFuelUsedKg;
    return { id: bracket.id, ...correction, components, modelCostMPerSec, massBeforeKg, modelFuelUsedKg };
  });
  const archiveLast = archive.states.at(-1)!;
  const shortArc = forecast(archiveLast);
  const last = maneuvers.at(-1)!;
  const nominalForecast = last.withCorrection;
  const nominalB = nominalForecast.bPlane;
  const nominalEntry = nominalForecast.entry;
  if (!nominalEntry || !shortArc.entry) throw new RangeError("The baseline Mars 2020 forecast must hit the entry surface");
  const impulseReference = last.reconstructedImpulse;
  const direction = unit(impulseReference.deltaVelocityKmPerSec);
  const side = unit(cross(direction, Math.abs(direction[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1]));
  const up = cross(direction, side);
  const random = randomNormal(seed);
  const gaussianVec = (sigma: number): Vec3 => [random() * sigma, random() * sigma, random() * sigma];
  const pointingSigma = covarianceAssumptions.thrustPointingSigmaDegPerAxis * Math.PI / 180;
  const zeroErrorPost = propagateCorrectionSample(last.before, last.after, impulseReference, {
    initialPositionErrorKm: [0, 0, 0], initialVelocityErrorKmPerSec: [0, 0, 0],
    deliveredDeltaVelocityKmPerSec: impulseReference.deltaVelocityKmPerSec,
  }, coast);

  const outcomes = Array.from({ length: trials }, (_, i) => {
    const positionError = gaussianVec(covarianceAssumptions.positionSigmaKm);
    const velocityError = gaussianVec(covarianceAssumptions.velocitySigmaKmPerSec);
    const deliveredDirection = unit(add(direction, add(scale(side, pointingSigma * random()), scale(up, pointingSigma * random()))));
    const netMagnitude = impulseReference.deltaVMPerSec * (1 + random() * covarianceAssumptions.thrustMagnitudeFractionSigma);
    const post = propagateCorrectionSample(last.before, last.after, impulseReference, {
      initialPositionErrorKm: positionError, initialVelocityErrorKmPerSec: velocityError,
      deliveredDeltaVelocityKmPerSec: scale(deliveredDirection, netMagnitude / 1000),
    }, coast);
    const test = forecast(post);
    const fuelKg = spendPropellant(last.massBeforeKg, netMagnitude);
    const bDelta = subtract(test.bPlane.bVectorKm, nominalB.bVectorKm);
    return {
      trial: i, deltaBdotTKm: dot(bDelta, nominalB.tHat), deltaBdotRKm: dot(bDelta, nominalB.rHat),
      entryTimeErrorS: test.entry ? test.entry.tdb.secondsSinceJ2000 - nominalEntry.tdb.secondsSinceJ2000 : null,
      entrySpeedErrorMPerSec: test.entry ? 1000 * (test.entry.inertialSpeedKmPerSec - nominalEntry.inertialSpeedKmPerSec) : null,
      entryAngleErrorDeg: test.entry ? test.entry.inertialFlightPathAngleDeg - nominalEntry.inertialFlightPathAngleDeg : null,
      entryMarsFixedSpeedErrorMPerSec: test.entry ? 1000 * (test.entry.marsFixedSpeedKmPerSec - nominalEntry.marsFixedSpeedKmPerSec) : null,
      entryMarsFixedAngleErrorDeg: test.entry ? test.entry.marsFixedFlightPathAngleDeg - nominalEntry.marsFixedFlightPathAngleDeg : null,
      estimatedRemainingKg: initialBudget.hypotheticalCruisePropellantKg -
        (initialBudget.initialWetMassKg - last.massBeforeKg) - fuelKg,
    };
  });
  const of = (key: keyof typeof outcomes[number]) => percentile(outcomes.flatMap(row => row[key] === null ? [] : [row[key]!]));
  const fine = forecast(last.after, 10_800);
  if (!fine.entry) throw new RangeError("Refined approach lost the baseline Mars 2020 entry");
  return {
    cruise, maneuvers,
    entryReference: mars2020Entry,
    shortArc: {
      initial: archiveLast, ...shortArc,
      entryTimeDifferenceS: shortArc.entry.tdb.secondsSinceJ2000 - utcSeconds(mars2020Entry.utc),
      entryAngleDifferenceDeg: shortArc.entry.inertialFlightPathAngleDeg - mars2020Entry.publishedInertialFlightPathAngleDeg,
      entryMarsFixedSpeedDifferenceMPerSec: 1000 * (shortArc.entry.marsFixedSpeedKmPerSec - mars2020Entry.publishedMarsFixedSpeedKmPerSec),
      entryMarsFixedAngleDifferenceDeg: shortArc.entry.marsFixedFlightPathAngleDeg - mars2020Entry.publishedMarsFixedFlightPathAngleDeg,
    },
    numericalConvergence: { bVectorDifferenceM: 1000 * norm(subtract(fine.bPlane.bVectorKm, nominalB.bVectorKm)),
      entryTimeDifferenceS: fine.entry.tdb.secondsSinceJ2000 - nominalEntry.tdb.secondsSinceJ2000,
      entryPositionDifferenceM: 1000 * norm(subtract(fine.entry.posKm, nominalEntry.posKm)) },
    propellant: { ...initialBudget, modeledUseKg: initialBudget.initialWetMassKg - initialMassKg,
      modeledRemainingKg: initialBudget.hypotheticalCruisePropellantKg - (initialBudget.initialWetMassKg - initialMassKg) },
    monteCarlo: {
      seed, trials, startTdb: last.after.tdb, initialStateTdb: last.before.tdb, impulseTdb: impulseReference.epoch,
      maneuver: last.id, assumptions: covarianceAssumptions,
      impulseLeadS: last.after.tdb.secondsSinceJ2000 - impulseReference.epoch.secondsSinceJ2000,
      zeroErrorPositionResidualKm: norm(subtract(zeroErrorPost.posKm, last.after.posKm)),
      zeroErrorVelocityResidualKmPerSec: norm(subtract(zeroErrorPost.velKmPerSec, last.after.velKmPerSec)),
      entryHits: outcomes.filter(row => row.entryTimeErrorS !== null).length,
      distributions: {
        deltaBdotTKm: of("deltaBdotTKm"), deltaBdotRKm: of("deltaBdotRKm"),
        entryTimeErrorS: of("entryTimeErrorS"), entrySpeedErrorMPerSec: of("entrySpeedErrorMPerSec"),
        entryAngleErrorDeg: of("entryAngleErrorDeg"),
        entryMarsFixedSpeedErrorMPerSec: of("entryMarsFixedSpeedErrorMPerSec"),
        entryMarsFixedAngleErrorDeg: of("entryMarsFixedAngleErrorDeg"),
        estimatedRemainingKg: of("estimatedRemainingKg"),
      },
      outcomes,
    },
  };
}

const bPlaneDispersionKeys = ["deltaBdotTKm", "deltaBdotRKm"] as const;
const entryDispersionKeys = [
  "entryTimeErrorS", "entrySpeedErrorMPerSec", "entryAngleErrorDeg",
  "entryMarsFixedSpeedErrorMPerSec", "entryMarsFixedAngleErrorDeg",
] as const;

function stateInSi(state: ImportedState): State6 {
  return Float64Array.from([...state.posKm, ...state.velKmPerSec], value => 1000 * value);
}

function stateFromSi(state: State6, epoch: TdbTime): ImportedState {
  return { tdb: epoch, posKm: [state[0]! / 1000, state[1]! / 1000, state[2]! / 1000],
    velKmPerSec: [state[3]! / 1000, state[4]! / 1000, state[5]! / 1000] };
}

function observableJacobian(state: State6, posStepM: number, velStepMPerSec: number, observe: (x: State6) => number[]) {
  const jacobian = observe(state).map(() => new Float64Array(6));
  const trial = state.slice();
  for (let column = 0; column < 6; column++) {
    const value = state[column]!, step = column < 3 ? posStepM : velStepMPerSec;
    const plus = value + step, minus = value - step;
    trial[column] = plus;
    const forward = observe(trial);
    trial[column] = minus;
    const backward = observe(trial);
    trial[column] = value;
    jacobian.forEach((row, i) => { row[column] = (forward[i]! - backward[i]!) / (plus - minus); });
  }
  return jacobian;
}

function applyJacobian(row: Float64Array, delta: ArrayLike<number>): number {
  return row.reduce((sum, coefficient, i) => sum + coefficient * delta[i]!, 0);
}

function mapStateError(phi: Float64Array, delta: ArrayLike<number>): State6 {
  return Float64Array.from({ length: 6 }, (_, row) => applyJacobian(phi.subarray(6 * row, 6 * (row + 1)), delta));
}

function entryObservables(entry: ReturnType<typeof marsEntryConditions>): number[] {
  return [1000 * entry.inertialSpeedKmPerSec, entry.inertialFlightPathAngleDeg,
    1000 * entry.marsFixedSpeedKmPerSec, entry.marsFixedFlightPathAngleDeg];
}

function centralSpread<Key extends string>(keys: readonly Key[], comparison: ReturnType<typeof compareLinearAndMonteCarlo>) {
  return comparison.axes.map(({ index, linear, empirical }) => {
    const empiricalEquivalentSigma = empirical.width / (2 * comparison.linearWidthSigma);
    const relativeSigmaDifference = empiricalEquivalentSigma > 0
      ? Math.abs(linear.sigma / empiricalEquivalentSigma - 1) : null;
    return { observable: keys[index]!, linear, empirical, empiricalEquivalentSigma, relativeSigmaDifference };
  });
}

type Tcm3Benchmark = Pick<ReturnType<typeof buildMars2020NavigationBenchmark>, "cruise" | "maneuvers" | "monteCarlo">;

/** Compare the TCM-3 linear covariance against the existing full-trajectory Monte Carlo outcomes. */
export function buildMars2020Tcm3Dispersion(benchmark: Tcm3Benchmark, evaluator: Evaluator) {
  const { monteCarlo } = benchmark;
  const maneuver = benchmark.maneuvers.find(item => item.id === "TCM-3");
  if (!maneuver || monteCarlo.maneuver !== maneuver.id || monteCarlo.outcomes.length !== monteCarlo.trials) {
    throw new RangeError("Expected the TCM-3 trajectory ensemble");
  }
  const { before, after, reconstructedImpulse: fit, withCorrection: { bPlane: nominalB, entry: nominalEntry } } = maneuver;
  if (!nominalEntry) throw new RangeError("The TCM-3 nominal must cross the entry sphere");
  const { assumptions } = monteCarlo;
  const models = {
    cruise: coastModel(evaluator, sun, benchmark.cruise.radiationM2PerKg),
    terminal: coastModel(evaluator, mars, benchmark.cruise.radiationM2PerKg),
  };
  const heliocentric = createFixedMassSpacecraftModel(models.cruise, 1);
  const marsCentred = createFixedMassSpacecraftModel(models.terminal, 1);
  const leg = (initialState: State6, from: TdbTime, to: TdbTime, initialCovariance: Float64Array,
    dynamics: typeof heliocentric, maxStepS: number) => propagateVariational({
    initialState, initialCovariance, dynamics,
    t0S: from.secondsSinceJ2000, durationS: to.secondsSinceJ2000 - from.secondsSinceJ2000,
    integrator: { maxStepS, relativeTolerance: 3e-13, absoluteTolerance: [1e-4, 1e-4, 1e-4, 1e-7, 1e-7, 1e-7] },
  });

  const initialCovariance = new Float64Array(36);
  for (let i = 0; i < 6; i++) {
    const sigma = i < 3 ? assumptions.positionSigmaKm : assumptions.velocitySigmaKmPerSec;
    initialCovariance[7 * i] = (1000 * sigma) ** 2;
  }
  const preImpulse = leg(stateInSi(before), before.tdb, fit.epoch, initialCovariance, heliocentric, 600);
  const kick = scale(fit.deltaVelocityKmPerSec, 1000);
  const direction = unit(kick);
  const magnitudeVariance = (fit.deltaVMPerSec * assumptions.thrustMagnitudeFractionSigma) ** 2;
  const pointingVariance = (fit.deltaVMPerSec * assumptions.thrustPointingSigmaDegPerAxis * Math.PI / 180) ** 2;
  const kickCovariance = new Float64Array(9);
  const kickedCovariance = preImpulse.C.slice();
  const kickedState = preImpulse.x.slice();
  for (let i = 0; i < 3; i++) {
    kickedState[i + 3] += kick[i]!;
    for (let j = 0; j < 3; j++) {
      // Equal independent pointing variances sum to the projector orthogonal to the nominal kick.
      const along = direction[i]! * direction[j]!;
      const variance = magnitudeVariance * along + pointingVariance * ((i === j ? 1 : 0) - along);
      kickCovariance[3 * i + j] = variance;
      kickedCovariance[6 * (i + 3) + j + 3] += variance;
    }
  }

  const fittedPost = leg(kickedState, fit.epoch, after.tdb, kickedCovariance, heliocentric, 600);
  // Transfer the fitted post-state error to the archived nominal by translation, with Jacobian I.
  const cruise = leg(stateInSi(after), after.tdb, nominalB.tdb, fittedPost.C, heliocentric, 21_600);
  const handoff = stateFromSi(cruise.x, nominalB.tdb);
  const origin = evaluator.bodyState(sun, handoff.tdb, "ICRF", { bodyId: mars });
  const relative = { tdb: handoff.tdb, posKm: add(handoff.posKm, origin.posKm),
    velKmPerSec: add(handoff.velKmPerSec, origin.velKmPerSec) };
  // The origin changes at a fixed epoch and the ICRF axes stay aligned, so this Jacobian is I as well.
  const relativeSi = stateInSi(relative);
  function bPlaneErrors(bVectorKm: Vec3) {
    const delta = subtract(bVectorKm, nominalB.bVectorKm);
    return [dot(delta, nominalB.tHat), dot(delta, nominalB.rHat)];
  }
  const bRows = observableJacobian(relativeSi, 100, 0.01, state => {
    const local = stateFromSi(state, relative.tdb);
    return bPlaneErrors(incomingBPlane(local.posKm, local.velKmPerSec, marsMu, eclipticNorth).bVectorKm);
  });
  const bCovariance = projectStateCovariance(cruise.C, bRows.flatMap(row => Array.from(row)));

  const terminal = leg(relativeSi, relative.tdb, nominalEntry.tdb, cruise.C, marsCentred, 240);
  const entrySi = stateInSi(nominalEntry);
  const entryRate = new Float64Array(6);
  const entryTime = nominalEntry.tdb.secondsSinceJ2000;
  marsCentred.derivative(entryTime, entrySi, entryRate);
  const surfaceGradient = new Float64Array([...unit(nominalEntry.posKm), 0, 0, 0]);
  const radialSpeedMPerSec = applyJacobian(surfaceGradient, entryRate);
  if (!(radialSpeedMPerSec < 0)) throw new RangeError("Expected an inward TCM-3 entry crossing");
  // δt = −gₓ δx / (gₓ f) for the fixed radius sphere. The event state changes by δx + f δt.
  const timeRow = surfaceGradient.map(value => -value / radialSpeedMPerSec);
  const fixedRows = observableJacobian(entrySi, 10, 0.01, state =>
    entryObservables(marsEntryConditions(stateFromSi(state, nominalEntry.tdb))));
  const beforeTime = entryObservables(marsEntryConditions({ ...nominalEntry, tdb: tdb(entryTime - 1) }));
  const afterTime = entryObservables(marsEntryConditions({ ...nominalEntry, tdb: tdb(entryTime + 1) }));
  const eventRows = fixedRows.map((row, i) => {
    const alongTrack = applyJacobian(row, entryRate) + (afterTime[i]! - beforeTime[i]!) / 2;
    return row.map((value, j) => value + alongTrack * timeRow[j]!);
  });
  const entryRows = [timeRow, ...eventRows];
  const entryCovariance = projectStateCovariance(terminal.C, entryRows.flatMap(row => Array.from(row)));
  const radiusRow = surfaceGradient.map((value, j) => value + radialSpeedMPerSec * timeRow[j]!);
  const radiusSigmaM = Math.sqrt(projectStateCovariance(terminal.C, radiusRow)[0]!);

  const bSamples = monteCarlo.outcomes.map(row => bPlaneDispersionKeys.map(key => row[key]));
  const entrySamples = monteCarlo.outcomes.flatMap(row => {
    const values = entryDispersionKeys.map(key => row[key]);
    return values.every((value): value is number => value !== null) ? [values] : [];
  });
  const bInput = { nominalState: [0, 0], covariance: bCovariance, samples: bSamples };
  const bComparison = compareLinearAndMonteCarlo(bInput);
  const oneSigmaEllipse = compareLinearAndMonteCarlo({ ...bInput, ellipseProbability: -Math.expm1(-0.5) }).ellipseCoverage;
  const entryComparison = compareLinearAndMonteCarlo({
    nominalState: [0, 0, 0, 0, 0], covariance: entryCovariance, samples: entrySamples, ellipseAxes: [0, 2],
  });

  // Check a signed perturbation of both input state and delivered impulse against the nonlinear forecast.
  const probeState = [37, -52, 41, 3e-5, -4e-5, 5e-5];
  const probeKick: Vec3 = [0.00021, -0.00008, 0.00011];
  const atKick = mapStateError(preImpulse.phi, probeState);
  for (let i = 0; i < 3; i++) atKick[i + 3] += probeKick[i]!;
  const atHandoff = mapStateError(cruise.phi, mapStateError(fittedPost.phi, atKick));
  const atEntry = mapStateError(terminal.phi, atHandoff);
  const predicted = [...bRows.map(row => applyJacobian(row, atHandoff)), ...entryRows.map(row => applyJacobian(row, atEntry))];
  const coast: AdvanceCoast = (state, end) =>
    toState(propagate(state, [end], sun, models.cruise, 600).samples.at(-1)!);
  const probeForecast = (sign: number) => {
    const post = propagateCorrectionSample(before, after, fit, {
      initialPositionErrorKm: scale([probeState[0]!, probeState[1]!, probeState[2]!], sign / 1000),
      initialVelocityErrorKmPerSec: scale([probeState[3]!, probeState[4]!, probeState[5]!], sign / 1000),
      deliveredDeltaVelocityKmPerSec: add(fit.deltaVelocityKmPerSec, scale(probeKick, sign / 1000)),
    }, coast);
    const forecast = forecastApproach(evaluator, post, models, 21_600);
    if (!forecast.entry) throw new RangeError("The TCM-3 linearization probe missed entry");
    return [...bPlaneErrors(forecast.bPlane.bVectorKm), forecast.entry.tdb.secondsSinceJ2000 - entryTime, ...entryObservables(forecast.entry)];
  };
  const plus = probeForecast(1), minus = probeForecast(-1);
  const observables = [...bPlaneDispersionKeys, ...entryDispersionKeys];
  const probe = predicted.map((linear, i) => {
    const nonlinear = (plus[i]! - minus[i]!) / 2;
    return { observable: observables[i]!, linear, nonlinear, absoluteError: Math.abs(linear - nonlinear) };
  });

  const fitted = stateFromSi(fittedPost.x, after.tdb);
  const integratedEntry = stateFromSi(terminal.x, nominalEntry.tdb);
  const nominalPlane = incomingBPlane(relative.posKm, relative.velKmPerSec, marsMu, eclipticNorth);
  return {
    maneuver: maneuver.id,
    seed: monteCarlo.seed, trials: monteCarlo.trials, assumptions,
    epochs: { before: before.tdb, impulse: fit.epoch, archivedPost: after.tdb, bPlane: relative.tdb, entry: nominalEntry.tdb },
    centralProbability: bComparison.linearProbability, halfWidthSigma: bComparison.linearWidthSigma,
    covariance: {
      initialSi: Array.from(initialCovariance), impulseVelocitySi: Array.from(kickCovariance),
      archivedPostSi: Array.from(fittedPost.C), atMarsHandoffSi: Array.from(cruise.C),
    },
    bPlane: { axes: centralSpread(bPlaneDispersionKeys, bComparison), linearCovarianceKm2: Array.from(bCovariance),
      oneSigmaEllipse, central90Ellipse: bComparison.ellipseCoverage },
    entry: {
      hits: entrySamples.length, radialSpeedMPerSec, radiusSigmaM,
      axes: centralSpread(entryDispersionKeys, entryComparison), linearCovariance: Array.from(entryCovariance),
    },
    diagnostics: {
      archivePositionTranslationM: 1000 * norm(subtract(after.posKm, fitted.posKm)),
      bVectorDifferenceM: 1000 * norm(subtract(nominalPlane.bVectorKm, nominalB.bVectorKm)),
      entryPositionDifferenceM: 1000 * norm(subtract(integratedEntry.posKm, nominalEntry.posKm)),
      entryVelocityDifferenceMPerSec: 1000 * norm(subtract(integratedEntry.velKmPerSec, nominalEntry.velKmPerSec)),
      probe: { beforeStateSi: probeState, impulseMPerSec: probeKick, responses: probe },
    },
  };
}
