import type { EphemerisFrame, TdbTime, Trajectory, TrajectoryOrigin, TrajectorySample, Vec3 } from "../astro/contract";
import type { ApolloFreeReturnFixture } from "./apolloFreeReturn";
import type { ArtemisReplay } from "./artemisReplay";
import { sampleCr3bpState } from "./cr3bp";
import type { EarthMarsLegId, propagateEarthMarsMission } from "./earthMarsMission";
import type { ImportedState } from "./importedEphemeris";
import { cr3bpAcceleration, NRHO_NODE_WIDTH, quinticHermiteState } from "./nrhoDenseTable";
import type { SlsAscentResult } from "./slsMission";
import { cubicHermiteState } from "./sourceHermite";

type Clock = "tdb-seconds-since-j2000" | "seconds-since-tli";
type Frame = EphemerisFrame | "earth-moon-synodic";
type Origin = TrajectoryOrigin | "model Earth–Moon barycenter";
type CartesianState = Pick<ImportedState, "posKm" | "velKmPerSec">;

interface ReplayArc<Sample> {
  readonly id: string;
  readonly frame: Frame;
  readonly origin: Origin;
  readonly samples: readonly Sample[];
}

export interface FlightPlaybackState<Sample> extends CartesianState {
  readonly clock: Clock;
  readonly timeS: number;
  readonly segmentId: string;
  readonly frame: Frame;
  readonly origin: Origin;
  /** Original fixture row, present only at an exact node. */
  readonly exactSample: Sample | null;
}

export interface FlightPlayback<Sample, Event> {
  readonly clock: Clock;
  readonly startS: number;
  readonly endS: number;
  readonly segments: readonly (ReplayArc<Sample> & { readonly startS: number; readonly endS: number })[];
  readonly events: readonly { readonly timeS: number; readonly source: Event }[];
  /** At a shared boundary, read the arriving segment unless a segment ID is supplied. */
  stateAt(timeS: number, segmentId?: string): FlightPlaybackState<Sample> | null;
  eventsAt(timeS: number): FlightPlayback<Sample, Event>["events"];
  /** Return all events in (fromS, toS], ordered by time and fixture order. */
  eventsBetween(fromS: number, toS: number): FlightPlayback<Sample, Event>["events"];
}

function assertTime(timeS: number): void {
  if (!Number.isFinite(timeS)) throw new RangeError("Playback seconds must be finite");
}

function tdbSeconds(time: TdbTime): number {
  if (time.scale !== "TDB") throw new RangeError("Expected TDB playback epoch");
  return time.secondsSinceJ2000;
}

function bound<T>(rows: ArrayLike<T>, time: number, timeOf: (row: T) => number, strict = false): number {
  let low = 0, high = rows.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const value = timeOf(rows[mid]!);
    if (value < time || (strict && value === time)) low = mid + 1;
    else high = mid;
  }
  return low;
}

function createPlayback<Sample, Event>(
  clock: Clock,
  arcs: readonly ReplayArc<Sample>[],
  sampleTime: (sample: Sample) => number,
  sampleState: (sample: Sample) => CartesianState,
  sourceEvents: readonly Event[],
  eventTime: (event: Event) => number,
  interpolate: (before: Sample, after: Sample, timeS: number, dt: number, fraction: number) => CartesianState =
    (a, b, _time, dt, u) => cubicHermiteState(sampleState(a), sampleState(b), dt, u),
): FlightPlayback<Sample, Event> {
  if (!arcs.length) throw new RangeError("Playback must contain a segment");
  const prepared = arcs.map(arc => {
    if (!arc.samples.length) throw new RangeError(`Playback segment ${arc.id} has no samples`);
    let previous = -Infinity;
    const times = Float64Array.from(arc.samples, sample => {
      const value = sampleTime(sample);
      assertTime(value);
      if (value <= previous) throw new RangeError(`Playback samples in ${arc.id} must be strictly ordered`);
      previous = value;
      return value;
    });
    return { segment: { ...arc, startS: times[0]!, endS: times[times.length - 1]! }, times };
  });
  const segments = prepared.map(({ segment }) => segment);
  const byId = new Map(prepared.map(entry => [entry.segment.id, entry]));
  if (byId.size !== segments.length) throw new RangeError("Playback segment IDs must be unique");
  for (let i = 1; i < segments.length; i++) {
    if (segments[i]!.startS < segments[i - 1]!.endS) throw new RangeError("Playback segments overlap or are out of order");
  }
  const events = sourceEvents.map(source => {
    const timeS = eventTime(source);
    assertTime(timeS);
    return { timeS, source };
  }).sort((a, b) => a.timeS - b.timeS);
  const eventEpoch = (event: (typeof events)[number]) => event.timeS;
  return {
    clock,
    startS: segments[0]!.startS,
    endS: segments.at(-1)!.endS,
    segments,
    events,
    stateAt(timeS, segmentId) {
      assertTime(timeS);
      const arc = segmentId === undefined
        ? prepared[bound(segments, timeS, row => row.startS, true) - 1] : byId.get(segmentId);
      if (segmentId !== undefined && !arc) throw new RangeError(`Unknown playback segment ${segmentId}`);
      if (!arc || timeS < arc.segment.startS || timeS > arc.segment.endS) return null;
      const { times, segment } = arc;
      const index = bound(times, timeS, time => time);
      const next = segment.samples[index]!;
      const atNode = times[index] === timeS;
      const dt = atNode ? 0 : times[index]! - times[index - 1]!;
      const state = atNode ? sampleState(next) : interpolate(
        segment.samples[index - 1]!, next, timeS, dt, (timeS - times[index - 1]!) / dt,
      );
      return { clock, timeS, segmentId: segment.id, frame: segment.frame, origin: segment.origin, ...state,
        exactSample: atNode ? next : null };
    },
    eventsAt(timeS) {
      assertTime(timeS);
      return events.slice(bound(events, timeS, eventEpoch), bound(events, timeS, eventEpoch, true));
    },
    eventsBetween(fromS, toS) {
      assertTime(fromS);
      assertTime(toS);
      if (fromS > toS) throw new RangeError("Playback event window must be ordered");
      return events.slice(bound(events, fromS, eventEpoch, true), bound(events, toS, eventEpoch, true));
    },
  };
}

