import type { EphemerisEvaluator, TdbTime, Trajectory, TrajectorySample, Vec3 } from "../astro/contract";
import { DE440_GM } from "../astro/de440Constants";
import type { ArtemisReplay } from "./artemisReplay";
import { thirdBodyForceFromEphemeris } from "./ephemerisForces";
import { importEpoch } from "./importTime";
import { sampleImportedSegment, type ImportedSegment, type ImportedState } from "./importedEphemeris";
import { derivePeriapsisEvents } from "./missionReplay";
import { add, norm, scale, subtract, unit } from "./planetaryConics";
import { integrateSpacecraftTrajectory, type SpacecraftForceModel } from "./spacecraftDynamics";
import { spacecraftDerivative } from "./spacecraftForces";

export const artemisBenchmarkBodies = [
  { id: "earth", gmatName: "Earth", gmKm3PerSec2: DE440_GM[399]! / 1e9 },
  { id: "moon", gmatName: "Luna", gmKm3PerSec2: DE440_GM[301]! / 1e9 },
  { id: "sun", gmatName: "Sun", gmKm3PerSec2: DE440_GM[10]! / 1e9 },
] as const;

const earth = { bodyId: "earth" } as const;
const moonRadiusKm = 1737.4;
const tdb = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });
const coastCadenceS = 120;
const coastHours = [6, 12, 24] as const;
const positionDefectLimitM = 20;
const velocityDefectLimitMPerSec = 0.05;
const cadenceToleranceS = 0.0001;
const exclusionMarginS = 300;
const coastEdgeMarginS = 600;
const relativeTolerance = 1e-12;
const standardGravityMPerSec2 = 9.80665;
const thrustN = 26_700;
const ispS = 315.1;
const publishedDeltaVMPerSec = 586.09 * 0.3048;
const modeledDryMassKg = 15_000;

// Additional translational maneuvers in Belair et al., Table 1, absent from the playback timeline.
const otherBurns = [
  ["2022-11-16T08:46:44Z", 10.5], ["2022-11-16T14:32:39Z", 30.5], ["2022-11-17T11:32:39Z", 8.6],
  ["2022-11-20T12:12:44Z", 5.5], ["2022-11-21T06:44:14Z", 7.5], ["2022-11-22T06:02:44Z", 5.6],
  ["2022-11-24T21:52:28Z", 15.2], ["2022-11-26T21:52:28Z", 1.23], ["2022-11-30T21:53:57Z", 94.9],
  ["2022-12-02T03:53:56Z", 4.8], ["2022-12-04T16:43:20Z", 17], ["2022-12-05T10:43:20Z", 21.92],
  ["2022-12-06T10:43:20Z", 5], ["2022-12-10T20:20:14Z", 7.2], ["2022-12-11T12:20:14Z", 8.4],
] as const;

type CoastSpan = {
  firstIndex: number;
  lastIndex: number;
  maxPositionDefectM: number;
  maxVelocityDefectMPerSec: number;
};

