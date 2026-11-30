import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Vec3 } from "../app/lib/astro/contract";
import type { ArtemisReplay } from "../app/lib/flight/artemisReplay";
import type { MissionScript } from "../app/lib/flight/missionScript";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { buildArtemisEngineeringBenchmark } =
  require("../app/lib/flight/artemisEngineering.ts") as typeof import("../app/lib/flight/artemisEngineering");
const { scale, subtract } = require("../app/lib/flight/planetaryConics.ts") as typeof import("../app/lib/flight/planetaryConics");
const { runMissionScript } = require("../app/lib/flight/missionRuntime.ts") as typeof import("../app/lib/flight/missionRuntime");

const mode = process.argv[2] ?? "--check";
if (mode !== "--check" && mode !== "--write") throw new RangeError("Use --check or --write");
const kernel = readFileSync(process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(
  process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp",
));
const replay: ArtemisReplay = JSON.parse(readFileSync(join(
  process.env.SOLAR_SIM_ARTEMIS_DIR ?? "D:/SolarSimData/missions/artemis-i", "artemis-i-replay.json",
), "utf8"));
const origin = { bodyId: "earth" } as const;
const evaluator = new De440Evaluator(parseDe440Kernel(kernel), {
  bodyIds: ["earth", "moon", "sun"], frame: "ICRF", center: origin,
  start: replay.trajectory.samples[0]!.tdb, end: replay.trajectory.samples.at(-1)!.tdb,
}, DE440S_METADATA.revision);
const { flyby, forceModel } = buildArtemisEngineeringBenchmark(replay, evaluator);
const missionEpoch = flyby.initial.tdb.secondsSinceJ2000;
const ignition = flyby.ignition.tdb.secondsSinceJ2000;
const cutoff = flyby.cutoff.tdb.secondsSinceJ2000;
const samples = flyby.trajectory.samples;
const end = samples.at(-1)!.tdb.secondsSinceJ2000;
const epochs = samples.map(sample => sample.tdb.secondsSinceJ2000);
const epochOffsets = (start: number, end: number) =>
  epochs.filter(time => time >= start && time <= end).map(time => time - start);
const [earth, ...perturbers] = forceModel.bodies;
const script: MissionScript = {
  id: "artemis-opf", revision: 1, epochTdbS: missionEpoch, frame: "ICRF", origin,
  spacecraft: { dryMassKg: flyby.burn.modeledDryMassKg },
  initialState: {
    positionM: scale(flyby.initial.posKm, 1000), velocityMPerSec: scale(flyby.initial.velKmPerSec, 1000),
    massKg: flyby.burn.initialMassKg,
  },
  forceModel: {
    central: { muM3PerSec2: earth.gmKm3PerSec2 * 1e9, radiusM: 6_378_137 },
    thirdBodies: perturbers.map(body => ({ id: body.id, muM3PerSec2: body.gmKm3PerSec2 * 1e9 })),
  },
  integrator: { relativeTolerance: forceModel.integrator.relativeTolerance, maxStepS: forceModel.integrator.poweredMaxStepS },
  segments: [
    { id: "before-opf", kind: "propagate", endS: ignition - missionEpoch, sampleTimesS: epochOffsets(missionEpoch, ignition) },
    {
      id: "opf", kind: "finite-burn", endS: cutoff - missionEpoch, sampleTimesS: epochOffsets(ignition, cutoff),
      thrustN: scale(flyby.burn.directionIcrf, flyby.burn.thrustN), ispS: flyby.burn.ispS,
    },
    { id: "after-opf", kind: "propagate", endS: end - missionEpoch, sampleTimesS: epochOffsets(cutoff, end) },
  ],
};

const run = await runMissionScript(script, { ephemeris: evaluator });
const byEpoch = new Map(run.segments.flatMap(leg => leg.trajectory.samples.map(sample => [sample.tdb.secondsSinceJ2000, sample] as const)));
assert.deepEqual([...byEpoch.keys()], epochs);
const vecError = (a: Vec3, b: Vec3) => 1000 * Math.hypot(...subtract(a, b));
const positionErrorM = Math.max(...samples.map(old => vecError(old.pos, byEpoch.get(old.tdb.secondsSinceJ2000)!.pos)));
const velocityErrorMPerSec = Math.max(...samples.map(old => vecError(old.vel, byEpoch.get(old.tdb.secondsSinceJ2000)!.vel)));
const massErrorKg = Math.max(...samples.map(old => Math.abs(old.massKg - byEpoch.get(old.tdb.secondsSinceJ2000)!.massKg)));
const comparableEvents = (events: typeof run.events) =>
  events.map(event => [event.kind, event.tdb.secondsSinceJ2000, event.bodyId]);
assert.deepEqual(comparableEvents(run.events), comparableEvents(flyby.trajectory.events));
assert.ok(positionErrorM < 0.001, "Script migration position must agree to 1 mm");
assert.ok(velocityErrorMPerSec < 1e-6, "Script migration velocity must agree to 1 μm/s");
assert.ok(massErrorKg < 1e-8, "Script migration mass must agree to 0.01 mg");
assert.ok(Math.abs(run.propellant.usedKg - flyby.burn.propellantKg) < 1e-5);

const destination = new URL("../app/lib/flight/fixtures/f10-artemis-opf.json", import.meta.url);
const json = JSON.stringify(script, null, 2) + "\n";
if (mode === "--write") writeFileSync(destination, json);
else assert.equal(readFileSync(destination, "utf8").replaceAll("\r\n", "\n"), json);
console.log(JSON.stringify({
  scriptSha256: run.scriptSha256, samples: samples.length, positionErrorM, velocityErrorMPerSec, massErrorKg,
  exactEvents: run.events.length, propellantUsedKg: run.propellant.usedKg,
}, null, 2));