const trajectoryTime = (sample: TrajectorySample) => tdbSeconds(sample.tdb);
const trajectoryState = (sample: TrajectorySample): CartesianState => ({ posKm: sample.pos, velKmPerSec: sample.vel });
const trajectoryArc = (id: string, { frame, origin, samples }: Trajectory): ReplayArc<TrajectorySample> => ({ id, frame, origin, samples });

export function createApolloFreeReturnPlayback(archive: ApolloFreeReturnFixture, frame: "ICRF" | "earth-moon-synodic" = "ICRF") {
  const { distanceKm, massParameter, timeUnitS, velocityUnitKmPerSec } = archive.parameters;
  const scale = ([x, y, z]: Vec3, factor: number): Vec3 => [x * factor, y * factor, z * factor];
  const rotatingKm = (pos: Vec3, vel: Vec3): CartesianState => ({
    posKm: scale(pos, distanceKm), velKmPerSec: scale(vel, velocityUnitKmPerSec),
  });
  const packNode = ({ positionRotatingNormalized: pos, velocityRotatingNormalized: vel }: ApolloFreeReturnFixture["samples"][number]) =>
    [...pos, ...vel, ...cr3bpAcceleration(massParameter, pos, vel)];
  const playback = createPlayback("seconds-since-tli", [{
    id: "free-return", frame, origin: archive.frame.origin, samples: archive.samples,
  }], sample => sample.timeS, sample => frame === "ICRF"
    ? { posKm: sample.positionIcrfKm, velKmPerSec: sample.velocityIcrfKmPerSec }
    : rotatingKm(sample.positionRotatingNormalized, sample.velocityRotatingNormalized),
  archive.events, event => event.timeS, (a, b, timeS, _dt, u) => {
    const h = b.timeNormalized - a.timeNormalized;
    // Curvature near Earth needs acceleration constraints. Interpolate in the CR3BP model first,
    // then rotate the interpolated state at the requested phase instead of rotating the knots.
    const { pos, vel } = quinticHermiteState([...packNode(a), ...packNode(b)], 0, NRHO_NODE_WIDTH, h, u);
    if (frame !== "ICRF") return rotatingKm(pos, vel);
    const inertial = sampleCr3bpState([...pos, ...vel], timeS / timeUnitS, archive.frame.axesAtOrientationEpoch);
    return { posKm: inertial.positionIcrfKm, velKmPerSec: inertial.velocityIcrfKmPerSec };
  });
  return { ...playback, archive };
}

type SlsAscentArchive = Pick<SlsAscentResult, "trajectory" | "missionEvents" | "insertion">;
export function createSlsAscentPlayback(archive: SlsAscentArchive) {
  const playback = createPlayback("tdb-seconds-since-j2000", [trajectoryArc("ascent", archive.trajectory)],
    trajectoryTime, trajectoryState, archive.missionEvents, event => event.tdbSecondsSinceJ2000);
  return { ...playback, archive };
}

