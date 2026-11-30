import { HOURGLASS_ID } from "./hourglassSystem";

export const HOURGLASS_PREDICTABILITY_THRESHOLDS_AU = [0.1, 1] as const;
export const HOURGLASS_PREDICTABILITY_TOLERANCES = ["coarse", "fine"] as const;

export type HourglassPredictabilityThreshold = (typeof HOURGLASS_PREDICTABILITY_THRESHOLDS_AU)[number];
export type HourglassPredictabilityThresholdKey = "0.1" | "1.0";
export type HourglassPredictabilityTolerance = (typeof HOURGLASS_PREDICTABILITY_TOLERANCES)[number];
export type PredictabilityVector3 = readonly [number, number, number];
export type PredictabilityState = readonly [
  PredictabilityVector3,
  PredictabilityVector3,
  PredictabilityVector3,
];

export interface HourglassPredictabilityDirection {
  readonly id: number;
  /** Unit position direction in AU per unit phase-space error. */
  readonly position: PredictabilityState;
  /** Unit velocity direction in AU / Julian year per unit phase-space error. */
  readonly velocity: PredictabilityState;
}

export interface HourglassPredictabilityPassage {
  readonly directionId: number;
  readonly firstCrossingYearsByThreshold: Readonly<Record<HourglassPredictabilityThresholdKey, number | null>>;
  readonly bracketYearsByThreshold: Readonly<Record<HourglassPredictabilityThresholdKey, readonly [number, number] | null>>;
}

export interface HourglassPredictabilitySummary {
  readonly directionCount: number;
  readonly medianYearsByThreshold: Readonly<Record<HourglassPredictabilityThresholdKey, number | null>>;
  readonly p10YearsByThreshold: Readonly<Record<HourglassPredictabilityThresholdKey, number | null>>;
  readonly p90YearsByThreshold: Readonly<Record<HourglassPredictabilityThresholdKey, number | null>>;
  readonly notReachedByThreshold: Readonly<Record<HourglassPredictabilityThresholdKey, number>>;
}

export interface HourglassPredictabilityRun {
  readonly tolerance: HourglassPredictabilityTolerance;
  readonly initialErrorAu: number;
  readonly passages: readonly HourglassPredictabilityPassage[];
  readonly summary: HourglassPredictabilitySummary;
}

export interface HourglassPredictabilityCompatibility {
  readonly label: "x1-e-position-only";
  readonly tolerance: HourglassPredictabilityTolerance;
  readonly initialErrorAu: number;
  readonly checkpointsYears: readonly number[];
  readonly distancesAu: readonly number[];
  readonly referenceDistancesAu: readonly number[];
  readonly maxRelativeDifference: number;
}

export function hourglassPredictabilityThresholdKey(threshold: HourglassPredictabilityThreshold): HourglassPredictabilityThresholdKey {
  return threshold === 1 ? "1.0" : "0.1";
}

export interface HourglassPredictabilityFixture {
  readonly counterfactual: true;
  readonly scenarioId: typeof HOURGLASS_ID;
  readonly epoch: "hourglass-era-zero";
  readonly outerSemimajorAxisAu: 64;
  readonly seed: number;
  readonly directionGenerator: string;
  readonly directionCount: number;
  readonly initialErrorAu: readonly number[];
  readonly thresholdAu: readonly HourglassPredictabilityThreshold[];
  readonly horizonYears: number;
  readonly sampleStepYears: number;
  readonly velocityWeightJulianYears: number;
  readonly directions: readonly HourglassPredictabilityDirection[];
  readonly runs: readonly HourglassPredictabilityRun[];
  readonly compatibility: HourglassPredictabilityCompatibility;
}

function isFiniteVector3(value: unknown): value is PredictabilityVector3 {
  return Array.isArray(value) && value.length === 3 && value.every(item => typeof item === "number" && Number.isFinite(item));
}

function isFiniteState(value: unknown): value is PredictabilityState {
  return Array.isArray(value) && value.length === 3 && value.every(isFiniteVector3);
}

function requireThresholdRecord(value: unknown, transform: (item: unknown) => boolean, label: string) {
  if (typeof value !== "object" || value === null) throw new TypeError(`${label} must be an object`);
  for (const threshold of HOURGLASS_PREDICTABILITY_THRESHOLDS_AU) {
    const item = (value as Record<string, unknown>)[hourglassPredictabilityThresholdKey(threshold)];
    if (!transform(item)) throw new TypeError(`${label}[${threshold}] is invalid`);
  }
}

