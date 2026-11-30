import { replayFictionAgentDecisionLog, type FictionAgentDecisionLog } from "./fictionAgentGateway";
import { loadFictionNarrativeScenario } from "./fictionNarrativeAgents";
import type { FictionProbeVehicle } from "./fictionProbe";
import { createFictionTimeline, loadFictionTimelineOrbitSampler } from "./fictionTimeline";

export interface FictionProbeDemo {
  readonly counterfactual: true;
  readonly probeFleet: readonly FictionProbeVehicle[];
  readonly log: FictionAgentDecisionLog;
}

export async function loadFictionProbeDemo(): Promise<FictionProbeDemo> {
  const { default: fixture } = await import("../fixtures/fiction-probe-demo.json");
  return fixture as unknown as FictionProbeDemo;
}

export async function replayFictionProbeDemo(
  demo?: FictionProbeDemo,
  options?: Parameters<typeof loadFictionNarrativeScenario>[1],
) {
  const recording = demo ?? await loadFictionProbeDemo();
  if (recording.counterfactual !== true) throw new RangeError("Expected a counterfactual probe recording");
  const scenario = await loadFictionNarrativeScenario(recording.log.seed, options);
  return replayFictionAgentDecisionLog({ ...scenario.options, probeFleet: recording.probeFleet }, scenario.spacecraft, recording.log);
}

export async function loadFictionProbeTimeline() {
  const [orbit, run] = await Promise.all([
    loadFictionTimelineOrbitSampler(), replayFictionProbeDemo(undefined, { climateWindow: "narrative" }),
  ]);
  return createFictionTimeline(orbit, run.replay, run.log);
}
