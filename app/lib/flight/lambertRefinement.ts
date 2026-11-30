import type { EphemerisEvaluator, TdbTime, Trajectory, Vec3 } from "../astro/contract";
import { DE440_GM } from "../astro/de440Constants";
import { thirdBodyForceFromEphemeris } from "./ephemerisForces";
import { solveLambert, type LambertSolution } from "./lambert";
import type { LaunchWindowCell } from "./launchWindows";
import { integrateSpacecraftTrajectory, type IntegratedTrajectoryResult } from "./spacecraftDynamics";

const KM_TO_M = 1000;
const SOLAR_RADIUS_M = 695_700_000;

export interface LambertRefinementBody {
  readonly id: string;
  readonly muM3PerSec2: number;
  readonly distanceExclusionRadiusM?: number;
}
export interface LambertRefinementRequest {
  readonly evaluator: Pick<EphemerisEvaluator, "bodyState">;
  readonly departureBodyId: string;
  readonly arrivalBodyId: string;
  readonly centralBodyId: string;
  readonly departureTdb: TdbTime;
  readonly tofS: number;
  readonly centralMuKm3PerSec2: number;
  readonly perturbingBodies: readonly LambertRefinementBody[];
  readonly sampleStepS?: number;
  readonly maxCorrectionIterations?: number;
  readonly positionToleranceKm?: number;
  readonly shootingDeltaVStepKmPerSec?: number;
  /** Explicit regularization for planet-centred Lambert boundary states. */
  readonly thirdBodyDistanceSofteningM?: number;
  readonly ephemerisRevision: string;
  /** Internal worker hook; this function is never structured-cloned. */
  readonly shouldCancel?: () => boolean;
}
export class LambertRefinementCancelledError extends Error {
  override readonly name = "LambertRefinementCancelledError";
  constructor() { super("Lambert refinement was cancelled"); }
}
export class LambertRefinementConvergenceError extends RangeError {
  override readonly name = "LambertRefinementConvergenceError";
}
export interface LambertRefinementJob {
  /** Row-major index in the published launch-window grid. */
  readonly cellIndex: number;
  readonly refinement: Omit<LambertRefinementRequest, "evaluator" | "shouldCancel" | "ephemerisRevision">;
}

/** Prepare the published Earth-Mars grid's Sun-centred model for a selected cell. */
export function earthMarsRefinementJob(
  cellIndex: number, cell: Pick<LaunchWindowCell, "departureTdb" | "arrivalTdb">,
): LambertRefinementJob {
  return {
    cellIndex,
    refinement: {
      departureBodyId: "earth", arrivalBodyId: "mars-barycenter", centralBodyId: "sun",
      departureTdb: cell.departureTdb,
      tofS: cell.arrivalTdb.secondsSinceJ2000 - cell.departureTdb.secondsSinceJ2000,
      centralMuKm3PerSec2: DE440_GM[10]! / 1e9,
      perturbingBodies: [
        {id: "earth", muM3PerSec2: DE440_GM[399]!, distanceExclusionRadiusM: 924e6},
        {id: "mars-barycenter", muM3PerSec2: DE440_GM[4]!, distanceExclusionRadiusM: 577e6},
      ],
      sampleStepS: 3600,
    },
  };
}
export interface LambertRefinementResult {
  readonly lambert: LambertSolution;
  readonly trajectory: Trajectory;
  readonly integration: IntegratedTrajectoryResult["diagnostics"];
  readonly arrivalReference: { readonly posKm: Vec3; readonly velKmPerSec: Vec3 };
  /** Position residual at the target epoch, measured against the modeled arrival state. */
  readonly arrivalPositionErrorKm: number;
  readonly lambertDepartureC3Km2PerSec2: number;
  readonly refinedDepartureC3Km2PerSec2: number;
  readonly departureVInfKmPerSec: number;
  /** Physical arrival excess velocity relative to the target body's DE440 state. */
  readonly arrivalVInfKmPerSec: number;
  readonly departureCorrectionKmPerSec: number;
  readonly correctionIterations: number;
  readonly thirdBodyDistanceSofteningM: number;
  readonly thirdBodyExclusionRadiiM: Readonly<Record<string, number>>;
  readonly centralBodyId: string;
  readonly perturbingBodyIds: readonly string[];
  readonly ephemerisRevision: string;
}

