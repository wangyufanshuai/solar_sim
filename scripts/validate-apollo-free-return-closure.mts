import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { ApolloFreeReturnFixture } from "../app/lib/flight/apolloFreeReturn";
import type { ApolloFreeReturnApsisSeed } from "../app/lib/flight/apolloFreeReturnClosure";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { applyApolloTliCorrection, targetApolloFreeReturnApsides } = require("../app/lib/flight/apolloFreeReturnClosure.ts") as typeof import("../app/lib/flight/apolloFreeReturnClosure");
const { earthCenteredApolloInitialState } = require("../app/lib/flight/apolloFreeReturnHighFidelity.ts") as typeof import("../app/lib/flight/apolloFreeReturnHighFidelity");

const root = join(import.meta.dirname, "..");
const output = join(root, "docs/handoff/f7-apollo-free-return-closure-report.json");
const fixture = "app/lib/flight/fixtures/apollo-free-return.json";
const replay = JSON.parse(readFileSync(join(root, fixture), "utf8")) as ApolloFreeReturnFixture;
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const kernelBytes = readFileSync(kernelPath);
const sha256 = createHash("sha256").update(kernelBytes).digest("hex");
assert.equal(sha256, DE440S_METADATA.sha256);
const epochTdbSeconds = replay.frame.orientationEpochTdbSeconds;
const endTimeS = 534_000;
const evaluator = new De440Evaluator(parseDe440Kernel(kernelBytes), {
  start: { scale: "TDB", secondsSinceJ2000: epochTdbSeconds },
  end: { scale: "TDB", secondsSinceJ2000: epochTdbSeconds + endTimeS },
  frame: "ICRF", center: "SSB", bodyIds: ["earth", "moon", "sun"],
}, DE440S_METADATA.revision);
const tli = earthCenteredApolloInitialState(replay);
const seed: ApolloFreeReturnApsisSeed = {
  deltaVMPerSec: [-48.2209398, -106.38951139, -36.88712334],
  lunarTimeS: 265_846.4874646447,
  earthTimeS: 532_662.733596553,
};
const pythonExecutable = process.env.SOLAR_SIM_PYTHON ?? "python";
const referenceScript = join(root, "scripts/validate-apollo-free-return-closure.py");
if (process.argv.includes("--derive-seed")) {
  const trial = spawnSync(pythonExecutable, [referenceScript, "--derive-seed"], {
    cwd: root,
    encoding: "utf8",
    input: JSON.stringify({ kernelPath, replay, tli, sunGmKm3PerSec2: DE440_GM[10]! / 1e9 }),
  });
  assert.ifError(trial.error);
  assert.equal(trial.status, 0, trial.stderr);
  const derived = JSON.parse(trial.stdout) as ApolloFreeReturnApsisSeed;
  assert(derived.deltaVMPerSec.every((value, i) => Math.abs(value - seed.deltaVMPerSec[i]!) < 0.01));
  assert(Math.abs(derived.lunarTimeS - seed.lunarTimeS) < 1);
  assert(Math.abs(derived.earthTimeS - seed.earthTimeS) < 1);
  console.log(JSON.stringify(derived));
  process.exit(0);
}

const { targeting, goals, deltaVMPerSec, lunarApsisTimeS, earthApsisTimeS, propagate, integrator } =
  await targetApolloFreeReturnApsides(replay, evaluator, seed);
