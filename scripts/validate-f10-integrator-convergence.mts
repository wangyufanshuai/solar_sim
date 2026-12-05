import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { MissionRun } from "../app/lib/flight/missionRuntime";
import type { MissionScript, MissionSegment } from "../app/lib/flight/missionScript";
import type { Dop853Options } from "../app/lib/flight/spacecraftDynamics";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { missionEphemerisBodyIds } = require("../app/lib/flight/missionScript.ts") as typeof import("../app/lib/flight/missionScript");
const { runMissionScript } = require("../app/lib/flight/missionRuntime.ts") as typeof import("../app/lib/flight/missionRuntime");
const { loadMissionPreset, missionPresetIds } = require("../app/lib/flight/missionPresets.ts") as typeof import("../app/lib/flight/missionPresets");
const { compareMissionRuns } = require("../app/lib/flight/missionConvergence.ts") as typeof import("../app/lib/flight/missionConvergence");

const output = "docs/handoff/f10-integrator-convergence-report.json";
const kernelPath = process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const kernel = parseDe440Kernel(readFileSync(kernelPath));
const toleranceLevels = [1e-9, 1e-11, 3e-13, 3e-14] as const;
const referenceTolerance = toleranceLevels.at(-1)!;

function evaluatorFor(script: MissionScript) {
  const bodyIds = missionEphemerisBodyIds(script);
  return bodyIds.length ? new De440Evaluator(kernel, {
    start: { scale: "TDB", secondsSinceJ2000: script.epochTdbS },
    end: { scale: "TDB", secondsSinceJ2000: script.epochTdbS + script.segments.at(-1)!.endS },
    frame: script.frame, center: "SSB", bodyIds,
  }, DE440S_METADATA.revision) : undefined;
}

function withTolerance(script: MissionScript, relativeTolerance: number): MissionScript {
  const retolerate = (options: Dop853Options | undefined): Dop853Options => ({ ...(options ?? {}), relativeTolerance });
  const segments = script.segments.map((segment): MissionSegment => {
    if (segment.kind === "impulsive-burn") return segment;
    return { ...segment, integrator: retolerate(segment.integrator) };
  });
  return { ...script, integrator: retolerate(script.integrator), segments };
}

function diagnostics(run: MissionRun) {
  return run.segments.map((segment) => ({
    id: segment.id,
    kind: segment.kind,
    samples: segment.trajectory.samples.length,
    events: segment.trajectory.events.length,
    integration: segment.diagnostics,
  }));
}

const checks = process.argv.includes("--check");
const selected = process.argv.filter((arg) => arg.startsWith("--preset=")).map((arg) => arg.slice("--preset=".length));
const presets = (selected.length ? selected : [...missionPresetIds]) as MissionScript["id"][];
for (const id of presets) assert((missionPresetIds as readonly string[]).includes(id), `Unknown mission preset ${id}`);

const report: {
  schema: string;
  generatedBy: string;
  kernel: { revision: string; sha256: string; path: string };
  toleranceLevels: readonly number[];
  referenceTolerance: number;
  modelNotes: readonly string[];
  presets: Record<string, unknown>;
} = {
  schema: "f10-integrator-convergence-v1",
  generatedBy: "scripts/validate-f10-integrator-convergence.mts",
  kernel: { revision: DE440S_METADATA.revision, sha256: DE440S_METADATA.sha256, path: kernelPath },
  toleranceLevels,
  referenceTolerance,
  modelNotes: [
    "Only relativeTolerance is changed. Force models, absolute tolerances, sample schedules, event definitions and DE440 revision are retained.",
    "Reference rows use the tightest listed tolerance and are a numerical convergence reference, not an independent physical truth source.",
    "Differences against archived mission data remain model/reference differences and are not relabeled as integration error.",
  ],
  presets: {},
};

for (const id of presets) {
  const source = await loadMissionPreset(id as (typeof missionPresetIds)[number]);
  const evaluator = evaluatorFor(source);
  const sourceRun = await runMissionScript(source, { ephemeris: evaluator });
  const runs = new Map<number, MissionRun>();
  for (const tolerance of toleranceLevels) {
    const script = withTolerance(source, tolerance);
    const run = await runMissionScript(script, { ephemeris: evaluator });
    runs.set(tolerance, run);
  }
  const reference = runs.get(referenceTolerance)!;
  const rows = toleranceLevels.map((tolerance) => ({
    relativeTolerance: tolerance,
    isReference: tolerance === referenceTolerance,
    diagnostics: diagnostics(runs.get(tolerance)!),
    comparisonToReference: tolerance === referenceTolerance ? null : compareMissionRuns(reference, runs.get(tolerance)!),
  }));
  report.presets[id] = {
    sourceScriptSha256: sourceRun.scriptSha256,
    sourceIntegrator: source.integrator ?? null,
    samples: reference.segments.reduce((sum, segment) => sum + segment.trajectory.samples.length, 0),
    events: reference.events.length,
    sourceToReference: compareMissionRuns(reference, sourceRun),
    rows,
  };
  console.log(id, rows.map((row) => `${row.relativeTolerance}:${row.comparisonToReference?.maxSamplePositionDifferenceKm ?? 0} km`).join(" "));
}

const text = JSON.stringify(report, null, 2) + "\n";
if (checks) {
  assert(existsSync(output), `${output} is missing`);
  assert.equal(readFileSync(output, "utf8").replaceAll("\r\n", "\n"), text, `${output} is stale`);
  console.log("check ok");
} else {
  writeFileSync(output, text);
  console.log("wrote", output);
}