function finiteState(state: ReturnType<EphemerisEvaluator["bodyState"]>, label: string) {
  if (state.frame !== "ICRF" || state.tdb.scale !== "TDB" || ![...state.posKm, ...state.velKmPerSec].every(Number.isFinite)) throw new RangeError(`${label} must be finite ICRF/TDB`);
  return state;
}
function stateKmToM(values: readonly number[]): Vec3 { return [values[0]! * KM_TO_M, values[1]! * KM_TO_M, values[2]! * KM_TO_M]; }
function sampleTimes(tofS: number, stepS: number): number[] {
  if (!(tofS > 0) || !Number.isFinite(tofS) || !(stepS > 0) || !Number.isFinite(stepS)) throw new RangeError("Lambert refinement duration and step must be positive");
  const values = Array.from({ length: Math.floor(tofS / stepS) + 1 }, (_, index) => index * stepS);
  if (values.at(-1)! < tofS) values.push(tofS);
  return values;
}
function add(a: Vec3, b: Vec3): Vec3 { return [a[0]+b[0], a[1]+b[1], a[2]+b[2]]; }
function subtract(a: Vec3, b: Vec3): Vec3 { return [a[0]-b[0], a[1]-b[1], a[2]-b[2]]; }
function norm(value: Vec3): number { return Math.hypot(...value); }
function solveLinear3(matrix: readonly number[][], rhs: Vec3): Vec3 {
  const a = matrix.map((row, index) => [...row, rhs[index]!]);
  for (let column = 0; column < 3; column++) {
    let pivot = column;
    for (let row = column + 1; row < 3; row++) if (Math.abs(a[row]![column]!) > Math.abs(a[pivot]![column]!)) pivot = row;
    if (!(Math.abs(a[pivot]![column]!) > 1e-9)) throw new LambertRefinementConvergenceError("Lambert shooting Jacobian is singular");
    [a[column], a[pivot]] = [a[pivot]!, a[column]!];
    const divisor = a[column]![column]!;
    for (let k = column; k < 4; k++) a[column]![k] /= divisor;
    for (let row = 0; row < 3; row++) {
      if (row === column) continue;
      const factor = a[row]![column]!;
      for (let k = column; k < 4; k++) a[row]![k] -= factor*a[column]![k]!;
    }
  }
  return [a[0]![3]!, a[1]![3]!, a[2]![3]!];
}

