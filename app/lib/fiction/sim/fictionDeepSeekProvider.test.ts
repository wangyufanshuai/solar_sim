import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../../../api/fiction/agent/route";
import {
  buildDeepSeekPrompt, deepSeekPromptSha256, DEFAULT_DEEPSEEK_MODEL,
  DeepSeekUsageLedger, replayDeepSeekProposal, requestDeepSeekProposal,
} from "./fictionDeepSeekProvider";
import type { FictionAgentObservation } from "./fictionAgentGateway";
import { loadFictionNarrativeDemo } from "./fictionNarrativeAgents";

const observation: FictionAgentObservation = {
  civilizationId: "fiction:civ/receiver", tick: 1, timeJulianYears: 0.5, stepJulianYears: 0.5,
  energy: 100, water: 100, received: [],
  ruleProposal: { action: { kind: "research" }, citedSignalIds: [] }, spacecraft: [],
};

const model = DEFAULT_DEEPSEEK_MODEL;
const config = { apiKey: "unit-test-secret", model };
const proposal = '{"action":{"kind":"research"},"citedSignalIds":[]}';
const now = () => new Date("2026-11-20T00:00:00Z");

function response(content = proposal) {
  return Response.json({
    model, choices: [{ message: { content } }],
    usage: { prompt_tokens: 8, completion_tokens: 6, total_tokens: 14 },
  });
}

async function usingFile(test: (path: string) => Promise<void>) {
  const directory = mkdtempSync(join(tmpdir(), "orbit-deepseek-"));
  const path = join(directory, "budget.sqlite");
  try {
    await test(path);
  } finally {
    rmSync(path, { force: true });
    rmdirSync(directory);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("DeepSeek provider", () => {
  it("sends only local resources and delivered observations, then stores usage and the reply durably", async () => {
    await usingFile(async path => {
      const ledger = new DeepSeekUsageLedger(path);
      try {
        const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
          expect(url).toBe("https://api.deepseek.com/chat/completions");
          expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer unit-test-secret");
          const body = JSON.parse(String(init?.body));
          expect(body.response_format).toEqual({ type: "json_object" });
          expect(body.thinking).toEqual({ type: "disabled" });
          expect(body.messages[1].content).toBe(buildDeepSeekPrompt(observation));
          expect(body.messages[1].content).not.toContain("ruleProposal");
          expect(String(init?.body)).not.toContain(config.apiKey);
          return response();
        });
        const result = await requestDeepSeekProposal(observation, config, { ledger, fetchImpl, now, runId: "run", requestId: "r1" });
        expect(fetchImpl).toHaveBeenCalledOnce();
        expect(result.record).toMatchObject({
          requestId: "r1", model, runId: "run", usage: { promptTokens: 8, completionTokens: 6, totalTokens: 14 },
          rawReply: proposal, promptSha256: deepSeekPromptSha256(observation),
        });
        expect(JSON.stringify(result)).not.toContain(config.apiKey);
      } finally { ledger.close(); }
      const read = new DatabaseSync(path, { readOnly: true });
      try {
        expect(read.prepare("SELECT charged_tokens,prompt_tokens,completion_tokens,raw_reply FROM requests").get())
          .toMatchObject({ charged_tokens: 14, prompt_tokens: 8, completion_tokens: 6, raw_reply: proposal });
      } finally { read.close(); }
    });
  });

  it("reserves for the whole run and monthly limits before invoking fetch", async () => {
    await usingFile(async path => {
      const ledger = new DeepSeekUsageLedger(path, 2_000_000, 2_000_000);
      const concurrent = new DeepSeekUsageLedger(path, 2_000_000, 2_000_000);
      let release!: (response: Response) => void;
      const pending = new Promise<Response>(resolve => { release = resolve; });
      const fetchImpl = vi.fn<typeof fetch>(async () => pending);
      const first = requestDeepSeekProposal(observation, config, { ledger, fetchImpl, now, runId: "r1", requestId: "turn-1" });
      try {
        await expect(requestDeepSeekProposal(observation, config, {
          ledger: concurrent, fetchImpl, now, runId: "r1", requestId: "turn-1",
        })).rejects.toMatchObject({ code: "request-unsettled" });
        await expect(requestDeepSeekProposal(observation, config, { ledger: concurrent, fetchImpl, now, runId: "r2" }))
          .rejects.toMatchObject({ code: "budget-exceeded", message: expect.stringContaining("monthly") });
        const december = () => new Date("2026-12-01T00:00:00Z");
        await expect(requestDeepSeekProposal(observation, config, { ledger: concurrent, fetchImpl, now: december, runId: "r1" }))
          .rejects.toMatchObject({ code: "budget-exceeded", message: expect.stringContaining("run") });
        expect(fetchImpl).toHaveBeenCalledOnce();
      } finally {
        release(response());
        try { await first; } finally { ledger.close(); concurrent.close(); }
      }
      const restarted = new DeepSeekUsageLedger(path, 2_000_000, 2_000_000);
      try {
        expect(restarted.snapshot("2026-11", "r1")).toMatchObject({ monthlyChargedTokens: 14, runChargedTokens: 14 });
        const forbiddenNetwork = vi.fn<typeof fetch>();
        const resume = { ledger: restarted, fetchImpl: forbiddenNetwork, now: () => new Date("2026-12-02T00:00:00Z"),
          runId: "r1", requestId: "turn-1" };
        expect(await requestDeepSeekProposal(observation, config, resume)).toEqual(await first);
        await expect(requestDeepSeekProposal({ ...observation, energy: 1 }, config, resume))
          .rejects.toMatchObject({ code: "invalid-request", status: 409 });
        await expect(requestDeepSeekProposal(observation, { ...config, maxOutputTokens: 5 }, resume))
          .rejects.toMatchObject({ code: "invalid-response" });
        expect(forbiddenNetwork).not.toHaveBeenCalled();
        expect(restarted.snapshot("2026-12", "r1")).toMatchObject({ monthlyChargedTokens: 0, runChargedTokens: 14 });
        await requestDeepSeekProposal(observation, config, { ledger: restarted, fetchImpl: async () => response(), now, runId: "r1" });
        expect(restarted.snapshot("2026-11", "r1")).toMatchObject({ monthlyChargedTokens: 28, runChargedTokens: 28 });
      } finally { restarted.close(); }
    });
  });

  it("retains the reservation across restart when billed usage is unknown", async () => {
    await usingFile(async path => {
      const ledger = new DeepSeekUsageLedger(path, 2_000_000, 2_000_000);
      try {
        await expect(requestDeepSeekProposal(observation, config, {
          ledger, fetchImpl: async () => { throw new Error("provider timeout"); }, now, runId: "run", requestId: "uncertain-turn",
        })).rejects.toMatchObject({ code: "upstream-error" });
        expect(ledger.snapshot("2026-11", "run").monthlyChargedTokens).toBe(1_048_576);
      } finally { ledger.close(); }
      const restarted = new DeepSeekUsageLedger(path, 2_000_000, 2_000_000);
      try {
        const fetchImpl = vi.fn<typeof fetch>();
        await expect(requestDeepSeekProposal(observation, config, {
          ledger: restarted, fetchImpl, now, runId: "run", requestId: "uncertain-turn",
        })).rejects.toMatchObject({ code: "request-unsettled", status: 409 });
        await expect(requestDeepSeekProposal(observation, config, { ledger: restarted, fetchImpl, now, runId: "run" }))
          .rejects.toMatchObject({ code: "budget-exceeded" });
        expect(fetchImpl).not.toHaveBeenCalled();
      } finally { restarted.close(); }
    });
  });

  it("checks both prompt messages during offline replay", async () => {
    const ledger = new DeepSeekUsageLedger(":memory:");
    try {
      const result = await requestDeepSeekProposal(observation, config, { ledger, fetchImpl: async () => response(), now, runId: "test" });
      const forbiddenNetwork = vi.fn<typeof fetch>();
      vi.stubGlobal("fetch", forbiddenNetwork);
      expect(replayDeepSeekProposal(result.record, deepSeekPromptSha256(observation)).proposalJson).toBe(proposal);
      expect(() => replayDeepSeekProposal(result.record, deepSeekPromptSha256({ ...observation, energy: 1 }))).toThrow(/prompt hash/);
      expect(forbiddenNetwork).not.toHaveBeenCalled();
    } finally { ledger.close(); }
  });
});

