import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { TrajectorySample, Vec3 } from "../app/lib/astro/contract";
import type { ArtemisReplay } from "../app/lib/flight/artemisReplay";
import type { MissionGravityBody } from "../app/lib/flight/missionEnvironment";
import type { MissionForceModel, MissionScript } from "../app/lib/flight/missionScript";

const require = createRequire(import.meta.url);
const { naifIdForBody } = require("../app/lib/astro/bodyCatalog.ts") as typeof import("../app/lib/astro/bodyCatalog");
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { decodeMissionOrientation, missionOrientationManifest } =
  require("../app/lib/astro/missionOrientation.ts") as typeof import("../app/lib/astro/missionOrientation");
const { buildArtemisEngineeringBenchmark } =
  require("../app/lib/flight/artemisEngineering.ts") as typeof import("../app/lib/flight/artemisEngineering");
const { runMissionScript } = require("../app/lib/flight/missionRuntime.ts") as typeof import("../app/lib/flight/missionRuntime");
const { loadMissionPreset } = require("../app/lib/flight/missionPresets.ts") as typeof import("../app/lib/flight/missionPresets");
const { add, scale, subtract, norm } = require("../app/lib/flight/planetaryConics.ts") as typeof import("../app/lib/flight/planetaryConics");
const { spacecraftDerivative, finiteSolarDiscShadow } =
  require("../app/lib/flight/spacecraftForces.ts") as typeof import("../app/lib/flight/spacecraftForces");
const { gravityForMission, atmosphereForMission } =
  require("../app/lib/flight/missionEnvironment.ts") as typeof import("../app/lib/flight/missionEnvironment");
const { thirdBodyForceFromEphemeris } =
  require("../app/lib/flight/ephemerisForces.ts") as typeof import("../app/lib/flight/ephemerisForces");
const { missionEphemerisBodyIds } = require("../app/lib/flight/missionScript.ts") as typeof import("../app/lib/flight/missionScript");

const mode = process.argv[2] ?? "--check";
assert.ok(mode === "--check" || mode === "--write", "Use --check or --write");
const root = resolve(import.meta.dirname, "..");
const dir = resolve(process.env.SOLAR_SIM_GRAVITY_DIR ?? "D:/SolarSimData/gravity/f10");
const spiceDir = resolve(process.env.SOLAR_SIM_CSPICE_DLL ?? "D:/SolarSimData/reference/cspice/cspice.dll");
const orientationDir = resolve(process.env.SOLAR_SIM_GMAT_ORIENTATION_DIR ??
  "D:/SolarSimData/reference/gmat/R2026a/data/planetary_coeff");
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const kernel = parseDe440Kernel(readFileSync(kernelPath));
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const orientationBytes = readFileSync(join(root, "public", missionOrientationManifest.url));
assert.equal(sha(orientationBytes), missionOrientationManifest.sha256);
const orientation = decodeMissionOrientation(orientationBytes);
const orientations = { axesAt: orientation.bodyFixedAxesAt, revision: missionOrientationManifest.sha256 };
const coeffs: Record<MissionGravityBody, {
  degree: number; order: number; muM3PerSec2: number; referenceRadiusM: number;
  Cnm: number[][]; Snm: number[][]; source: { sha256: string; sourceUrl: string; name: string };
}> = require("../app/lib/flight/fixtures/gravity-coefficients.json");
const prefixes = ["EGM2008.prefix.gfc", "jggrx_0660b_sha.prefix.tab", "jgmro_120d_sha.prefix.tab"] as const;
const fields = (["earth", "moon", "mars"] as const).map((body, index) => {
  const field = coeffs[body];
  const bytes = readFileSync(join(dir, prefixes[index]!));
  assert.equal(sha(bytes), field.source.sha256);
  const matched = new Set<string>();
  for (const line of bytes.toString("ascii").split(/\r?\n/)) {
    const match = body === "earth" ? line.match(/^gfc\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)/) :
      line.match(/^\s*(\d+),\s*(\d+),\s*([^,]+),\s*([^,]+)/);
    if (!match) continue;
    const n = Number(match[1]), m = Number(match[2]);
    if (n >= 2 && n <= 8 && m <= n) {
      assert.ok(!matched.has(n + "/" + m));
      matched.add(n + "/" + m);
      assert.equal(field.Cnm[n]![m], Number(match[3]!.replace(/[dD]/, "e")));
      assert.equal(field.Snm[n]![m], Number(match[4]!.replace(/[dD]/, "e")));
    }
  }
  assert.equal(matched.size, 42);
  return { body, name: field.source.name, gm: field.muM3PerSec2, radiusM: field.referenceRadiusM,
    coefficientSha256: field.source.sha256, source: field.source.sourceUrl };
});

