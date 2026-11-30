import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { FictionAgentGatewayDemo, FictionGatewayCraft } from "../app/lib/fiction/sim/fictionAgentGateway";
import type { FictionSignalReplay } from "../app/lib/fiction/sim/fictionSignalReplay";
import type { HourglassClimateSeries } from "../app/lib/fiction/sim/hourglassClimate";

const require = createRequire(import.meta.url);
const { runFictionAgentGateway, replayFictionAgentDecisionLog, scriptedFictionAgentProposer } =
  require("../app/lib/fiction/sim/fictionAgentGateway.ts") as typeof import("../app/lib/fiction/sim/fictionAgentGateway");
const { hanhaiCivilizationRunOptions, runFictionCivilizationReplay } =
  require("../app/lib/fiction/sim/fictionCivilizationReplay.ts") as typeof import("../app/lib/fiction/sim/fictionCivilizationReplay");
const fixtureDirectory = new URL("../app/lib/fiction/fixtures/", import.meta.url);
const signal = JSON.parse(readFileSync(new URL("fiction-signal-demo.json", fixtureDirectory), "utf8")) as FictionSignalReplay;
const climate = JSON.parse(readFileSync(new URL("hourglass-climate.json", fixtureDirectory), "utf8")) as HourglassClimateSeries;
const options = hanhaiCivilizationRunOptions(signal, climate, 20261119);
const baseline = runFictionCivilizationReplay(options);
const clean = runFictionAgentGateway(options);
assert.deepEqual(clean.replay, baseline);
assert.ok(clean.log.entries.every(entry => entry.outcome === "accepted"));

const vehicle: FictionGatewayCraft = {
  id: "fiction:craft/trial", ownerId: "fiction:civ/receiver", dryMassKg: 1000, massKg: 1080,
  ispSeconds: 320, maxImpulseKmPerSecond: 2, velocityKmPerSecond: [0, 0, 0],
};
const demoOptions = { ...options, endJulianYears: 32, agents: options.agents.map(agent =>
  agent.id === "fiction:civ/source-a" ? { ...agent, startingEnergy: 0 } : agent) };
const proposal = (action: object, citedSignalIds: string[] = []) => JSON.stringify({ action, citedSignalIds });
const maneuver = (deltaV: number) => proposal({ kind: "maneuver", craftId: vehicle.id, deltaVKmPerSecond: [deltaV, 0, 0] });
const demo = runFictionAgentGateway(demoOptions, [vehicle], observation => {
  if (observation.civilizationId === "fiction:civ/source-a") {
    if (observation.tick === 1) return "{";
    if (observation.tick === 2) return proposal({ kind: "research" });
    if (observation.tick === 3) return maneuver(0.1);
  }
  if (observation.civilizationId === "fiction:civ/source-b" && observation.tick === 1) {
    return proposal({ kind: "go-silent" }, ["fiction:signal/a"]);
  }
  if (observation.civilizationId === "fiction:civ/receiver") {
    if (observation.tick === 1) return proposal({ kind: "broadcast", replyTo: ["fiction:signal/a"] });
    if (observation.tick === 2) return maneuver(1);
    if (observation.tick === 3) return maneuver(3);
    if (observation.tick === 4) return maneuver(0.1);
  }
  return scriptedFictionAgentProposer(observation);
});
const expected = ["signal-not-delivered", "invalid-json-or-schema", "unsupported-observation", "insufficient-fuel",
  "insufficient-energy", "delta-v-limit", "craft-unavailable"];
const rejections = demo.log.entries.flatMap(entry => entry.rejection ? [entry.rejection] : []);
assert.deepEqual(rejections, expected);
const fullReplay = replayFictionAgentDecisionLog(demoOptions, [vehicle], JSON.parse(JSON.stringify(demo.log)));
assert.deepEqual(fullReplay, demo);
const referenceFuelKg = vehicle.massKg * (1 - Math.exp(-100 / (9.80665 * vehicle.ispSeconds)));
const calculatedFuelKg = demo.log.entries.find(entry => entry.maneuver)?.maneuver?.fuelConsumedKg;
assert.ok(calculatedFuelKg !== undefined && Math.abs(calculatedFuelKg - referenceFuelKg) < 1e-10);
const fixture: FictionAgentGatewayDemo = {
  counterfactual: true, window: demo.replay.window, initialSpacecraft: [vehicle], finalSpacecraft: demo.spacecraft,
  log: demo.log, snapshots: demo.replay.snapshots, events: demo.replay.events,
};
const json = JSON.stringify(fixture) + "\n";
const fixtureUrl = new URL("fiction-agent-gateway-demo.json", fixtureDirectory);
if (process.argv.includes("--check")) assert.equal(readFileSync(fixtureUrl, "utf8"), json);
else writeFileSync(fixtureUrl, json);
console.log({ baselineFrames: baseline.snapshots.length, baselineAccepted: clean.log.entries.length,
  checkedAdversarialProposals: expected.length, rejections, demoFrames: demo.replay.snapshots.length,
  demoEntries: demo.log.entries.length, calculatedFuelKg, referenceFuelKg,
  fixtureSha256: createHash("sha256").update(json).digest("hex") });