/** Flag cadence gaps, known burns and trapezoidal defects in position or velocity. */
export function findContinuousCoasts(
  states: readonly ImportedState[],
  accelerationAt: (state: ImportedState) => Vec3,
  exclusions: readonly (readonly [number, number])[],
  cadenceS: number,
) {
  const rejected = { cadence: 0, maneuver: 0, displacement: 0 };
  const spans: CoastSpan[] = [];
  let firstIndex = 0, maxPositionDefectM = 0, maxVelocityDefectMPerSec = 0;
  const accelerations = states.map(accelerationAt);
  function close(lastIndex: number) {
    if (lastIndex > firstIndex) spans.push({ firstIndex, lastIndex, maxPositionDefectM, maxVelocityDefectMPerSec });
    firstIndex = lastIndex + 1;
    maxPositionDefectM = 0;
    maxVelocityDefectMPerSec = 0;
  }
  for (let i = 1; i < states.length; i++) {
    const before = states[i - 1]!, after = states[i]!;
    const lower = before.tdb.secondsSinceJ2000, upper = after.tdb.secondsSinceJ2000;
    const dt = upper - lower;
    if (Math.abs(dt - cadenceS) > cadenceToleranceS) {
      rejected.cadence++;
      close(i - 1);
      continue;
    }
    if (exclusions.some(([start, end]) => start <= upper && lower <= end)) {
      rejected.maneuver++;
      close(i - 1);
      continue;
    }
    const positionDefect = norm(subtract(scale(subtract(after.posKm, before.posKm), 1000),
      scale(add(before.velKmPerSec, after.velKmPerSec), dt * 500)));
    const velocityDefect = norm(subtract(scale(subtract(after.velKmPerSec, before.velKmPerSec), 1000),
      scale(add(accelerations[i - 1]!, accelerations[i]!), dt / 2)));
    if (positionDefect > positionDefectLimitM || velocityDefect > velocityDefectLimitMPerSec) {
      rejected.displacement++;
      close(i - 1);
      continue;
    }
    maxPositionDefectM = Math.max(maxPositionDefectM, positionDefect);
    maxVelocityDefectMPerSec = Math.max(maxVelocityDefectMPerSec, velocityDefect);
  }
  close(states.length - 1);
  return { spans, rejected };
}

export function benchmarkSegment(samples: readonly TrajectorySample[]): ImportedSegment {
  return {
    frame: "ICRF", timeSystem: "TDB", center: earth,
    usableStart: samples[0]!.tdb, usableEnd: samples.at(-1)!.tdb,
    states: samples.map(sample => ({ tdb: sample.tdb, posKm: sample.pos, velKmPerSec: sample.vel })),
  };
}

function stateResidual(estimate: ImportedState, reference: ImportedState) {
  const deltaPositionKm = subtract(estimate.posKm, reference.posKm);
  const deltaVelocityKmPerSec = subtract(estimate.velKmPerSec, reference.velKmPerSec);
  return {
    tdbSeconds: reference.tdb.secondsSinceJ2000,
    deltaPositionKm, deltaVelocityKmPerSec,
    positionErrorKm: norm(deltaPositionKm), velocityErrorKmPerSec: norm(deltaVelocityKmPerSec),
  };
}

function outboundPerilune(segment: ImportedSegment, evaluator: Pick<EphemerisEvaluator, "bodyState">, sourceReference: string) {
  const states = segment.states.map(state => {
    const lunar = evaluator.bodyState("moon", state.tdb, "ICRF", earth);
    return { tdb: state.tdb, posKm: subtract(state.posKm, lunar.posKm), velKmPerSec: subtract(state.velKmPerSec, lunar.velKmPerSec) };
  });
  const arc: ImportedSegment = { ...segment, states, center: { bodyId: "moon" } };
  const events = derivePeriapsisEvents({ craftId: "naif:-1023", name: "Orion", source: "Horizons",
    sourceReference, segments: [arc], notes: [] }, 0);
  if (events.length !== 1) throw new RangeError("Expected exactly one lunar passage in the OPF arc");
  const closest = sampleImportedSegment(arc, events[0]!.tdb);
  return { tdbSeconds: closest.tdb.secondsSinceJ2000, altitudeKm: norm(closest.posKm) - moonRadiusKm };
}

function convergence(a: Trajectory, b: Trajectory) {
  return {
    maxPositionDifferenceM: 1000 * Math.max(...a.samples.map((row, i) => norm(subtract(row.pos, b.samples[i]!.pos)))),
    maxVelocityDifferenceMPerSec: 1000 * Math.max(...a.samples.map((row, i) => norm(subtract(row.vel, b.samples[i]!.vel)))),
  };
}

