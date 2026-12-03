import { SPEED_OF_LIGHT_M_PER_S, STANDARD_GRAVITY_M_PER_S2 } from "../../flight/relativisticFlight";
import {
  fictionActionEnergy,
  runFictionCivilizationReplay,
  runFictionCivilizationReplayAsync,
  type FictionCivilizationDecision,
  type FictionCivilizationDecisionTurn,
  type FictionCivilizationReplay,
  type FictionCivilizationRunOptions,
} from "./fictionCivilizationReplay";
import type { FictionVector3 } from "./fictionReplayContract";
import {
  adjudicateFictionProbeLaunch, validateFictionProbeVehicle,
  type FictionProbeFlight, type FictionProbeOperations, type FictionProbeVehicle,
} from "./fictionProbe";
import type { FictionCivilizationId, FictionSignalId } from "./fictionSignalReplay";

export interface FictionGatewayCraft {
  readonly id: string;
  readonly ownerId: FictionCivilizationId;
  readonly massKg: number;
  readonly dryMassKg: number;
  readonly ispSeconds: number;
  readonly maxImpulseKmPerSecond: number;
  readonly velocityKmPerSecond: FictionVector3;
}

type ProposedAction =
  | { readonly kind: "research" | "go-silent" }
  | { readonly kind: "broadcast"; readonly replyTo: readonly string[] }
  | { readonly kind: "maneuver"; readonly craftId: string; readonly deltaVKmPerSecond: FictionVector3 }
  | { readonly kind: "launch-probe"; readonly probeId: string; readonly destinationId: string };

interface Proposal {
  readonly action: ProposedAction;
  readonly citedSignalIds: readonly string[];
}

export interface FictionAgentObservation extends Omit<FictionCivilizationDecisionTurn, "ruleDecision"> {
  readonly ruleProposal: Proposal;
  readonly spacecraft: readonly FictionGatewayCraft[];
  readonly probeOperations?: FictionProbeOperations;
}

export type FictionAgentRejection = "invalid-json-or-schema" | "unsupported-observation" | "signal-not-delivered" |
  "invalid-reply" | "insufficient-energy" | "craft-unavailable" | "delta-v-limit" | "light-speed-limit" | "insufficient-fuel";

interface Execution {
  readonly decision: FictionCivilizationDecision;
  readonly maneuver?: { readonly fuelConsumedKg: number; readonly craftAfter: FictionGatewayCraft };
  readonly launchedProbe?: FictionProbeFlight;
}

export interface FictionAgentDecisionEntry {
  readonly tick: number;
  readonly timeJulianYears: number;
  readonly civilizationId: FictionCivilizationId;
  readonly proposalJson: string | null;
  readonly outcome: "accepted" | "rejected";
  readonly rejection: FictionAgentRejection | null;
  readonly civilizationAction: FictionCivilizationDecision["action"];
  readonly replies: readonly { readonly recipientId: FictionCivilizationId; readonly signalId: FictionSignalId }[];
  readonly maneuver?: Execution["maneuver"];
  readonly launchedProbe?: FictionProbeFlight;
}

export interface FictionAgentDecisionLog {
  readonly counterfactual: true;
  readonly seed: number;
  readonly policy: "x3-scripted" | "x3-external";
  readonly entries: readonly FictionAgentDecisionEntry[];
}

export interface FictionAgentGatewayResult {
  readonly replay: FictionCivilizationReplay;
  readonly log: FictionAgentDecisionLog;
  readonly spacecraft: readonly FictionGatewayCraft[];
  readonly probeFlights?: readonly FictionProbeFlight[];
}

export interface FictionAgentRunOptions extends FictionCivilizationRunOptions {
  readonly probeFleet?: readonly FictionProbeVehicle[];
}

type FictionAgentProposer = (observation: FictionAgentObservation) => unknown;

