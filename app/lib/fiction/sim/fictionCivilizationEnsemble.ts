import {
  visitFictionCivilizationReplay,
  type FictionCivilizationRunOptions,
  type FictionCivilizationSnapshot,
} from "./fictionCivilizationReplay";
import type { FictionCivilizationId } from "./fictionSignalReplay";

const METRICS = ["energy", "water", "broadcast", "research", "go-silent"] as const;
const METRIC_INDEX = { broadcast: 2, research: 3, "go-silent": 4 } as const;
const QUANTILES = { p10: 0.1, median: 0.5, p90: 0.9 } as const;
type QuantileName = keyof typeof QUANTILES;
type Quantiles = Record<QuantileName, number>;

interface EnsembleGrid {
  readonly startJulianYears: number;
  readonly endJulianYears: number;
  readonly stepJulianYears: number;
  readonly sampleIntervalJulianYears: number;
  readonly civilizationIds: readonly FictionCivilizationId[];
}

export interface FictionCivilizationSeedSummary {
  readonly checkpoints: Float64Array;
  /** The infinity sentinel means contact was not observed by the end of the window. */
  readonly firstContact: Float64Array;
}

export interface FictionCivilizationEnsemble {
  readonly counterfactual: true;
  readonly scenarioId: "fiction:scenario/civilization-ensemble";
  readonly frame: "FICTION_INTERSTELLAR";
  readonly epoch: "hourglass-era-zero";
  readonly ruleVersion: "x2-rule-v2";
  readonly window: { readonly startJulianYears: number; readonly endJulianYears: number };
  readonly stepJulianYears: number;
  readonly sampleIntervalJulianYears: number;
  readonly seedRange: { readonly startInclusive: number; readonly endExclusive: number };
  readonly seedCount: number;
  readonly checkpoints: readonly {
    readonly timeJulianYears: number;
    readonly civilizations: readonly {
      readonly id: FictionCivilizationId;
      readonly energy: Quantiles;
      readonly water: Quantiles;
      readonly cumulativeActions: Readonly<Record<"broadcast" | "research" | "go-silent", Quantiles>>;
      readonly contactedCount: number;
    }[];
  }[];
  readonly firstContactByCivilization: readonly {
    readonly id: FictionCivilizationId;
    readonly observedCount: number;
    readonly noContactCount: number;
    readonly timesJulianYears: Quantiles | null;
  }[];
}

function gridShape(grid: EnsembleGrid) {
  const sampleTicks = grid.sampleIntervalJulianYears / grid.stepJulianYears;
  const intervals = (grid.endJulianYears - grid.startJulianYears) / grid.sampleIntervalJulianYears;
  if (!Number.isSafeInteger(sampleTicks) || sampleTicks < 1 || !Number.isSafeInteger(intervals) || intervals < 1 ||
      new Set(grid.civilizationIds).size !== grid.civilizationIds.length || grid.civilizationIds.length === 0) {
    throw new RangeError("Ensemble checkpoints must span an integer number of rule steps and intervals");
  }
  return { sampleTicks, checkpoints: intervals + 1, stride: grid.civilizationIds.length * METRICS.length };
}

export function fictionCivilizationEnsembleGrid(
  options: FictionCivilizationRunOptions,
  sampleIntervalJulianYears = 50,
): EnsembleGrid {
  const grid = {
    startJulianYears: options.startJulianYears ?? options.signalReplay.window.startJulianYears,
    endJulianYears: options.endJulianYears ?? options.signalReplay.window.endJulianYears,
    stepJulianYears: options.stepJulianYears ?? 1,
    sampleIntervalJulianYears,
    civilizationIds: options.agents.map(agent => agent.id).sort(),
  };
  gridShape(grid);
  return grid;
}

export function summarizeFictionCivilizationSeed(
  options: FictionCivilizationRunOptions,
  grid: EnsembleGrid,
  verifyFrame?: (snapshot: FictionCivilizationSnapshot) => void,
): FictionCivilizationSeedSummary {
  const shape = gridShape(grid);
  const civilizationIndexes = new Map(grid.civilizationIds.map((id, index) => [id, index]));
  const checkpoints = new Float64Array(shape.checkpoints * shape.stride);
  const firstContact = new Float64Array(grid.civilizationIds.length).fill(Infinity);
  const runningCounts = new Uint32Array(shape.stride);
  visitFictionCivilizationReplay({
    ...options,
    startJulianYears: grid.startJulianYears,
    endJulianYears: grid.endJulianYears,
    stepJulianYears: grid.stepJulianYears,
  }, {
    includesSnapshot: tick => verifyFrame !== undefined || tick % shape.sampleTicks === 0,
    onSnapshot(snapshot) {
      verifyFrame?.(snapshot);
      if (snapshot.tick % shape.sampleTicks !== 0) return;
      const offset = (snapshot.tick / shape.sampleTicks) * shape.stride;
      checkpoints.set(runningCounts, offset);
      for (const state of snapshot.states) {
        const index = civilizationIndexes.get(state.id)!;
        checkpoints[offset + index * METRICS.length] = state.energy;
        checkpoints[offset + index * METRICS.length + 1] = state.water;
      }
    },
    onEvent(event) {
      const index = civilizationIndexes.get(event.civilizationId)!;
      if (event.kind === "action") {
        runningCounts[index * METRICS.length + METRIC_INDEX[event.action!]]! += 1;
      }
      if (event.kind === "signal-received") {
        firstContact[index] = Math.min(firstContact[index]!, Math.max(grid.startJulianYears, event.timeJulianYears));
      }
    },
  });
  return { checkpoints, firstContact };
}

