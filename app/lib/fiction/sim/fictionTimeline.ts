import {
  replayFictionAgentDecisionLog, runFictionAgentGateway,
  type FictionAgentDecisionEntry, type FictionAgentDecisionLog,
} from "./fictionAgentGateway";
import type { FictionCivilizationReplay } from "./fictionCivilizationReplay";
import { FICTION_NARRATIVE_SEED, loadFictionNarrativeDemo, loadFictionNarrativeScenario } from "./fictionNarrativeAgents";
import { sampleFictionProbeFlight, type FictionProbeFlight } from "./fictionProbe";
import { incidentStarlight, interpolateFictionOrbitInterval, loadHourglassReplay, sampleFictionReplay, type FictionOrbitKnot } from "./fictionReplay";
import type { FictionOrbitSample, FictionReplay, FictionReplayEvent, FictionVector3 } from "./fictionReplayContract";
import {
  indexFictionSignalDeliveries, type FictionCivilizationId, type FictionSignalDelivery,
  type FictionSignalEmission,
} from "./fictionSignalReplay";

type PackedState = readonly [x: number, y: number, z: number, vx: number, vy: number, vz: number];

export interface FictionTimelineOrbitExtension {
  readonly startJulianYears: number;
  readonly knotsPerYear: number;
  /** Uniform samples after startJulianYears, in the canonical body's and latitude band's order. */
  readonly rows: readonly (readonly [states: readonly PackedState[], spinAngleRad: number, temperatureK: readonly number[]])[];
}

function readOrbitExtension(replay: FictionReplay, extension: FictionTimelineOrbitExtension) {
  const last = replay.samples.at(-1);
  const planet = last?.planetEnvironment;
  const { startJulianYears, knotsPerYear, rows } = extension;
  if (replay.frame !== "FICTION_HOURGLASS" || !last || !planet || !Number.isFinite(startJulianYears) ||
      last.elapsedJulianYears !== startJulianYears || !Number.isSafeInteger(knotsPerYear) ||
      knotsPerYear <= 0 || !rows.length || startJulianYears + 1 / knotsPerYear <= startJulianYears) {
    throw new RangeError("Hourglass timeline extension does not join the published orbit");
  }
  if (rows.some(([packed, , temperatures]) =>
    packed.length !== last.states.length || temperatures.length !== replay.latitudeDeg.length)) {
    throw new RangeError("Hourglass timeline extension has incompatible states or latitude bands");
  }
  const timeAt = (index: number) => startJulianYears + (index + 1) / knotsPerYear;
  const read = (index: number): FictionOrbitKnot => {
    const [packed, spinAngleRad, temperatureK] = rows[index]!;
    const states = packed.map(([x, y, z, vx, vy, vz], i) => ({
      id: last.states[i]!.id, posAu: [x, y, z] as const, velAuPerJulianYear: [vx, vy, vz] as const,
    }));
    return {
      elapsedJulianYears: timeAt(index),
      states,
      planetEnvironment: {
        planetId: planet.planetId, spinAxis: planet.spinAxis, spinAngleRad, temperatureK,
      },
    };
  };
  return { timeAt, read, last };
}

function illuminateKnot(bodies: FictionReplay["bodies"], knot: FictionOrbitKnot): FictionOrbitSample {
  const env = knot.planetEnvironment;
  return {
    ...knot,
    planetEnvironment: env && { ...env, lights: incidentStarlight(bodies, knot.states, env.planetId) },
  };
}

export function extendHourglassOrbit(replay: FictionReplay, extension: FictionTimelineOrbitExtension): FictionReplay {
  const { read } = readOrbitExtension(replay, extension);
  const extra = extension.rows.map((_, index) => illuminateKnot(replay.bodies, read(index)));
  const { diagnostics: _shortClipDiagnostics, ...base } = replay;
  return { ...base, samples: [...replay.samples, ...extra] };
}

async function loadOrbitInputs() {
  const [base, { default: extension }] = await Promise.all([
    loadHourglassReplay(), import("../fixtures/hourglass-timeline-extension.json"),
  ]);
  return { base, extension: extension as unknown as FictionTimelineOrbitExtension };
}

