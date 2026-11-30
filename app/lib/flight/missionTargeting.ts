export type TargetingEvaluator = (
  controlValues: readonly number[],
) => readonly number[] | Promise<readonly number[]>;

export interface TargetingControl {
  readonly name: string;
  readonly unit: string;
  /** Initial value, inclusive bounds, and absolute difference step, all in unit. */
  readonly value: number;
  readonly lower: number;
  readonly upper: number;
  readonly step: number;
  /** Scale for a change in this control. Defaults to the greater of the bound span and step. */
  readonly scale?: number;
}

export interface TargetingGoal {
  readonly name: string;
  readonly unit: string;
  readonly target: number;
  /** Maximum absolute residual for convergence, in unit. */
  readonly tolerance: number;
  /** Residual scale for least squares, in unit. Defaults to tolerance. */
  readonly scale?: number;
}

/** Raw derivatives, with one row per goal and one column per control, in goal units per control unit. */
export type TargetingJacobianProvider = (
  controlValues: readonly number[],
  goalValues: readonly number[],
) => readonly (readonly number[])[] | Promise<readonly (readonly number[])[]>;

export interface TargetingOptions {
  readonly maxIterations?: number;
  /** Relative pivot threshold for numerical rank in the scaled Jacobian. */
  readonly rankTolerance?: number;
  /** Minimum trial change in scaled control coordinates. Defaults to zero. */
  readonly minimumStep?: number;
  readonly maxLineSearchSteps?: number;
  readonly signal?: AbortSignal;
  /** Called before each evaluator and analytic Jacobian trial. */
  readonly yieldControl?: () => void | Promise<void>;
  readonly jacobianProvider?: TargetingJacobianProvider;
}

export type TargetingStatus = "feasible" | "constraint-violation" | "unresolved";

export type TargetingStopReason =
  | "converged"
  | "bound-limited"
  | "rank-deficient"
  | "stalled"
  | "max-iterations"
  | "cancelled"
  | "evaluation-error";

type BoundHit = "lower" | "upper" | "fixed" | null;

export interface TargetedMissionResult {
  readonly status: TargetingStatus;
  readonly stopReason: TargetingStopReason;
  readonly controlValues: readonly number[];
  /** Goal data are empty if the initial evaluation did not complete. */
  readonly goalValues: readonly number[];
  /** Physical residuals, computed as value minus target. */
  readonly residuals: readonly number[];
  readonly tolerances: readonly number[];
  readonly residualRatios: readonly number[];
  /** Residuals divided by their objective scales. */
  readonly normalizedResiduals: readonly number[];
  /** One-half of the squared norm of the normalized residuals. */
  readonly objective: number | null;
  readonly maxResidualRatio: number | null;
  /** Latest completed linearization. Rank excludes fixed controls. */
  readonly jacobianRank: number | null;
  readonly jacobian: readonly (readonly number[])[] | null;
  readonly jacobianAtControlValues: readonly number[] | null;
  readonly boundHits: readonly BoundHit[];
  /** Number of accepted correction steps. */
  readonly iterations: number;
  /** Number of evaluator calls, including rejected trials. */
  readonly evaluations: number;
  readonly errorMessage?: string;
}

interface Point {
  readonly controlValues: readonly number[];
  readonly goalValues: readonly number[];
  readonly residuals: readonly number[];
  readonly residualRatios: readonly number[];
  readonly normalizedResiduals: readonly number[];
  readonly objectiveNorm: number;
  readonly maxResidualRatio: number;
}

class TrialError extends Error {}
type Trial = (values: readonly number[]) => Promise<Point | TrialError>;

function positive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function clamp(value: number, control: TargetingControl): number {
  return Math.min(control.upper, Math.max(control.lower, value));
}

function boundHit(value: number, control: TargetingControl): BoundHit {
  if (control.lower === control.upper) return "fixed";
  if (value === control.lower) return "lower";
  if (value === control.upper) return "upper";
  return null;
}

function maxMagnitude(values: readonly number[]): number {
  return values.reduce((largest, value) => Math.max(largest, Math.abs(value)), 0);
}

function vectorNorm(values: readonly number[], start = 0): number {
  let norm = 0;
  for (let i = start; i < values.length; i++) norm = Math.hypot(norm, values[i]!);
  return norm;
}

function dot(a: readonly number[], b: readonly number[]): number {
  return a.reduce((sum, value, i) => sum + value * b[i]!, 0);
}

/** If adding the requested step rounds back to the original value, try the local floating-point spacing. */
function perturb(value: number, direction: -1 | 1, control: TargetingControl): number {
  const requested = clamp(value + direction * control.step, control);
  if (requested !== value) return requested;
  const spacing = Math.max(Number.MIN_VALUE, Math.abs(value) * Number.EPSILON);
  return clamp(value + direction * spacing, control);
}

