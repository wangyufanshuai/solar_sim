import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { TrajectoryOrigin } from "../app/lib/astro/contract";

const require = createRequire(import.meta.url);
const { naifIdForBody } = require("../app/lib/astro/bodyCatalog.ts") as typeof import("../app/lib/astro/bodyCatalog");
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { loadMissionPreset } = require("../app/lib/flight/missionPresets.ts") as typeof import("../app/lib/flight/missionPresets");
const { runMissionScript } = require("../app/lib/flight/missionRuntime.ts") as typeof import("../app/lib/flight/missionRuntime");
const { missionEphemerisBodyIds } = require("../app/lib/flight/missionScript.ts") as typeof import("../app/lib/flight/missionScript");

const mode = process.argv[2] ?? "--check";
assert.ok(mode === "--write" || mode === "--check", "Use --check or --write");
const root = resolve(import.meta.dirname, "..");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const tdb = (secondsSinceJ2000: number) => ({ scale: "TDB" as const, secondsSinceJ2000 });
const naif = (origin: TrajectoryOrigin) => origin === "SSB" ? 0 : naifIdForBody(origin.bodyId);
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const kernel = readFileSync(kernelPath);
const de440Sha256 = sha(kernel);
assert.equal(de440Sha256, DE440S_METADATA.sha256);
const parsedKernel = parseDe440Kernel(kernel);
const pdsReport = JSON.parse(readFileSync(join(root, "docs/handoff/mars2020-pds-comparison.json"), "utf8")) as {
  reference: {
    source: { cruise: { name: string; bytes: number; sha256: string } };
    cruise: { targetNaifId: number; coverageTdbSeconds: readonly [number, number][] };
  };
};
const archive = pdsReport.reference.cruise;
assert.equal(archive.targetNaifId, -168);
const sourceArchive = pdsReport.reference.source.cruise;
const archivePath = resolve(process.env.SOLAR_SIM_MARS2020_DIR ?? "D:/SolarSimData/missions/mars2020", sourceArchive.name);
const archiveBytes = readFileSync(archivePath);
assert.equal(archiveBytes.byteLength, sourceArchive.bytes);
assert.equal(sha(archiveBytes), sourceArchive.sha256);

async function referenceInput(id: "apollo-free-return" | "mars2020-tcm3") {
  const script = await loadMissionPreset(id);
  assert.equal(script.frame, "ICRF");
  const bodies = missionEphemerisBodyIds(script);
  const ephemeris = bodies.length ? new De440Evaluator(parsedKernel, {
    frame: "ICRF", center: "SSB", bodyIds: bodies, start: tdb(script.epochTdbS),
    end: tdb(script.epochTdbS + script.segments.at(-1)!.endS),
  }, DE440S_METADATA.revision) : undefined;
  const run = await runMissionScript(script, { ephemeris });
  const { positionM, velocityMPerSec, massKg } = script.initialState;
  const legs = run.segments.map(({ id: legId, trajectory }, i) => {
    const segment = script.segments[i]!;
    assert.notEqual(segment.kind, "finite-burn", "This reference adapter accepts coasts and instantaneous impulses");
    if (segment.kind === "finite-burn") throw new RangeError(legId);
    const config = segment.kind === "propagate" ? segment.forceModel ?? script.forceModel : script.forceModel;
    const { central, thirdBodies, circularThirdBody, radiationPressure } = config;
    assert.ok(!config.gravityField && !config.atmosphere && !central.j2 && !central.zonalCoefficients?.length &&
      !central.includeSchwarzschild1PN && radiationPressure?.shadow !== "finite-disc");
    assert.ok(thirdBodies?.every(body => !body.distanceExclusionRadiusM && !body.distanceSofteningM));
    return {
      id: legId, origin: naif(trajectory.origin), muKm3PerSec2: central.muM3PerSec2 / 1e9, radiusKm: central.radiusM / 1000,
      thirdBodies: (thirdBodies ?? []).map(body => ({ id: naifIdForBody(body.id), muKm3PerSec2: body.muM3PerSec2 / 1e9 })),
      circular: circularThirdBody && { id: naifIdForBody(circularThirdBody.id), axes: circularThirdBody.axes,
        distanceKm: circularThirdBody.distanceM / 1000, timeUnitS: circularThirdBody.timeUnitS },
      radiation: radiationPressure ? radiationPressure.areaM2 * (radiationPressure.coefficientOfReflectivity ?? 1) : 0,
      impulse: segment.kind === "impulsive-burn" ? { deltaVKmPerSec: segment.deltaVMPerSec.map(value => value / 1000), ispS: segment.ispS } : null,
      referenceMaxStepS: Math.min(7_200, ((segment.kind === "propagate" && segment.integrator?.maxStepS) || script.integrator?.maxStepS || 60) / 2),
      states: trajectory.samples.map(({ tdb, pos, vel, massKg }) => [tdb.secondsSinceJ2000, ...pos, ...vel, massKg]),
    };
  });
  return { id, scriptSha256: run.scriptSha256, initialOrigin: naif(script.origin), epochTdbS: script.epochTdbS,
    initial: [...positionM.map(value => value / 1000), ...velocityMPerSec.map(value => value / 1000), massKg], legs };
}
const cases = await Promise.all([referenceInput("apollo-free-return"), referenceInput("mars2020-tcm3")]);