function isNumberOrNull(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function isBracket(value: unknown): value is readonly [number, number] | null {
  return value === null || (Array.isArray(value) && value.length === 2 && value.every(item => typeof item === "number" && Number.isFinite(item)));
}

function validateSummary(summary: unknown) {
  if (typeof summary !== "object" || summary === null) throw new TypeError("Predictability summary is invalid");
  const value = summary as Record<string, unknown>;
  if (typeof value.directionCount !== "number" || !Number.isInteger(value.directionCount) || value.directionCount <= 0) throw new TypeError("Predictability direction count is invalid");
  requireThresholdRecord(value.medianYearsByThreshold, isNumberOrNull, "medianYearsByThreshold");
  requireThresholdRecord(value.p10YearsByThreshold, isNumberOrNull, "p10YearsByThreshold");
  requireThresholdRecord(value.p90YearsByThreshold, isNumberOrNull, "p90YearsByThreshold");
  requireThresholdRecord(value.notReachedByThreshold, item => Number.isInteger(item) && (item as number) >= 0, "notReachedByThreshold");
}

export function validateHourglassPredictabilityFixture(fixture: HourglassPredictabilityFixture): void {
  if (fixture.counterfactual !== true || fixture.scenarioId !== HOURGLASS_ID || fixture.epoch !== "hourglass-era-zero") {
    throw new TypeError("Predictability fixture identity is invalid");
  }
  if (fixture.outerSemimajorAxisAu !== 64 || !Number.isInteger(fixture.seed) || fixture.directionCount !== fixture.directions.length ||
      fixture.directionCount < 64 || !Number.isFinite(fixture.horizonYears) || fixture.horizonYears !== 200_000 ||
      !Number.isFinite(fixture.sampleStepYears) || fixture.sampleStepYears <= 0 || !Number.isFinite(fixture.velocityWeightJulianYears)) {
    throw new TypeError("Predictability fixture metadata is invalid");
  }
  if (fixture.thresholdAu.length !== HOURGLASS_PREDICTABILITY_THRESHOLDS_AU.length ||
      fixture.thresholdAu.some((value, index) => value !== HOURGLASS_PREDICTABILITY_THRESHOLDS_AU[index]) ||
      fixture.initialErrorAu.length !== 4 || fixture.initialErrorAu.some(value => !(value > 0) || !Number.isFinite(value))) {
    throw new TypeError("Predictability fixture sampling configuration is invalid");
  }
  for (const direction of fixture.directions) {
    if (!Number.isInteger(direction.id) || direction.id < 0 || !isFiniteState(direction.position) || !isFiniteState(direction.velocity)) {
      throw new TypeError(`Predictability direction ${direction.id} is invalid`);
    }
  }
  if (fixture.runs.length !== fixture.initialErrorAu.length * HOURGLASS_PREDICTABILITY_TOLERANCES.length) throw new TypeError("Predictability run count is invalid");
  for (const run of fixture.runs) {
    if (!HOURGLASS_PREDICTABILITY_TOLERANCES.includes(run.tolerance) || !fixture.initialErrorAu.includes(run.initialErrorAu) ||
        run.passages.length !== fixture.directionCount) throw new TypeError("Predictability run identity is invalid");
    validateSummary(run.summary);
    for (const passage of run.passages) {
      requireThresholdRecord(passage.firstCrossingYearsByThreshold, isNumberOrNull, "firstCrossingYearsByThreshold");
      requireThresholdRecord(passage.bracketYearsByThreshold, isBracket, "bracketYearsByThreshold");
    }
  }
  if (fixture.compatibility.label !== "x1-e-position-only" || fixture.compatibility.tolerance !== "fine" ||
      fixture.compatibility.checkpointsYears.length !== fixture.compatibility.distancesAu.length ||
      fixture.compatibility.checkpointsYears.length !== fixture.compatibility.referenceDistancesAu.length ||
      fixture.compatibility.checkpointsYears.length === 0 || !Number.isFinite(fixture.compatibility.maxRelativeDifference)) {
    throw new TypeError("Predictability compatibility record is invalid");
  }
}

export async function loadHourglassPredictability(): Promise<HourglassPredictabilityFixture> {
  const { default: data } = await import("../fixtures/hourglass-predictability.json");
  const fixture = data as unknown as HourglassPredictabilityFixture;
  validateHourglassPredictabilityFixture(fixture);
  return fixture;
}