async function finiteDifference(
  point: Point,
  controls: readonly TargetingControl[],
  evaluate: Trial,
): Promise<number[][]> {
  const rows = point.goalValues.map(() => Array<number>(controls.length).fill(0));
  for (const [column, control] of controls.entries()) {
    const value = point.controlValues[column]!;
    const left = perturb(value, -1, control);
    const right = perturb(value, 1, control);
    const first = right - value >= value - left ? right : left;
    const second = first === right ? left : right;
    if (first === value) continue;

    const probe = [...point.controlValues];
    probe[column] = first;
    const primary = await evaluate(probe);
    let secondary: Point | TrialError | undefined;
    // Use both sides if the stencil is balanced. Otherwise prefer the longer available step.
    if (second !== value && (primary instanceof TrialError || Math.abs(second - value) >= Math.abs(first - value) / 2)) {
      probe[column] = second;
      secondary = await evaluate(probe);
    }
    for (const [row, base] of point.goalValues.entries()) {
      if (primary instanceof TrialError) {
        if (!secondary || secondary instanceof TrialError) throw secondary ?? primary;
        rows[row]![column] = (secondary.goalValues[row]! - base) / (second - value);
      } else {
        const slope = (primary.goalValues[row]! - base) / (first - value);
        if (secondary && !(secondary instanceof TrialError)) {
          // Weight by the opposite spacing to differentiate at the nominal value.
          const weight = Math.abs(second - value) / (right - left);
          const otherSlope = (secondary.goalValues[row]! - base) / (second - value);
          rows[row]![column] = weight * slope + (1 - weight) * otherSlope;
        } else {
          rows[row]![column] = slope;
        }
      }
    }
  }
  return rows;
}

function reflect(values: number[], start: number, reflector: readonly number[], factor: number): void {
  let projection = 0;
  for (const [i, entry] of reflector.entries()) projection += entry * values[start + i]!;
  for (const [i, entry] of reflector.entries()) values[start + i] -= factor * projection * entry;
}

/** Column-pivoted Householder QR gives a rank-revealing least-squares step directly from J.
 * For a non-unique step, the non-pivot directions are held at zero.
 */
function leastSquares(
  columns: readonly (readonly number[])[],
  residuals: readonly number[],
  movable: readonly number[],
  rankTolerance: number,
): { direction: number[]; rank: number } {
  const order = [...movable];
  const qr = order.map(index => [...columns[index]!]);
  const rhs = residuals.map(value => -value);
  let rank = 0;
  let firstPivot = 0;
  for (; rank < Math.min(rhs.length, order.length); rank++) {
    let pivot = rank;
    let magnitude = vectorNorm(qr[rank]!, rank);
    for (let i = rank + 1; i < order.length; i++) {
      const candidate = vectorNorm(qr[i]!, rank);
      if (candidate > magnitude) {
        pivot = i;
        magnitude = candidate;
      }
    }
    if (rank === 0) firstPivot = magnitude;
    if (!(magnitude > firstPivot * rankTolerance)) break;

    [order[rank], order[pivot]] = [order[pivot]!, order[rank]!];
    [qr[rank], qr[pivot]] = [qr[pivot]!, qr[rank]!];
    const column = qr[rank]!;
    const reflector = column.slice(rank).map(value => value / magnitude);
    const sign = reflector[0]! >= 0 ? 1 : -1;
    const factor = 1 / (1 + Math.abs(reflector[0]!));
    reflector[0] += sign;
    column[rank] = -sign * magnitude;
    for (let i = rank + 1; i < order.length; i++) reflect(qr[i]!, rank, reflector, factor);
    reflect(rhs, rank, reflector, factor);
  }

  const direction = Array<number>(columns.length).fill(0);
  for (let row = rank - 1; row >= 0; row--) {
    let value = rhs[row]!;
    for (let i = row + 1; i < rank; i++) value -= qr[i]![row]! * direction[order[i]!]!;
    direction[order[row]!] = value / qr[row]![row]!;
  }
  return { direction, rank };
}

function gradientComponent(column: readonly number[], residuals: readonly number[]): number {
  const gradient = dot(column, residuals);
  const roundoff = 8 * Number.EPSILON * column.reduce(
    (sum, value, i) => sum + Math.abs(value * residuals[i]!),
    0,
  );
  return Math.abs(gradient) > roundoff ? gradient : 0;
}

