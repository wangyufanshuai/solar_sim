import type { FictionCivilizationId, FictionSignalDelivery, FictionSignalEmission, FictionSignalReplay } from "./fictionSignalReplay";
import { loadFictionSignalDemo, scheduleFictionSignals } from "./fictionSignalReplay";
import { loadHourglassClimate, readHourglassClimate, validateHourglassClimateSeries,
  type HourglassClimateReading, type HourglassClimateSeries } from "./hourglassClimate";

export type FictionAgentActionKind = "broadcast" | "research" | "go-silent";

export interface FictionCivilizationDecision {
  readonly action: FictionAgentActionKind;
  readonly replies: ReadonlyMap<FictionCivilizationId, FictionSignalEmission["id"]>;
}

export interface FictionCivilizationDecisionTurn {
  readonly civilizationId: FictionCivilizationId;
  readonly tick: number;
  readonly timeJulianYears: number;
  readonly stepJulianYears: number;
  readonly energy: number;
  readonly water: number;
  readonly received: readonly {
    readonly signalId: FictionSignalEmission["id"];
    readonly senderId: FictionCivilizationId;
    readonly arrivesAtJulianYears: number;
  }[];
  readonly ruleDecision: FictionCivilizationDecision;
}

type FictionCivilizationDecider = (turn: FictionCivilizationDecisionTurn) => FictionCivilizationDecision;

export function fictionActionEnergy(action: FictionAgentActionKind, step: number, recipientCount: number): number {
  if (action === "broadcast") return 5 * recipientCount;
  return action === "research" ? Math.min(1, step) : 0;
}

export interface FictionCivilizationAgent {
  readonly id: FictionCivilizationId;
  readonly positionLy: readonly [number, number, number];
  readonly startingEnergy: number;
  readonly startingWater: number;
  readonly latitudeBandIndex?: number;
}

export interface FictionCivilizationState {
  readonly id: FictionCivilizationId;
  readonly energy: number;
  readonly water: number;
  readonly mode: "active" | "silent";
  readonly knownSignalIds: readonly string[];
  readonly sentSignalIds: readonly string[];
  readonly latitudeBandIndex?: number | null;
  readonly action?: FictionAgentActionKind | null;
  readonly climate?: HourglassClimateReading | null;
}

export interface FictionCivilizationEvent {
  readonly id: string;
  readonly kind: "signal-received" | "action" | "signal-emitted";
  readonly timeJulianYears: number;
  readonly tick: number;
  readonly civilizationId: FictionCivilizationId;
  readonly signalId?: string;
  readonly action?: FictionAgentActionKind;
  readonly recipientIds?: readonly FictionCivilizationId[];
}

export interface FictionCivilizationSnapshot {
  readonly tick: number;
  readonly timeJulianYears: number;
  readonly states: readonly FictionCivilizationState[];
  readonly stateHashAfter: string;
}

export interface FictionCivilizationReplay {
  readonly counterfactual: true;
  readonly scenarioId: "fiction:scenario/civilization-demo";
  readonly frame: "FICTION_INTERSTELLAR";
  readonly epoch: "hourglass-era-zero";
  readonly seed: number;
  readonly ruleVersion: "x2-rule-v1" | "x2-rule-v2";
  readonly climateSeries?: HourglassClimateSeries;
  readonly window: { readonly startJulianYears: number; readonly endJulianYears: number };
  readonly stepJulianYears: number;
  readonly agents: readonly FictionCivilizationAgent[];
  readonly initialEmissions: readonly FictionSignalEmission[];
  readonly signalReplay: FictionSignalReplay;
  readonly snapshots: readonly FictionCivilizationSnapshot[];
  readonly events: readonly FictionCivilizationEvent[];
}

export interface FictionCivilizationRunOptions {
  readonly signalReplay: FictionSignalReplay;
  readonly agents: readonly FictionCivilizationAgent[];
  readonly seed: number;
  readonly startJulianYears?: number;
  readonly endJulianYears?: number;
  readonly stepJulianYears?: number;
  readonly climateSeries?: HourglassClimateSeries;
}

export interface FictionCivilizationObservationIndex {
  receivedAt(civilizationId: FictionCivilizationId, timeJulianYears: number): readonly FictionCivilizationEvent[];
}

const observationIndexCache = new WeakMap<object, FictionCivilizationObservationIndex>();

