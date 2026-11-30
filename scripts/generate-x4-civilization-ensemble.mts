import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { freemem } from "node:os";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import type { FictionCivilizationSeedSummary } from "../app/lib/fiction/sim/fictionCivilizationEnsemble";
import type { FictionCivilizationSnapshot } from "../app/lib/fiction/sim/fictionCivilizationReplay";
import type { FictionSignalReplay } from "../app/lib/fiction/sim/fictionSignalReplay";
import type { HourglassClimateSeries } from "../app/lib/fiction/sim/hourglassClimate";

const require = createRequire(import.meta.url);
const { compareFictionCivilizationEnsembles, fictionCivilizationEnsembleGrid,
  FictionCivilizationEnsembleAccumulator, summarizeFictionCivilizationSeed } =
  require("../app/lib/fiction/sim/fictionCivilizationEnsemble.ts") as typeof import("../app/lib/fiction/sim/fictionCivilizationEnsemble");
const { hanhaiCivilizationRunOptions, runFictionCivilizationReplay } =
  require("../app/lib/fiction/sim/fictionCivilizationReplay.ts") as typeof import("../app/lib/fiction/sim/fictionCivilizationReplay");

const FIRST_SEED = 20261119;
const signalUrl = new URL("../app/lib/fiction/fixtures/fiction-signal-demo.json", import.meta.url);
const climateUrl = new URL("../app/lib/fiction/fixtures/hourglass-climate.json", import.meta.url);
const signalReplay = JSON.parse(readFileSync(signalUrl, "utf8")) as FictionSignalReplay;
const climateText = readFileSync(climateUrl, "utf8");
const climateSeries = JSON.parse(climateText) as HourglassClimateSeries;

function makeFrameDigest() {
  const hash = createHash("sha256");
  let frames = 0;
  return {
    add(frame: FictionCivilizationSnapshot) {
      hash.update(JSON.stringify(frame)).update("\n");
      frames += 1;
    },
    finish() { return { frames, sha256: hash.digest("hex") }; },
  };
}

interface WorkerReply {
  readonly seed: number;
  readonly summary: FictionCivilizationSeedSummary;
  readonly verification?: ReturnType<ReturnType<typeof makeFrameDigest>["finish"]>;
}

if (isMainThread) {
  await main();
} else {
  const port = parentPort!;
  const options = hanhaiCivilizationRunOptions(signalReplay, climateSeries, FIRST_SEED);
  const grid = fictionCivilizationEnsembleGrid({ ...options, endJulianYears: workerData.endJulianYears });
  port.on("message", ({ seed, verify }: { seed: number; verify: boolean }) => {
    const digest = verify ? makeFrameDigest() : undefined;
    const summary = summarizeFictionCivilizationSeed({ ...options, seed }, grid, digest?.add);
    const reply: WorkerReply = { seed, summary, ...(digest ? { verification: digest.finish() } : {}) };
    port.postMessage(reply, [summary.checkpoints.buffer as ArrayBuffer, summary.firstContact.buffer as ArrayBuffer]);
  });
}

