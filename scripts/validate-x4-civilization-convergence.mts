import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { freemem } from "node:os";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import type { EmpiricalQuantiles } from "../app/lib/fiction/sim/fictionCivilizationStatistics";
import type { FictionCivilizationSeedSummary } from "../app/lib/fiction/sim/fictionCivilizationEnsemble";
import type { FictionSignalReplay } from "../app/lib/fiction/sim/fictionSignalReplay";
import type { HourglassClimateSeries } from "../app/lib/fiction/sim/hourglassClimate";

const require = createRequire(import.meta.url);
const { fictionCivilizationEnsembleGrid, summarizeFictionCivilizationSeed } =
  require("../app/lib/fiction/sim/fictionCivilizationEnsemble.ts") as typeof import("../app/lib/fiction/sim/fictionCivilizationEnsemble");
const { hanhaiCivilizationRunOptions } =
  require("../app/lib/fiction/sim/fictionCivilizationReplay.ts") as typeof import("../app/lib/fiction/sim/fictionCivilizationReplay");
const { empiricalQuantiles } =
  require("../app/lib/fiction/sim/fictionCivilizationStatistics.ts") as typeof import("../app/lib/fiction/sim/fictionCivilizationStatistics");

const FIRST_SEED = 20261119;
const CHECKPOINTS = 201;
const METRICS_PER_CIVILIZATION = 5;
const COUNT_METRIC_OFFSETS = { broadcast: 2, research: 3, "go-silent": 4 } as const;
const ACTIONS = ["broadcast", "research", "go-silent"] as const;
type Action = (typeof ACTIONS)[number];

const signalReplay = JSON.parse(readFileSync(new URL("../app/lib/fiction/fixtures/fiction-signal-demo.json", import.meta.url), "utf8")) as FictionSignalReplay;
const climateSeries = JSON.parse(readFileSync(new URL("../app/lib/fiction/fixtures/hourglass-climate.json", import.meta.url), "utf8")) as HourglassClimateSeries;

type WorkerReply = { readonly seed: number; readonly summary: FictionCivilizationSeedSummary };
type CountColumn = { readonly path: string; readonly values: Float64Array };

if (isMainThread) await main();
else {
  const options = hanhaiCivilizationRunOptions(signalReplay, climateSeries, FIRST_SEED);
  const grid = fictionCivilizationEnsembleGrid({ ...options, endJulianYears: workerData.endJulianYears });
  parentPort!.on("message", ({ seed }: { seed: number }) => {
    const summary = summarizeFictionCivilizationSeed({ ...options, seed }, grid);
    parentPort!.postMessage({ seed, summary }, [summary.checkpoints.buffer, summary.firstContact.buffer]);
  });
}

function linearQuantiles(values: readonly number[]): EmpiricalQuantiles {
  if (values.length === 0) throw new RangeError("Quantiles require at least one value");
  const sorted = [...values].sort((a, b) => a - b);
  const atFraction = (fraction: number) => {
    const index = fraction * (sorted.length - 1);
    const lower = sorted[Math.floor(index)]!;
    const upper = sorted[Math.ceil(index)]!;
    return lower + (index % 1) * (upper - lower);
  };
  return { p10: atFraction(0.1), median: atFraction(0.5), p90: atFraction(0.9) };
}

function countColumns(seedCount: number, grid: ReturnType<typeof fictionCivilizationEnsembleGrid>): CountColumn[] {
  return grid.civilizationIds.flatMap((id, civilizationIndex) => ACTIONS.flatMap((action) => Array.from({ length: CHECKPOINTS }, (_, checkpoint) => ({
    path: `${grid.startJulianYears + checkpoint * grid.sampleIntervalJulianYears}/${id}/${action}`,
    values: new Float64Array(seedCount),
    civilizationIndex,
    metricOffset: COUNT_METRIC_OFFSETS[action],
    checkpoint,
  }))));
}

function compareColumns(columns: readonly CountColumn[], smallerSeedCount: number, largerSeedCount: number, method: "linear" | "nearest-rank") {
  const rows = columns.map((column) => {
    const smaller = method === "linear" ? linearQuantiles(column.values.subarray(0, smallerSeedCount)) : empiricalQuantiles(column.values.subarray(0, smallerSeedCount));
    const larger = method === "linear" ? linearQuantiles(column.values.subarray(0, largerSeedCount)) : empiricalQuantiles(column.values.subarray(0, largerSeedCount));
    const absoluteDifference = {
      p10: Math.abs(larger.p10 - smaller.p10),
      median: Math.abs(larger.median - smaller.median),
      p90: Math.abs(larger.p90 - smaller.p90),
    };
    return { path: column.path, smaller, larger, absoluteDifference, maxAbsoluteDifference: Math.max(...Object.values(absoluteDifference)) };
  });
  const breaches = rows.filter((row) => row.maxAbsoluteDifference > 1).sort((a, b) => b.maxAbsoluteDifference - a.maxAbsoluteDifference);
  const quantileBreaches = rows.flatMap((row) => (Object.entries(row.absoluteDifference) as [keyof EmpiricalQuantiles, number][])
    .filter(([, difference]) => difference > 1)
    .map(([quantile, absoluteDifference]) => ({ path: `${row.path}.${quantile}`, absoluteDifference }))
    .sort((a, b) => b.absoluteDifference - a.absoluteDifference));
  return {
    smallerSeedCount,
    largerSeedCount,
    quantileMethod: method,
    countDifferenceLimit: 1,
    comparedPaths: rows.length,
    breachPathCount: breaches.length,
    breachQuantileCount: quantileBreaches.length,
    maxCountDifference: Math.max(...rows.map((row) => row.maxAbsoluteDifference)),
    worstBreaches: breaches.slice(0, 20),
    worstQuantileBreaches: quantileBreaches.slice(0, 20),
  };
}

