/** Fictional decisions are displayed from the stored X3 logs at their original ticks. */
"use client";

import Link from "next/link";
import { useState } from "react";
import { siteName } from "../../components/fiction/signalsDisplay";
import type { FictionAgentDecisionEntry, FictionAgentRejection } from "../../lib/fiction/sim/fictionAgentGateway";
import type { FictionNarrativeComparison, FictionNarrativeRun } from "../../lib/fiction/sim/fictionNarrativeAgents";
import type { FictionCivilizationId } from "../../lib/fiction/sim/fictionSignalReplay";
import styles from "./AgentsReplay.module.css";

type Provider = FictionNarrativeComparison["provider"];
type Statistics = FictionNarrativeRun["statistics"];

type Run = {
  readonly entries: readonly FictionAgentDecisionEntry[];
  readonly statistics: Statistics;
};

type ProviderTurn = {
  readonly civilizationId: FictionCivilizationId;
  readonly tick: number;
  readonly rawReply: string;
  readonly promptSha256: string;
  readonly totalTokens: number;
};

export type ReplayData = {
  readonly seed: number;
  readonly frames: readonly { tick: number; timeJulianYears: number }[];
  readonly civilizations: readonly FictionCivilizationId[];
  readonly scripted: Run;
  readonly model: Run;
  readonly modelName: string;
  readonly providerTurns: readonly ProviderTurn[];
};

const ACTION = { research: "研究", broadcast: "广播", "go-silent": "静默", maneuver: "飞船机动" } as const;
const REJECTION: Record<FictionAgentRejection, string> = {
  "invalid-json-or-schema": "提议格式不符合接口",
  "unsupported-observation": "引用了本文明不可见的观测",
  "signal-not-delivered": "要回复的信号尚未送达",
  "invalid-reply": "回复对象无效或重复",
  "insufficient-energy": "能量不足",
  "craft-unavailable": "飞船不可用或不归本文明控制",
  "delta-v-limit": "超过机动 Δv 上限",
  "light-speed-limit": "速度达到或超过光速",
  "insufficient-fuel": "推进剂不足",
};

const number = new Intl.NumberFormat("en-US");
const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 2 });
const year = (value: number) => "T+" + value.toLocaleString("zh-CN", { maximumFractionDigits: 3 });

function proposalKind(json: string | null): string {
  if (json) {
    try {
      const parsed = JSON.parse(json) as { action?: { kind?: unknown } } | null;
      if (typeof parsed?.action?.kind === "string") return parsed.action.kind;
    } catch {
      // The stored rejection still describes malformed proposals.
    }
  }
  return "";
}

function RunSummary({ label, source, run, simulated }: {
  label: string; source: "scripted" | "model"; run: Run; simulated?: boolean;
}) {
  const { proposals, rejected, rejectedFraction, usage } = run.statistics;
  return (
    <div className={styles.summary} data-testid={"agents-summary-" + source} data-proposals={proposals} data-rejected={rejected}
      data-input={usage.promptTokens} data-output={usage.completionTokens}>
      <h2>{label}</h2>
      <p className={styles.metric}><strong>{rejected} / {proposals}</strong><span>被物理拒绝 · {percent.format(rejectedFraction)}</span></p>
      {source === "model" && <p className={styles.muted}>
        {simulated ? "模拟用量" : "录制用量"} {number.format(usage.totalTokens)} tokens（输入 {number.format(usage.promptTokens)}，输出 {number.format(usage.completionTokens)}）
      </p>}
    </div>
  );
}

function Decision({ label, source, entry, turn }: {
  label: string; source: "scripted" | "model"; entry: FictionAgentDecisionEntry; turn?: ProviderTurn;
}) {
  const proposal = proposalKind(entry.proposalJson);
  const proposedAction = Object.hasOwn(ACTION, proposal) ? ACTION[proposal as keyof typeof ACTION] : "无法识别";
  const rejected = entry.outcome === "rejected";
  return (
    <div className={styles.decision} data-testid="agents-decision" data-source={source} data-proposal={proposal}
      data-outcome={entry.outcome} data-execution={entry.maneuver ? "maneuver" : entry.civilizationAction}
      data-rejection={entry.rejection ?? ""} data-reply-count={entry.replies.length}>
      <div className={styles.decisionHeader}>
        <h4>{label}</h4>
        <span className={styles.verdict} data-rejected={rejected}>{rejected ? "被物理拒绝" : "通过校验"}</span>
      </div>
      <dl className={styles.decisionActions}>
        <div><dt>提议</dt><dd>{proposedAction}</dd></div>
        <div><dt>执行</dt><dd>{entry.maneuver ? ACTION.maneuver : ACTION[entry.civilizationAction]}{entry.replies.length > 0 ? " · " + entry.replies.length + " 条回复" : ""}</dd></div>
      </dl>
      {entry.rejection && <p className={styles.reason}>{REJECTION[entry.rejection]}</p>}
      {(turn || entry.proposalJson) && (
        <details className={styles.details}>
          <summary>{turn ? "原始回复" : "提议 JSON"}</summary>
          <pre>{turn?.rawReply ?? entry.proposalJson}</pre>
          {turn && <p className={styles.muted} title={turn.promptSha256}>
            {number.format(turn.totalTokens)} tokens · 提示词 SHA-256 <code>{turn.promptSha256.slice(0, 12)}</code>
          </p>}
        </details>
      )}
    </div>
  );
}

