import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { FictionAgentObservation } from "./fictionAgentGateway";

export const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
export const DEFAULT_DEEPSEEK_MODEL = "deepseek-flash";
export const DEFAULT_DEEPSEEK_MONTHLY_TOKEN_LIMIT = 5_000_000_000;
export const DEFAULT_DEEPSEEK_RUN_TOKEN_LIMIT = 2_000_000;

// The documented 1M context caps prompt plus completion. Reserve the full
// context before sending because the provider tokenizes the chat framing.
const REQUEST_TOKEN_BOUND = 1_048_576;
const MAX_OUTPUT_TOKENS = 393_216;
const TEXT_MODELS = new Set(["deepseek-flash", "deepseek-v4-flash", "deepseek-v4-pro"]);

export interface DeepSeekUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
}

interface DeepSeekRequestIdentity {
  readonly requestId: string;
  readonly runId: string;
  readonly month: string;
  readonly requestedModel: string;
  readonly promptSha256: string;
  readonly createdAt: string;
}

export interface DeepSeekRequestRecord extends DeepSeekRequestIdentity {
  readonly model: string;
  readonly usage: DeepSeekUsage;
  readonly rawReply: string;
}

export interface DeepSeekProposalResult {
  readonly proposalJson: string;
  readonly record: DeepSeekRequestRecord;
  readonly usage: DeepSeekUsage;
}

export interface DeepSeekProviderConfig {
  readonly apiKey: string;
  readonly model: string;
  readonly maxOutputTokens?: number;
}

interface DeepSeekProviderDependencies {
  readonly ledger: DeepSeekUsageLedger;
  readonly runId: string;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => Date;
  readonly requestId?: string;
}

export class DeepSeekProviderError extends Error {
  constructor(
    readonly code: "missing-api-key" | "invalid-request" | "budget-exceeded" | "request-unsettled" | "upstream-error" | "invalid-response",
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "DeepSeekProviderError";
  }
}

function sumUsage(db: DatabaseSync, column: "month" | "run_id", key: string): number {
  const statement = column === "month"
    ? db.prepare("SELECT COALESCE(SUM(charged_tokens), 0) AS tokens FROM requests WHERE month = ?")
    : db.prepare("SELECT COALESCE(SUM(charged_tokens), 0) AS tokens FROM requests WHERE run_id = ?");
  return Number(statement.get(key)?.tokens);
}

export class DeepSeekUsageLedger {
  private readonly db: DatabaseSync;

  constructor(
    path: string,
    readonly monthlyLimit = DEFAULT_DEEPSEEK_MONTHLY_TOKEN_LIMIT,
    readonly runLimit = DEFAULT_DEEPSEEK_RUN_TOKEN_LIMIT,
  ) {
    if (![monthlyLimit, runLimit].every(limit => Number.isSafeInteger(limit) && limit > 0)) {
      throw new RangeError("DeepSeek token limits must be positive integers");
    }
    this.db = new DatabaseSync(path, { timeout: 5_000 });
    this.db.exec([
      "CREATE TABLE IF NOT EXISTS requests (",
      " request_id TEXT PRIMARY KEY, run_id TEXT NOT NULL, month TEXT NOT NULL,",
      " created_at TEXT NOT NULL, prompt_sha256 TEXT NOT NULL, requested_model TEXT NOT NULL,",
      " charged_tokens INTEGER NOT NULL, prompt_tokens INTEGER, completion_tokens INTEGER,",
      " model TEXT, raw_reply TEXT",
      ");",
      "CREATE INDEX IF NOT EXISTS requests_by_month ON requests (month);",
      "CREATE INDEX IF NOT EXISTS requests_by_run ON requests (run_id);",
    ].join("\n"));
  }

  close(): void {
    this.db.close();
  }

  private readPreviousRequest(request: DeepSeekRequestIdentity): DeepSeekRequestRecord | null {
    const row = this.db.prepare("SELECT * FROM requests WHERE request_id = ?").get(request.requestId);
    if (!row) return null;
    if (row.run_id !== request.runId || row.prompt_sha256 !== request.promptSha256 || row.requested_model !== request.requestedModel) {
      throw new DeepSeekProviderError("invalid-request", "The recorded request uses a different run, prompt or model", 409);
    }
    if (row.prompt_tokens === null) {
      throw new DeepSeekProviderError("request-unsettled", "This turn already has a request with unknown usage", 409);
    }
    if (typeof row.created_at !== "string" || typeof row.month !== "string" ||
        typeof row.model !== "string" || typeof row.raw_reply !== "string") {
      throw new DeepSeekProviderError("invalid-response", "The recorded reply is incomplete", 502);
    }
    const usage = usageFromResponse({
      prompt_tokens: row.prompt_tokens, completion_tokens: row.completion_tokens, total_tokens: row.charged_tokens,
    });
    return { ...request, createdAt: row.created_at, month: row.month, usage, model: row.model, rawReply: row.raw_reply };
  }