const SILENT: FictionCivilizationDecision = { action: "go-silent", replies: new Map() };
const LIGHT_SPEED_KM_PER_SECOND = SPEED_OF_LIGHT_M_PER_S / 1000;
const MAX_PROPOSAL_JSON_LENGTH = 65_536;
const MAX_REPLAY_ULPS = BigInt(4);
// Outputs of expm1, asinh, sinh or tanh and the values computed from them.
const TRANSCENDENTAL_REPLAY_FIELDS = new Set([
  ".maneuver.fuelConsumedKg", ".maneuver.craftAfter.massKg",
  ".launchedProbe.flipAtJulianYears", ".launchedProbe.arrivalAtJulianYears",
  ".launchedProbe.coordinateDurationS", ".launchedProbe.properDurationS", ".launchedProbe.peakBeta",
  ".launchedProbe.deltaRapidity", ".launchedProbe.deltaVRapidityMPerSec", ".launchedProbe.logMassRatio",
  ".launchedProbe.launchBeamEnergyJ", ".launchedProbe.launchBeamPeakPowerW",
  ".launchedProbe.brakeBeamEnergyJ", ".launchedProbe.firstBrakeEmissionJulianYears",
]);

function withinReplayUlps(a: number, b: number): boolean {
  const view = new DataView(new ArrayBuffer(16));
  view.setFloat64(0, Math.abs(a));
  view.setFloat64(8, Math.abs(b));
  // Use signed magnitudes so -0 and +0 are the same point in the ordering.
  const left = view.getBigUint64(0) * BigInt(a < 0 ? -1 : 1);
  const right = view.getBigUint64(8) * BigInt(b < 0 ? -1 : 1);
  const distance = left - right;
  return distance >= -MAX_REPLAY_ULPS && distance <= MAX_REPLAY_ULPS;
}

/** Match the recorded decision and its inputs exactly, allowing rounding only in named outputs. */
function decisionLogEntryMatches(recorded: FictionAgentDecisionEntry, recomputed: FictionAgentDecisionEntry): boolean {
  const pulse = recomputed.launchedProbe?.propulsion === "nuclear-pulse";
  function match(a: unknown, b: unknown, path: string): boolean {
    if (typeof a === "number" && typeof b === "number") {
      if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
      if (a === b) return true;
      // A sail's arrival mass and zero propellant consumption are inputs, not rounded outputs.
      const pulseMass = pulse && (path === ".launchedProbe.arrivalMassKg" || path === ".launchedProbe.fuelConsumedKg");
      return (pulseMass || TRANSCENDENTAL_REPLAY_FIELDS.has(path)) && withinReplayUlps(a, b);
    }
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
    if (Array.isArray(a) ? !Array.isArray(b) || a.length !== b.length : Array.isArray(b)) return false;
    const expected = b as Record<string, unknown>;
    const actual = a as Record<string, unknown>;
    const keys = Object.keys(expected);
    return Object.keys(actual).length === keys.length &&
      keys.every(key => Object.hasOwn(actual, key) && match(actual[key], expected[key], path + "." + key));
  }
  return match(recorded, recomputed, "");
}

function boundedProposalJson(reply: unknown): string | null {
  return typeof reply === "string" && reply.length <= MAX_PROPOSAL_JSON_LENGTH ? reply : null;
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === "string" && item.length > 0) &&
    new Set(value).size === value.length;
}

function vector(value: unknown): value is FictionVector3 {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
}

function parseProposal(raw: string | null): Proposal | null {
  if (raw === null) return null;
  let contents: unknown;
  try { contents = JSON.parse(raw); } catch { return null; }
  if (!object(contents) || !hasKeys(contents, ["action", "citedSignalIds"]) ||
      !strings(contents.citedSignalIds) || !object(contents.action)) return null;
  const { action, citedSignalIds } = contents;
  switch (action.kind) {
    case "research":
    case "go-silent":
      return hasKeys(action, ["kind"]) ? { action: { kind: action.kind }, citedSignalIds } : null;
    case "broadcast":
      return hasKeys(action, ["kind", "replyTo"]) && strings(action.replyTo) && action.replyTo.length > 0
        ? { action: { kind: "broadcast", replyTo: action.replyTo }, citedSignalIds } : null;
    case "maneuver":
      return hasKeys(action, ["kind", "craftId", "deltaVKmPerSecond"]) && typeof action.craftId === "string" &&
        vector(action.deltaVKmPerSecond)
        ? { action: { kind: "maneuver", craftId: action.craftId, deltaVKmPerSecond: action.deltaVKmPerSecond }, citedSignalIds } : null;
    case "launch-probe":
      return hasKeys(action, ["kind", "probeId", "destinationId"]) && typeof action.probeId === "string" &&
        action.probeId.length > 0 && typeof action.destinationId === "string" && action.destinationId.length > 0
        ? { action: { kind: action.kind, probeId: action.probeId, destinationId: action.destinationId }, citedSignalIds } : null;
    default: return null;
  }
}

