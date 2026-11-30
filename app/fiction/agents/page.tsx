import type { Metadata } from "next";
import { loadFictionNarrativeDemo, type FictionNarrativeComparison } from "../../lib/fiction/sim/fictionNarrativeAgents";
import AgentsReplay, { type ReplayData } from "./AgentsReplay";

export const metadata: Metadata = {
  title: "文明决策回放 | Orbit Atlas",
  description: "逐回合对比三个虚构文明的脚本行动和 DeepSeek 录制，查看提议、裁决与实际执行。",
};

function toReplayData(recording: FictionNarrativeComparison): ReplayData {
  const { scripted, model, providerTurns } = recording;
  return {
    seed: model.log.seed,
    frames: model.snapshots.map(({ tick, timeJulianYears }) => ({ tick, timeJulianYears })),
    civilizations: model.statistics.byCivilization.map(({ civilizationId }) => civilizationId),
    scripted: { entries: scripted.log.entries, statistics: scripted.statistics },
    model: { entries: model.log.entries, statistics: model.statistics },
    modelName: providerTurns[0]?.record.model ?? "DeepSeek",
    providerTurns: providerTurns.map(({ civilizationId, tick, record }) => ({
      civilizationId, tick, rawReply: record.rawReply, promptSha256: record.promptSha256,
      totalTokens: record.usage.totalTokens,
    })),
  };
}

export default async function AgentsPage() {
  const [deepseek, mock] = await Promise.all([
    loadFictionNarrativeDemo("deepseek"),
    loadFictionNarrativeDemo("mock"),
  ]);

  return <AgentsReplay recordings={{ deepseek: toReplayData(deepseek), mock: toReplayData(mock) }} />;
}