/** Index signal-received events by civilization. Events retain the replay's stable time order. */
export function createFictionCivilizationObservationIndex(
  replay: Pick<FictionCivilizationReplay, "agents" | "events" | "window">,
): FictionCivilizationObservationIndex {
  const byCivilization = new Map<FictionCivilizationId, FictionCivilizationEvent[]>();
  for (const event of replay.events) {
    if (event.kind !== "signal-received") continue;
    const list = byCivilization.get(event.civilizationId);
    if (list) list.push(event);
    else byCivilization.set(event.civilizationId, [event]);
  }
  return {
    receivedAt(civilizationId, timeJulianYears) {
      if (!replay.agents.some(agent => agent.id === civilizationId)) throw new RangeError("Unknown fictional civilization");
      if (!Number.isFinite(timeJulianYears) || timeJulianYears < replay.window.startJulianYears ||
          timeJulianYears > replay.window.endJulianYears) throw new RangeError("Civilization observation time lies outside the replay window");
      const events = byCivilization.get(civilizationId) ?? [];
      let low = 0;
      let high = events.length;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (events[middle]!.timeJulianYears <= timeJulianYears) low = middle + 1;
        else high = middle;
      }
      return events.slice(0, low);
    },
  };
}

function hashText(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function decisionRoll(seed: number, agentId: string, tick: number): number {
  let value = parseInt(hashText(String(seed) + "|" + agentId + "|" + String(tick)), 16) >>> 0;
  value = Math.imul(value ^ (value >>> 16), 2246822507) >>> 0;
  return value / 0x100000000;
}

function validateAgents(agents: readonly FictionCivilizationAgent[], sites: FictionSignalReplay["sites"]): void {
  const positionsById = new Map(sites.map(site => [site.id, site.positionLy]));
  const ids = new Set<FictionCivilizationId>();
  for (const agent of agents) {
    const position = positionsById.get(agent.id);
    if (ids.has(agent.id) || !position || agent.positionLy.length !== 3 ||
        !agent.positionLy.every((coordinate, index) => Number.isFinite(coordinate) && coordinate === position[index]) ||
        !Number.isFinite(agent.startingEnergy) || agent.startingEnergy < 0 ||
        !Number.isFinite(agent.startingWater) || agent.startingWater < 0) {
      throw new RangeError("Civilization agents require a matching signal site and valid resources");
    }
    ids.add(agent.id);
  }
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : Number(a > b);
}

function initialState(agent: FictionCivilizationAgent): FictionCivilizationState {
  return { id: agent.id, energy: agent.startingEnergy, water: agent.startingWater,
    mode: "active", knownSignalIds: [], sentSignalIds: [] };
}

function stateHash(states: readonly FictionCivilizationState[]): string {
  return hashText(JSON.stringify(states));
}

export interface FictionDeliveryCursor {
  /** Time must be nondecreasing. Returned arrays are owned by the cursor and read-only to callers. */
  readonly advance: (timeJulianYears: number) => ReadonlyMap<FictionCivilizationId, readonly FictionSignalDelivery[]>;
}

/** Keep one cumulative list per receiver and append only deliveries newly reached by the replay clock. */
export function createFictionDeliveryCursor(deliveries: readonly FictionSignalDelivery[]): FictionDeliveryCursor {
  const byReceiver = new Map<FictionCivilizationId, FictionSignalDelivery[]>();
  for (const delivery of deliveries) {
    const list = byReceiver.get(delivery.receiverId);
    if (list) list.push(delivery);
    else byReceiver.set(delivery.receiverId, [delivery]);
  }
  const positions = new Map<FictionCivilizationId, number>([...byReceiver].map(([receiverId]) => [receiverId, 0]));
  const visible = new Map<FictionCivilizationId, FictionSignalDelivery[]>();
  let lastTime = Number.NEGATIVE_INFINITY;
  return {
    advance(timeJulianYears) {
      if (!Number.isFinite(timeJulianYears) || timeJulianYears < lastTime) {
        throw new RangeError("Fiction delivery cursor requires finite nondecreasing time");
      }
      lastTime = timeJulianYears;
      for (const [receiverId, entries] of byReceiver) {
        let position = positions.get(receiverId)!;
        const list = visible.get(receiverId) ?? [];
        while (position < entries.length && entries[position]!.arrivesAtJulianYears <= timeJulianYears) {
          list.push(entries[position]!);
          position += 1;
        }
        positions.set(receiverId, position);
        if (list.length > 0) visible.set(receiverId, list);
      }
      return visible;
    },
  };
}

function emissionId(agentId: FictionCivilizationId, tick: number, signalId: string): FictionSignalEmission["id"] {
  return ("fiction:signal/reply/" + encodeURIComponent(agentId) + "/" +
    String(tick) + "/" + encodeURIComponent(signalId)) as FictionSignalEmission["id"];
}

export function defaultFictionCivilizationAgents(
  signalReplay: FictionSignalReplay,
): FictionCivilizationAgent[] {
  return signalReplay.sites.map(site => ({
    id: site.id, positionLy: site.positionLy, startingEnergy: 100, startingWater: 100,
  }));
}

/** Illustrative resource rates in game units per Julian year. */
function climateProduction(reading: HourglassClimateReading | null | undefined, step: number) {
  if (!reading) return { energy: 0, water: 0 };
  const warmth = Math.max(0, Math.min(1, (reading.temperatureK - 230) / 80));
  const irradiance = reading.irradianceWm2ByStar.reduce((sum, value) => sum + value, 0);
  return { energy: step * irradiance * (0.25 + 0.75 * warmth) / 1000, water: step * 0.4 * warmth };
}

export interface FictionCivilizationReplayVisitor {
  /** Skip materializing and hashing frames that the caller will not consume. */
  readonly includesSnapshot: (tick: number) => boolean;
  readonly onSnapshot: (snapshot: FictionCivilizationSnapshot) => void;
  readonly onEvent: (event: FictionCivilizationEvent) => void;
}

export function visitFictionCivilizationReplay(
  options: FictionCivilizationRunOptions,
  visitor: FictionCivilizationReplayVisitor,
): void {
  simulateFictionCivilizations(options, visitor).next();
}

export function runFictionCivilizationReplay(
  options: FictionCivilizationRunOptions,
  decide?: FictionCivilizationDecider,
): FictionCivilizationReplay {
  const turns = simulateFictionCivilizations(options, undefined, Boolean(decide));
  let turn = turns.next();
  while (!turn.done) turn = turns.next(decide?.(turn.value) ?? turn.value.ruleDecision);
  return turn.value;
}

export async function runFictionCivilizationReplayAsync(
  options: FictionCivilizationRunOptions,
  decide: (turn: FictionCivilizationDecisionTurn) => Promise<FictionCivilizationDecision>,
): Promise<FictionCivilizationReplay> {
  const turns = simulateFictionCivilizations(options, undefined, true);
  let turn = turns.next();
  while (!turn.done) turn = turns.next(await decide(turn.value));
  return turn.value;
}

function* simulateFictionCivilizations(
  options: FictionCivilizationRunOptions,
  visitor?: FictionCivilizationReplayVisitor,
  needsDecision = false,
): Generator<FictionCivilizationDecisionTurn, FictionCivilizationReplay, FictionCivilizationDecision> {
  const { sites } = options.signalReplay;
  validateAgents(options.agents, sites);
  const start = options.startJulianYears ?? options.signalReplay.window.startJulianYears;
  const end = options.endJulianYears ?? options.signalReplay.window.endJulianYears;
  const step = options.stepJulianYears ?? 1;
  const exactTickCount = (end - start) / step;
  const tickCount = Math.round(exactTickCount);
  if (!Number.isSafeInteger(options.seed) || !Number.isFinite(start) || !Number.isFinite(end) ||
      !Number.isFinite(step) || step <= 0 || end < start || !Number.isSafeInteger(tickCount) ||
      Math.abs(exactTickCount - tickCount) > 1e-10 || (end > start && (tickCount === 0 || start + step <= start || end - step >= end))) {
    throw new RangeError("Invalid fictional civilization replay window");
  }
  const window = { startJulianYears: start, endJulianYears: end };
  const timeAtTick = (tick: number) => tick === tickCount ? end : start + tick * step;
  const orderedAgents = [...options.agents].sort((a, b) => compareIds(a.id, b.id));
  const climateSeries = options.climateSeries;
  if (climateSeries) {
    validateHourglassClimateSeries(climateSeries);
    if (start < climateSeries.nodes[0]!.elapsedJulianYears || end > climateSeries.nodes.at(-1)!.elapsedJulianYears) {
      throw new RangeError("Hourglass climate must cover the entire civilization replay window");
    }
  } else if (orderedAgents.some(agent => agent.latitudeBandIndex !== undefined)) {
    throw new RangeError("Civilization latitude assignments require Hourglass climate");
  }
  const climateFields = (agent: FictionCivilizationAgent, time: number, action: FictionAgentActionKind | null) => {
    if (!climateSeries) return {};
    const latitudeBandIndex = agent.latitudeBandIndex ?? null;
    const climate = latitudeBandIndex === null ? null : readHourglassClimate(climateSeries, latitudeBandIndex, time);
    return { latitudeBandIndex, action, climate };
  };
  const states = new Map<FictionCivilizationId, FictionCivilizationState>(
    orderedAgents.map(agent => [agent.id, { ...initialState(agent), ...climateFields(agent, start, null) }]),
  );
  const events: FictionCivilizationEvent[] = [];
  const snapshots: FictionCivilizationSnapshot[] = [];
  const emitEvent = visitor?.onEvent ?? ((event: FictionCivilizationEvent) => { events.push(event); });
  const initialEmissions = [...options.signalReplay.emissions];
  const emissions = [...initialEmissions];
  const emissionsById = new Map(emissions.map(emission => [emission.id, emission]));
  let deliveries = scheduleFictionSignals(emissions, sites);
  let deliveryCursor = createFictionDeliveryCursor(deliveries);

  const appendSnapshot = (tick: number, timeJulianYears: number,
    visible: ReadonlyMap<FictionCivilizationId, readonly FictionSignalDelivery[]>) => {
    if (visitor && !visitor.includesSnapshot(tick)) return;
    const orderedStates = orderedAgents.map(agent => ({
      ...states.get(agent.id)!,
      knownSignalIds: (visible.get(agent.id) ?? []).map(delivery => delivery.signalId),
    }));
    const snapshot = { tick, timeJulianYears, states: orderedStates, stateHashAfter: stateHash(orderedStates) };
    if (visitor) visitor.onSnapshot(snapshot);
    else snapshots.push(snapshot);
  };

  appendSnapshot(0, start, deliveryCursor.advance(start));
  for (let tick = 1; tick <= tickCount; tick += 1) {
    const time = timeAtTick(tick);
    const emissionCount = emissions.length;
    // All rules at this tick read the same delivery schedule.
    let visible = deliveryCursor.advance(time);
    for (const agent of orderedAgents) {
      const previous = states.get(agent.id)!;
      const known = new Set(previous.knownSignalIds);
      const received = visible.get(agent.id) ?? [];
      const arrivals = received.filter(delivery => !known.has(delivery.signalId));
      const replies = new Map<FictionCivilizationId, FictionSignalEmission["id"]>();
      for (const delivery of arrivals) {
        known.add(delivery.signalId);
        const senderId = emissionsById.get(delivery.signalId)!.senderId;
        if (senderId !== agent.id && !replies.has(senderId)) replies.set(senderId, delivery.signalId);
      }

      const canBroadcast = replies.size > 0 && previous.energy >= fictionActionEnergy("broadcast", step, replies.size);
      const ruleAction: FictionAgentActionKind = canBroadcast ? "broadcast" :
        previous.energy <= 1 || decisionRoll(options.seed, agent.id, tick) < 0.15 ? "go-silent" : "research";
      const decision = needsDecision ? yield {
        civilizationId: agent.id, tick, timeJulianYears: time, stepJulianYears: step,
        energy: previous.energy, water: previous.water,
        received: received.map(delivery => ({
          signalId: delivery.signalId,
          senderId: emissionsById.get(delivery.signalId)!.senderId,
          arrivesAtJulianYears: delivery.arrivesAtJulianYears,
        })),
        ruleDecision: { action: ruleAction, replies },
      } : { action: ruleAction, replies };
      const { action } = decision;
      const recipients = action === "broadcast" ? [...decision.replies.keys()].sort(compareIds) : [];
      const localClimate = climateFields(agent, time, action);
      const supply = climateProduction(localClimate.climate, step);
      // Decisions spend stored resources. The current interval's production is available next tick.
      const energy = Math.max(0, previous.energy - fictionActionEnergy(action, step, recipients.length)) + supply.energy;
      const water = Math.max(0, previous.water - 0.1 * step) + supply.water;
      const mode = action === "go-silent" ? "silent" : "active";
      emitEvent({
        id: "action/" + String(tick) + "/" + encodeURIComponent(agent.id),
        kind: "action", timeJulianYears: time, tick, civilizationId: agent.id,
        action, ...(arrivals.length > 0 ? { signalId: arrivals[0]!.signalId } : {}),
        ...(action === "broadcast" ? { recipientIds: recipients } : {}),
      });

      const sentSignalIds = [...previous.sentSignalIds];
      if (action === "broadcast") {
        for (const recipientId of recipients) {
          const id = emissionId(agent.id, tick, decision.replies.get(recipientId)!);
          if (emissionsById.has(id)) throw new RangeError("Civilization reply ID collides with an existing signal");
          const emission = {
            id, senderId: agent.id, emittedAtJulianYears: time,
            positionLy: agent.positionLy, receiverIds: [recipientId],
          };
          emissions.push(emission);
          emissionsById.set(id, emission);
          sentSignalIds.push(id);
          emitEvent({
            id: "emit/" + id, kind: "signal-emitted", timeJulianYears: time, tick,
            civilizationId: agent.id, signalId: id, recipientIds: [recipientId],
          });
        }
      }
      states.set(agent.id, { id: agent.id, energy, water, mode, knownSignalIds: [...known], sentSignalIds, ...localClimate });
    }
    if (emissions.length !== emissionCount) {
      deliveries = scheduleFictionSignals(emissions, sites);
      deliveryCursor = createFictionDeliveryCursor(deliveries);
      visible = deliveryCursor.advance(time);
    }
    appendSnapshot(tick, time, visible);
  }

  for (const delivery of deliveries) {
    const arrival = delivery.arrivesAtJulianYears;
    if (arrival > end) break;
    if (!states.has(delivery.receiverId)) continue;
    let first = 0, last = tickCount;
    while (first < last) {
      const middle = first + Math.floor((last - first) / 2);
      if (timeAtTick(middle) < arrival) first = middle + 1;
      else last = middle;
    }
    emitEvent({
      id: "receive/" + String(first) + "/" + delivery.id,
      kind: "signal-received", timeJulianYears: arrival, tick: first,
      civilizationId: delivery.receiverId, signalId: delivery.signalId,
    });
  }
  events.sort((a, b) => a.timeJulianYears - b.timeJulianYears || compareIds(a.id, b.id));
  return {
    counterfactual: true, scenarioId: "fiction:scenario/civilization-demo",
    frame: "FICTION_INTERSTELLAR", epoch: "hourglass-era-zero",
    seed: options.seed, ruleVersion: climateSeries ? "x2-rule-v2" : "x2-rule-v1",
    ...(climateSeries ? { climateSeries } : {}),
    window, stepJulianYears: step, agents: orderedAgents, initialEmissions,
    signalReplay: { ...options.signalReplay, window, emissions, deliveries },
    snapshots, events,
  };
}

export function rerunFictionCivilizationReplay(
  replay: FictionCivilizationReplay,
  seed = replay.seed,
): FictionCivilizationReplay {
  return runFictionCivilizationReplay({
    signalReplay: { ...replay.signalReplay, emissions: replay.initialEmissions, deliveries: [] },
    agents: replay.agents, seed,
    startJulianYears: replay.window.startJulianYears,
    endJulianYears: replay.window.endJulianYears,
    stepJulianYears: replay.stepJulianYears,
    climateSeries: replay.climateSeries,
  });
}

export function observationsFor(
  replay: FictionCivilizationReplay,
  civilizationId: FictionCivilizationId,
  timeJulianYears: number,
): readonly FictionCivilizationEvent[] {
  let index = observationIndexCache.get(replay);
  if (!index) {
    index = createFictionCivilizationObservationIndex(replay);
    observationIndexCache.set(replay, index);
  }
  return index.receivedAt(civilizationId, timeJulianYears);
}

export function loadFictionCivilizationDemo(): Promise<FictionCivilizationReplay> {
  return import("../fixtures/fiction-civilization-demo.json").then(module =>
    module.default as unknown as FictionCivilizationReplay);
}

/** The demo and ensemble both begin at the signal scenario's epoch, including with historical climate. */
export function hanhaiCivilizationRunOptions(
  signalReplay: FictionSignalReplay,
  climateSeries: HourglassClimateSeries,
  seed: number,
): FictionCivilizationRunOptions {
  const agents = defaultFictionCivilizationAgents(signalReplay).map(agent => agent.id === "fiction:civ/receiver"
    ? { ...agent, latitudeBandIndex: Math.floor(climateSeries.latitudeDeg.length / 2) } : agent);
  return {
    signalReplay, agents, climateSeries, seed,
    endJulianYears: climateSeries.nodes.at(-1)!.elapsedJulianYears,
    stepJulianYears: climateSeries.nodeStepJulianYears,
  };
}

/** Load the 10,000-year climate input and run the seed-replay demonstration. */
export async function loadHanhaiCivilizationDemo(seed = 20261119): Promise<FictionCivilizationReplay> {
  const [signalReplay, climateSeries] = await Promise.all([loadFictionSignalDemo(), loadHourglassClimate()]);
  return runFictionCivilizationReplay(hanhaiCivilizationRunOptions(signalReplay, climateSeries, seed));
}