/** Refine a Lambert initial guess with Sun-centred DE440 third-body perturbations. */
export function refineLambertTransfer(request: LambertRefinementRequest): LambertRefinementResult {
  const checkCancelled = () => { if (request.shouldCancel?.()) throw new LambertRefinementCancelledError(); };
  checkCancelled();
  if (request.departureTdb.scale !== "TDB" || !Number.isFinite(request.departureTdb.secondsSinceJ2000)) throw new RangeError("Lambert refinement requires a finite TDB epoch");
  if (!request.ephemerisRevision || !request.centralBodyId) throw new RangeError("Lambert refinement provenance is required");
  const center = { bodyId: request.centralBodyId } as const;
  const departure = finiteState(request.evaluator.bodyState(request.departureBodyId, request.departureTdb, "ICRF", center), "Departure body state");
  const arrivalTdb: TdbTime = { scale: "TDB", secondsSinceJ2000: request.departureTdb.secondsSinceJ2000 + request.tofS };
  const arrival = finiteState(request.evaluator.bodyState(request.arrivalBodyId, arrivalTdb, "ICRF", center), "Arrival body state");
  const lambert = solveLambert({ r1Km: departure.posKm, r2Km: arrival.posKm, tofS: request.tofS, muKm3PerSec2: request.centralMuKm3PerSec2 });
  const thirdBodyDistanceSofteningM = request.thirdBodyDistanceSofteningM ?? 0;
  const thirdBodies = request.perturbingBodies.map(body => thirdBodyForceFromEphemeris(request.evaluator, body.id, request.centralBodyId, body.muM3PerSec2, "ICRF", thirdBodyDistanceSofteningM, body.distanceExclusionRadiusM ?? 0));
  const times = sampleTimes(request.tofS, request.sampleStepS ?? 86400);
  const integrateVelocity = (velocityKmPerSec: Vec3): IntegratedTrajectoryResult => integrateSpacecraftTrajectory({
    craftId: `lambert-refined-${request.departureBodyId}-to-${request.arrivalBodyId}`,
    epochTdbSeconds: request.departureTdb.secondsSinceJ2000,
    initialState: { positionM: stateKmToM(departure.posKm), velocityMPerSec: stateKmToM(velocityKmPerSec), massKg: 1 },
    sampleTimesS: times, frame: "ICRF", origin: center,
    model: { central: { muM3PerSec2: request.centralMuKm3PerSec2 * 1e9, radiusM: SOLAR_RADIUS_M }, thirdBodies,
      dryMassKg: 1, thrust: () => ({ thrustN: [0,0,0], ispS: 0 }) },
    integrator: { relativeTolerance: 1e-11, maxStepS: Math.min(request.sampleStepS ?? 86400, 86400) },
  });
  const tolerance = request.positionToleranceKm ?? 0.01;
  const deltaStep = request.shootingDeltaVStepKmPerSec ?? 1e-5;
  const maxIterations = request.maxCorrectionIterations ?? 5;
  if (!Number.isFinite(tolerance) || !(tolerance > 0) || !Number.isFinite(deltaStep) || !(deltaStep > 0) ||
      !Number.isSafeInteger(maxIterations) || maxIterations < 0) throw new RangeError("Invalid Lambert shooting options");
  let departureVelocity = [...lambert.v1KmPerSec] as Vec3;
  let integrated = integrateVelocity(departureVelocity);
  let residual = subtract(integrated.trajectory.samples.at(-1)!.pos, arrival.posKm);
  let correctionIterations = 0;
  for (; correctionIterations < maxIterations && norm(residual) > tolerance; correctionIterations++) {
    checkCancelled();
    const columns: number[][] = [[], [], []];
    for (let axis = 0; axis < 3; axis++) {
      checkCancelled();
      const perturbed: [number, number, number] = [...departureVelocity];
      perturbed[axis] += deltaStep;
      const perturbedResult = integrateVelocity(perturbed);
      const perturbedResidual = subtract(perturbedResult.trajectory.samples.at(-1)!.pos, arrival.posKm);
      for (let row = 0; row < 3; row++) columns[row]![axis] = (perturbedResidual[row]! - residual[row]!) / deltaStep;
    }
    const correction = solveLinear3(columns, scaleVector(residual, -1));
    if (!correction.every(Number.isFinite) || norm(correction) > 10) throw new LambertRefinementConvergenceError("Lambert shooting correction is unstable");
    departureVelocity = add(departureVelocity, correction);
    integrated = integrateVelocity(departureVelocity);
    residual = subtract(integrated.trajectory.samples.at(-1)!.pos, arrival.posKm);
  }
  const final = integrated.trajectory.samples.at(-1)!;
  const positionErrorKm = norm(residual);
  const arrivalVInfKmPerSec = Math.hypot(...final.vel.map((value, index) => value-arrival.velKmPerSec[index]!));
  const lambertDepartureVInf = norm(subtract(lambert.v1KmPerSec, departure.velKmPerSec));
  const departureVInfKmPerSec = norm(subtract(departureVelocity, departure.velKmPerSec));
  return { lambert, trajectory: integrated.trajectory, integration: integrated.diagnostics, arrivalReference: { posKm: arrival.posKm, velKmPerSec: arrival.velKmPerSec },
    arrivalPositionErrorKm: positionErrorKm, lambertDepartureC3Km2PerSec2: lambertDepartureVInf ** 2,
    refinedDepartureC3Km2PerSec2: departureVInfKmPerSec ** 2, departureVInfKmPerSec, arrivalVInfKmPerSec, departureCorrectionKmPerSec: norm(subtract(departureVelocity, lambert.v1KmPerSec)), correctionIterations,
    centralBodyId: request.centralBodyId, perturbingBodyIds: request.perturbingBodies.map(body => body.id), ephemerisRevision: request.ephemerisRevision, thirdBodyDistanceSofteningM,
    thirdBodyExclusionRadiiM: Object.fromEntries(request.perturbingBodies.map(body => [body.id, body.distanceExclusionRadiusM ?? 0])) };
}

function scaleVector(value: Vec3, factor: number): Vec3 { return [value[0]*factor, value[1]*factor, value[2]*factor]; }