describe("local narrative route", () => {
  function post(body: object): Promise<Response> {
    return POST(new Request("http://127.0.0.1:3002/api/fiction/agent", { method: "POST", body: JSON.stringify(body) }));
  }

  it("reports a missing key and rejects client-supplied observations", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchImpl);
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    expect(await post({ civilizationId: observation.civilizationId, tick: 1 })).toMatchObject({ status: 503 });
    vi.stubEnv("DEEPSEEK_API_KEY", config.apiKey);
    expect(await post({ civilizationId: observation.civilizationId, tick: 1, observation })).toMatchObject({ status: 400 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("uses the server's turn for the prompt and rejects replies to undelivered signals", async () => {
    await usingFile(async path => {
      vi.stubEnv("DEEPSEEK_API_KEY", config.apiKey);
      vi.stubEnv("DEEPSEEK_MODEL", model);
      vi.stubEnv("DEEPSEEK_MAX_OUTPUT_TOKENS", "256");
      vi.stubEnv("SOLAR_SIM_AGENT_LEDGER_PATH", path);
      const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
        const { messages } = JSON.parse(String(init?.body));
        expect(JSON.parse(messages[1].content)).toMatchObject({ energy: expect.any(Number), received: [], civilizationId: observation.civilizationId });
        return response('{"action":{"kind":"broadcast","replyTo":["fiction:signal/a"]},"citedSignalIds":[]}');
      });
      vi.stubGlobal("fetch", fetchImpl);
      const result = await post({ civilizationId: observation.civilizationId, tick: 1 });
      expect(result.status).toBe(200);
      expect(await result.json()).toMatchObject({ validation: { rejection: "signal-not-delivered", decision: { action: "go-silent" } } });
      expect(fetchImpl).toHaveBeenCalledOnce();
    });
  });

  it("loads the clearly marked offline mock recording for the interface", async () => {
    const demo = await loadFictionNarrativeDemo();
    expect(demo.provider).toBe("mock");
    expect(demo.scripted.statistics).toMatchObject({ proposals: 48, rejected: 0 });
    expect(demo.model.statistics).toMatchObject({ proposals: 48, rejected: 3 });
    expect(demo.model.snapshots).toHaveLength(17);
  });

  it("loads the recorded DeepSeek run for all three civilizations without calling the API", async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    const recording = await loadFictionNarrativeDemo("deepseek");
    expect(recording.provider).toBe("deepseek");
    expect(recording.model.snapshots).toHaveLength(17);
    expect(recording.model.statistics).toMatchObject({
      proposals: 48, rejected: 0, usage: { totalTokens: 15_912 },
    });
    expect(recording.model.statistics.byCivilization.map(({ proposals }) => proposals)).toEqual([16, 16, 16]);
    expect(recording.providerTurns).toHaveLength(48);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
