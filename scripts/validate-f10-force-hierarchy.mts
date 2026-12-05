import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { MissionScript } from "../app/lib/flight/missionScript";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { missionEphemerisBodyIds, loadMissionPreset, missionPresetIds } = {
  ...require("../app/lib/flight/missionScript.ts") as typeof import("../app/lib/flight/missionScript"),
  ...require("../app/lib/flight/missionPresets.ts") as typeof import("../app/lib/flight/missionPresets"),
};
const { runMissionScript } = require("../app/lib/flight/missionRuntime.ts") as typeof import("../app/lib/flight/missionRuntime");
const { filterMissionThirdBodies } = require("../app/lib/flight/missionForceHierarchy.ts") as typeof import("../app/lib/flight/missionForceHierarchy");
const { compareMissionRunsIgnoringEvents } = require("../app/lib/flight/missionConvergence.ts") as typeof import("../app/lib/flight/missionConvergence");

const output = "docs/handoff/f10-force-hierarchy-report.json";
const kernelPath = process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const kernel = parseDe440Kernel(readFileSync(kernelPath));

function evaluatorFor(script: MissionScript) {
  const bodyIds = missionEphemerisBodyIds(script);
  return bodyIds.length ? new De440Evaluator(kernel, {
    start: { scale: "TDB", secondsSinceJ2000: script.epochTdbS },
    end: { scale: "TDB", secondsSinceJ2000: script.epochTdbS + script.segments.at(-1)!.endS },
    frame: script.frame, center: "SSB", bodyIds,
  }, DE440S_METADATA.revision) : undefined;
}

const variants = [
  { id: "full", allowedIds: null, description: "All third bodies declared by the preset" },
  { id: "dominant", allowedIds: ["sun", "earth", "moon", "mars-barycenter", "jupiter-barycenter"], description: "Sun, local Earth/Moon/Mars bodies and Jupiter barycenter" },
  { id: "sun-only", allowedIds: ["sun"], description: "Solar third-body force only" },
  { id: "central-only", allowedIds: [], description: "Central body force only" },
] as const;

const selected = process.argv.filter((arg) => arg.startsWith("--preset=")).map((arg) => arg.slice("--preset=".length));
const presetIds = (selected.length ? selected : ["earth-mars-2028"]) as string[];
for (const id of presetIds) assert((missionPresetIds as readonly string[]).includes(id), `Unknown mission preset ${id}`);

const report: {
  readonly schema: string;
  readonly generatedBy: string;
  readonly kernel: { readonly revision: string; readonly sha256: string; readonly path: string };
  readonly interpretation: readonly string[];
  readonly presets: Record<string, unknown>;
} = {
  schema: "f10-force-hierarchy-v1",
  generatedBy: "scripts/validate-f10-force-hierarchy.mts",
  kernel: { revision: DE440S_METADATA.revision, sha256: DE440S_METADATA.sha256, path: kernelPath },
  interpretation: [
    "The full preset is the comparison baseline. Each reduced variant changes only third-body forces and reuses the same initial state, force-centre transitions, thrust, sample schedule and integrator settings.",
    "Differences are force-model sensitivity within the Orbit Atlas model. They are not an external truth error and do not change the default preset.",
    "A changed event topology is reported as structural and is not reduced to a misleading state norm.",
  ],
  presets: {},
};

for (const id of presetIds) {
  const source = await loadMissionPreset(id as (typeof missionPresetIds)[number]);
  const baseline = await runMissionScript(source, { ephemeris: evaluatorFor(source) });
  const allBodies = [...new Set(source.segments.flatMap((segment) => segment.kind === "impulsive-burn" ? [] : (segment.forceModel ?? source.forceModel).thirdBodies?.map((body) => body.id) ?? []))];
  const rows = [];
  for (const variant of variants) {
    const script = variant.allowedIds === null ? source : filterMissionThirdBodies(source, variant.allowedIds);
    const run = await runMissionScript(script, { ephemeris: evaluatorFor(script) });
    let comparison: ReturnType<typeof compareMissionRunsIgnoringEvents> | null = null;
    let structuralDifference: string | null = null;
    const sameEventTopology = baseline.events.length === run.events.length && baseline.events.every((event, index) => {
      const other = run.events[index]!;
      return event.kind === other.kind && event.label === other.label;
    });
    if (variant.id !== "full") {
      try { comparison = compareMissionRunsIgnoringEvents(baseline, run); }
      catch (error) { structuralDifference = error instanceof Error ? error.message : String(error); }
    }
    const segmentComparisons = variant.id === "full" ? [] : baseline.segments.map((segment, index) => ({
      id: segment.id,
      comparison: compareMissionRunsIgnoringEvents(
        { ...baseline, segments: [segment], events: [] },
        { ...run, segments: [run.segments[index]!], events: [] },
      ),
    }));
    rows.push({
      id: variant.id,
      description: variant.description,
      allowedIds: variant.allowedIds ?? allBodies,
      scriptSha256: run.scriptSha256,
      totalSamples: run.segments.reduce((sum, segment) => sum + segment.trajectory.samples.length, 0),
      events: run.events.length,
      deltaVMPerSec: run.deltaVMPerSec,
      propellant: run.propellant,
      comparisonToFull: comparison,
      segmentComparisons,
      eventTopology: { same: sameEventTopology, baselineCount: baseline.events.length, variantCount: run.events.length },
      structuralDifference,
    });
    console.log(id, variant.id, comparison?.maxSamplePositionDifferenceKm ?? 0, structuralDifference ?? "");
  }
  report.presets[id] = { baselineScriptSha256: baseline.scriptSha256, fullThirdBodies: allBodies, variants: rows };
}

const text = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--check")) {
  assert(existsSync(output), `${output} is missing`);
  assert.equal(readFileSync(output, "utf8").replaceAll("\r\n", "\n"), text, `${output} is stale`);
  console.log("check ok");
} else {
  writeFileSync(output, text);
  console.log("wrote", output);
}
