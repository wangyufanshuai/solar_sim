import type { Quaternion, TdbTime, Trajectory, TrajectoryEvent, Vec3 } from "../astro/contract";
import { importedStateToIcrf } from "../astro/missionFrames";
import { sampleImportedSegment, validateImportedEphemeris, finiteVector, type ImportedEphemeris, type ImportedState, type SourceInterpolation } from "./importedEphemeris";
import { importHorizons } from "./horizonsImport";
import { importOem } from "./oemImport";
import { importTle, parseTleCatalog } from "./tleImport";

export type MissionImportRequest = {
  readonly content: string;
  readonly sourceReference: string;
} & ({ readonly format: "OEM" | "Horizons" } | {
  readonly format: "TLE";
  readonly catalogId: string;
  readonly epochs: readonly TdbTime[];
});

/** One input boundary with explicit formats. Source frames are not renamed to ICRF. */
export function importMission(request: MissionImportRequest): ImportedEphemeris {
  if (request.format === "OEM") return importOem(request.content, request.sourceReference);
  if (request.format === "Horizons") return importHorizons(request.content, request.sourceReference);
  if (request.format !== "TLE") throw new RangeError("Unknown mission input format");
  const records = parseTleCatalog(request.content).filter(record => record.catalogId === request.catalogId);
  if (records.length !== 1) throw new RangeError("TLE selection must resolve exactly one catalogue record");
  return importTle(records[0]!, request.epochs, request.sourceReference);
}

export type AncillaryStatus = "measured" | "modeled" | "unavailable";
export interface ReplayAncillaryModel {
  /** UI adapters must hide unknown mass/thrust/attitude readouts and label modeled values. */
  readonly status: { readonly mass: AncillaryStatus; readonly thrust: AncillaryStatus; readonly attitude: AncillaryStatus };
  readonly description: string;
  /** Mandatory even for display placeholders. Never inferred from source position/velocity. */
  readonly sample: (stateIcrf: ImportedState) => { readonly massKg: number; readonly thrustN: Vec3; readonly attitude: Quaternion };
}
export interface ReferencedMissionEvent extends TrajectoryEvent {
  readonly sourceReference: string;
}
/** Engine-owned import output. `trajectory` alone satisfies the existing shared contract. */
export interface MissionReplay {
  readonly trajectory: Trajectory;
  readonly importInfo: {
    readonly sourceReference: string;
    readonly nativeFrame: string;
    readonly nativeTimeSystem: string;
    readonly frameModel: string;
    readonly ancillary: ReplayAncillaryModel["status"];
    readonly ancillaryDescription: string;
    readonly interpolation: "cubic-Hermite-in-source-frame" | "guarded-Hermite-7-in-source-frame";
    readonly eventReferences: readonly ReferencedMissionEvent[];
    readonly notes: readonly string[];
  };
}

function radialRate(state: ImportedState): number {
  const radius = Math.hypot(...state.posKm);
  if (!(radius > 0)) throw new RangeError("Cannot derive an event at zero radius");
  return (state.posKm[0] * state.velKmPerSec[0] + state.posKm[1] * state.velKmPerSec[1] + state.posKm[2] * state.velKmPerSec[2]) / radius;
}

/** Derive periapsis from a radial-velocity sign change; this is a model event, not a source annotation. */
export function derivePeriapsisEvents(ephemeris: ImportedEphemeris, segmentIndex: number, interpolation?: SourceInterpolation): ReferencedMissionEvent[] {
  validateImportedEphemeris(ephemeris);
  const segment = ephemeris.segments[segmentIndex];
  if (!segment) throw new RangeError("Missing source segment");
  const events: ReferencedMissionEvent[] = [];
  for (let index = 1; index < segment.states.length; index++) {
    const left = segment.states[index - 1]!, right = segment.states[index]!;
    const leftRate = radialRate(left), rightRate = radialRate(right);
    if (!(leftRate < 0 && rightRate >= 0)) continue;
    let lo = left.tdb.secondsSinceJ2000, hi = right.tdb.secondsSinceJ2000;
    for (let iteration = 0; iteration < 60 && hi - lo > 1e-6; iteration++) {
      const mid = (lo + hi) / 2;
      const state = sampleImportedSegment(segment, { scale: "TDB", secondsSinceJ2000: mid }, interpolation);
      if (radialRate(state) < 0) lo = mid; else hi = mid;
    }
    const tdb = { scale: "TDB" as const, secondsSinceJ2000: (lo + hi) / 2 };
    events.push({ tdb, kind: "periapsis", bodyId: segment.center === "SSB" ? undefined : segment.center.bodyId,
      label: "由源状态径向速度根推导", sourceReference: ephemeris.sourceReference });
  }
  return events;
}

export function sampleMissionIcrf(ephemeris: ImportedEphemeris, segmentIndex: number, tdb: TdbTime, interpolation?: SourceInterpolation): ImportedState {
  const segment = ephemeris.segments[segmentIndex];
  if (!segment) throw new RangeError("Missing source segment");
  return importedStateToIcrf(sampleImportedSegment(segment, tdb, interpolation), segment.frame);
}

