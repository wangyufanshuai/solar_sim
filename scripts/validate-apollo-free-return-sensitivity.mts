import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { ApolloFreeReturnFixture } from "../app/lib/flight/apolloFreeReturn";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { buildApolloFreeReturnHighFidelityRequest } = require("../app/lib/flight/apolloFreeReturnHighFidelity.ts") as typeof import("../app/lib/flight/apolloFreeReturnHighFidelity");
const { integrateSpacecraftTrajectory } = require("../app/lib/flight/spacecraftDynamics.ts") as typeof import("../app/lib/flight/spacecraftDynamics");

const output = "docs/handoff/f7-apollo-free-return-sensitivity-report.json";
const kernelPath = process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const kernel = parseDe440Kernel(readFileSync(kernelPath));
const replay = JSON.parse(readFileSync("app/lib/flight/fixtures/apollo-free-return.json", "utf8")) as ApolloFreeReturnFixture;
const epochTdbSeconds = replay.frame.orientationEpochTdbSeconds;
const endTdb = epochTdbSeconds + replay.samples.at(-1)!.timeS;
const evaluator = new De440Evaluator(kernel, {
  start: { scale: "TDB", secondsSinceJ2000: epochTdbSeconds },
  end: { scale: "TDB", secondsSinceJ2000: endTdb },
  frame: "ICRF", center: "SSB", bodyIds: ["earth", "moon", "sun"],
}, DE440S_METADATA.revision);
const baseRequest = buildApolloFreeReturnHighFidelityRequest(replay, evaluator);
const perturbationMPerSec = 1;
const requestedEncounterTimeS = 271_200;
const requestedReturnTimeS = 495_000;
const nearestSampleTime = (requested: number) => replay.samples.reduce((best, sample) =>
  Math.abs(sample.timeS - requested) < Math.abs(best - requested) ? sample.timeS : best, replay.samples[0]!.timeS);
const encounterTimeS = nearestSampleTime(requestedEncounterTimeS);
const returnTimeS = nearestSampleTime(requestedReturnTimeS);

function stateAt(result: ReturnType<typeof integrateSpacecraftTrajectory>, timeS: number) {
  const sample = result.trajectory.samples.find((candidate) => candidate.tdb.secondsSinceJ2000 === epochTdbSeconds + timeS);
  if (!sample) throw new RangeError(`Missing sensitivity sample at ${timeS} s`);
  return sample;
}

function observables(result: ReturnType<typeof integrateSpacecraftTrajectory>) {
  const encounter = stateAt(result, encounterTimeS);
  const returning = stateAt(result, returnTimeS);
  const moon = evaluator.bodyState("moon", encounter.tdb, "ICRF", { bodyId: "earth" });
  return [
    Math.hypot(encounter.pos[0] - moon.posKm[0], encounter.pos[1] - moon.posKm[1], encounter.pos[2] - moon.posKm[2]) - 1_737.4,
    Math.hypot(...returning.pos) - 6_378.137,
    Math.hypot(...returning.vel),
  ];
}

function run(deltaV: readonly number[]) {
  return integrateSpacecraftTrajectory({
    ...baseRequest,
    initialState: {
      ...baseRequest.initialState,
      velocityMPerSec: baseRequest.initialState.velocityMPerSec.map((value, axis) => value + deltaV[axis]!),
    },
    integrator: { ...baseRequest.integrator, maxStepS: 60, relativeTolerance: 1e-10 },
  });
}

const nominal = run([0, 0, 0]);
const nominalObservables = observables(nominal);
const columns = [0, 1, 2].map((axis) => {
  const positive = run([axis === 0 ? perturbationMPerSec : 0, axis === 1 ? perturbationMPerSec : 0, axis === 2 ? perturbationMPerSec : 0]);
  const negative = run([axis === 0 ? -perturbationMPerSec : 0, axis === 1 ? -perturbationMPerSec : 0, axis === 2 ? -perturbationMPerSec : 0]);
  const plus = observables(positive), minus = observables(negative);
  return plus.map((value, row) => (value - minus[row]!) / (2 * perturbationMPerSec));
});
const jacobian = nominalObservables.map((_, row) => columns.map((column) => column[row]!));
const report = {
  schema: "f7-apollo-free-return-sensitivity-v1",
  generatedBy: "scripts/validate-apollo-free-return-sensitivity.mts",
  input: {
    fixture: "app/lib/flight/fixtures/apollo-free-return.json",
    ephemeris: { revision: DE440S_METADATA.revision, sha256: DE440S_METADATA.sha256, path: kernelPath },
    forceModel: "Earth central gravity plus direct DE440 Moon and Sun third-body forces",
    perturbationMPerSec,
    nominalDeltaV: [0, 0, 0],
  },
  epochs: { encounterTimeS, returnTimeS },
  observableUnits: ["lunar altitude km at encounter epoch", "Earth altitude km at return epoch", "Earth-centred speed km/s at return epoch"],
  nominalObservables,
  jacobianRows: jacobian,
  interpretation: [
    "The Jacobian is a local finite-difference diagnostic around the unretargeted CR3BP TLI state.",
    "It is suitable for selecting TLI velocity controls and target residuals. It is not a converged high-fidelity free-return solution.",
  ],
};
assert(nominalObservables.every(Number.isFinite));
assert(jacobian.every((row) => row.length === 3 && row.every(Number.isFinite)));
const text = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--check")) {
  assert(existsSync(output), `${output} is missing`);
  assert.equal(readFileSync(output, "utf8").replaceAll("\r\n", "\n"), text, `${output} is stale`);
  console.log("check ok");
} else {
  writeFileSync(output, text);
  console.log("wrote", output);
}
console.log(JSON.stringify({ nominalObservables, jacobian }));