/** Steepest feasible descent with the step length minimizing the local linear model along it. */
function gradientStep(
  columns: readonly (readonly number[])[],
  residuals: readonly number[],
  gradient: readonly number[],
): number[] {
  const magnitude = maxMagnitude(gradient);
  if (magnitude === 0) return gradient.map(() => 0);
  const direction = gradient.map(value => -value / magnitude);
  const changes = residuals.map((_, row) => columns.reduce(
    (sum, column, i) => sum + column[row]! * direction[i]!,
    0,
  ));
  const length = -dot(changes, residuals) / dot(changes, changes);
  return direction.map(value => value * length);
}

function validateProblem(controls: readonly TargetingControl[], goals: readonly TargetingGoal[]): void {
  if (!controls.length || !goals.length) throw new RangeError("Expected at least one control and one goal");
  for (const control of controls) {
    if (!control.name.trim() || !control.unit.trim() || !positive(control.step) ||
        ![control.lower, control.value, control.upper].every(Number.isFinite) ||
        control.value < control.lower || control.value > control.upper ||
        (control.scale !== undefined && !positive(control.scale))) {
      throw new RangeError("Invalid targeting control " + control.name);
    }
  }
  for (const goal of goals) {
    if (!goal.name.trim() || !goal.unit.trim() || !Number.isFinite(goal.target) ||
        !positive(goal.tolerance) || (goal.scale !== undefined && !positive(goal.scale))) {
      throw new RangeError("Invalid targeting goal " + goal.name);
    }
  }
}