/** Materialize the full series for consumers that need all orbit knots. */
export async function loadFictionTimelineOrbit(): Promise<FictionReplay> {
  const { base, extension } = await loadOrbitInputs();
  return extendHourglassOrbit(base, extension);
}

type TimelineOrbitSource = Pick<FictionReplay, "counterfactual" | "epoch" | "timeUnit" | "bodies" | "latitudeDeg" | "events"> & {
  readonly startJulianYears: number;
  readonly endJulianYears: number;
  readonly sampleAt: (elapsedJulianYears: number) => FictionOrbitSample;
};

/** Load the archive and expand only the knots needed by the playback cursor. */
export async function loadFictionTimelineOrbitSampler(): Promise<TimelineOrbitSource> {
  const { base, extension } = await loadOrbitInputs();
  const { timeAt, read, last } = readOrbitExtension(base, extension);
  const endJulianYears = timeAt(extension.rows.length - 1);
  const cache = new Map<number, FictionOrbitKnot>();
  function readKnot(index: number): FictionOrbitKnot {
    const cached = cache.get(index);
    if (cached) return cached;
    const sample = read(index);
    if (cache.size >= 2) cache.delete(cache.keys().next().value!);
    cache.set(index, sample);
    return sample;
  }
  return {
    counterfactual: base.counterfactual, epoch: base.epoch, timeUnit: base.timeUnit,
    bodies: base.bodies, latitudeDeg: base.latitudeDeg, events: base.events,
    startJulianYears: base.samples[0]!.elapsedJulianYears, endJulianYears,
    sampleAt(elapsedJulianYears) {
      if (!Number.isFinite(elapsedJulianYears) || elapsedJulianYears > endJulianYears) {
        throw new RangeError("Fiction replay time lies outside the data");
      }
      if (elapsedJulianYears <= last.elapsedJulianYears) return sampleFictionReplay(base, elapsedJulianYears);
      // Search the same float64 timestamps used by materialization, including exact knot hits.
      let lower = 0, upper = extension.rows.length - 1;
      while (lower < upper) {
        const middle = Math.floor((lower + upper) / 2);
        if (timeAt(middle) < elapsedJulianYears) lower = middle + 1;
        else upper = middle;
      }
      if (timeAt(upper) === elapsedJulianYears) return illuminateKnot(base.bodies, readKnot(upper));
      const before = upper === 0 ? last : readKnot(upper - 1);
      return interpolateFictionOrbitInterval(base.bodies, before, readKnot(upper), elapsedJulianYears);
    },
  };
}

type TimelineEvent<K, T> = { readonly id: string; readonly kind: K; readonly elapsedJulianYears: number; readonly source: T };
export type FictionTimelineEvent =
  | TimelineEvent<"orbit-event", FictionReplayEvent>
  | TimelineEvent<"signal-emitted", FictionSignalEmission>
  | TimelineEvent<"signal-delivered", FictionSignalDelivery>
  | TimelineEvent<"agent-ruling", FictionAgentDecisionEntry>
  | TimelineEvent<"probe-launched", FictionProbeFlight>
  | TimelineEvent<"probe-arrived", FictionProbeFlight>;

export interface FictionTimelineWavefront {
  readonly signalId: FictionSignalEmission["id"];
  readonly centerLy: FictionVector3;
  readonly radiusLy: number;
  /** The sphere's intersection with the z = 0 display plane, as on /fiction/signals. */
  readonly planeRingRadiusLy: number | null;
}

function orderedText(a: string, b: string): number {
  return a < b ? -1 : Number(a > b);
}