function quantiles(sorted: Float64Array): Quantiles {
  const atFraction = (fraction: number) => {
    const index = fraction * (sorted.length - 1);
    const lower = sorted[Math.floor(index)]!;
    const upper = sorted[Math.ceil(index)]!;
    return lower + (index % 1) * (upper - lower);
  };
  return { p10: atFraction(QUANTILES.p10), median: atFraction(QUANTILES.median), p90: atFraction(QUANTILES.p90) };
}

export class FictionCivilizationEnsembleAccumulator {
  private readonly shape: ReturnType<typeof gridShape>;
  private readonly checkpointColumns: readonly Float64Array[];
  private readonly contactColumns: readonly Float64Array[];
  private readonly seen: Uint8Array;

  constructor(
    private readonly grid: EnsembleGrid,
    private readonly startSeed: number,
    seedCount: number,
  ) {
    if (!Number.isSafeInteger(seedCount) || seedCount < 1 || !Number.isSafeInteger(startSeed) ||
        !Number.isSafeInteger(startSeed + seedCount)) {
      throw new RangeError("Invalid ensemble seed range");
    }
    this.shape = gridShape(grid);
    this.seen = new Uint8Array(seedCount);
    this.checkpointColumns = Array.from({ length: this.shape.checkpoints * this.shape.stride }, () =>
      new Float64Array(seedCount));
    this.contactColumns = grid.civilizationIds.map(() => new Float64Array(seedCount));
  }

  add(seed: number, summary: FictionCivilizationSeedSummary): void {
    const index = seed - this.startSeed;
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.seen.length || this.seen[index] ||
        summary.checkpoints.length !== this.checkpointColumns.length || summary.firstContact.length !== this.contactColumns.length) {
      throw new RangeError(`Unexpected seed or summary shape: ${seed}`);
    }
    this.checkpointColumns.forEach((column, metric) => { column[index] = summary.checkpoints[metric]!; });
    this.contactColumns.forEach((column, civilization) => { column[index] = summary.firstContact[civilization]!; });
    this.seen[index] = 1;
  }

  finish(seedCount = this.seen.length): FictionCivilizationEnsemble {
    if (!Number.isSafeInteger(seedCount) || seedCount < 1 || seedCount > this.seen.length ||
        this.seen.subarray(0, seedCount).some(value => value === 0)) {
      throw new RangeError("The ensemble seed prefix is incomplete");
    }
    const contacts = this.contactColumns.map(column => column.slice(0, seedCount).sort());
    const observed = contacts.map(column => column.findIndex(value => value === Infinity));
    const sortedMetric = (index: number) => quantiles(this.checkpointColumns[index]!.slice(0, seedCount).sort());
    return {
      counterfactual: true, scenarioId: "fiction:scenario/civilization-ensemble", frame: "FICTION_INTERSTELLAR",
      epoch: "hourglass-era-zero", ruleVersion: "x2-rule-v2",
      window: { startJulianYears: this.grid.startJulianYears, endJulianYears: this.grid.endJulianYears },
      stepJulianYears: this.grid.stepJulianYears,
      sampleIntervalJulianYears: this.grid.sampleIntervalJulianYears,
      seedRange: { startInclusive: this.startSeed, endExclusive: this.startSeed + seedCount }, seedCount,
      checkpoints: Array.from({ length: this.shape.checkpoints }, (_, index) => {
        const timeJulianYears = this.grid.startJulianYears + index * this.grid.sampleIntervalJulianYears;
        return {
          timeJulianYears,
          civilizations: this.grid.civilizationIds.map((id, civilization) => {
            const offset = index * this.shape.stride + civilization * METRICS.length;
            const firstFutureContact = contacts[civilization]!.findIndex(time => time > timeJulianYears);
            return {
              id,
              energy: sortedMetric(offset), water: sortedMetric(offset + 1),
              cumulativeActions: {
                broadcast: sortedMetric(offset + 2), research: sortedMetric(offset + 3), "go-silent": sortedMetric(offset + 4),
              },
              contactedCount: firstFutureContact === -1 ? seedCount : firstFutureContact,
            };
          }),
        };
      }),
      firstContactByCivilization: this.grid.civilizationIds.map((id, index) => {
        const firstUnobserved = observed[index]!;
        const observedCount = firstUnobserved === -1 ? seedCount : firstUnobserved;
        return {
          id, observedCount, noContactCount: seedCount - observedCount,
          timesJulianYears: observedCount === 0 ? null : quantiles(contacts[index]!.subarray(0, observedCount)),
        };
      }),
    };
  }
}