/** Local box-constrained differential correction. A bound-limited stop describes the current fit. */
export async function solveTargetedMission(
  evaluator: TargetingEvaluator,
  controls: readonly TargetingControl[],
  goals: readonly TargetingGoal[],
  options: TargetingOptions = {},
): Promise<TargetedMissionResult> {
  validateProblem(controls, goals);
  const {
    signal, yieldControl, jacobianProvider, maxIterations = 30, rankTolerance = 1e-10,
    minimumStep = 0, maxLineSearchSteps = 14,
  } = options;
  if (!Number.isSafeInteger(maxIterations) || maxIterations < 0 ||
      !Number.isSafeInteger(maxLineSearchSteps) || maxLineSearchSteps < 1 ||
      !positive(rankTolerance) || rankTolerance >= 1 || !Number.isFinite(minimumStep) || minimumStep < 0) {
    throw new RangeError("Invalid targeting solver options");
  }

  const initialValues = controls.map(control => control.value);
  const controlScales = controls.map(control => control.scale ??
    Math.max(control.step, Math.min(control.upper - control.lower, Number.MAX_VALUE)));
  const goalScales = goals.map(goal => goal.scale ?? goal.tolerance);
  const movable = controls.flatMap((control, i) => control.lower < control.upper ? [i] : []);
  let point: Point | undefined;
  let linearization: { matrix: number[][]; rank: number; at: readonly number[] } | undefined;
  let iterations = 0;
  let evaluations = 0;

  const finish = (stopReason: TargetingStopReason, message?: string): TargetedMissionResult => {
    const values = point?.controlValues ?? initialValues;
    const status = stopReason === "converged" ? "feasible"
      : stopReason === "bound-limited" ? "constraint-violation" : "unresolved";
    return {
      status, stopReason, controlValues: values,
      goalValues: point?.goalValues ?? [],
      residuals: point?.residuals ?? [],
      tolerances: goals.map(goal => goal.tolerance),
      residualRatios: point?.residualRatios ?? [],
      normalizedResiduals: point?.normalizedResiduals ?? [],
      objective: point ? (point.objectiveNorm / 2) * point.objectiveNorm : null,
      maxResidualRatio: point?.maxResidualRatio ?? null,
      jacobianRank: linearization?.rank ?? null,
      jacobian: linearization?.matrix ?? null,
      jacobianAtControlValues: linearization?.at ?? null,
      boundHits: values.map((value, i) => boundHit(value, controls[i]!)),
      iterations, evaluations,
      ...(message === undefined ? {} : { errorMessage: message }),
    };
  };

  const beforeTrial = async () => {
    signal?.throwIfAborted();
    await yieldControl?.();
    signal?.throwIfAborted();
  };
  const cancelled = (error: unknown) => signal?.aborted || (error instanceof Error && error.name === "AbortError");

  const evaluate: Trial = async controlValues => {
    await beforeTrial();
    evaluations++;
    try {
      const goalValues = [...await evaluator([...controlValues])];
      if (goalValues.length !== goals.length || !goalValues.every(Number.isFinite)) {
        throw new RangeError("Evaluator must return one finite value per goal");
      }
      const residuals = goals.map((goal, i) => goalValues[i]! - goal.target);
      const normalizedResiduals = residuals.map((value, i) => value / goalScales[i]!);
      if (!normalizedResiduals.every(Number.isFinite)) throw new RangeError("Non-finite scaled goal residual");
      const residualRatios = residuals.map((value, i) => value / goals[i]!.tolerance);
      return {
        controlValues: [...controlValues], goalValues, residuals, normalizedResiduals, residualRatios,
        objectiveNorm: vectorNorm(normalizedResiduals), maxResidualRatio: maxMagnitude(residualRatios),
      };
    } catch (error) {
      if (cancelled(error)) throw error;
      return new TrialError(errorMessage(error));
    } finally {
      signal?.throwIfAborted();
    }
  };

  const search = async (current: Point, directions: readonly number[][], factor: number): Promise<Point | undefined> => {
    let anyValid = false;
    let trialError: TrialError | undefined;
    for (const direction of directions) {
      if (!direction.every(Number.isFinite)) continue;
      let previous = current.controlValues;
      for (let i = 0; i < maxLineSearchSteps; i++) {
        const damping = 2 ** -i;
        const candidate = current.controlValues.map((value, j) => {
          const component = direction[j]!;
          if (component === 0) return value;
          return clamp(value + component * damping * factor * controlScales[j]!, controls[j]!);
        });
        if (!candidate.some((value, j) => Math.abs(value - current.controlValues[j]!) / controlScales[j]! > minimumStep)) break;
        if (candidate.every((value, j) => value === previous[j])) continue;
        previous = candidate;
        const trial = await evaluate(candidate);
        if (trial instanceof TrialError) {
          trialError = trial;
          continue;
        }
        anyValid = true;
        if (trial.maxResidualRatio <= 1 || trial.objectiveNorm < current.objectiveNorm) return trial;
      }
    }
    if (!anyValid && trialError) throw trialError;
    return undefined;
  };

  try {
    const initial = await evaluate(initialValues);
    if (initial instanceof TrialError) throw initial;
    point = initial;
    while (point.maxResidualRatio > 1) {
      if (!movable.length) return finish("bound-limited");
      if (iterations >= maxIterations) return finish("max-iterations");

      let matrix: number[][];
      if (jacobianProvider) {
        await beforeTrial();
        const derivatives = await jacobianProvider([...point.controlValues], [...point.goalValues]);
        signal?.throwIfAborted();
        matrix = derivatives.map(row => [...row]);
      } else {
        matrix = await finiteDifference(point, controls, evaluate);
      }
      if (matrix.length !== goals.length ||
          !matrix.every(row => row.length === controls.length && row.every(Number.isFinite))) {
        throw new RangeError("Jacobian must contain finite derivatives in goal-by-control order");
      }

      const columns = controls.map((control, column) => matrix.map((row, i) =>
        control.upper === control.lower ? 0 : row[column]! * controlScales[column]! / goalScales[i]!,
      ));
      const matrixScale = Math.max(...columns.map(maxMagnitude));
      if (!Number.isFinite(matrixScale)) throw new RangeError("Non-finite scaled targeting Jacobian");
      const residualScale = maxMagnitude(point.normalizedResiduals);
      const scaledColumns = columns.map(column => column.map(value => value / (matrixScale || 1)));
      const residuals = point.normalizedResiduals.map(value => value / (residualScale || 1));
      const full = leastSquares(scaledColumns, residuals, movable, rankTolerance);
      linearization = { matrix, rank: full.rank, at: point.controlValues };

      const gradient = scaledColumns.map(column => gradientComponent(column, residuals));
      const bounds = point.controlValues.map((value, i) => boundHit(value, controls[i]!));
      const free = movable.filter(i =>
        !(bounds[i] === "lower" && gradient[i]! > 0) && !(bounds[i] === "upper" && gradient[i]! < 0),
      );
      const freeSet = new Set(free);
      const projectedGradient = gradient.map((value, i) => freeSet.has(i) ? value : 0);
      if (maxMagnitude(projectedGradient) === 0 && free.length < movable.length) return finish("bound-limited");
      if (full.rank === 0) return finish("rank-deficient");

      const step = free.length === movable.length ? full : leastSquares(scaledColumns, residuals, free, rankTolerance);
      const fallback = gradientStep(scaledColumns, residuals, projectedGradient);
      const next: Point | undefined = await search(point, [step.direction, fallback], residualScale / matrixScale);
      if (!next) return finish(full.rank < Math.min(goals.length, movable.length) ? "rank-deficient" : "stalled");
      point = next;
      iterations++;
    }
    return finish("converged");
  } catch (error) {
    return cancelled(error) ? finish("cancelled") : finish("evaluation-error", errorMessage(error));
  }
}