function upperBound<T>(items: readonly T[], time: number, timeOf: (item: T) => number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (timeOf(items[mid]!) <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Use a single run and epoch for the resource states, signals, and proposal decisions. */
export function createFictionTimeline(orbit: FictionReplay | TimelineOrbitSource, civilization: FictionCivilizationReplay, log: FictionAgentDecisionLog) {
  const { window, signalReplay, snapshots } = civilization;
  const { startJulianYears: start, endJulianYears: end } = window;
  const firstOrbitYear = "samples" in orbit ? orbit.samples[0]?.elapsedJulianYears : orbit.startJulianYears;
  const lastOrbitYear = "samples" in orbit ? orbit.samples.at(-1)?.elapsedJulianYears : orbit.endJulianYears;
  const sampleOrbit = "samples" in orbit ? (time: number) => sampleFictionReplay(orbit, time) : orbit.sampleAt;
  if (orbit.epoch !== "hourglass-era-zero" || orbit.epoch !== civilization.epoch || orbit.epoch !== signalReplay.epoch ||
      !orbit.counterfactual || !civilization.counterfactual || !log.counterfactual || log.seed !== civilization.seed ||
      !Number.isFinite(start) || !Number.isFinite(end) || start > end ||
      firstOrbitYear === undefined || lastOrbitYear === undefined || start < firstOrbitYear || end > lastOrbitYear ||
      snapshots[0]?.timeJulianYears !== start || snapshots.at(-1)?.timeJulianYears !== end) {
    throw new RangeError("Timeline requires orbit, signal and decision data on the same covered epoch and seed");
  }

  const probeFlights = log.entries.flatMap(entry => entry.launchedProbe ? [entry.launchedProbe] : []);
  const emissions = signalReplay.emissions;
  const emissionsAreTimeOrdered = emissions.every((emission, index) =>
    index === 0 || emission.emittedAtJulianYears >= emissions[index - 1]!.emittedAtJulianYears,
  );
  const probesAreTimeOrdered = probeFlights.every((flight, index) =>
    index === 0 || flight.launchAtJulianYears >= probeFlights[index - 1]!.launchAtJulianYears,
  );
  const deliveryIndex = indexFictionSignalDeliveries(signalReplay);
  const events: FictionTimelineEvent[] = [
    ...(orbit.events ?? []).map((source, index): FictionTimelineEvent => ({
      id: "orbit:" + index, kind: "orbit-event", elapsedJulianYears: source.elapsedJulianYears, source,
    })),
    ...signalReplay.emissions.map((source): FictionTimelineEvent => ({
      id: "emission:" + source.id, kind: "signal-emitted", elapsedJulianYears: source.emittedAtJulianYears, source,
    })),
    ...signalReplay.deliveries.map((source): FictionTimelineEvent => ({
      id: "delivery:" + source.id, kind: "signal-delivered", elapsedJulianYears: source.arrivesAtJulianYears, source,
    })),
    ...log.entries.map((source): FictionTimelineEvent => ({
      id: "ruling:" + source.tick + ":" + source.civilizationId, kind: "agent-ruling", elapsedJulianYears: source.timeJulianYears, source,
    })),
    ...probeFlights.flatMap((source): FictionTimelineEvent[] => [
      { id: "vehicle-launch:" + source.probeId, kind: "probe-launched", elapsedJulianYears: source.launchAtJulianYears, source },
      { id: "vehicle-arrival:" + source.probeId, kind: "probe-arrived", elapsedJulianYears: source.arrivalAtJulianYears, source },
    ]),
  ].filter(event => event.elapsedJulianYears >= start && event.elapsedJulianYears <= end);
  events.sort((a, b) => a.elapsedJulianYears - b.elapsedJulianYears || orderedText(a.id, b.id));
  const key = (tick: number, id: FictionCivilizationId) => tick + ":" + id;
  const applied = new Map(civilization.events.filter(event => event.kind === "action")
    .map(event => [key(event.tick, event.civilizationId), event]));
  const byTick = new Map<number, FictionAgentDecisionEntry[]>();
  for (const entry of log.entries) {
    const identifier = key(entry.tick, entry.civilizationId);
    const action = applied.get(identifier);
    if (snapshots[entry.tick]?.timeJulianYears !== entry.timeJulianYears ||
        action?.action !== entry.civilizationAction || action.timeJulianYears !== entry.timeJulianYears) {
      throw new RangeError("Decision does not match a civilization action");
    }
    applied.delete(identifier);
    const list = byTick.get(entry.tick);
    if (list) list.push(entry);
    else byTick.set(entry.tick, [entry]);
  }
  if (applied.size) throw new RangeError("Decision log omits civilization actions");

  function checkTime(time: number): void {
    if (!Number.isFinite(time) || time < start || time > end) throw new RangeError("Timeline cursor lies outside the shared window");
  }
  function frameAt(elapsedJulianYears: number) {
    checkTime(elapsedJulianYears);
    const snapshot = snapshots[upperBound(snapshots, elapsedJulianYears, state => state.timeJulianYears) - 1]!;
    const activeEmissions = emissionsAreTimeOrdered
      ? emissions.slice(0, upperBound(emissions, elapsedJulianYears, emission => emission.emittedAtJulianYears))
      : emissions.filter(emission => emission.emittedAtJulianYears <= elapsedJulianYears);
    const wavefronts = activeEmissions.flatMap((emission): FictionTimelineWavefront[] => {
      const radiusLy = elapsedJulianYears - emission.emittedAtJulianYears;
      if (radiusLy <= 0) return [];
      const z = emission.positionLy[2];
      return [{
        signalId: emission.id, centerLy: emission.positionLy, radiusLy,
        planeRingRadiusLy: radiusLy > Math.abs(z) ? Math.sqrt(radiusLy * radiusLy - z * z) : null,
      }];
    });
    const activeProbes = probesAreTimeOrdered
      ? probeFlights.slice(0, upperBound(probeFlights, elapsedJulianYears, flight => flight.launchAtJulianYears))
      : probeFlights.filter(flight => flight.launchAtJulianYears <= elapsedJulianYears);
    const probes = activeProbes.flatMap(flight => {
      const sample = sampleFictionProbeFlight(flight, elapsedJulianYears);
      return sample ? [sample] : [];
    });
    return {
      counterfactual: true as const, elapsedJulianYears,
      orbit: sampleOrbit(elapsedJulianYears),
      snapshot, decisions: byTick.get(snapshot.tick) ?? [],
      wavefronts, probes, eventCursor: upperBound(events, elapsedJulianYears, event => event.elapsedJulianYears),
    };
  }

  return {
    counterfactual: true as const, epoch: orbit.epoch, timeUnit: orbit.timeUnit,
    seed: civilization.seed, window, bodies: orbit.bodies, latitudeDeg: orbit.latitudeDeg,
    snapshots, sites: signalReplay.sites, events, probeFlights, frameAt,
    deliveredAt(civilizationId: FictionCivilizationId, elapsedJulianYears: number) {
      checkTime(elapsedJulianYears);
      if (!signalReplay.sites.some(site => site.id === civilizationId)) throw new RangeError("Unknown timeline observer");
      return deliveryIndex.deliveriesAt(civilizationId, elapsedJulianYears);
    },
  };
}

export async function loadFictionTimeline({
  seed = FICTION_NARRATIVE_SEED, mode = "scripted",
}: { readonly seed?: number; readonly mode?: "scripted" | "recorded-model" } = {}) {
  if (mode === "recorded-model" && seed !== FICTION_NARRATIVE_SEED) {
    throw new RangeError("The recorded narrative is available only for its original seed");
  }
  const [orbit, scenario] = await Promise.all([
    loadFictionTimelineOrbitSampler(), loadFictionNarrativeScenario(seed, { climateWindow: "narrative" }),
  ]);
  if (mode === "scripted") {
    const run = runFictionAgentGateway(scenario.options, scenario.spacecraft);
    return createFictionTimeline(orbit, run.replay, run.log);
  }
  const { model } = await loadFictionNarrativeDemo("deepseek");
  const run = replayFictionAgentDecisionLog(scenario.options, model.initialSpacecraft, model.log);
  return createFictionTimeline(orbit, run.replay, run.log);
}

export type FictionTimeline = Awaited<ReturnType<typeof loadFictionTimeline>>;
export type FictionTimelineFrame = ReturnType<FictionTimeline["frameAt"]>;