const tdb = (secondsSinceJ2000: number) => ({ scale: "TDB" as const, secondsSinceJ2000 });
const moonAndSun = ["moon", "sun"].map(id => ({ id, muM3PerSec2: DE440_GM[naifIdForBody(id)]! }));
const earth = { bodyId: "earth" } as const;
const replay: ArtemisReplay = JSON.parse(readFileSync(join(process.env.SOLAR_SIM_ARTEMIS_DIR ??
  "D:/SolarSimData/missions/artemis-i", "artemis-i-replay.json"), "utf8"));
const artemisWindow = new De440Evaluator(kernel, { bodyIds: ["earth", "moon", "sun"], center: "SSB", frame: "ICRF",
  start: replay.trajectory.samples[0]!.tdb, end: replay.trajectory.samples.at(-1)!.tdb }, "DE440s");
const artemis = buildArtemisEngineeringBenchmark(replay, artemisWindow);
const initial = artemis.coast.initial;
const artemisForce = { central: { muM3PerSec2: DE440_GM[399]!, radiusM: 6_378_137 }, thirdBodies: moonAndSun };
const coast: MissionScript = {
  id: "artemis-coast", revision: 1, frame: "ICRF", epochTdbS: initial.tdb.secondsSinceJ2000, origin: earth,
  initialState: { positionM: scale(initial.posKm, 1000), velocityMPerSec: scale(initial.velKmPerSec, 1000), massKg: 1 },
  spacecraft: { dryMassKg: 1 }, forceModel: { ...artemisForce, gravityField: { body: "earth" } },
  integrator: { maxStepS: 120, relativeTolerance: 1e-12 },
  segments: [{ kind: "propagate", id: "coast", endS: artemis.coast.reference.at(-1)!.tdb.secondsSinceJ2000 - initial.tdb.secondsSinceJ2000,
    sampleTimesS: artemis.coast.reference.map(row => row.tdb.secondsSinceJ2000 - initial.tdb.secondsSinceJ2000) }],
};
const enhancedCoast = await runMissionScript(coast, { ephemeris: artemisWindow, orientations });
const coastRows = enhancedCoast.segments[0]!.trajectory.samples;
const artemisHorizons = [6, 12, 24].map((hours, index) => {
  const sampleIndex = hours * 30;
  const actual = coastRows[sampleIndex]!;
  const reference = artemis.coast.reference[sampleIndex]!;
  assert.deepEqual(actual.tdb, reference.tdb);
  return { hours, pointMassM: artemis.coast.horizons[index]!.positionErrorKm * 1000,
    harmonicsM: 1000 * norm(subtract(actual.pos, reference.posKm)) };
});

const moonEpoch = artemis.flyby.perilune.model.tdbSeconds;
const nearest = artemis.flyby.trajectory.samples.reduce((a, b) =>
  Math.abs(a.tdb.secondsSinceJ2000 - moonEpoch) < Math.abs(b.tdb.secondsSinceJ2000 - moonEpoch) ? a : b);
// Use the actual chosen node epoch for the validation arc.
const closeEpoch = nearest.tdb.secondsSinceJ2000;
const nearWindow = new De440Evaluator(kernel, { bodyIds: ["earth", "moon", "sun"], center: "SSB", frame: "ICRF",
  start: tdb(closeEpoch), end: tdb(closeEpoch + 3600) }, "DE440s");
const moonRelative = nearWindow.bodyState("earth", tdb(closeEpoch), "ICRF", { bodyId: "moon" });
const lunar: MissionScript = {
  id: "opf-moon-local", revision: 1, frame: "ICRF", epochTdbS: closeEpoch, origin: { bodyId: "moon" },
  initialState: { positionM: scale(add(nearest.pos, moonRelative.posKm), 1000),
    velocityMPerSec: scale(add(nearest.vel, moonRelative.velKmPerSec), 1000), massKg: nearest.massKg },
  spacecraft: { dryMassKg: 15_000 },
  forceModel: { central: { muM3PerSec2: DE440_GM[301]!, radiusM: 1_738_000 }, gravityField: { body: "moon" },
    thirdBodies: ["earth", "sun"].map(id => ({ id, muM3PerSec2: DE440_GM[naifIdForBody(id)]! })) },
  integrator: { maxStepS: 30, relativeTolerance: 1e-12 }, segments: [{ kind: "propagate", id: "coast", endS: 3600, sampleStepS: 60 }],
};
const lunarRows = (await runMissionScript(lunar, { ephemeris: nearWindow, orientations })).segments[0]!.trajectory.samples;