  reserve(request: DeepSeekRequestIdentity): DeepSeekRequestRecord | null {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const previous = this.readPreviousRequest(request);
      if (previous) {
        this.db.exec("COMMIT");
        return previous;
      }
      if (sumUsage(this.db, "month", request.month) + REQUEST_TOKEN_BOUND > this.monthlyLimit) {
        throw new DeepSeekProviderError("budget-exceeded", "DeepSeek monthly token budget exceeded", 429);
      }
      if (sumUsage(this.db, "run_id", request.runId) + REQUEST_TOKEN_BOUND > this.runLimit) {
        throw new DeepSeekProviderError("budget-exceeded", "DeepSeek run token budget exceeded", 429);
      }
      this.db.prepare([
        "INSERT INTO requests (request_id, run_id, month, created_at, prompt_sha256, requested_model, charged_tokens)",
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
      ].join(" ")).run(request.requestId, request.runId, request.month, request.createdAt,
        request.promptSha256, request.requestedModel, REQUEST_TOKEN_BOUND);
      this.db.exec("COMMIT");
      return null;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  complete(record: DeepSeekRequestRecord): void {
    const { usage } = record;
    const update = this.db.prepare([
      "UPDATE requests SET charged_tokens = ?, prompt_tokens = ?, completion_tokens = ?, model = ?, raw_reply = ?",
      "WHERE request_id = ? AND prompt_tokens IS NULL",
    ].join(" ")).run(usage.totalTokens, usage.promptTokens, usage.completionTokens, record.model, record.rawReply, record.requestId);
    if (update.changes !== 1) throw new Error("DeepSeek request reservation was not pending");
  }

  snapshot(month: string, runId: string) {
    return {
      month, monthlyLimit: this.monthlyLimit, runLimit: this.runLimit,
      monthlyChargedTokens: sumUsage(this.db, "month", month), runChargedTokens: sumUsage(this.db, "run_id", runId),
    };
  }
}

export function openDeepSeekUsageLedger(): DeepSeekUsageLedger {
  const path = resolve(process.env.SOLAR_SIM_AGENT_LEDGER_PATH ?? "output/fiction-agent/deepseek.sqlite");
  mkdirSync(dirname(path), { recursive: true });
  return new DeepSeekUsageLedger(path);
}

export function readDeepSeekServerConfig(): DeepSeekProviderConfig {
  const maxOutputTokens = process.env.DEEPSEEK_MAX_OUTPUT_TOKENS;
  return {
    apiKey: process.env.DEEPSEEK_API_KEY?.trim() ?? "",
    model: process.env.DEEPSEEK_MODEL?.trim() || DEFAULT_DEEPSEEK_MODEL,
    maxOutputTokens: maxOutputTokens === undefined ? undefined : Number(maxOutputTokens),
  };
}

const SYSTEM_PROMPT = [
  "You propose one action for a fictional civilization. Use only the received signals and resources in this turn.",
  'Return exactly one JSON object such as {"action":{"kind":"research"},"citedSignalIds":[]}.',
  'Action options: {"kind":"research"}, {"kind":"go-silent"},',
  '{"kind":"broadcast","replyTo":["a received signal ID"]},',
  'or {"kind":"maneuver","craftId":"one of your craft IDs","deltaVKmPerSecond":[0.1,0,0]}.',
  "Research costs min(1, stepJulianYears) energy. Broadcasting costs 5 energy per recipient.",
  "Cite only IDs in received. Proposals are checked by the simulation before they take effect.",
].join(" ");

export function buildDeepSeekPrompt(observation: FictionAgentObservation): string {
  const { civilizationId, tick, timeJulianYears, stepJulianYears, energy, water, received, spacecraft, probeOperations } = observation;
  return JSON.stringify({ civilizationId, tick, timeJulianYears, stepJulianYears, energy, water, received, spacecraft, probeOperations });
}

function buildMessages(observation: FictionAgentObservation) {
  const launchOption = ' If probeOperations is present, you may also propose {"kind":"launch-probe","probeId":"a fleet ID","destinationId":"a listed destination ID"}. The simulation computes the trajectory and budgets.';
  return [
    { role: "system", content: observation.probeOperations ? SYSTEM_PROMPT + launchOption : SYSTEM_PROMPT },
    { role: "user", content: buildDeepSeekPrompt(observation) },
  ];
}

function hashMessages(messages: ReturnType<typeof buildMessages>): string {
  return createHash("sha256").update(JSON.stringify(messages), "utf8").digest("hex");
}

export function deepSeekPromptSha256(observation: FictionAgentObservation): string {
  return hashMessages(buildMessages(observation));
}

function usageFromResponse(value: unknown): DeepSeekUsage {
  const usage = value as { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown } | null;
  const promptTokens = usage?.prompt_tokens, completionTokens = usage?.completion_tokens, totalTokens = usage?.total_tokens;
  if (typeof promptTokens !== "number" || typeof completionTokens !== "number" || typeof totalTokens !== "number" ||
      ![promptTokens, completionTokens, totalTokens].every(count => Number.isSafeInteger(count) && count >= 0) ||
      promptTokens + completionTokens !== totalTokens) {
    throw new DeepSeekProviderError("invalid-response", "DeepSeek returned invalid token usage", 502);
  }
  return { promptTokens, completionTokens, totalTokens };
}

function checkedProposal(record: DeepSeekRequestRecord, maxOutputTokens: number): DeepSeekProposalResult {
  const { usage } = record;
  if (usage.totalTokens > REQUEST_TOKEN_BOUND || usage.completionTokens > maxOutputTokens) {
    throw new DeepSeekProviderError("invalid-response", "DeepSeek reported token usage beyond the documented request limits", 502);
  }
  return { proposalJson: record.rawReply, record, usage };
}

export async function requestDeepSeekProposal(
  observation: FictionAgentObservation,
  config: DeepSeekProviderConfig,
  dependencies: DeepSeekProviderDependencies,
): Promise<DeepSeekProposalResult> {
  if (!config.apiKey) {
    throw new DeepSeekProviderError("missing-api-key", "DEEPSEEK_API_KEY is not configured on the server", 503);
  }
  const maxOutputTokens = config.maxOutputTokens ?? 768;
  if (!TEXT_MODELS.has(config.model) || !Number.isSafeInteger(maxOutputTokens) ||
      maxOutputTokens < 1 || maxOutputTokens > MAX_OUTPUT_TOKENS) {
    throw new DeepSeekProviderError("invalid-request", "Configure a supported DeepSeek text model and output token limit", 400);
  }
  const messages = buildMessages(observation);
  const createdAt = (dependencies.now ?? (() => new Date()))().toISOString();
  const request = {
    requestId: dependencies.requestId ?? randomUUID(), runId: dependencies.runId,
    month: createdAt.slice(0, 7), requestedModel: config.model, createdAt, promptSha256: hashMessages(messages),
  };
  const previous = dependencies.ledger.reserve(request);
  if (previous) return checkedProposal(previous, maxOutputTokens);
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(DEFAULT_DEEPSEEK_BASE_URL + "/chat/completions", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(90_000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.apiKey },
      body: JSON.stringify({
        model: config.model, messages, temperature: 0, max_tokens: maxOutputTokens,
        thinking: { type: "disabled" }, response_format: { type: "json_object" },
      }),
    });
  } catch {
    throw new DeepSeekProviderError("upstream-error", "DeepSeek request did not return a response", 502);
  }
  if (!response.ok) throw new DeepSeekProviderError("upstream-error", "DeepSeek request failed with HTTP " + response.status, 502);
  let payload: { model?: unknown; choices?: { message?: { content?: unknown } }[]; usage?: unknown } | null;
  try {
    payload = await response.json();
  } catch {
    throw new DeepSeekProviderError("invalid-response", "DeepSeek response was not valid JSON", 502);
  }
  const usage = usageFromResponse(payload?.usage);
  const content = Array.isArray(payload?.choices) ? payload.choices[0]?.message?.content : null;
  const returnedModel = typeof payload?.model === "string" ? payload.model : config.model;
  const record = {
    ...request, usage,
    model: returnedModel.includes(config.apiKey) ? config.model : returnedModel,
    rawReply: typeof content === "string" && !content.includes(config.apiKey) ? content : "",
  };
  dependencies.ledger.complete(record);
  return checkedProposal(record, maxOutputTokens);
}

export function replayDeepSeekProposal(record: DeepSeekRequestRecord, expectedPromptSha256: string): DeepSeekProposalResult {
  if (record.promptSha256 !== expectedPromptSha256) {
    throw new RangeError("Recorded DeepSeek reply does not match the prompt hash");
  }
  return { proposalJson: record.rawReply, record, usage: record.usage };
}
