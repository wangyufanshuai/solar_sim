// F10-v3: reference digests and comparisons for the /flight/mission workbench.
// For each of Codex's four presets this runs the F10-a runtime in Node with DE440s and writes
//   - the SHA-256 of the 15-value sample rows (the Worker's chunk layout), so the page can show that
//     its own Worker result is bit-identical to the Node run;
//   - the Node run's propellant, Δv and event count;
//   - the comparison of that run with the preset's own reference (F7 / F8 fixtures and reports).
// Usage: npx tsx scripts/flight/f10-mission-assets.mts            (writes the JSON)
//        npx tsx scripts/flight/f10-mission-assets.mts --check    (fails if the JSON would change)
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Vec3 } from "../../app/lib/astro/contract";
import type { ApolloFreeReturnFixture } from "../../app/lib/flight/apolloFreeReturn";
import type { ArtemisReplay } from "../../app/lib/flight/artemisReplay";
import type { MissionRun } from "../../app/lib/flight/missionRuntime";
import type { MissionScript } from "../../app/lib/flight/missionScript";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../../app/lib/astro/de440Asset.ts") as typeof import("../../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../../app/lib/astro/de440Ephemeris.ts") as typeof import("../../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../../app/lib/astro/de440Spk.ts") as typeof import("../../app/lib/astro/de440Spk");
const { DE440_GM } = require("../../app/lib/astro/de440Constants.ts") as typeof import("../../app/lib/astro/de440Constants");
const { naifIdForBody } = require("../../app/lib/astro/bodyCatalog.ts") as typeof import("../../app/lib/astro/bodyCatalog");
const { transformInertialVector } = require("../../app/lib/astro/frames.ts") as typeof import("../../app/lib/astro/frames");
const { sha256Hex } = require("../../app/lib/astro/sha256.ts") as typeof import("../../app/lib/astro/sha256");
const { runMissionScript } = require("../../app/lib/flight/missionRuntime.ts") as typeof import("../../app/lib/flight/missionRuntime");
const { missionEphemerisBodyIds } = require("../../app/lib/flight/missionScript.ts") as typeof import("../../app/lib/flight/missionScript");
const { loadMissionPreset, missionPresetIds } = require("../../app/lib/flight/missionPresets.ts") as typeof import("../../app/lib/flight/missionPresets");
const { incomingBPlane } = require("../../app/lib/flight/planetaryConics.ts") as typeof import("../../app/lib/flight/planetaryConics");
const { buildArtemisEngineeringBenchmark } =
  require("../../app/lib/flight/artemisEngineering.ts") as typeof import("../../app/lib/flight/artemisEngineering");
const { packMissionRun } = require("../../app/components/flight/missionWorkbench.ts") as typeof import("../../app/components/flight/missionWorkbench");