function solveImpulse(craft: FictionGatewayCraft, impulse: FictionVector3): Execution | FictionAgentRejection {
  const deltaV = Math.hypot(...impulse);
  if (deltaV > craft.maxImpulseKmPerSecond) return "delta-v-limit";
  const [vx, vy, vz] = craft.velocityKmPerSecond;
  const velocityKmPerSecond: FictionVector3 = [vx + impulse[0], vy + impulse[1], vz + impulse[2]];
  if (Math.hypot(...velocityKmPerSecond) >= LIGHT_SPEED_KM_PER_SECOND) return "light-speed-limit";
  // Ideal nonrelativistic impulsive-burn approximation in a fixed frame.
  const fuelConsumedKg = -craft.massKg * Math.expm1(-deltaV * 1000 / (STANDARD_GRAVITY_M_PER_S2 * craft.ispSeconds));
  if (fuelConsumedKg > craft.massKg - craft.dryMassKg) return "insufficient-fuel";
  return { decision: SILENT, maneuver: { fuelConsumedKg, craftAfter: {
    ...craft, velocityKmPerSecond, massKg: craft.massKg - fuelConsumedKg,
  } } };
}

function validateProposal(
  raw: string | null,
  turn: Omit<FictionCivilizationDecisionTurn, "ruleDecision">,
  craft: ReadonlyMap<string, FictionGatewayCraft>,
  probeOperations?: FictionProbeOperations,
): Execution | FictionAgentRejection {
  const proposal = parseProposal(raw);
  if (!proposal) return "invalid-json-or-schema";
  const known = new Map(turn.received.map(receipt => [receipt.signalId as string, receipt]));
  if (proposal.citedSignalIds.some(id => !known.has(id))) return "unsupported-observation";
  const { action } = proposal;
  if (action.kind === "maneuver") {
    const vehicle = craft.get(action.craftId);
    return vehicle?.ownerId === turn.civilizationId ? solveImpulse(vehicle, action.deltaVKmPerSecond) : "craft-unavailable";
  }
  if (action.kind === "launch-probe") {
    if (probeOperations?.origin.id !== turn.civilizationId) return "craft-unavailable";
    const flight = adjudicateFictionProbeLaunch(probeOperations, action.probeId, action.destinationId, turn.timeJulianYears);
    return typeof flight === "string" ? flight : { decision: SILENT, launchedProbe: flight };
  }
  const replies = new Map<FictionCivilizationId, FictionSignalId>();
  if (action.kind === "broadcast") {
    for (const id of action.replyTo) {
      const delivered = known.get(id);
      if (!delivered) return "signal-not-delivered";
      if (delivered.senderId === turn.civilizationId || replies.has(delivered.senderId)) return "invalid-reply";
      replies.set(delivered.senderId, delivered.signalId);
    }
  }
  if (fictionActionEnergy(action.kind, turn.stepJulianYears, replies.size) > turn.energy) return "insufficient-energy";
  return { decision: { action: action.kind, replies } };
}

export function scriptedFictionAgentProposer(observation: FictionAgentObservation): string {
  return JSON.stringify(observation.ruleProposal);
}
export interface FictionAgentProposalValidation {
  readonly outcome: "accepted" | "rejected";
  readonly rejection: FictionAgentRejection | null;
  readonly decision: FictionCivilizationDecision;
  readonly maneuver?: Execution["maneuver"];
  readonly launchedProbe?: FictionProbeFlight;
}

/** Validate one provider response using the same physical gate as the replay runner. */
export function validateFictionAgentProposal(
  observation: FictionAgentObservation,
  proposalJson: string | null,
): FictionAgentProposalValidation {
  const craft = new Map(observation.spacecraft.map(vehicle => [vehicle.id, copyCraft(vehicle)]));
  const verdict = validateProposal(boundedProposalJson(proposalJson), observation, craft, observation.probeOperations);
  if (typeof verdict === "string") {
    return { outcome: "rejected", rejection: verdict, decision: SILENT };
  }
  return {
    outcome: "accepted", rejection: null, decision: verdict.decision,
    ...(verdict.maneuver ? { maneuver: verdict.maneuver } : {}),
    ...(verdict.launchedProbe ? { launchedProbe: verdict.launchedProbe } : {}),
  };
}