/** Use the public OPF scalar delta-v and fit only its constant inertial thrust direction. */
export function buildArtemisEngineeringBenchmark(
  replay: ArtemisReplay,
  evaluator: Pick<EphemerisEvaluator, "bodyState">,
) {
  if (replay.trajectory.frame !== "ICRF" || replay.trajectory.origin === "SSB" ||
      replay.trajectory.origin.bodyId !== "earth" || !replay.trajectory.samples.length) {
    throw new RangeError("Artemis engineering requires the Earth-centred ICRF replay");
  }
  const archive = benchmarkSegment(replay.trajectory.samples);
  const reference = replay.importInfo.sourceReference;
  function event(id: string) {
    const match = replay.missionTimeline.find(item => item.id === id && item.coverage === "covered");
    if (!match) throw new RangeError("Artemis I archive is missing event " + id);
    return match;
  }
  const ignition = event("outbound-powered-flyby"), cutoff = event("outbound-powered-flyby-end");
  const publicClosest = event("outbound-closest-approach");
  const ignitionS = ignition.tdb.secondsSinceJ2000, cutoffS = cutoff.tdb.secondsSinceJ2000;
  const durationS = ignition.durationS!;
  if (!(durationS > 0 && Math.abs(cutoffS - ignitionS - durationS) < 1e-5)) {
    throw new RangeError("Inconsistent Artemis I OPF duration");
  }
  const coasting: SpacecraftForceModel = {
    central: { muM3PerSec2: DE440_GM[399]!, radiusM: 6_378_137 },
    thirdBodies: [
      thirdBodyForceFromEphemeris(evaluator, "moon", "earth", DE440_GM[301]!),
      thirdBodyForceFromEphemeris(evaluator, "sun", "earth", DE440_GM[10]!),
    ],
    dryMassKg: 1, thrust: () => ({ thrustN: [0, 0, 0], ispS: 0 }),
  };
  const exclusions = [
    ...otherBurns.map(([utc, seconds]) => [importEpoch(utc, "UTC").secondsSinceJ2000, seconds] as const),
    ...replay.missionTimeline.flatMap(item => item.durationS ? [[item.tdb.secondsSinceJ2000, item.durationS] as const] : []),
  ].map(([start, duration]) => [start - exclusionMarginS, start + duration + exclusionMarginS] as const);
  const scan = findContinuousCoasts(archive.states, state => {
    const derivative = new Float64Array(7);
    spacecraftDerivative(state.tdb.secondsSinceJ2000, Float64Array.of(...scale(state.posKm, 1000),
      ...scale(state.velKmPerSec, 1000), 1), derivative, coasting, false);
    return [derivative[3]!, derivative[4]!, derivative[5]!];
  }, exclusions, coastCadenceS);
  const marginRows = coastEdgeMarginS / coastCadenceS;
  const dayRows = 86_400 / coastCadenceS;
  const candidates = scan.spans.filter(span => span.lastIndex - span.firstIndex >= dayRows);
  const selected = candidates.find(span => span.lastIndex - span.firstIndex >= dayRows + 2 * marginRows);
  if (!selected) throw new RangeError("No continuous 24-hour coast with guard intervals");
  const coastStart = selected.firstIndex + marginRows;
  const coastStates = archive.states.slice(coastStart, coastStart + dayRows + 1);
  const coastEpoch = coastStates[0]!.tdb.secondsSinceJ2000;

  function propagate(
    times: readonly number[], initial: ImportedState, massKg: number, maxStepS: number, direction?: Vec3,
  ) {
    const epochTdbSeconds = initial.tdb.secondsSinceJ2000;
    const model: SpacecraftForceModel = direction ? {
      ...coasting, dryMassKg: modeledDryMassKg,
      thrust: time => ({ thrustN: time >= ignitionS && time < cutoffS ? scale(direction, thrustN) : [0, 0, 0], ispS }),
    } : coasting;
    return integrateSpacecraftTrajectory({
      craftId: "naif:-1023", epochTdbSeconds, initialState: {
        positionM: scale(initial.posKm, 1000), velocityMPerSec: scale(initial.velKmPerSec, 1000), massKg,
      },
      sampleTimesS: times.map(time => time - epochTdbSeconds),
      maneuverTimesS: direction ? [ignitionS - epochTdbSeconds, cutoffS - epochTdbSeconds] : [],
      model, frame: "ICRF", origin: earth, integrator: { relativeTolerance, maxStepS },
    });
  }
  const coastTimes = coastStates.map(state => state.tdb.secondsSinceJ2000);
  const coast = propagate(coastTimes, coastStates[0]!, 1, 120);
  const coastFine = propagate(coastTimes, coastStates[0]!, 1, 60);
  const coastSegment = benchmarkSegment(coast.trajectory.samples);
  const coastResiduals = coastSegment.states.map((state, i) => stateResidual(state, coastStates[i]!));

  // Freeze the pre-burn node and the first post-burn node by their TDB calendar labels.
  function archiveNode(calendar: string) {
    const seconds = importEpoch(calendar, "TDB").secondsSinceJ2000;
    const sample = archive.states.find(node => Math.abs(node.tdb.secondsSinceJ2000 - seconds) < cadenceToleranceS);
    if (!sample) throw new RangeError("Artemis I arc lost the archive node " + calendar);
    return sample;
  }
  const flybyInitial = archiveNode("2022-11-21T12:40:00");
  const calibration = archiveNode("2022-11-21T12:48:00");
  const flybyEnd = archiveNode("2022-11-21T13:30:00");
  const flybyStartS = flybyInitial.tdb.secondsSinceJ2000, flybyEndS = flybyEnd.tdb.secondsSinceJ2000;
  const flightStates = archive.states.filter(state => state.tdb.secondsSinceJ2000 >= flybyStartS &&
    state.tdb.secondsSinceJ2000 <= flybyEndS);
  if (!(flybyStartS < ignitionS && cutoffS < calibration.tdb.secondsSinceJ2000 && flybyEndS > calibration.tdb.secondsSinceJ2000)) {
    throw new RangeError("Invalid OPF comparison epochs");
  }
  const exhaustSpeed = ispS * standardGravityMPerSec2;
  const propellantKg = thrustN * durationS / exhaustSpeed;
  const effectiveMassKg = propellantKg / -Math.expm1(-publishedDeltaVMPerSec / exhaustSpeed);
  const fitTimes = [flybyStartS, calibration.tdb.secondsSinceJ2000];
  const coastAtCalibration = propagate(fitTimes, flybyInitial, 1, 10).trajectory.samples[1]!;
  let direction = unit(subtract(calibration.velKmPerSec, coastAtCalibration.vel));
  let directionStep = Infinity;
  // Cancel the modeled gravity-coupled velocity error, then project back to the fixed delta-v sphere.
  for (let iteration = 0; iteration < 12 && directionStep > 1e-10; iteration++) {
    const atCalibration = propagate(fitTimes, flybyInitial, effectiveMassKg, 10, direction).trajectory.samples[1]!;
    const next = unit(add(scale(direction, publishedDeltaVMPerSec / 1000),
      subtract(calibration.velKmPerSec, atCalibration.vel)));
    directionStep = norm(subtract(next, direction));
    direction = next;
  }
  if (directionStep > 1e-10) throw new RangeError("OPF thrust direction did not converge");
  const flybyTimes = [...new Set([ignitionS, cutoffS, ...flightStates.map(state => state.tdb.secondsSinceJ2000)])];
  // Sample the flyby spline every ten seconds as well as at original archive and burn boundary epochs.
  for (let time = flybyStartS + 10; time < flybyEndS - cadenceToleranceS; time += 10) {
    if (!flybyTimes.some(epoch => Math.abs(time - epoch) < cadenceToleranceS)) flybyTimes.push(time);
  }
  flybyTimes.sort((a, b) => a - b);
  const flyby = propagate(flybyTimes, flybyInitial, effectiveMassKg, 10, direction);
  const flybyFine = propagate(flybyTimes, flybyInitial, effectiveMassKg, 5, direction);
  const flybySegment = benchmarkSegment(flyby.trajectory.samples);
  const flightArc = { ...archive, states: flightStates, usableStart: flybyInitial.tdb, usableEnd: flybyEnd.tdb };
  const referencePerilune = outboundPerilune(flightArc, evaluator, reference);
  const modeledPerilune = outboundPerilune(flybySegment, evaluator, "Orbit Atlas OPF reconstruction");
  const modeledFinePerilune = outboundPerilune(benchmarkSegment(flybyFine.trajectory.samples), evaluator, "OPF refinement");
  const flybyResiduals = flightStates.map(state => ({
    role: state === flybyInitial ? "initial" : state === calibration ? "direction-fit" : "holdout",
    ...stateResidual(sampleImportedSegment(flybySegment, state.tdb), state),
  }));

  return {
    forceModel: {
      bodies: artemisBenchmarkBodies, frame: "ICRF", center: "earth", timeSystem: "TDB",
      gravity: "Newtonian point masses with geocentric indirect third-body terms",
      omitted: ["gravity harmonics", "post-Newtonian term", "solar radiation pressure", "drag", "RCS pulses"],
      integrator: { method: "DOP853", relativeTolerance, coastMaxStepS: 120, poweredMaxStepS: 10 },
      lunarMeanRadiusKm: moonRadiusKm,
    },
    continuity: {
      sourceCadenceS: coastCadenceS, cadenceToleranceS, positionDefectLimitM, velocityDefectLimitMPerSec,
      exclusionMarginS, coastEdgeMarginS, inspectedIntervals: archive.states.length - 1, rejected: scan.rejected,
      candidates: candidates.map(span => ({ ...span, startTdbSeconds: archive.states[span.firstIndex]!.tdb.secondsSinceJ2000,
        endTdbSeconds: archive.states[span.lastIndex]!.tdb.secondsSinceJ2000 })),
      selectedStartIndex: coastStart,
    },
    coast: {
      trajectory: coast.trajectory, diagnostics: coast.diagnostics, initial: coastStates[0]!, initialMassKg: 1,
      reference: coastStates, residuals: coastResiduals,
      horizons: coastHours.map(hours => {
        const residual = coastResiduals[hours * 3600 / coastCadenceS]!;
        return { hours, actualElapsedS: residual.tdbSeconds - coastEpoch, ...residual };
      }),
      convergence: convergence(coast.trajectory, coastFine.trajectory),
    },
    flyby: {
      trajectory: flyby.trajectory, diagnostics: flyby.diagnostics, initial: flybyInitial,
      ignition, cutoff, burn: { durationS, thrustN, ispS, directionIcrf: direction, initialMassKg: effectiveMassKg,
        modeledDryMassKg, propellantKg, publishedDeltaVMPerSec, calibrationTdbSeconds: calibration.tdb.secondsSinceJ2000,
        directionConvergence: directionStep },
      reference: flightStates, residuals: flybyResiduals,
      perilune: {
        published: { utc: publicClosest.utc, precisionS: publicClosest.precisionS,
          tdbSeconds: publicClosest.tdb.secondsSinceJ2000, altitudeKm: 81 * 1.609344 },
        archive: referencePerilune, model: modeledPerilune, refined: modeledFinePerilune,
        timeDifferenceS: modeledPerilune.tdbSeconds - referencePerilune.tdbSeconds,
        altitudeDifferenceKm: modeledPerilune.altitudeKm - referencePerilune.altitudeKm,
      },
      convergence: convergence(flyby.trajectory, flybyFine.trajectory),
    },
  };
}
