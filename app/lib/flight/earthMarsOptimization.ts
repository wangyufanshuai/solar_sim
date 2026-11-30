import type { EphemerisEvaluator } from "../astro/contract";
import type { EarthMarsMissionInputs } from "./earthMarsMission";
import { scanEarthMarsMissionWindows, type EarthMarsWindowCell } from "./earthMarsWindows";

type WindowScan = ReturnType<typeof scanEarthMarsMissionWindows>;
type WindowSelection = NonNullable<WindowScan["selected"]>;
type FeasibleCell = Extract<EarthMarsWindowCell, { status: "feasible" }>;
type Interval = readonly [lower: number, upper: number];

export type EarthMarsOptimizationTrial = EarthMarsWindowCell & { readonly phase: "grid" | "coarse" | "local" };

export interface EarthMarsOptimizationOptions {
  readonly maxLocalPolls?: number;
  /** Final poll step as a fraction of each axis span, in (0, 1/4]. */
  readonly relativeStepTolerance?: number;
  readonly onTrial?: (trial: EarthMarsOptimizationTrial) => void;
}

export interface EarthMarsOptimizationResult {
  readonly status: "feasible" | "unresolved";
  readonly stopReason: "local-resolution" | "poll-budget" | "fixed-bounds" | "no-feasible-seed";
  readonly bounds: { readonly departureTdbSeconds: Interval; readonly nominalFlightDays: Interval };
  readonly grid: WindowScan;
  readonly selected: {
    readonly cell: FeasibleCell;
    readonly solution: WindowSelection["solution"];
    readonly run: WindowSelection["run"];
  } | null;
  /** Extra evaluations beyond the original grid, in evaluation order. */
  readonly trials: readonly EarthMarsOptimizationTrial[];
  readonly localPolls: number;
  readonly lastRelativeStep: number | null;
}

const initialRelativeStep = 1 / 4;
const directions = [-1, 0, 1] as const;

function axis(values: readonly number[], label: string) {
  if (!values.length || !values.every(Number.isFinite)) throw new RangeError(`Expected finite ${label} grid values`);
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  const bounds: Interval = [sorted[0]!, sorted.at(-1)!];
  const span = bounds[1] - bounds[0];
  if (!Number.isFinite(span)) throw new RangeError(`${label} grid span must be finite`);
  const samples = sorted.flatMap((value, i) => i === 0 ? [value] : [
    sorted[i - 1]! + (value - sorted[i - 1]!) / 2, value,
  ]);
  return { bounds, span, samples };
}

function boundedOffset(value: number, delta: number, bounds: Interval): number {
  return Math.max(bounds[0], Math.min(bounds[1], value + delta));
}

function key(departureTdbSeconds: number, nominalFlightDays: number): string {
  return `${departureTdbSeconds}/${nominalFlightDays}`;
}

/** Use the supplied grid's extrema as the continuous bounds. Every score comes from
 * the same finite-burn design and five-leg propagation used by the grid ranker.
 * The search is synchronous and trials run sequentially.
 */
export function optimizeEarthMarsMissionWindows(
  evaluator: Pick<EphemerisEvaluator, "bodyState">,
  departuresTdbSeconds: readonly number[],
  flightDays: readonly number[],
  inputs: EarthMarsMissionInputs = {},
  { maxLocalPolls = 16, relativeStepTolerance = 1 / 512, onTrial }: EarthMarsOptimizationOptions = {},
): EarthMarsOptimizationResult {
  const departure = axis(departuresTdbSeconds, "departure");
  const flight = axis(flightDays, "flight time");
  if (!Number.isSafeInteger(maxLocalPolls) || maxLocalPolls < 0 ||
      !(relativeStepTolerance > 0 && relativeStepTolerance <= initialRelativeStep)) {
    throw new RangeError("Invalid Earth–Mars local search options");
  }
  const bounds = { departureTdbSeconds: departure.bounds, nominalFlightDays: flight.bounds };
  const grid = scanEarthMarsMissionWindows(evaluator, departuresTdbSeconds, flightDays, inputs);
  const gridCell = grid.selected ? grid.cells[grid.selected.cellIndex] : undefined;
  let selected: EarthMarsOptimizationResult["selected"] = gridCell?.status === "feasible" && grid.selected
    ? { cell: gridCell, solution: grid.selected.solution, run: grid.selected.run } : null;
  const seen = new Set(grid.cells.map(cell => key(cell.departureTdbSeconds, cell.nominalFlightDays)));
  const trials: EarthMarsOptimizationTrial[] = [];
  let localPolls = 0;
  let lastRelativeStep: number | null = null;

  function finish(stopReason: EarthMarsOptimizationResult["stopReason"]): EarthMarsOptimizationResult {
    return { status: selected ? "feasible" : "unresolved", stopReason, bounds, grid, selected,
      trials, localPolls, lastRelativeStep };
  }

  function evaluate(departureTdbSeconds: number, nominalFlightDays: number, phase: "coarse" | "local") {
    const id = key(departureTdbSeconds, nominalFlightDays);
    if (seen.has(id)) return;
    seen.add(id);
    const scan = scanEarthMarsMissionWindows(evaluator, [departureTdbSeconds], [nominalFlightDays], grid.configuration.inputs);
    const cell = scan.cells[0]!;
    if (cell.status === "feasible" && scan.selected && (!selected ||
        cell.metrics.totalIdealDeltaVKmPerSec < selected.cell.metrics.totalIdealDeltaVKmPerSec)) {
      selected = { cell, solution: scan.selected.solution, run: scan.selected.run };
    }
    const trial = { ...cell, phase };
    trials.push(trial);
    onTrial?.(trial);
  }

  if (onTrial) for (const cell of grid.cells) onTrial({ ...cell, phase: "grid" });

  // Bisect every grid interval once for coarse coverage, including the edges of the box.
  for (const epoch of departure.samples) {
    for (const days of flight.samples) evaluate(epoch, days, "coarse");
  }
  if (!selected) return finish("no-feasible-seed");
  if (departure.span === 0 && flight.span === 0) return finish("fixed-bounds");

  let step = initialRelativeStep;
  while (localPolls < maxLocalPolls) {
    const center: NonNullable<EarthMarsOptimizationResult["selected"]> = selected;
    const departureStep = step * departure.span;
    const flightStep = step * flight.span;
    lastRelativeStep = step;
    localPolls++;
    for (const x of directions) {
      for (const y of directions) {
        evaluate(
          boundedOffset(center.cell.departureTdbSeconds, x * departureStep, departure.bounds),
          boundedOffset(center.cell.nominalFlightDays, y * flightStep, flight.bounds),
          "local",
        );
      }
    }
    if (selected === center) {
      if (step <= relativeStepTolerance) return finish("local-resolution");
      step = Math.max(relativeStepTolerance, step / 2);
    }
  }
  return finish("poll-budget");
}