/** Preserve segment gaps by producing one replay per segment; auxiliary fields require a declared model. */
export function createMissionReplay(ephemeris: ImportedEphemeris, options: {
  readonly segmentIndex: number;
  readonly ancillary: ReplayAncillaryModel;
  readonly epochs?: readonly TdbTime[];
  readonly interpolation?: SourceInterpolation;
  readonly events?: readonly ReferencedMissionEvent[];
  readonly derivePeriapsis?: boolean;
}): MissionReplay {
  validateImportedEphemeris(ephemeris);
  const segment = ephemeris.segments[options.segmentIndex], ancillary = options.ancillary;
  if (!segment) throw new RangeError("Missing source segment");
  if (!ancillary.description || [ancillary.status.mass, ancillary.status.thrust, ancillary.status.attitude].some(value => !["measured", "modeled", "unavailable"].includes(value))) throw new RangeError("Replay auxiliary data must declare their source/status");
  const start = segment.usableStart.secondsSinceJ2000, end = segment.usableEnd.secondsSinceJ2000;
  const sourceEpochs = [segment.usableStart, ...segment.states.map(state => state.tdb).filter(t => t.secondsSinceJ2000 > start && t.secondsSinceJ2000 < end),
    ...(start === end ? [] : [segment.usableEnd])];
  const epochs = options.epochs ?? sourceEpochs;
  const interpolation: SourceInterpolation = options.interpolation ??
    (ephemeris.source === "OEM" &&
      (segment.interpolation?.method.toUpperCase() === "HERMITE" || segment.states.length >= 4)
      ? { method: "guarded-Hermite-7" }
      : { method: "cubic-Hermite" });
  if (!epochs.length || epochs.length > 1_000_000) throw new RangeError("Replay requires a bounded nonempty epoch list");
  let previous = -Infinity;
  const samples = epochs.map(tdb => {
    if (tdb.secondsSinceJ2000 <= previous) throw new RangeError("Replay epochs must increase");
    previous = tdb.secondsSinceJ2000;
    const state = sampleMissionIcrf(ephemeris, options.segmentIndex, tdb, interpolation);
    const auxiliary = ancillary.sample(state);
    if (!Number.isFinite(auxiliary.massKg) || auxiliary.massKg < 0) throw new RangeError("Replay mass must be finite and nonnegative");
    const q = auxiliary.attitude;
    if (q.length !== 4 || !q.every(Number.isFinite) || Math.abs(Math.hypot(...q) - 1) > 1e-8) throw new RangeError("Replay attitude must be a unit quaternion");
    return { tdb: { ...tdb }, pos: state.posKm, vel: state.velKmPerSec, massKg: auxiliary.massKg,
      thrustN: finiteVector(auxiliary.thrustN, "Replay thrust"), attitude: [...q] as Quaternion };
  });
  const eventReferences = ([...(options.derivePeriapsis ? derivePeriapsisEvents(ephemeris, options.segmentIndex, interpolation) : []), ...(options.events ?? [])]).map(event => {
    if (event.tdb.scale !== "TDB" || !Number.isFinite(event.tdb.secondsSinceJ2000) || event.tdb.secondsSinceJ2000 < samples[0]!.tdb.secondsSinceJ2000 ||
        event.tdb.secondsSinceJ2000 > samples.at(-1)!.tdb.secondsSinceJ2000 || !event.sourceReference) throw new RangeError("Mission events require a source and an epoch inside the replay");
    if (!["burn-start", "burn-end", "soi", "periapsis", "eclipse-in", "eclipse-out", "staging"].includes(event.kind)) throw new RangeError("Unknown mission event kind");
    return { ...event, tdb: { ...event.tdb } };
  }).sort((a, b) => a.tdb.secondsSinceJ2000 - b.tdb.secondsSinceJ2000);
  return {
    trajectory: { craftId: ephemeris.craftId, frame: "ICRF", origin: segment.center === "SSB" ? "SSB" : { ...segment.center },
      samples, events: eventReferences.map(({ sourceReference: _source, ...event }) => event), provenance: { source: ephemeris.source } },
    importInfo: { sourceReference: ephemeris.sourceReference, nativeFrame: segment.frame, nativeTimeSystem: segment.timeSystem,
      frameModel: segment.frame === "TEME" ? "IAU1976/1980 + Eqeq94 + IAU2000 bias (classical approximation)" : segment.frame === "EME2000" ? "IAU2000 frame bias" : "fixed inertial rotation",
      ancillary: { ...ancillary.status }, ancillaryDescription: ancillary.description,
      interpolation: interpolation.method === "guarded-Hermite-7" ? "guarded-Hermite-7-in-source-frame" : "cubic-Hermite-in-source-frame",
      eventReferences, notes: [...ephemeris.notes] },
  };
}
