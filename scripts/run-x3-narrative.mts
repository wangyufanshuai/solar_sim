import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import type { FictionAgentObservation } from "../app/lib/fiction/sim/fictionAgentGateway";
import type { FictionNarrativeComparison, FictionNarrativeProviderTurn } from "../app/lib/fiction/sim/fictionNarrativeAgents";

const require = createRequire(import.meta.url);
const { runFictionAgentGateway, runFictionAgentGatewayAsync, replayFictionAgentDecisionLog, scriptedFictionAgentProposer } =
  require("../app/lib/fiction/sim/fictionAgentGateway.ts") as typeof import("../app/lib/fiction/sim/fictionAgentGateway");
const { loadFictionNarrativeScenario, readFictionNarrativeTurn, summarizeFictionNarrativeRun } =
  require("../app/lib/fiction/sim/fictionNarrativeAgents.ts") as typeof import("../app/lib/fiction/sim/fictionNarrativeAgents");
const { buildDeepSeekPrompt, deepSeekPromptSha256, readDeepSeekServerConfig, openDeepSeekUsageLedger, DeepSeekUsageLedger,
  requestDeepSeekProposal, replayDeepSeekProposal, DEFAULT_DEEPSEEK_MODEL, DEFAULT_DEEPSEEK_RUN_TOKEN_LIMIT, DeepSeekProviderError } =
  require("../app/lib/fiction/sim/fictionDeepSeekProvider.ts") as typeof import("../app/lib/fiction/sim/fictionDeepSeekProvider");

function mockProviderReply(turn: FictionAgentObservation): string {
  const propose = (action: object, citedSignalIds: string[] = []) => JSON.stringify({ action, citedSignalIds });
  if (turn.civilizationId === "fiction:civ/receiver" && turn.tick === 1) {
    return propose({ kind: "broadcast", replyTo: ["fiction:signal/a"] });
  }
  if (turn.civilizationId === "fiction:civ/source-a" && turn.tick === 2) {
    return propose({ kind: "maneuver", craftId: "fiction:craft/trial", deltaVKmPerSecond: [0.1, 0, 0] });
  }
  if (turn.civilizationId === "fiction:civ/source-b" && turn.tick === 3) {
    return propose({ kind: "research" }, ["fiction:signal/b"]);
  }
  return scriptedFictionAgentProposer(turn);
}

async function verifyRecording(recording: FictionNarrativeComparison): Promise<void> {
  assert.equal(recording.counterfactual, true);
  assert.ok(recording.provider === "deepseek" || recording.provider === "mock");
  const { options, spacecraft } = await loadFictionNarrativeScenario(recording.scripted.log.seed);
  const scripted = runFictionAgentGateway(options, spacecraft);
  assert.deepEqual(summarizeFictionNarrativeRun(scripted, spacecraft, []), recording.scripted);
  let index = 0;
  const external = await runFictionAgentGatewayAsync(options, spacecraft, async observation => {
    const turn = recording.providerTurns[index++];
    assert.ok(turn && turn.tick === observation.tick && turn.civilizationId === observation.civilizationId,
      "Recorded reply order and civilization must match the reconstructed turn");
    return replayDeepSeekProposal(turn.record, deepSeekPromptSha256(observation)).proposalJson;
  });
  assert.equal(index, recording.providerTurns.length);
  assert.deepEqual(summarizeFictionNarrativeRun(external, spacecraft, recording.providerTurns), recording.model);
  assert.deepEqual(replayFictionAgentDecisionLog(options, spacecraft, recording.model.log), external);
  assert.ok(recording.model.statistics.usage.totalTokens <= DEFAULT_DEEPSEEK_RUN_TOKEN_LIMIT);
}

function printComparison(recording: FictionNarrativeComparison) {
  console.log(JSON.stringify({
    provider: recording.provider, seed: recording.model.log.seed, frames: recording.model.snapshots.length,
    scripted: recording.scripted.statistics, model: recording.model.statistics, offlineReplayVerified: true,
  }, null, 2));
}