const orbit: MissionScript = {
  id: "earth-environment-synthetic", revision: 1, epochTdbS: 722_400_000, frame: "ICRF", origin: earth,
  initialState: { positionM: [6_778_137, 0, 0], velocityMPerSec: [0, 7_400, 2_000], massKg: 1000 },
  spacecraft: { dryMassKg: 1000 },
  integrator: { maxStepS: 15, relativeTolerance: 1e-12 },
  forceModel: { ...artemisForce, gravityField: { body: "earth" },
    radiationPressure: { shadow: "finite-disc", areaM2: 15, coefficientOfReflectivity: 1.25 },
    atmosphere: { referenceAltitudeM: 400_000, referenceDensityKgPerM3: 1e-11, scaleHeightM: 55_000,
      areaM2: 10, dragCoefficient: 2.2, rotationRadPerSec: 7.292115e-5 } },
  segments: [{ kind: "propagate", id: "orbit", endS: 6000, sampleStepS: 120 }],
};
const orbitWindow = new De440Evaluator(kernel, { bodyIds: ["earth", "moon", "sun"], center: "SSB", frame: "ICRF",
  start: tdb(orbit.epochTdbS), end: tdb(orbit.epochTdbS + 6000) }, "DE440s");
const environmentRun = await runMissionScript(orbit, { ephemeris: orbitWindow, orientations });
assert.ok(environmentRun.events.some(event => event.kind === "eclipse-in") && environmentRun.events.some(event => event.kind === "eclipse-out"));

const transfer = await loadMissionPreset("earth-mars-2028");
const transferWindow = new De440Evaluator(kernel, { bodyIds: missionEphemerisBodyIds(transfer), center: "SSB", frame: "ICRF",
  start: tdb(transfer.epochTdbS), end: tdb(transfer.epochTdbS + transfer.segments.at(-1)!.endS) }, "DE440s");
const legacyTransfer = await runMissionScript(transfer, { ephemeris: transferWindow });
const marsBase = legacyTransfer.segments.at(-1)!.trajectory.samples[0]!;
const lastLeg = transfer.segments.at(-1)!;
assert.ok(lastLeg.kind === "propagate" && lastLeg.forceModel && lastLeg.origin);
const marsOrbit: MissionScript = {
  ...transfer, id: "earth-mars-captured", epochTdbS: marsBase.tdb.secondsSinceJ2000, origin: lastLeg.origin,
  initialState: { positionM: scale(marsBase.pos, 1000), velocityMPerSec: scale(marsBase.vel, 1000), massKg: marsBase.massKg },
  forceModel: { ...lastLeg.forceModel, gravityField: { body: "mars" } }, integrator: lastLeg.integrator,
  segments: [{ ...lastLeg, endS: lastLeg.sampleTimesS!.at(-1)!, forceModel: undefined }],
};
const marsRows = (await runMissionScript(marsOrbit, { ephemeris: transferWindow, orientations })).segments[0]!.trajectory.samples;

const apollo = await loadMissionPreset("apollo-free-return");
const apolloBase = await runMissionScript(apollo);
const apolloEnhanced = await runMissionScript({ ...apollo,
  forceModel: { ...apollo.forceModel, gravityField: { body: "earth" } } }, { orientations });
const pointEnd = apolloBase.segments.at(-1)!.trajectory.samples.at(-1)!;
const enhancedEnd = apolloEnhanced.segments.at(-1)!.trajectory.samples.at(-1)!;
const apolloModelShiftM = 1000 * norm(subtract(pointEnd.pos, enhancedEnd.pos));