async function main() {
  const { values } = parseArgs({ options: {
    workers: { type: "string", default: "2" },
    seeds: { type: "string", default: "1000" },
    "end-years": { type: "string" },
    "output-dir": { type: "string" },
  } });
  const seedCount = Number(values.seeds);
  const workerCount = Number(values.workers);
  const official = seedCount === 1000 && values["end-years"] === undefined;
  if (!Number.isSafeInteger(seedCount) || seedCount < 1 || (workerCount !== 1 && workerCount !== 2) ||
      (!official && !values["output-dir"])) {
    throw new RangeError("Use one or two workers and supply an output directory for a shortened run");
  }
  const options = hanhaiCivilizationRunOptions(signalReplay, climateSeries, FIRST_SEED);
  const endJulianYears = values["end-years"] === undefined ? options.endJulianYears! : Number(values["end-years"]);
  const grid = fictionCivilizationEnsembleGrid({ ...options, endJulianYears });
  const accumulator = new FictionCivilizationEnsembleAccumulator(grid, FIRST_SEED, seedCount);
  const verificationSeeds = new Set([FIRST_SEED, FIRST_SEED + Math.floor((seedCount - 1) / 2), FIRST_SEED + seedCount - 1]);
  const digests = new Map<number, NonNullable<WorkerReply["verification"]>>();
  let next = 0;
  let completed = 0;
  const memoryAvailableAtStart = freemem();
  const started = performance.now();
  const startCpu = process.cpuUsage();
  const workers = Array.from({ length: Math.min(workerCount, seedCount) }, () =>
    new Worker(new URL(import.meta.url), { workerData: { endJulianYears } }));

  function collect(worker: Worker): Promise<void> {
    return new Promise((resolveWork, reject) => {
      let pending: number | undefined;
      const dispatch = () => {
        if (next === seedCount) {
          pending = undefined;
          resolveWork();
          return;
        }
        pending = FIRST_SEED + next++;
        worker.postMessage({ seed: pending, verify: verificationSeeds.has(pending) });
      };
      worker.on("error", reject);
      worker.on("exit", code => {
        if (pending !== undefined) reject(new Error(`Worker exited (${code}) while running seed ${pending}`));
      });
      worker.on("message", (result: WorkerReply) => {
        try {
          if (result.seed !== pending) throw new Error(`Worker sent an unexpected seed ${result.seed}`);
          accumulator.add(result.seed, result.summary);
          if (result.verification) digests.set(result.seed, result.verification);
          completed += 1;
          if (completed % 100 === 0 || completed === seedCount) console.log(`${completed}/${seedCount} seeds`);
          dispatch();
        } catch (error) {
          reject(error);
        }
      });
      dispatch();
    });
  }

  try {
    await Promise.all(workers.map(collect));
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
  }
  const result = accumulator.finish();
  const convergence = seedCount > 500 ? compareFictionCivilizationEnsembles(accumulator.finish(500), result) : null;
  const verification = [...verificationSeeds].map(seed => {
    const digest = makeFrameDigest();
    const standalone = runFictionCivilizationReplay({ ...options, endJulianYears, seed });
    for (const frame of standalone.snapshots) digest.add(frame);
    const expected = digest.finish();
    const actual = digests.get(seed);
    if (!actual || expected.frames !== actual.frames || expected.sha256 !== actual.sha256) {
      throw new Error(`Standalone and ensemble replay frames differ for seed ${seed}`);
    }
    return { seed, ...actual };
  });
  // All worker threads share one process. Use its high-water mark and count CPU once.
  const cpu = process.cpuUsage(startCpu);
  const metrics = {
    workers: workers.length,
    wallSeconds: (performance.now() - started) / 1000,
    cpuUserSeconds: cpu.user / 1e6,
    cpuSystemSeconds: cpu.system / 1e6,
    peakProcessRssMiB: process.resourceUsage().maxRSS / 1024,
    memoryAvailableAtStartMiB: memoryAvailableAtStart / (1024 * 1024),
  };
  const alternateOutput = values["output-dir"];
  const pathFor = (name: string, repoPath: string) => alternateOutput ? resolve(alternateOutput, name) :
    fileURLToPath(new URL(repoPath, import.meta.url));
  const fixturePath = pathFor("fiction-civilization-ensemble.json", "../app/lib/fiction/fixtures/fiction-civilization-ensemble.json");
  const reportPath = pathFor("x4-civilization-ensemble-report.json", "../output/x4-civilization-ensemble/x4-civilization-ensemble-report.json");
  const fixture = JSON.stringify(result) + "\n";
  const report = { seedRange: result.seedRange, window: result.window, checkpointCount: result.checkpoints.length,
    climateSha256: createHash("sha256").update(climateText).digest("hex"),
    fixtureSha256: createHash("sha256").update(fixture).digest("hex"), convergence, verification, metrics };
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(fixturePath, fixture);
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
  console.log({ metrics, convergence: convergence ? { continuousPassed: convergence.continuousPassed, countPassed: convergence.countPassed } : undefined, continuousBreaches: convergence?.continuousBreaches.length, countBreaches: convergence?.countBreaches.length, verification });
  if (convergence && (!convergence.continuousPassed || !convergence.countPassed)) process.exitCode = 1;
}