const check = process.argv.includes("--check");
const out = "app/components/flight/data/f10-mission-reference.json";
const kernelPath = process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const artemisPath = join(process.env.SOLAR_SIM_ARTEMIS_DIR ?? "D:/SolarSimData/missions/artemis-i", "artemis-i-replay.json");
const kernelBytes = readFileSync(kernelPath);
assert.equal(await sha256Hex(Uint8Array.from(kernelBytes).buffer), DE440S_METADATA.sha256, "DE440s SHA-256");
const kernel = parseDe440Kernel(kernelBytes);
const json = <T,>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const dist = (a: Vec3 | readonly number[], b: Vec3 | readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

function evaluatorFor(script: MissionScript) {
  const bodyIds = missionEphemerisBodyIds(script);
  return bodyIds.length ? new De440Evaluator(kernel, {
    start: { scale: "TDB", secondsSinceJ2000: script.epochTdbS },
    end: { scale: "TDB", secondsSinceJ2000: script.epochTdbS + script.segments.at(-1)!.endS },
    frame: script.frame, center: "SSB", bodyIds,
  }, DE440S_METADATA.revision) : undefined;
}

type Comparison = { label: string; value: number; unit: string; reference: string };

function apolloComparisons(run: MissionRun): Comparison[] {
  // the F7 archive: frozen circular CR3BP integrated in the rotating frame, stored as ICRF about the barycentre
  const apollo = json<ApolloFreeReturnFixture>("app/lib/flight/fixtures/apollo-free-return.json");
  const p = apollo.parameters, [x, y] = apollo.frame.axesAtOrientationEpoch;
  const earthDistance = p.distanceKm * apollo.primaries.earth[0];
  const earthAt = (angle: number): Vec3 => {
    const c = Math.cos(angle), s = Math.sin(angle);
    return [0, 1, 2].map((i) => earthDistance * (c * x[i]! + s * y[i]!)) as unknown as Vec3;
  };
  const samples = run.segments.find((leg) => leg.id === "free-return")!.trajectory.samples;
  assert.equal(samples.length, apollo.samples.length);
  let worst = 0;
  samples.forEach((sample, k) => {
    const ref = apollo.samples[k]!, earth = earthAt(ref.timeNormalized);
    worst = Math.max(worst, dist(sample.pos.map((v, i) => v + earth[i]!), ref.positionIcrfKm));
  });
  return [{ label: "对 F7 冻结圆型三体共转积分，1,603 个节点最大位置差", value: worst * 1000, unit: "m",
    reference: "app/lib/flight/fixtures/apollo-free-return.json" }];
}

function artemisComparisons(run: MissionRun): Comparison[] {
  if (!existsSync(artemisPath)) throw new Error("Artemis I replay not found: " + artemisPath);
  const replay = json<ArtemisReplay>(artemisPath);
  const evaluator = new De440Evaluator(kernel, {
    bodyIds: ["earth", "moon", "sun"], frame: "ICRF", center: { bodyId: "earth" },
    start: replay.trajectory.samples[0]!.tdb, end: replay.trajectory.samples.at(-1)!.tdb,
  }, DE440S_METADATA.revision);
  const { flyby } = buildArtemisEngineeringBenchmark(replay, evaluator);
  const byEpoch = new Map(run.segments.flatMap((leg) => leg.trajectory.samples.map((s) => [s.tdb.secondsSinceJ2000, s] as const)));
  let pos = 0, vel = 0, mass = 0;
  for (const old of flyby.trajectory.samples) {
    const s = byEpoch.get(old.tdb.secondsSinceJ2000)!;
    pos = Math.max(pos, dist(s.pos, old.pos)); vel = Math.max(vel, dist(s.vel, old.vel));
    mass = Math.max(mass, Math.abs(s.massKg - old.massKg));
  }
  const src = "F7 Artemis I 工程算例（buildArtemisEngineeringBenchmark，档案在仓库外）";
  return [
    { label: `对 F7 工程算例，${flyby.trajectory.samples.length} 个同历元状态最大位置差`, value: pos * 1000, unit: "m", reference: src },
    { label: "最大速度差", value: vel * 1000, unit: "m/s", reference: src },
    { label: "最大质量差", value: mass, unit: "kg", reference: src },
    { label: "推进剂用量差", value: Math.abs(run.propellant.usedKg - flyby.burn.propellantKg), unit: "kg", reference: src },
  ];
}

function earthMarsComparisons(run: MissionRun): Comparison[] {
  const fixture = json<{ legs: { id: string; trajectory: { samples: { pos: Vec3; vel: Vec3; massKg: number }[] } }[] }>(
    "app/lib/flight/fixtures/earth-mars-2028.json");
  const report = json<{ massAfterCaptureKg: number }>("docs/handoff/f8-earth-mars-2028-report.json");
  let pos = 0, vel = 0, mass = 0, n = 0;
  run.segments.forEach((leg, k) => {
    const ref = fixture.legs[k]!;
    assert.equal(leg.id, ref.id);
    leg.trajectory.samples.forEach((s, i) => {
      const r = ref.trajectory.samples[i]!;
      pos = Math.max(pos, dist(s.pos, r.pos)); vel = Math.max(vel, dist(s.vel, r.vel));
      mass = Math.max(mass, Math.abs(s.massKg - r.massKg)); n++;
    });
  });
  const capture = run.segments.find((leg) => leg.id === "mars-capture")!.trajectory.samples.at(-1)!;
  const src = "app/lib/flight/fixtures/earth-mars-2028.json（F8 五段积分）";
  return [
    { label: `对 F8 五段积分，${n} 个样本最大位置差`, value: pos * 1000, unit: "m", reference: src },
    { label: "最大速度差", value: vel * 1000, unit: "m/s", reference: src },
    { label: "最大质量差", value: mass, unit: "kg", reference: src },
    { label: "捕获关机质量与 F8 报告 massAfterCaptureKg 之差", value: Math.abs(capture.massKg - report.massAfterCaptureKg), unit: "kg",
      reference: "docs/handoff/f8-earth-mars-2028-report.json" },
  ];
}

function tcmComparisons(run: MissionRun): Comparison[] {
  type Report = { benchmark: { maneuvers: { id: string; reconstructedImpulse: {
    post: { posKm: Vec3; velKmPerSec: Vec3 };
    forecast: { bPlane: { bDotTKm: number; bDotRKm: number }; entry: { tdb: { secondsSinceJ2000: number } } } } }[] } };
  const { reconstructedImpulse } = json<Report>("docs/handoff/mars2020-navigation-report.json").benchmark.maneuvers
    .find((m) => m.id === "TCM-3")!;
  const post = run.segments.find((leg) => leg.id === "post-tcm3")!.trajectory.samples.at(-1)!;
  const approach = run.segments.at(-1)!.trajectory;
  const b = incomingBPlane(approach.samples[0]!.pos, approach.samples[0]!.vel, DE440_GM[naifIdForBody("mars-barycenter")]! / 1e9,
    transformInertialVector([0, 0, 1], "ECLIPJ2000", "ICRF"));
  const f = reconstructedImpulse.forecast;
  const entry = approach.events.find((e) => e.kind === "soi")!;
  const src = "docs/handoff/mars2020-navigation-report.json（TCM-3 重建脉冲与预报）";
  return [
    { label: "脉冲后状态位置差", value: dist(post.pos, reconstructedImpulse.post.posKm) * 1000, unit: "m", reference: src },
    { label: "脉冲后状态速度差", value: dist(post.vel, reconstructedImpulse.post.velKmPerSec) * 1000, unit: "m/s", reference: src },
    { label: "B 平面 (B·T, B·R) 差", value: Math.hypot(b.bDotTKm - f.bPlane.bDotTKm, b.bDotRKm - f.bPlane.bDotRKm) * 1000, unit: "m", reference: src },
    { label: "入口时刻差", value: Math.abs(entry.tdb.secondsSinceJ2000 - f.entry.tdb.secondsSinceJ2000), unit: "s", reference: src },
  ];
}

const comparisonsFor: Record<string, (run: MissionRun) => Comparison[]> = {
  "apollo-free-return": apolloComparisons, "artemis-opf": artemisComparisons,
  "earth-mars-2028": earthMarsComparisons, "mars2020-tcm3": tcmComparisons,
};

const presets: Record<string, unknown> = {};
for (const id of missionPresetIds) {
  const script = await loadMissionPreset(id);
  const run = await runMissionScript(script, { ephemeris: evaluatorFor(script) });
  const values = packMissionRun(run);
  presets[id] = {
    revision: script.revision,
    scriptSha256: run.scriptSha256,
    valuesSha256: await sha256Hex(values.buffer as ArrayBuffer),
    samples: values.length / 15,
    events: run.events.length,
    ephemerisRevision: run.ephemerisRevision,
    deltaVMPerSec: run.deltaVMPerSec,
    propellant: run.propellant,
    comparisons: comparisonsFor[id]!(run),
  };
  console.log(id, (values.length / 15) + " samples", JSON.stringify(presets[id], null, 0).slice(0, 240));
}

const text = JSON.stringify({
  generatedBy: "scripts/flight/f10-mission-assets.mts",
  note: "Node F10-a runtime with DE440s; valuesSha256 is over little-endian Float64 rows [TDB s, pos km×3, vel km/s×3, mass kg, thrust N×3, attitude xyzw].",
  ephemeris: { revision: DE440S_METADATA.revision, sha256: DE440S_METADATA.sha256 },
  presets,
}, null, 2) + "\n";
if (check) {
  assert.equal(readFileSync(out, "utf8").replaceAll("\r\n", "\n"), text, out + " is stale");
  console.log("check ok");
} else {
  writeFileSync(out, text);
  console.log("wrote", out, text.length, "bytes");
}