async function runComparison(live: boolean, runId: string): Promise<FictionNarrativeComparison> {
  const config = live ? readDeepSeekServerConfig() : { apiKey: "fiction-fixture-credential", model: DEFAULT_DEEPSEEK_MODEL };
  if (!config.apiKey) throw new Error("Configure DEEPSEEK_API_KEY in .env.local");
  const { options, spacecraft } = await loadFictionNarrativeScenario();
  const scripted = runFictionAgentGateway(options, spacecraft);
  const ledger = live ? openDeepSeekUsageLedger() : new DeepSeekUsageLedger(":memory:");
  try {
    const providerTurns: FictionNarrativeProviderTurn[] = [];
    const external = await runFictionAgentGatewayAsync(options, spacecraft, async observation => {
      const mock = async (_url: RequestInfo | URL, init?: RequestInit) => {
        const request = JSON.parse(String(init?.body));
        assert.equal(request.messages[1].content, buildDeepSeekPrompt(observation));
        const promptTokens = 110 + 22 * observation.received.length + 40 * observation.spacecraft.length;
        const completionTokens = 22;
        return Response.json({
          model: config.model, choices: [{ message: { content: mockProviderReply(observation) } }],
          usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens },
        });
      };
      const turnId = observation.civilizationId + "/" + observation.tick;
      const result = await requestDeepSeekProposal(observation, config, live
        ? { ledger, runId, requestId: runId + "/" + turnId }
        : { ledger, runId, fetchImpl: mock, now: () => new Date("2026-11-21T00:00:00.000Z"), requestId: turnId });
      providerTurns.push({ civilizationId: observation.civilizationId, tick: observation.tick, record: result.record });
      return result.proposalJson;
    });
    return {
      counterfactual: true, provider: live ? "deepseek" : "mock",
      scripted: summarizeFictionNarrativeRun(scripted, spacecraft, []),
      model: summarizeFictionNarrativeRun(external, spacecraft, providerTurns),
      providerTurns,
    };
  } finally {
    ledger.close();
  }
}

async function smoke() {
  const config = readDeepSeekServerConfig();
  if (!config.apiKey) throw new Error("Configure DEEPSEEK_API_KEY in .env.local");
  const turn = await readFictionNarrativeTurn("fiction:civ/receiver", 1);
  assert.ok(turn);
  assert.ok(Buffer.byteLength(buildDeepSeekPrompt(turn)) < 8_192);
  const ledger = openDeepSeekUsageLedger();
  try {
    const result = await requestDeepSeekProposal(turn, { ...config, maxOutputTokens: 256 }, { ledger, runId: randomUUID() });
    assert.ok(result.usage.totalTokens <= 100_000);
    console.log(JSON.stringify({ model: result.record.model, usage: result.usage, promptSha256: result.record.promptSha256 }));
  } finally {
    ledger.close();
  }
}

function publishRecording(outputPath: string, serialized: string): void {
  const temporaryPath = join(dirname(outputPath), ".x3-recording-" + randomUUID() + ".tmp");
  const file = openSync(temporaryPath, "wx");
  try {
    try {
      writeFileSync(file, serialized + "\n", { flush: true });
    } finally {
      closeSync(file);
    }
    // Publish a complete file and fail if another process already published one.
    linkSync(temporaryPath, outputPath);
  } finally {
    rmSync(temporaryPath, { force: true });
  }
}

async function main() {
  const [command = "--mock", path, ...rest] = process.argv.slice(2);
  assert.equal(rest.length, 0);
  if (command === "--smoke") {
    assert.equal(path, undefined);
    await smoke();
  } else if (command === "--replay") {
    assert.ok(path, "Supply the recorded comparison JSON");
    const recording = JSON.parse(readFileSync(path, "utf8")) as FictionNarrativeComparison;
    await verifyRecording(recording);
    printComparison(recording);
  } else {
    assert.ok(command === "--mock" || command === "--live", "Use --mock, --smoke, --live or --replay");
    const destination = path ?? ("output/fiction-agent/" + (command === "--live" ? "deepseek-" + randomUUID() : "mock") + ".json");
    mkdirSync(dirname(destination), { recursive: true });
    const outputPath = join(realpathSync(dirname(destination)), basename(destination));
    if (lstatSync(outputPath, { throwIfNoEntry: false })) {
      throw new Error("Recording destination already exists: " + outputPath);
    }
    const live = command === "--live";
    // Bind one ledger run to one destination so a restart can replay settled turns.
    const pathKey = process.platform === "win32" ? outputPath.toLowerCase() : outputPath;
    const runId = live
      ? "x3-narrative-" + createHash("sha256").update(pathKey).digest("hex")
      : "offline-narrative-mock";
    if (live) console.log("Recording destination: " + outputPath);
    const recording = await runComparison(live, runId);
    const serialized = JSON.stringify(recording);
    await verifyRecording(JSON.parse(serialized));
    publishRecording(outputPath, serialized);
    printComparison(recording);
    console.log(outputPath);
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof DeepSeekProviderError || error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