function copyCraft(craft: FictionGatewayCraft): FictionGatewayCraft {
  return { ...craft, velocityKmPerSecond: [...craft.velocityKmPerSecond] };
}

function prepareFictionAgentGateway(
  options: FictionAgentRunOptions,
  initialSpacecraft: readonly FictionGatewayCraft[],
) {
  const craft = new Map<string, FictionGatewayCraft>();
  const owners = new Set(options.agents.map(agent => agent.id));
  for (const vehicle of initialSpacecraft) {
    if (!vehicle.id || craft.has(vehicle.id) || !owners.has(vehicle.ownerId) ||
        ![vehicle.massKg, vehicle.dryMassKg, vehicle.ispSeconds, vehicle.maxImpulseKmPerSecond].every(Number.isFinite) ||
        vehicle.dryMassKg <= 0 || vehicle.massKg < vehicle.dryMassKg || vehicle.ispSeconds <= 0 ||
        vehicle.maxImpulseKmPerSecond <= 0 || !vector(vehicle.velocityKmPerSecond) ||
        Math.hypot(...vehicle.velocityKmPerSecond) >= LIGHT_SPEED_KM_PER_SECOND) {
      throw new RangeError(`Invalid fictional spacecraft ${vehicle.id}`);
    }
    craft.set(vehicle.id, copyCraft(vehicle));
  }
  const probeFleet = new Map<string, FictionProbeVehicle>();
  const sites = new Map(options.signalReplay.sites.map(site => [site.id, site]));
  for (const vehicle of options.probeFleet ?? []) {
    validateFictionProbeVehicle(vehicle);
    if (probeFleet.has(vehicle.id) || craft.has(vehicle.id) || !owners.has(vehicle.ownerId) ||
        (vehicle.propulsion === "light-sail" && !sites.has(vehicle.brakeReservation.siteId))) {
      throw new RangeError(`Invalid fictional probe registration ${vehicle.id}`);
    }
    probeFleet.set(vehicle.id, structuredClone(vehicle));
  }
  function probeOperationsFor(turn: FictionCivilizationDecisionTurn): FictionProbeOperations | undefined {
    if (!options.probeFleet) return undefined;
    const knownSenders = new Set(turn.received.map(receipt => receipt.senderId));
    const destinations = options.signalReplay.sites.filter(site => site.id !== turn.civilizationId && knownSenders.has(site.id));
    const fleet = [...probeFleet.values()].filter(vehicle => vehicle.ownerId === turn.civilizationId);
    return { origin: sites.get(turn.civilizationId)!, destinations, fleet };
  }
  const entries: FictionAgentDecisionEntry[] = [];
  function observe(turn: FictionCivilizationDecisionTurn): FictionAgentObservation {
    const { ruleDecision, ...local } = turn;
    const ruleAction: ProposedAction = ruleDecision.action === "broadcast"
      ? { kind: "broadcast", replyTo: [...ruleDecision.replies.values()] } : { kind: ruleDecision.action };
    const probeOperations = probeOperationsFor(turn);
    return {
      ...local,
      received: turn.received.map(receipt => ({ ...receipt })),
      ruleProposal: { action: ruleAction, citedSignalIds: [] },
      spacecraft: [...craft.values()].filter(vehicle => vehicle.ownerId === turn.civilizationId).map(copyCraft),
      ...(probeOperations ? { probeOperations: structuredClone(probeOperations) } : {}),
    };
  }
  function execute(turn: FictionCivilizationDecisionTurn, reply: unknown): FictionCivilizationDecision {
    const proposalJson = boundedProposalJson(reply);
    const verdict = validateProposal(proposalJson, turn, craft, probeOperationsFor(turn));
    const rejection = typeof verdict === "string" ? verdict : null;
    const execution = typeof verdict === "string" ? { decision: SILENT } : verdict;
    const { decision, maneuver, launchedProbe } = execution;
    if (maneuver) craft.set(maneuver.craftAfter.id, maneuver.craftAfter);
    if (launchedProbe) probeFleet.delete(launchedProbe.probeId);
    entries.push({
      tick: turn.tick, timeJulianYears: turn.timeJulianYears, civilizationId: turn.civilizationId,
      proposalJson, outcome: rejection ? "rejected" : "accepted", rejection,
      civilizationAction: decision.action,
      replies: [...decision.replies].map(([recipientId, signalId]) => ({ recipientId, signalId })),
      ...(maneuver ? { maneuver } : {}),
      ...(launchedProbe ? { launchedProbe } : {}),
    });
    return decision;
  }
  function finish(replay: FictionCivilizationReplay, policy: FictionAgentDecisionLog["policy"]): FictionAgentGatewayResult {
    return {
      replay, log: { counterfactual: true, seed: options.seed, policy, entries }, spacecraft: [...craft.values()],
      ...(options.probeFleet ? { probeFlights: entries.flatMap(entry => entry.launchedProbe ? [entry.launchedProbe] : []) } : {}),
    };
  }
  return { observe, execute, finish };
}

