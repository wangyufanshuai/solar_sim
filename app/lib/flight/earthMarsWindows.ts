import type { EphemerisEvaluator } from "../astro/contract";
import {
  designEarthMarsMission, EarthMarsMissionConstraintError, propagateEarthMarsMission, resolveEarthMarsMissionInputs,
  type EarthMarsMissionInputs,
} from "./earthMarsMission";
import { norm } from "./planetaryConics";

const secondsPerDay = 86_400;
const standardGravity = 9.80665;
const captureToleranceKm = 0.001;

type Evaluator = Pick<EphemerisEvaluator, "bodyState">;
type SolvedMission = ReturnType<typeof designEarthMarsMission>;
type MissionRun = ReturnType<typeof propagateEarthMarsMission>;
type Configuration = ReturnType<typeof resolveEarthMarsMissionInputs>;

function summarize(solution: SolvedMission, run: MissionRun, config: Configuration) {
  const { design } = solution;
  const { vehicle, target } = config;
  const injected = run.legs[0]!.trajectory.samples.find(s => s.tdb.secondsSinceJ2000 === design.earthBurnEndTdbS)!;
  const captureRows = run.legs[3]!.trajectory.samples;
  const captureStart = captureRows[0]!;
  const captureEnd = captureRows.at(-1)!;
  const equivalentDeltaV = (ispS: number, startKg: number, endKg: number) =>
    ispS * standardGravity * Math.log(startKg / endKg) / 1_000;
  const departureDeltaVKmPerSec = equivalentDeltaV(vehicle.earthIspS, vehicle.initialMassKg, injected.massKg);
  const captureDeltaVKmPerSec = equivalentDeltaV(vehicle.marsIspS, captureStart.massKg, captureEnd.massKg);
  const remainingPropellantKg = captureEnd.massKg - vehicle.dryMassKg;
  if (!(remainingPropellantKg > 0)) {
    throw new EarthMarsMissionConstraintError("propellant", "The delivered capture burn exhausted the propellant load");
  }
  const periapsisAltitudeKm = run.insertionElements.periapsisRadiusKm - target.marsRadiusKm;
  const apoapsisAltitudeKm = run.insertionElements.apoapsisRadiusKm - target.marsRadiusKm;
  const periapsisResidualKm = periapsisAltitudeKm - target.periapsisAltitudeKm;
  const apoapsisResidualKm = apoapsisAltitudeKm - target.apoapsisAltitudeKm;
  const closestSampledAltitudeKm = Math.min(...run.legs.slice(2).flatMap(leg =>
    leg.trajectory.samples.map(sample => norm(sample.pos) - target.marsRadiusKm)));
  if (closestSampledAltitudeKm <= 0) {
    throw new EarthMarsMissionConstraintError("planet-intersection", "The sampled trajectory intersects the Mars reference sphere");
  }
  if (Math.max(Math.abs(periapsisResidualKm), Math.abs(apoapsisResidualKm)) >= captureToleranceKm) {
    throw new RangeError("Propagated capture elements missed the 1 m altitude tolerance");
  }
  return {
    flightDaysToCapture: (design.captureEndTdbS - design.departureTdbS) / secondsPerDay,
    captureCompleteTdbSeconds: design.captureEndTdbS,
    departureC3Km2PerSec2: run.departureC3Km2PerSec2,
    departure: { thrustN: design.earthThrustN, durationS: design.earthBurnEndTdbS - design.departureTdbS,
      deltaVKmPerSec: departureDeltaVKmPerSec },
    capture: { thrustN: vehicle.marsThrustN, durationS: design.captureEndTdbS - design.captureStartTdbS,
      deltaVKmPerSec: captureDeltaVKmPerSec, periapsisAltitudeKm, apoapsisAltitudeKm, periapsisResidualKm, apoapsisResidualKm,
      closestSampledAltitudeKm, periodS: run.insertionElements.periodS, eccentricity: run.insertionElements.eccentricity },
    bPlane: {
      bDotTKm: run.bPlane.bDotTKm, bDotRKm: run.bPlane.bDotRKm,
      vInfinityKmPerSec: run.bPlane.excessSpeedKmPerSec, estimateTdb: run.bPlane.tdb,
    },
    totalIdealDeltaVKmPerSec: departureDeltaVKmPerSec + captureDeltaVKmPerSec,
    initialMassKg: vehicle.initialMassKg, propellantUsedKg: vehicle.initialMassKg - captureEnd.massKg,
    remainingPropellantKg,
    approachPositionResidualKm: solution.approachPositionResidualKm,
  };
}

export type EarthMarsWindowCell = {
  departureTdbSeconds: number;
  nominalFlightDays: number;
} & (
  { status: "feasible"; metrics: ReturnType<typeof summarize> } |
  { status: "constraint-violation"; constraint: EarthMarsMissionConstraintError["constraint"]; detail: string } |
  { status: "unresolved"; detail: string }
);

/** Solve the finite-burn, five-leg design at each requested departure/flight-time pair. */
export function scanEarthMarsMissionWindows(
  evaluator: Evaluator, departuresTdbSeconds: readonly number[], flightDays: readonly number[],
  inputs: EarthMarsMissionInputs = {},
) {
  if (departuresTdbSeconds.length === 0 || !departuresTdbSeconds.every(Number.isFinite) ||
      flightDays.length === 0 || flightDays.some(days => !Number.isFinite(days) || days <= 5.5)) {
    throw new RangeError("Expected finite Earth departure dates and flight times exceeding the departure and approach phases");
  }
  const configuration = resolveEarthMarsMissionInputs(inputs);
  const cells: EarthMarsWindowCell[] = [];
  let selected: { cellIndex: number; solution: SolvedMission; run: MissionRun; totalDeltaV: number } | null = null;
  for (const departureTdbSeconds of departuresTdbSeconds) {
    for (const nominalFlightDays of flightDays) {
      const key = { departureTdbSeconds, nominalFlightDays };
      const nominalArrivalTdbSeconds = departureTdbSeconds + nominalFlightDays * secondsPerDay;
      try {
        const solution = designEarthMarsMission(evaluator, departureTdbSeconds, nominalArrivalTdbSeconds, configuration.inputs);
        const run = propagateEarthMarsMission(evaluator, solution.design);
        const metrics = summarize(solution, run, configuration);
        const totalDeltaV = metrics.totalIdealDeltaVKmPerSec;
        if (!selected || totalDeltaV < selected.totalDeltaV) {
          selected = { cellIndex: cells.length, solution, run, totalDeltaV };
        }
        cells.push({ ...key, status: "feasible", metrics });
      } catch (error) {
        if (error instanceof EarthMarsMissionConstraintError) {
          cells.push({ ...key, status: "constraint-violation", constraint: error.constraint, detail: error.message });
        } else if (error instanceof RangeError) {
          cells.push({ ...key, status: "unresolved", detail: error.message });
        } else {
          throw error;
        }
      }
    }
  }
  return { configuration, cells, selected };
}
