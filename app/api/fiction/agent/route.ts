import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  DeepSeekProviderError,
  openDeepSeekUsageLedger,
  readDeepSeekServerConfig,
  requestDeepSeekProposal,
} from "../../../lib/fiction/sim/fictionDeepSeekProvider";
import { validateFictionAgentProposal } from "../../../lib/fiction/sim/fictionAgentGateway";
import { readFictionNarrativeTurn } from "../../../lib/fiction/sim/fictionNarrativeAgents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "local-demo-only" }, { status: 404 });
  }
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) {
    return NextResponse.json({ error: "invalid-origin" }, { status: 403 });
  }
  const config = readDeepSeekServerConfig();
  if (!config.apiKey) {
    return NextResponse.json({
      error: "deepseek-api-key-missing", message: "DEEPSEEK_API_KEY is not configured on the server",
    }, { status: 503 });
  }
  let body: { civilizationId?: unknown; tick?: unknown } | null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid-json" }, { status: 400 });
  }
  if (typeof body?.civilizationId !== "string" || typeof body.tick !== "number" || Object.keys(body).length !== 2) {
    return NextResponse.json({ error: "expected-turn-selector", message: "Supply civilizationId and tick" }, { status: 400 });
  }
  try {
    const observation = await readFictionNarrativeTurn(body.civilizationId, body.tick);
    if (!observation) return NextResponse.json({ error: "unknown-turn" }, { status: 400 });
    const ledger = openDeepSeekUsageLedger();
    try {
      const result = await requestDeepSeekProposal(observation, config, { ledger, runId: randomUUID() });
      const { rawReply: _rawReply, ...record } = result.record;
      const validation = validateFictionAgentProposal(observation, result.proposalJson);
      return NextResponse.json({
        proposalJson: result.proposalJson, record, usage: result.usage,
        validation: { ...validation, decision: { ...validation.decision, replies: [...validation.decision.replies] } },
      });
    } finally {
      ledger.close();
    }
  } catch (error) {
    if (error instanceof DeepSeekProviderError) return NextResponse.json({ error: error.code, message: error.message }, { status: error.status });
    return NextResponse.json({ error: "deepseek-request-failed", message: "DeepSeek request failed" }, { status: 502 });
  }
}
