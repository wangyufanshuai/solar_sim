import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { FictionTimeline } from "../app/lib/fiction/sim/fictionTimeline";

const require = createRequire(import.meta.url);
const { createFictionTimeline, loadFictionTimeline, loadFictionTimelineOrbit } =
  require("../app/lib/fiction/sim/fictionTimeline.ts") as typeof import("../app/lib/fiction/sim/fictionTimeline");
const { runFictionAgentGateway } =
  require("../app/lib/fiction/sim/fictionAgentGateway.ts") as typeof import("../app/lib/fiction/sim/fictionAgentGateway");
const { loadFictionNarrativeScenario } =
  require("../app/lib/fiction/sim/fictionNarrativeAgents.ts") as typeof import("../app/lib/fiction/sim/fictionNarrativeAgents");

const seekCount = 4_096;
const mib = 1024 ** 2;
const modes = ["eager", "cursor"] as const;
type Mode = typeof modes[number];

async function eagerTimeline(): Promise<FictionTimeline> {
  const [orbit, { options, spacecraft }] = await Promise.all([loadFictionTimelineOrbit(), loadFictionNarrativeScenario()]);
  const run = runFictionAgentGateway(options, spacecraft);
  return createFictionTimeline(orbit, run.replay, run.log);
}

async function measure(mode: Mode) {
  assert.ok(globalThis.gc, "Use --expose-gc in the measurement process");
  globalThis.gc();
  const before = process.memoryUsage().heapUsed;
  const start = performance.now();
  const timeline = await (mode === "eager" ? eagerTimeline() : loadFictionTimeline());
  const loadMs = performance.now() - start;
  globalThis.gc();
  const retainedHeapMiB = (process.memoryUsage().heapUsed - before) / mib;
  timeline.frameAt(0);
  const seekStart = performance.now();
  let checksum = 0;
  for (let index = 0; index < seekCount; index++) {
    const time = ((index * 1543) % seekCount) * 32.0 / seekCount + 1 / 8192;
    checksum += timeline.frameAt(time).orbit.states[0]!.posAu[0];
  }
  return { loadMs, retainedHeapMiB, seekMs: performance.now() - seekStart, checksum };
}

const mode = process.argv[2];
if (mode === "eager" || mode === "cursor") {
  console.log(JSON.stringify(await measure(mode)));
} else {
  assert.equal(mode, undefined, "Invalid measurement mode");
  const trials = 5;
  const runs = { eager: [], cursor: [] } as Record<Mode, Awaited<ReturnType<typeof measure>>[]>;
  for (let i = 0; i < trials; i++) {
    const order = i % 2 === 0 ? modes : [...modes].reverse();
    for (const test of order) {
      runs[test].push(JSON.parse(execFileSync(process.execPath, [
        "--expose-gc", "--import", "tsx", fileURLToPath(import.meta.url), test,
      ], { encoding: "utf8", windowsHide: true })));
    }
  }
  assert.ok(Object.values(runs).flat().every(run => run.checksum === runs.eager[0]!.checksum));
  const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
  const summary = ([test, rows]: [string, Awaited<ReturnType<typeof measure>>[]]) => [test, {
    loadMs: median(rows.map(run => run.loadMs)),
    retainedHeapMiB: median(rows.map(run => run.retainedHeapMiB)),
    seekMs: median(rows.map(run => run.seekMs)),
  }];
  console.log(JSON.stringify({
    node: process.version, platform: process.platform, trials, seekCount,
    median: Object.fromEntries(Object.entries(runs).map(summary)), runs,
  }, null, 2));
}