const result = spawnSync(process.env.SOLAR_SIM_PYTHON ?? "python", [
  "-B", join(root, "scripts/validate-f10-reference-curves.py"), "--kernel", kernelPath, "--cruise-spk", archivePath,
], { input: JSON.stringify({ cases, archive }), encoding: "utf8", timeout: 120_000, maxBuffer: 4 * 1024 ** 2,
  env: { ...process.env, OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "1" }, windowsHide: true });
assert.ifError(result.error);
assert.equal(result.status, 0, result.stderr);
type Row = [number, number, number, number, number | null, number | null];
const comparisons = JSON.parse(result.stdout) as {
  scipyVersion: string; spiceVersion: string;
  comparisons: { id: string; scriptSha256: string; series: { segmentId: string; originNaifId: number; rows: Row[] }[] }[];
};
assert.equal(comparisons.comparisons.length, cases.length);
const summary = comparisons.comparisons.map((entry, i) => {
  const source = cases[i]!;
  assert.equal(entry.id, source.id);
  assert.equal(entry.scriptSha256, source.scriptSha256);
  assert.equal(entry.series.length, source.legs.length);
  const rows = entry.series.flatMap((series, j) => {
    const leg = source.legs[j]!;
    assert.equal(series.segmentId, leg.id);
    assert.equal(series.originNaifId, leg.origin);
    assert.deepEqual(series.rows.map(row => row[0]), leg.states.map(row => row[0]));
    return series.rows;
  });
  const maxPositionM = Math.max(...rows.map(row => row[1]));
  const maxVelocityMPerSec = Math.max(...rows.map(row => row[2]));
  const maxMassKg = Math.max(...rows.map(row => row[3]));
  const archived = rows.filter(row => row[4] !== null);
  assert.ok(maxPositionM < 2 && maxVelocityMPerSec < 0.001 && maxMassKg < 1e-8, `Reference error for ${entry.id}: ${maxPositionM} m`);
  assert.equal(archived.length > 0, entry.id === "mars2020-tcm3");
  assert.equal(rows.every(r => (r[4] === null) === (r[5] === null)), true);
  return { id: entry.id, samples: rows.length, maxPositionM, maxVelocityMPerSec, maxMassKg, archiveSamples: archived.length,
    maxArchivePositionM: archived.length ? Math.max(...archived.map(row => row[4]!)) : null };
});
const fixture = {
  frame: "ICRF", timeScale: "TDB", de440Sha256, archive: { ...sourceArchive, ...archive }, summary,
  columns: ["tdbSeconds", "positionVsIndependentM", "velocityVsIndependentMPerSec", "massVsIndependentKg",
    "positionVsArchiveM", "velocityVsArchiveMPerSec"],
  ...comparisons,
};
const contents = JSON.stringify(fixture).replaceAll(',"rows":[', ',\n"rows":[\n').replaceAll("],[", "],\n[") + "\n";
const output = join(root, "app/lib/flight/fixtures/mission-reference-curves.json");
if (mode === "--write") writeFileSync(output, contents);
else assert.equal(readFileSync(output, "utf8").replaceAll("\r\n", "\n"), contents);
console.log(JSON.stringify(summary, null, 2));