export function createArtemisPlayback(archive: ArtemisReplay) {
  const playback = createPlayback("tdb-seconds-since-j2000", [trajectoryArc("orion-as-flown", archive.trajectory)],
    trajectoryTime, trajectoryState, archive.missionTimeline, event => tdbSeconds(event.tdb));
  return { ...playback, archive };
}

/** Load the same full-resolution archive used by the Node reference, without bundling it into the page. */
export async function loadArtemisPlayback(options?: Parameters<typeof import("./artemisReplayAsset").loadArtemisReplayAsset>[0]) {
  const { loadArtemisReplayAsset } = await import("./artemisReplayAsset");
  return createArtemisPlayback(await loadArtemisReplayAsset(options));
}

type EarthMarsArchive = Pick<ReturnType<typeof propagateEarthMarsMission>, "bPlane" | "insertionElements"> & {
  readonly legs: readonly { readonly id: EarthMarsLegId; readonly trajectory: Trajectory }[];
  readonly milestones: readonly { readonly kind: string; readonly legId: EarthMarsLegId; readonly tdb: TdbTime }[];
};
export function createEarthMarsPlayback(archive: EarthMarsArchive) {
  const playback = createPlayback("tdb-seconds-since-j2000",
    archive.legs.map(leg => trajectoryArc(leg.id, leg.trajectory)), trajectoryTime, trajectoryState,
    archive.milestones, event => tdbSeconds(event.tdb));
  return { ...playback, archive };
}

export interface MarsCruiseArchive {
  readonly missionId: "mars2020" | "tianwen-1";
  readonly timeScale: "TDB";
  readonly frame: "ICRF";
  readonly center: { readonly bodyId: "sun" };
  readonly modelTrajectory: Trajectory;
  readonly revisionDayEndTdb: TdbTime | null;
  readonly referenceStates: readonly ImportedState[];
  readonly comparisonColumns: readonly string[];
  readonly comparisonRows: readonly (readonly [number, number, number, number])[];
  readonly source: { readonly file: string; readonly url: string; readonly classification: string };
}

export function createMarsCruisePlayback(archive: MarsCruiseArchive) {
  const modelArc = trajectoryArc("model", archive.modelTrajectory);
  const modelOrigin = archive.modelTrajectory.origin;
  if (archive.timeScale !== "TDB" || archive.frame !== "ICRF" || archive.center.bodyId !== "sun" ||
      modelArc.frame !== archive.frame || modelOrigin === "SSB" ||
      modelOrigin.bodyId !== archive.center.bodyId) throw new RangeError("Expected Sun-centered ICRF cruise tracks");
  const first = modelArc.samples[0], last = modelArc.samples.at(-1);
  if (!first || !last) throw new RangeError("Cruise model has no samples");
  const events = [
    { kind: "model-departure" as const, tdb: first.tdb },
    ...(archive.revisionDayEndTdb ? [{ kind: "archive-revision-day-end" as const, tdb: archive.revisionDayEndTdb }] : []),
    { kind: "model-target-epoch" as const, tdb: last.tdb },
  ];
  const clock = "tdb-seconds-since-j2000";
  const model = createPlayback(clock, [modelArc], trajectoryTime, trajectoryState, events, event => tdbSeconds(event.tdb));
  const reference = createPlayback(clock, [{
    id: "reference", frame: archive.frame, origin: archive.center, samples: archive.referenceStates,
  }], sample => tdbSeconds(sample.tdb), ({ posKm, velKmPerSec }) => ({ posKm, velKmPerSec }),
  events, event => tdbSeconds(event.tdb));
  return {
    clock, archive, model, reference,
    stateAt: (timeS: number) => ({ model: model.stateAt(timeS), reference: reference.stateAt(timeS) }),
  };
}

export async function loadApolloFreeReturnPlayback(frame: "ICRF" | "earth-moon-synodic" = "ICRF") {
  const { default: archive } = await import("./fixtures/apollo-free-return.json");
  return createApolloFreeReturnPlayback(archive as unknown as ApolloFreeReturnFixture, frame);
}

export async function loadSlsAscentPlayback() {
  const { default: archive } = await import("./fixtures/sls-ascent-demonstrator.json");
  return {
    ...createSlsAscentPlayback(archive as unknown as SlsAscentArchive),
    vehicle: archive.vehicle,
    publishedInsertion: archive.reference.publishedInsertion,
  };
}

export async function loadEarthMarsPlayback() {
  const { default: archive } = await import("./fixtures/earth-mars-2028.json");
  return createEarthMarsPlayback(archive as unknown as EarthMarsArchive);
}
