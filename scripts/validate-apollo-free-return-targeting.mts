import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { ApolloFreeReturnFixture } from "../app/lib/flight/apolloFreeReturn";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { buildApolloFreeReturnTargetingProblem, extractApolloFreeReturnTargetingObservables } = require("../app/lib/flight/apolloFreeReturnTargeting.ts") as typeof import("../app/lib/flight/apolloFreeReturnTargeting");

const output = "docs/handoff/f7-apollo-free-return-targeting-report.json";
const kernelPath = process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const kernelBytes = readFileSync(kernelPath);
const kernelSha256 = createHash("sha256").update(kernelBytes).digest("hex");
assert.equal(kernelSha256, DE440S_METADATA.sha256);
const kernel = parseDe440Kernel(kernelBytes);
const replay = JSON.parse(readFileSync("app/lib/flight/fixtures/apollo-free-return.json", "utf8")) as ApolloFreeReturnFixture;
const epochTdbSeconds = replay.frame.orientationEpochTdbSeconds;
const endTdbSeconds = epochTdbSeconds + replay.samples.at(-1)!.timeS;
const evaluator = new De440Evaluator(kernel, {
  start: { scale: "TDB", secondsSinceJ2000: epochTdbSeconds },
  end: { scale: "TDB", secondsSinceJ2000: endTdbSeconds },
  frame: "ICRF", center: "SSB", bodyIds: ["earth", "moon", "sun"],
}, DE440S_METADATA.revision);
const problem = buildApolloFreeReturnTargetingProblem(replay, evaluator);
const nominalObservables = await problem.evaluate(problem.controls.map((control) => 0));
const targeting = await (require("../app/lib/flight/missionTargeting.ts") as typeof import("../app/lib/flight/missionTargeting")).solveTargetedMission(
  problem.evaluate,
  problem.controls,
  problem.goals,
  { maxIterations: 12, maxLineSearchSteps: 16 },
);
assert.equal(targeting.status, "feasible");
assert.equal(targeting.stopReason, "converged");
assert(targeting.maxResidualRatio !== null && targeting.maxResidualRatio <= 1);

const highFidelity = problem.propagate(targeting.controlValues, {
  maxStepS: 30,
  relativeTolerance: 2e-13,
  absoluteTolerance: [1e-5, 1e-5, 1e-5, 1e-8, 1e-8, 1e-8, 1e-8],
});
const highFidelityObservables = extractApolloFreeReturnTargetingObservables(highFidelity, evaluator, problem.times);
const reference = problem.propagate(targeting.controlValues, {
  maxStepS: 15,
  relativeTolerance: 2e-14,
  absoluteTolerance: [1e-6, 1e-6, 1e-6, 1e-9, 1e-9, 1e-9, 1e-9],
});
const referenceObservables = extractApolloFreeReturnTargetingObservables(reference, evaluator, problem.times);
const highFidelityResiduals = highFidelityObservables.map((value, index) => value - problem.goals[index]!.target);
const numericalDifference = highFidelityObservables.map((value, index) => value - referenceObservables[index]!);
assert(highFidelityObservables.every(Number.isFinite));
assert(referenceObservables.every(Number.isFinite));
assert(highFidelityResiduals.every((value, index) => Math.abs(value) <= problem.goals[index]!.tolerance));
assert(numericalDifference.every(value => Math.abs(value) < 0.001));
const highFidelityEvents = highFidelity.trajectory.events.map((event) => ({
  label: event.label ?? null,
  kind: event.kind,
  tdbSeconds: event.tdb.secondsSinceJ2000,
}));
const report = {
  schema: "f7-apollo-free-return-targeting-v1",
  generatedBy: "scripts/validate-apollo-free-return-targeting.mts",
  input: {
    fixture: "app/lib/flight/fixtures/apollo-free-return.json",
    ephemeris: { revision: DE440S_METADATA.revision, sha256: kernelSha256 },
    frame: "Earth-centred ICRF",
    epochScale: "TDB",
    forceModel: "Earth point mass plus direct DE440 Moon and Sun differential point-mass forces",
    omissions: ["Earth harmonics", "atmosphere", "propulsion execution error", "navigation uncertainty"],
  },
  targetDefinition: {
    controls: problem.controls,
    goals: problem.goals,
    times: problem.times,
    interpretation: "Targets are evaluated at fixed TDB epochs. The lunar target is a fixed-epoch altitude, not a continuous minimum-altitude event.",
  },
  nominalControls: [0, 0],
  nominalObservables,
  targeting,
  highFidelityReplay: {
    controls: targeting.controlValues,
    observables: highFidelityObservables,
    residuals: highFidelityResiduals,
    diagnostics: highFidelity.diagnostics,
    events: highFidelityEvents,
  },
  numericalError: {
    reference: "Same DE440 force model and controls, DOP853 maxStepS=15 and relativeTolerance=2e-14",
    referenceObservables,
    highFidelityMinusReference: numericalDifference,
    referenceDiagnostics: reference.diagnostics,
  },
  interpretation: [
    "The two TLI velocity corrections are a local high-fidelity differential-correction solution for the frozen target epochs.",
    "The result is a numerical targeting solution under the stated force model, not a validated Apollo navigation or atmospheric-entry solution.",
    "The event list is generated by the point-mass continuation model and does not model vehicle survivability below the Earth or lunar surface.",
  ],
};
const text = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--check")) {
  assert(existsSync(output), `${output} is missing`);
  assert.equal(readFileSync(output, "utf8").replaceAll("\r\n", "\n"), text, `${output} is stale`);
  console.log("check ok");
} else {
  writeFileSync(output, text);
  console.log("wrote", output);
}
console.log(JSON.stringify({ targeting, highFidelity: { observables: highFidelityObservables, residuals: highFidelityResiduals, diagnostics: highFidelity.diagnostics, events: highFidelityEvents }, numericalDifference }));
