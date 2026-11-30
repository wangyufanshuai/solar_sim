import {
  runFictionAgentGateway,
  scriptedFictionAgentProposer,
  type FictionAgentDecisionLog,
  type FictionAgentGatewayDemo,
  type FictionAgentGatewayResult,
  type FictionAgentObservation,
  type FictionAgentRejection,
  type FictionGatewayCraft,
} from "./fictionAgentGateway";
import { hanhaiCivilizationRunOptions } from "./fictionCivilizationReplay";
import type { DeepSeekRequestRecord, DeepSeekUsage } from "./fictionDeepSeekProvider";
import { loadFictionSignalDemo, type FictionCivilizationId } from "./fictionSignalReplay";
import { loadHourglassClimate } from "./hourglassClimate";

export const FICTION_NARRATIVE_SEED = 20261119;
export const FICTION_NARRATIVE_END_JULIAN_YEARS = 32;

const spacecraft: readonly FictionGatewayCraft[] = [{
  id: "fiction:craft/trial", ownerId: "fiction:civ/receiver", massKg: 1080, dryMassKg: 1000,
  ispSeconds: 320, maxImpulseKmPerSecond: 2, velocityKmPerSecond: [0, 0, 0],
}];

export async function loadFictionNarrativeScenario(
  seed = FICTION_NARRATIVE_SEED,
  { climateWindow = "full" }: { readonly climateWindow?: "full" | "narrative" } = {},
) {
  const [signalReplay, climate] = await Promise.all([loadFictionSignalDemo(), loadHourglassClimate(climateWindow)]);
  const options = hanhaiCivilizationRunOptions(signalReplay, climate, seed);
  return { options: { ...options, endJulianYears: FICTION_NARRATIVE_END_JULIAN_YEARS }, spacecraft };
}

/** Observe a turn reached by running the canonical scripted demo on the server. */
export async function readFictionNarrativeTurn(civilizationId: string, tick: number): Promise<FictionAgentObservation | null> {
  const { options, spacecraft } = await loadFictionNarrativeScenario();
  const limit = (options.endJulianYears - options.signalReplay.window.startJulianYears) / options.stepJulianYears!;
  if (!options.agents.some(agent => agent.id === civilizationId) || tick < 1 || tick > limit || !Number.isSafeInteger(tick)) return null;
  let matchingTurn: FictionAgentObservation | null = null;
  runFictionAgentGateway(options, spacecraft, turn => {
    if (turn.civilizationId === civilizationId && turn.tick === tick) matchingTurn = turn;
    return scriptedFictionAgentProposer(turn);
  });
  return matchingTurn;
}

export interface FictionNarrativeProviderTurn {
  readonly civilizationId: FictionCivilizationId;
  readonly tick: number;
  readonly record: DeepSeekRequestRecord;
}

interface RejectionStatistics {
  readonly proposals: number;
  readonly rejected: number;
  readonly rejectedFraction: number;
  readonly reasons: Partial<Record<FictionAgentRejection, number>>;
}

export interface FictionNarrativeRun extends FictionAgentGatewayDemo {
  readonly statistics: RejectionStatistics & {
    readonly byCivilization: readonly (RejectionStatistics & { readonly civilizationId: FictionCivilizationId })[];
    readonly usage: DeepSeekUsage;
  };
}

export interface FictionNarrativeComparison {
  readonly counterfactual: true;
  readonly provider: "mock" | "deepseek";
  readonly scripted: FictionNarrativeRun;
  readonly model: FictionNarrativeRun;
  readonly providerTurns: readonly FictionNarrativeProviderTurn[];
}

function rejections(entries: FictionAgentDecisionLog["entries"]): RejectionStatistics {
  const reasons: Partial<Record<FictionAgentRejection, number>> = {};
  let rejected = 0;
  for (const { rejection } of entries) {
    if (rejection === null) continue;
    reasons[rejection] = (reasons[rejection] ?? 0) + 1;
    rejected += 1;
  }
  return { proposals: entries.length, rejected, rejectedFraction: entries.length ? rejected / entries.length : 0, reasons };
}

export function summarizeFictionNarrativeRun(
  result: FictionAgentGatewayResult,
  initialSpacecraft: readonly FictionGatewayCraft[],
  providerTurns: readonly FictionNarrativeProviderTurn[],
): FictionNarrativeRun {
  const entries = result.log.entries;
  const totals = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  for (const { record } of providerTurns) {
    totals.promptTokens += record.usage.promptTokens;
    totals.completionTokens += record.usage.completionTokens;
    totals.totalTokens += record.usage.totalTokens;
  }
  return {
    counterfactual: true, window: result.replay.window, initialSpacecraft,
    finalSpacecraft: result.spacecraft, log: result.log, snapshots: result.replay.snapshots, events: result.replay.events,
    statistics: {
      ...rejections(entries), usage: totals,
      byCivilization: result.replay.agents.map(({ id }) => ({
        civilizationId: id, ...rejections(entries.filter(entry => entry.civilizationId === id)),
      })),
    },
  };
}

export async function loadFictionNarrativeDemo(
  provider: FictionNarrativeComparison["provider"] = "mock",
): Promise<FictionNarrativeComparison> {
  const { default: data } = provider === "deepseek"
    ? await import("../fixtures/fiction-narrative-deepseek.json")
    : await import("../fixtures/fiction-narrative-demo.json");
  return data as unknown as FictionNarrativeComparison;
}