assert.equal(targeting.stopReason, "converged", JSON.stringify(targeting));
const correctedTli = applyApolloTliCorrection(tli, deltaVMPerSec);
const gmKm3PerSec2 = [399, 301, 10].map(id => DE440_GM[id]! / 1e9);
const sampleTimesS = [...new Set([
  ...Array.from({ length: endTimeS / 600 + 1 }, (_, index) => 600 * index),
  lunarApsisTimeS, earthApsisTimeS,
])].sort((left, right) => left - right);
const propagated = propagate(deltaVMPerSec, sampleTimesS);
const returnEvent = propagated.trajectory.events.find(event => event.tdb.secondsSinceJ2000 > epochTdbSeconds + lunarApsisTimeS);
assert(returnEvent, "Expected an Earth periapsis after the lunar flyby");
const states = propagated.trajectory.samples.map(({ pos, vel }) => [...pos, ...vel]);
const python = spawnSync(pythonExecutable, [referenceScript], {
  cwd: root,
  encoding: "utf8",
  input: JSON.stringify({
    kernelPath, epochTdbSeconds, sampleTimesS, states, radiiKm: replay.radiiKm,
    initialState: [...correctedTli.positionM, ...correctedTli.velocityMPerSec].map(value => value / 1000),
    interfaceAltitudeKm: replay.design.target.entryInterfaceAltitudeKm,
    gmKm3PerSec2,
  }),
});
assert.ifError(python.error);
assert.equal(python.status, 0, python.stderr);
interface EventState {
  timeS: number;
  altitudeKm: number;
  radialSpeedMPerSec: number;
  speedKmPerSec: number;
  flightPathAngleDeg: number;
}
const reference = JSON.parse(python.stdout) as {
  events: Record<"perilune" | "perigee" | "interfaceIn" | "interfaceOut", EventState>;
  maxPositionDifferenceM: number;
  maxVelocityDifferenceMPerSec: number;
  surfaceCrossings: { earth: number[]; moon: number[] };
};
const { perilune, perigee, interfaceIn, interfaceOut } = reference.events;
assert(perilune.timeS > 0 && perilune.timeS < interfaceIn.timeS && interfaceIn.timeS < perigee.timeS &&
  perigee.timeS < interfaceOut.timeS && interfaceOut.timeS < endTimeS);
assert.deepEqual(reference.surfaceCrossings, { earth: [], moon: [] });
assert(interfaceIn.radialSpeedMPerSec < 0 && interfaceOut.radialSpeedMPerSec > 0);
const referenceResidualsKm = [perilune.altitudeKm - goals[0]!.target, perigee.altitudeKm - goals[2]!.target];
const earthPeriapsisEventTimeS = returnEvent.tdb.secondsSinceJ2000 - epochTdbSeconds;
const apsisTimingDifferencesS = {
  lunarTarget: lunarApsisTimeS - perilune.timeS,
  earthTarget: earthApsisTimeS - perigee.timeS,
  earthDenseOutput: earthPeriapsisEventTimeS - perigee.timeS,
};
assert(referenceResidualsKm.every(value => Math.abs(value) < 0.001));
assert(Object.values(apsisTimingDifferencesS).every(value => Math.abs(value) < 0.002));
assert(reference.maxPositionDifferenceM < 1, JSON.stringify(reference));
assert(reference.maxVelocityDifferenceMPerSec < 0.001, JSON.stringify(reference));
const report = {
  schema: "f7-apollo-free-return-closure",
  fixture,
  kernel: { revision: DE440S_METADATA.revision, sha256 },
  model: {
    frame: "Earth-centred ICRF",
    epochTdbSeconds,
    gravity: "Earth point mass and DE440 Moon/Sun differential point-mass gravity",
    nominalTli: tli, correctedTli, endTimeS,
    gmKm3PerSec2: { earth: gmKm3PerSec2[0], moon: gmKm3PerSec2[1], sun: gmKm3PerSec2[2] },
    omissions: ["gravity harmonics", "atmosphere", "solar radiation pressure", "finite burn", "navigation uncertainty"],
  },
  seed,
  deltaVMPerSec,
  deltaVMagnitudeMPerSec: Math.hypot(...deltaVMPerSec),
  goals, targeting, integrator,
  replay: {
    sampleCount: sampleTimesS.length, lunarApsisTimeS, earthApsisTimeS,
    earthPeriapsisEventTimeS,
    diagnostics: propagated.diagnostics,
  },
  reference, referenceResidualsKm, apsisTimingDifferencesS,
};
const data = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--check")) {
  assert.equal(readFileSync(output, "utf8").replaceAll("\r\n", "\n"), data, "F7-d closure report is stale");
} else {
  writeFileSync(output, data);
}
console.log(JSON.stringify({ deltaVMPerSec, residuals: targeting.residuals, reference, referenceResidualsKm, apsisTimingDifferencesS }));
