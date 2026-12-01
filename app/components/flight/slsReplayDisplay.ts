import type { loadSlsAscentPlayback } from "../../lib/flight/flightPlayback";
import type { FlightDisplayEvent } from "./flightEvents";
import { segmentIndex, tdbSeconds, type BurnInterval } from "./trajectoryMath";

type SlsPlayback = Awaited<ReturnType<typeof loadSlsAscentPlayback>>;
type EventId = SlsPlayback["events"][number]["source"]["id"];

const EVENT_NAMES: Record<EventId, string> = {
  liftoff: "发射",
  "booster-cutoff": "助推器关机",
  "booster-separation": "助推器分离",
  "fairing-separation": "服务舱整流罩抛离",
  "abort-tower-separation": "逃逸塔抛离",
  "core-cutoff": "芯级关机",
  "orbit-insertion": "初始入轨",
  "core-separation": "芯级分离",
  "icps-ignition": "ICPS 点火 · 抬升近地点",
  "icps-cutoff": "ICPS 关机 · 抬升近地点",
  "tli-ignition": "ICPS 点火 · 地月转移注入",
  "tli-cutoff": "ICPS 关机 · 地月转移注入",
  "modeled-payload-separation": "Orion 与 ICPS 分离",
};

const PHASE_STARTS = [
  ["liftoff", "双助推器与芯级推进"],
  ["booster-cutoff", "芯级推进"],
  ["core-cutoff", "地球轨道滑行"],
  ["icps-ignition", "ICPS 抬升近地点"],
  ["icps-cutoff", "停泊轨道滑行"],
  ["tli-ignition", "ICPS 地月转移注入"],
  ["tli-cutoff", "转移轨道滑行"],
  ["modeled-payload-separation", "Orion 与 ICPS 已分离"],
] as const satisfies readonly (readonly [EventId, string])[];

const STAGE_DROPS = [
  ["booster-separation", "boosterDropMassKg"],
  ["fairing-separation", "fairingDropMassKg"],
  ["abort-tower-separation", "abortTowerDropMassKg"],
  ["core-separation", "coreDropMassKg"],
  ["modeled-payload-separation", "icpsDropMassKg"],
] as const satisfies readonly (readonly [EventId, keyof SlsPlayback["vehicle"]])[];

export function prepareSlsLaunch(playback: SlsPlayback) {
  const { trajectory, insertion } = playback.archive;
  const { samples } = trajectory;
  const epochs = new Map(playback.events.map(({ source, timeS }) => [source.id, timeS]));
  const timeOf = (id: EventId) => {
    const timeS = epochs.get(id);
    if (timeS === undefined) throw new RangeError(`Missing SLS mission event: ${id}`);
    return timeS;
  };

  const insertionTdbS = timeOf("orbit-insertion");
  const insertionSample = samples[insertion.sampleIndex];
  if (insertionSample?.tdb.secondsSinceJ2000 !== insertionTdbS) {
    throw new RangeError("SLS insertion must match its recorded state");
  }
  const events = playback.events.map(({ timeS, source }): FlightDisplayEvent => {
    const displayName = EVENT_NAMES[source.id];
    if (source.id === "orbit-insertion") {
      return { kind: "orbit-insertion", tdb: insertionSample.tdb, label: source.label, displayName };
    }
    const event = trajectory.events.find((item) => item.tdb.secondsSinceJ2000 === timeS && item.label === source.label);
    if (!event) throw new RangeError(`Missing SLS trajectory event: ${source.id}`);
    return { ...event, displayName };
  });
  const phases = PHASE_STARTS.map(([id, label]) => ({ start: timeOf(id), label }));
  const ignitionAndCutoff = new Set(events.filter((event) => event.kind === "burn-start" || event.kind === "burn-end")
    .map((event) => tdbSeconds(event.tdb)));
  const stageDropsKg = new Map(STAGE_DROPS.map(([id, field]) => [timeOf(id), playback.vehicle[field]]));
  const burnSpans: BurnInterval[] = [
    { start: timeOf("liftoff"), end: timeOf("core-cutoff") },
    { start: timeOf("icps-ignition"), end: timeOf("icps-cutoff") },
    { start: timeOf("tli-ignition"), end: timeOf("tli-cutoff") },
  ];

  function telemetryAt(timeS: number) {
    const i = segmentIndex(samples, timeS);
    const before = samples[i]!, after = samples[i + 1]!;
    const start = tdbSeconds(before.tdb), end = tdbSeconds(after.tdb);
    if (timeS >= end) return { massKg: after.massKg, thrustN: Math.hypot(...after.thrustN) };
    const fraction = Math.max(0, (timeS - start) / (end - start));
    const startThrustN = Math.hypot(...before.thrustN);
    // The ending knot at a separation belongs to the arriving stage. Restore the dropped dry
    // mass for interpolation up to the boundary. At a thrust transition, hold the left
    // magnitude up to the event because the fixture provides only the right-hand limit.
    const endMassKg = after.massKg + (stageDropsKg.get(end) ?? 0);
    const endThrustN = ignitionAndCutoff.has(end) ? startThrustN : Math.hypot(...after.thrustN);
    return {
      massKg: before.massKg + (endMassKg - before.massKg) * fraction,
      thrustN: startThrustN + (endThrustN - startThrustN) * fraction,
    };
  }

  return {
    events,
    /** TDB seconds since J2000 of a mission event (staging, ignition, cutoff) */
    timeOf,
    vehicle: playback.vehicle,
    // The archived insertion altitude is measured from the model's spherical Earth.
    earthRadiusKm: Math.hypot(...insertionSample.pos) - insertion.altitudeKm,
    insertion,
    insertionTdbS,
    publishedInsertion: playback.publishedInsertion,
    burnSpans,
    telemetryAt,
    phaseAt: (timeS: number) => (phases.findLast((phase) => phase.start <= timeS) ?? phases[0]!).label,
  };
}