export function compareFictionCivilizationEnsembles(smaller: FictionCivilizationEnsemble, larger: FictionCivilizationEnsemble) {
  type ChangeKind = "continuous" | "count";
  type Change = {
    readonly path: string;
    readonly kind: ChangeKind;
    readonly smaller: number;
    readonly larger: number;
    readonly absoluteDifference: number;
    readonly relativeChange: number | null;
  };
  const changes: Change[] = [];
  const compare = (path: string, kind: ChangeKind, a: Quantiles, b: Quantiles) => {
    for (const name of ["p10", "median", "p90"] as const) {
      const base = a[name];
      const value = b[name];
      changes.push({ path: `${path}.${name}`, kind, smaller: base, larger: value,
        absoluteDifference: Math.abs(value - base),
        relativeChange: base === value ? 0 : base === 0 ? null : Math.abs(value - base) / Math.abs(base) });
    }
  };
  for (const [index, checkpoint] of smaller.checkpoints.entries()) {
    const other = larger.checkpoints[index]!;
    for (const [civilization, left] of checkpoint.civilizations.entries()) {
      const right = other.civilizations[civilization]!;
      const path = `${checkpoint.timeJulianYears}/${left.id}`;
      compare(`${path}/energy`, "continuous", left.energy, right.energy);
      compare(`${path}/water`, "continuous", left.water, right.water);
      for (const action of ["broadcast", "research", "go-silent"] as const) {
        compare(`${path}/${action}`, "count", left.cumulativeActions[action], right.cumulativeActions[action]);
      }
    }
  }
  const contactComparisons = smaller.firstContactByCivilization.map((left, index) => {
    const right = larger.firstContactByCivilization[index]!;
    if (left.timesJulianYears && right.timesJulianYears) {
      compare(`firstContact/${left.id}`, "continuous", left.timesJulianYears, right.timesJulianYears);
    }
    return { id: left.id, smallerObserved: left.observedCount, largerObserved: right.observedCount,
      observedCountDifference: Math.abs(right.observedCount - left.observedCount),
      hasComparableQuantiles: Boolean(left.timesJulianYears) === Boolean(right.timesJulianYears) };
  });
  const thresholdFraction = 0.05;
  const countDifferenceLimit = 1;
  const continuousChanges = changes.filter(change => change.kind === "continuous");
  const countChanges = changes.filter(change => change.kind === "count");
  const continuousBreaches = continuousChanges.filter(change => change.relativeChange === null || change.relativeChange >= thresholdFraction)
    .sort((a, b) => (b.relativeChange ?? Infinity) - (a.relativeChange ?? Infinity));
  const countBreaches = countChanges.filter(change => change.absoluteDifference > countDifferenceLimit)
    .sort((a, b) => b.absoluteDifference - a.absoluteDifference);
  const maxFiniteRelativeChange = continuousChanges.reduce((max, change) => Math.max(max, change.relativeChange ?? 0), 0);
  const maxCountDifference = countChanges.reduce((max, change) => Math.max(max, change.absoluteDifference), 0);
  const continuousPassed = continuousBreaches.length === 0 && contactComparisons.every(row => row.hasComparableQuantiles);
  const countPassed = countBreaches.length === 0;
  return {
    smallerSeedCount: smaller.seedCount, largerSeedCount: larger.seedCount,
    thresholdFraction, countDifferenceLimit,
    comparedQuantiles: changes.length, comparedContinuousQuantiles: continuousChanges.length, comparedCountQuantiles: countChanges.length,
    maxFiniteRelativeChange, maxCountDifference,
    continuousBreaches, countBreaches, breaches: [...continuousBreaches, ...countBreaches], contactComparisons,
    continuousPassed, countPassed,
  };
}
export async function loadFictionCivilizationEnsemble(): Promise<FictionCivilizationEnsemble> {
  const { default: data } = await import("../fixtures/fiction-civilization-ensemble.json");
  return data as unknown as FictionCivilizationEnsemble;
}
