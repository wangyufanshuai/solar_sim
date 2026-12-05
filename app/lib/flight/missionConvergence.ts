import type { MissionRun } from "./missionRuntime";

export interface MissionConvergenceResult {
  readonly comparedSegments: number;
  readonly comparedSamples: number;
  readonly comparedEvents: number;
  readonly maxSamplePositionDifferenceKm: number;
  readonly maxSampleVelocityDifferenceKmPerSec: number;
  readonly maxSegmentEndPositionDifferenceKm: number;
  readonly maxSegmentEndVelocityDifferenceKmPerSec: number;
  readonly maxEventTimeDifferenceS: number;
  readonly maxMassDifferenceKg: number;
  readonly deltaVDifferenceMPerSec: number;
  readonly propellantUsedDifferenceKg: number;
  readonly propellantRemainingDifferenceKg: number;
}

function vectorDifference(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) throw new RangeError("Mission convergence vectors have different dimensions");
  return Math.hypot(...a.map((value, index) => value - b[index]!));
}

function compareEventShape(a: MissionRun["events"][number], b: MissionRun["events"][number]): void {
  if (a.kind !== b.kind || a.label !== b.label) {
    throw new RangeError("Mission convergence runs have different event shapes");
  }
}

/**
 * Compares two runs with the same sample schedule and event topology. The
 * result isolates numerical propagation changes from differences in mission
 * definition, which are rejected before any metric is reported.
 */
export function compareMissionRuns(reference: MissionRun, candidate: MissionRun): MissionConvergenceResult {
  if (reference.segments.length !== candidate.segments.length) {
    throw new RangeError("Mission convergence runs have different segment counts");
  }
  let comparedSamples = 0;
  let maxSamplePositionDifferenceKm = 0;
  let maxSampleVelocityDifferenceKmPerSec = 0;
  let maxSegmentEndPositionDifferenceKm = 0;
  let maxSegmentEndVelocityDifferenceKmPerSec = 0;
  let maxMassDifferenceKg = 0;
  for (const [index, referenceSegment] of reference.segments.entries()) {
    const candidateSegment = candidate.segments[index]!;
    if (referenceSegment.id !== candidateSegment.id || referenceSegment.kind !== candidateSegment.kind) {
      throw new RangeError("Mission convergence runs have different segment shapes");
    }
    if (referenceSegment.trajectory.samples.length !== candidateSegment.trajectory.samples.length) {
      throw new RangeError(`Mission convergence runs have different sample counts in ${referenceSegment.id}`);
    }
    for (const [sampleIndex, referenceSample] of referenceSegment.trajectory.samples.entries()) {
      const candidateSample = candidateSegment.trajectory.samples[sampleIndex]!;
      if (referenceSample.tdb.secondsSinceJ2000 !== candidateSample.tdb.secondsSinceJ2000) {
        throw new RangeError(`Mission convergence sample epochs differ in ${referenceSegment.id}`);
      }
      const positionDifference = vectorDifference(referenceSample.pos, candidateSample.pos);
      const velocityDifference = vectorDifference(referenceSample.vel, candidateSample.vel);
      maxSamplePositionDifferenceKm = Math.max(maxSamplePositionDifferenceKm, positionDifference);
      maxSampleVelocityDifferenceKmPerSec = Math.max(maxSampleVelocityDifferenceKmPerSec, velocityDifference);
      maxMassDifferenceKg = Math.max(maxMassDifferenceKg, Math.abs(referenceSample.massKg - candidateSample.massKg));
      comparedSamples += 1;
    }
    const referenceEnd = referenceSegment.trajectory.samples.at(-1)!;
    const candidateEnd = candidateSegment.trajectory.samples.at(-1)!;
    maxSegmentEndPositionDifferenceKm = Math.max(maxSegmentEndPositionDifferenceKm, vectorDifference(referenceEnd.pos, candidateEnd.pos));
    maxSegmentEndVelocityDifferenceKmPerSec = Math.max(maxSegmentEndVelocityDifferenceKmPerSec, vectorDifference(referenceEnd.vel, candidateEnd.vel));
  }
  if (reference.events.length !== candidate.events.length) {
    throw new RangeError("Mission convergence runs have different event counts");
  }
  let maxEventTimeDifferenceS = 0;
  reference.events.forEach((referenceEvent, index) => {
    const candidateEvent = candidate.events[index]!;
    compareEventShape(referenceEvent, candidateEvent);
    maxEventTimeDifferenceS = Math.max(maxEventTimeDifferenceS,
      Math.abs(referenceEvent.tdb.secondsSinceJ2000 - candidateEvent.tdb.secondsSinceJ2000));
  });
  return {
    comparedSegments: reference.segments.length,
    comparedSamples,
    comparedEvents: reference.events.length,
    maxSamplePositionDifferenceKm,
    maxSampleVelocityDifferenceKmPerSec,
    maxSegmentEndPositionDifferenceKm,
    maxSegmentEndVelocityDifferenceKmPerSec,
    maxEventTimeDifferenceS,
    maxMassDifferenceKg,
    deltaVDifferenceMPerSec: Math.abs(reference.deltaVMPerSec - candidate.deltaVMPerSec),
    propellantUsedDifferenceKg: Math.abs(reference.propellant.usedKg - candidate.propellant.usedKg),
    propellantRemainingDifferenceKg: Math.abs(reference.propellant.remainingKg - candidate.propellant.remainingKg),
  };
}

/** Compare propagated states while treating event topology as a separate diagnostic. */
export function compareMissionRunsIgnoringEvents(reference: MissionRun, candidate: MissionRun): MissionConvergenceResult {
  return compareMissionRuns({ ...reference, events: [] }, { ...candidate, events: [] });
}