function compareRequest(body: MissionGravityBody, bodyFixedFrame: string, script: MissionScript, samples: readonly TrajectorySample[],
  ephemeris: InstanceType<typeof De440Evaluator>) {
  const central = script.forceModel.central;
  const origin = script.origin;
  assert.notEqual(origin, "SSB");
  if (origin === "SSB") throw new RangeError("Reference needs a body");
  const third = script.forceModel.thirdBodies ?? [];
  const harmonic = gravityForMission({ body }, origin, "ICRF", orientations).field;
  const radiation = script.forceModel.radiationPressure;
  const atmosphere = script.forceModel.atmosphere;
  const positionAt = (time: number) => scale(ephemeris.bodyState("sun", tdb(time), "ICRF", origin).posKm, 1000);
  const allForces = {
    central: { ...central, harmonicGravity: harmonic },
    thirdBodies: third.map(({ id, muM3PerSec2 }) =>
      thirdBodyForceFromEphemeris(ephemeris, id, origin.bodyId, muM3PerSec2)),
    dryMassKg: script.spacecraft.dryMassKg, thrust: () => ({ thrustN: [0, 0, 0] as const, ispS: 0 }),
    sun: radiation ? { ...radiation, positionAt, ...finiteSolarDiscShadow(positionAt, origin.bodyId, central.radiusM) } : undefined,
    atmosphere: atmosphere ? atmosphereForMission(atmosphere) : undefined,
  };
  const initial = [...script.initialState.positionM, ...script.initialState.velocityMPerSec];
  const derivative = new Float64Array(7);
  spacecraftDerivative(script.epochTdbS, Float64Array.of(...initial, script.initialState.massKg), derivative, allForces, false);
  return {
    id: script.id, body, naifId: naifIdForBody(origin.bodyId), bodyFixedFrame, radiusM: central.radiusM,
    thirdBodies: third.map(({ id, muM3PerSec2 }) => ({ naifId: naifIdForBody(id), gm: muM3PerSec2 })),
    massKg: script.initialState.massKg, initial, maxStepS: script.integrator?.maxStepS ?? 60,
    epochs: samples.map(sample => sample.tdb.secondsSinceJ2000),
    rows: samples.map(sample => [...scale(sample.pos, 1000), ...scale(sample.vel, 1000)]),
    initialAccelerationMPerSec2: Array.from(derivative.slice(3, 6)), radiation, atmosphere,
  };
}
const scratch = join(root, "tmp", "f10-force-model");
mkdirSync(scratch, { recursive: true });
const input = join(scratch, "reference-input.json");
writeFileSync(input, JSON.stringify({ coefficients: coeffs, cases: [
  compareRequest("earth", "ITRF93", coast, coastRows, artemisWindow),
  compareRequest("moon", "MOON_PA_DE421", lunar, lunarRows, nearWindow),
  compareRequest("earth", "ITRF93", orbit, environmentRun.segments[0]!.trajectory.samples, orbitWindow),
  compareRequest("mars", "MRO120D-secular", marsOrbit, marsRows, transferWindow),
] }));
const result = spawnSync(process.env.SOLAR_SIM_PYTHON ?? "python", [
  join(root, "scripts", "validate-f10-force-reference.py"), input,
  "--cspice", spiceDir, "--ephemeris", kernelPath, "--orientations", orientationDir,
], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024, timeout: 120_000 });
if (result.error) throw result.error;
assert.equal(result.status, 0, result.stderr);
const reference: { cases: { id: string; maxPositionM: number; maxSpeedMPerSec: number; initialAccelerationMPerSec2: number }[] } =
  JSON.parse(result.stdout);
for (const value of reference.cases) {
  assert.ok(value.maxPositionM < 0.2 && value.maxSpeedMPerSec < 1e-4 && value.initialAccelerationMPerSec2 < 1e-8,
    "Independent force-model comparison outside tolerance: " + JSON.stringify(value));
}
const elapsed = tdb(marsRows.at(-1)!.tdb.secondsSinceJ2000);
const oldMarsEnd = legacyTransfer.segments.at(-1)!.trajectory.samples.at(-1)!;
assert.deepEqual(elapsed, oldMarsEnd.tdb);
const report = {
  fields, orientationAssetSha256: orientations.revision,
  artemisHorizons, apolloModelShiftM,
  marsOneOrbitPositionShiftM: 1000 * norm(subtract(marsRows.at(-1)!.pos, oldMarsEnd.pos)),
  eclipseEvents: environmentRun.events.filter(event => event.kind.startsWith("eclipse")),
  reference,
};
const path = join(root, "docs", "handoff", "f10-b-force-model-report.json");
const contents = JSON.stringify(report, null, 2) + "\n";
if (mode === "--write") writeFileSync(path, contents);
else assert.equal(readFileSync(path, "utf8").replaceAll("\r\n", "\n"), contents);
console.log(contents);