async function main() {
  const { values } = parseArgs({ options: {
    seeds: { type: "string", default: "2000" },
    workers: { type: "string", default: "2" },
    "end-years": { type: "string", default: "10000" },
    output: { type: "string", default: fileURLToPath(new URL("../docs/handoff/x4-civilization-count-diagnostic.json", import.meta.url)) },
  } });
  const seedCount = Number(values.seeds);
  const workerCount = Number(values.workers);
  const endJulianYears = Number(values["end-years"]);
  if (seedCount < 2000 || !Number.isSafeInteger(seedCount) || (workerCount !== 1 && workerCount !== 2) || !Number.isSafeInteger(endJulianYears)) {
    throw new RangeError("This diagnostic requires at least 2,000 seeds, one or two workers, and an integer end year");
  }
  const options = hanhaiCivilizationRunOptions(signalReplay, climateSeries, FIRST_SEED);
  const grid = fictionCivilizationEnsembleGrid({ ...options, endJulianYears });
  if (grid.sampleIntervalJulianYears !== 50 || grid.civilizationIds.length !== 3) throw new Error("Unexpected X4 grid shape");
  const columns = countColumns(seedCount, grid) as (CountColumn & { civilizationIndex: number; metricOffset: number; checkpoint: number })[];
  const started = performance.now();
  const memoryAvailableAtStart = freemem();
  let nextSeedIndex = 0;
  let completed = 0;
  const workers = Array.from({ length: Math.min(workerCount, seedCount) }, () => new Worker(new URL(import.meta.url), { workerData: { endJulianYears } }));

  function collect(worker: Worker) {
    return new Promise<void>((resolveWork, reject) => {
      let pending: number | undefined;
      const dispatch = () => {
        if (nextSeedIndex === seedCount) { pending = undefined; resolveWork(); return; }
        pending = FIRST_SEED + nextSeedIndex++;
        worker.postMessage({ seed: pending });
      };
      worker.on("error", reject);
      worker.on("exit", (code) => { if (pending !== undefined) reject(new Error(`Worker exited (${code}) while running seed ${pending}`)); });
      worker.on("message", ({ seed, summary }: WorkerReply) => {
        try {
          if (seed !== pending) throw new Error(`Worker sent seed ${seed} while ${pending} was pending`);
          const seedIndex = seed - FIRST_SEED;
          for (const column of columns) {
            const summaryIndex = column.checkpoint * grid.civilizationIds.length * METRICS_PER_CIVILIZATION +
              column.civilizationIndex * METRICS_PER_CIVILIZATION + column.metricOffset;
            column.values[seedIndex] = summary.checkpoints[summaryIndex]!;
          }
          completed += 1;
          if (completed % 200 === 0 || completed === seedCount) console.log(`${completed}/${seedCount} seeds`);
          dispatch();
        } catch (error) { reject(error); }
      });
      dispatch();
    });
  }

  try { await Promise.all(workers.map(collect)); }
  finally { await Promise.all(workers.map((worker) => worker.terminate())); }

  const comparisons = [
    [500, 1000],
    [1000, 2000],
    [500, 2000],
  ].flatMap(([smaller, larger]) => [
    compareColumns(columns, smaller, larger, "linear"),
    compareColumns(columns, smaller, larger, "nearest-rank"),
  ]);
  const report = {
    schema: "x4-civilization-count-diagnostic-v1",
    seedRange: { startInclusive: FIRST_SEED, endExclusive: FIRST_SEED + seedCount },
    window: { startJulianYears: grid.startJulianYears, endJulianYears: grid.endJulianYears },
    checkpointCount: CHECKPOINTS,
    actionMetrics: ACTIONS,
    quantileDefinitions: {
      linear: "index = p * (n - 1), linear interpolation, matching the existing X4 report",
      "nearest-rank": "rank = ceil(p * n), select sorted[rank - 1], preserving the observed integer count lattice",
    },
    comparisons,
    run: {
      workers: workers.length,
      wallSeconds: (performance.now() - started) / 1000,
      peakProcessRssMiB: process.resourceUsage().maxRSS / 1024,
      memoryAvailableAtStartMiB: memoryAvailableAtStart / (1024 * 1024),
    },
    interpretation: "This report diagnoses the count statistic. The original X4 countPassed field remains authoritative and is not changed by the nearest-rank view.",
  };
  mkdirSync(dirname(resolve(values.output!)), { recursive: true });
  writeFileSync(resolve(values.output!), JSON.stringify(report, null, 2) + "\n");
  for (const comparison of comparisons) console.log(`${comparison.quantileMethod} ${comparison.smallerSeedCount}->${comparison.largerSeedCount}: ${comparison.breachQuantileCount} quantile breaches in ${comparison.breachPathCount} paths, max ${comparison.maxCountDifference}`);
}