export function runFictionAgentGateway(
  options: FictionAgentRunOptions,
  initialSpacecraft: readonly FictionGatewayCraft[] = [],
  propose: FictionAgentProposer = scriptedFictionAgentProposer,
): FictionAgentGatewayResult {
  const gateway = prepareFictionAgentGateway(options, initialSpacecraft);
  const replay = runFictionCivilizationReplay(options, turn => gateway.execute(turn, propose(gateway.observe(turn))));
  return gateway.finish(replay, "x3-scripted");
}

export async function runFictionAgentGatewayAsync(
  options: FictionAgentRunOptions,
  initialSpacecraft: readonly FictionGatewayCraft[],
  propose: (observation: FictionAgentObservation) => Promise<unknown>,
): Promise<FictionAgentGatewayResult> {
  const gateway = prepareFictionAgentGateway(options, initialSpacecraft);
  const replay = await runFictionCivilizationReplayAsync(options, async turn =>
    gateway.execute(turn, await propose(gateway.observe(turn))));
  return gateway.finish(replay, "x3-external");
}

export function replayFictionAgentDecisionLog(
  options: FictionAgentRunOptions,
  initialSpacecraft: readonly FictionGatewayCraft[],
  log: FictionAgentDecisionLog,
): FictionAgentGatewayResult {
  if (!object(log) || !hasKeys(log, ["counterfactual", "seed", "policy", "entries"]) ||
      log.counterfactual !== true || log.seed !== options.seed || !Array.isArray(log.entries) ||
      (log.policy !== "x3-scripted" && log.policy !== "x3-external")) {
    throw new RangeError("Decision log does not match the fictional replay");
  }
  let index = 0;
  const result = runFictionAgentGateway(options, initialSpacecraft, observation => {
    const entry = log.entries[index++];
    if (!entry || entry.tick !== observation.tick || entry.timeJulianYears !== observation.timeJulianYears ||
        entry.civilizationId !== observation.civilizationId) throw new RangeError("Decision log order or coverage differs");
    return entry.proposalJson;
  });
  if (log.entries.length !== result.log.entries.length || Object.keys(log.entries).length !== result.log.entries.length ||
      !result.log.entries.every((entry, i) => decisionLogEntryMatches(log.entries[i]!, entry))) {
    throw new RangeError("Decision log differs from the validated replay");
  }
  return { ...result, log: { ...result.log, policy: log.policy } };
}

export interface FictionAgentGatewayDemo {
  readonly counterfactual: true;
  readonly window: FictionCivilizationReplay["window"];
  readonly initialSpacecraft: readonly FictionGatewayCraft[];
  readonly finalSpacecraft: readonly FictionGatewayCraft[];
  readonly log: FictionAgentDecisionLog;
  readonly snapshots: FictionCivilizationReplay["snapshots"];
  readonly events: FictionCivilizationReplay["events"];
}

export async function loadFictionAgentGatewayDemo(): Promise<FictionAgentGatewayDemo> {
  const { default: data } = await import("../fixtures/fiction-agent-gateway-demo.json");
  return data as unknown as FictionAgentGatewayDemo;
}