export default function AgentsReplay({ recordings }: { recordings: Record<Provider, ReplayData> }) {
  const [provider, setProvider] = useState<Provider>("deepseek");
  const [tick, setTick] = useState(recordings.deepseek.frames[1]?.tick ?? 0);
  const replay = recordings[provider];
  const { frames, scripted, model } = replay;
  const frame = frames.find(row => row.tick === tick) ?? frames[0]!;
  const modelLabel = provider === "mock" ? "模拟提议者" : "DeepSeek 实录";
  const rejectedTicks = new Set([...scripted.entries, ...model.entries]
    .filter(entry => entry.outcome === "rejected").map(entry => entry.tick));
  const nextRejected = frames.find(row => row.tick > frame.tick && rejectedTicks.has(row.tick))
    ?? frames.find(row => rejectedTicks.has(row.tick));

  return (
    <main className={styles.main} data-testid="agents-replay" data-provider={provider}>
      <div className={styles.content}>
        <div className={styles.topLine}>
          <nav className={styles.nav} aria-label="站点导航">
            <Link href="/" prefetch={false}>Orbit Atlas</Link>
            <Link href="/fiction/signals" prefetch={false}>光速信号</Link>
          </nav>
          <span className={styles.badge} data-testid="fiction-badge">虚构 · 反事实参数</span>
        </div>

        <div className={styles.scrollBody} data-testid="agents-scroll">
          <header className={styles.header}>
            <div>
              <h1>文明决策回放</h1>
              <p className={styles.muted}>种子 {replay.seed} · {frames[0]!.timeJulianYears}–{frames.at(-1)!.timeJulianYears} 儒略年</p>
            </div>
            <div className={styles.switch} role="group" aria-label="回放来源">
              <button type="button" aria-pressed={provider === "deepseek"} onClick={() => setProvider("deepseek")}>DeepSeek 实录</button>
              <button type="button" aria-pressed={provider === "mock"} onClick={() => setProvider("mock")}>模拟样例</button>
            </div>
          </header>

          <div className={styles.summaries}>
            <RunSummary label="确定性脚本" source="scripted" run={scripted} />
            <RunSummary label={provider === "deepseek" ? replay.modelName : modelLabel} source="model" run={model} simulated={provider === "mock"} />
          </div>

          <section className={styles.timeline} aria-labelledby="agents-timeline-title">
            <div className={styles.sectionHeader}>
              <div>
                <h2 id="agents-timeline-title">决策时间线</h2>
                <p role="status" className={styles.time} data-testid="agents-time" data-tick={frame.tick} data-year={frame.timeJulianYears}>
                  {year(frame.timeJulianYears)} 儒略年
                </p>
              </div>
              <button type="button" disabled={!nextRejected} onClick={() => { if (nextRejected) setTick(nextRejected.tick); }}>
                下一次拒绝
              </button>
            </div>
            <div className={styles.ticks} role="group" aria-label="选择回合">
              {frames.map(row => (
                <button key={row.tick} type="button" aria-pressed={row.tick === frame.tick}
                  aria-label={year(row.timeJulianYears) + " 儒略年" + (rejectedTicks.has(row.tick) ? "，有拒绝" : "")}
                  data-testid="agents-tick" data-tick={row.tick} data-rejected={rejectedTicks.has(row.tick)}
                  onClick={() => setTick(row.tick)}>
                  <span>{row.timeJulianYears}</span>
                  <span aria-hidden="true" className={styles.tickMark}>{rejectedTicks.has(row.tick) ? "×" : "·"}</span>
                </button>
              ))}
            </div>
          </section>

          <section className={styles.comparison} aria-label="同一时刻的文明决策">
            {frame.tick === 0 ? <p className={styles.empty}>初始帧 · 文明尚未提出行动。</p> : replay.civilizations.map(id => {
              const fromScript = scripted.entries.find(entry => entry.tick === frame.tick && entry.civilizationId === id);
              const fromModel = model.entries.find(entry => entry.tick === frame.tick && entry.civilizationId === id);
              const turn = replay.providerTurns.find(record => record.tick === frame.tick && record.civilizationId === id);
              return (
                <article className={styles.civilization} key={id} data-testid="agents-civilization" data-civilization={id}>
                  <h3>{id === "fiction:civ/receiver" ? "旱海" : siteName(id)}</h3>
                  {fromScript && <Decision label="脚本" source="scripted" entry={fromScript} />}
                  {fromModel && <Decision label={modelLabel} source="model" entry={fromModel} turn={turn} />}
                </article>
              );
            })}
          </section>
        </div>
      </div>
    </main>
  );
}
