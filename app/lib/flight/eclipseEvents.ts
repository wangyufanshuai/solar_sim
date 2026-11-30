import type { EphemerisEvaluator, ReferenceCenter, TdbTime, TrajectoryEvent, Vec3 } from "../astro/contract";
import { sampleImportedSegment, type ImportedEphemeris, type ImportedSegment, type SourceInterpolation } from "./importedEphemeris";
import { sampleMissionIcrf } from "./missionReplay";
import type { MissionReplay } from "./missionReplay";

/** Outer penumbral contact, full occultation, or optional annular contact. */
export type EclipseBoundary = "penumbra" | "umbra" | "antumbra";
export type EclipsePhase = "sunlit" | "penumbra" | "umbra" | "antumbra";

export interface EclipseModel {
  readonly shape: "sphere";
  readonly illumination: "finite-sun-disc";
  readonly correction: "geometric-NONE";
  readonly frame: "ICRF";
  readonly sunBodyId: string;
  readonly sunRadiusKm: number;
  readonly occulterBodyId: string;
  readonly occulterRadiusKm: number;
}

export interface DerivedEclipseEvent extends TrajectoryEvent {
  readonly kind: "eclipse-in" | "eclipse-out";
  readonly boundary: EclipseBoundary;
  readonly sourceReference: string;
  /** Actual sign-change bracket for derived events; null in UI-only fixtures. */
  readonly bracketTdbSeconds: readonly [number, number] | null;
  readonly timeUncertaintyS: number | null;
  readonly angularResidualRad: number | null;
}

export interface EclipseContact {
  readonly tdb: TdbTime;
  readonly boundary: EclipseBoundary;
  /** A touch has no sign change; a window edge has no two-sided transition evidence. */
  readonly kind: "grazing" | "window-edge";
  readonly angularResidualRad: number;
}

export interface EclipseEventSet {
  readonly craftId: string;
  readonly segmentIndex: number;
  readonly start: TdbTime;
  readonly end: TdbTime;
  readonly initialPhase: EclipsePhase;
  readonly finalPhase: EclipsePhase;
  readonly model: EclipseModel;
  readonly boundaries: readonly EclipseBoundary[];
  readonly events: readonly DerivedEclipseEvent[];
  readonly contacts: readonly EclipseContact[];
  readonly provenance: {
    readonly basis: "derived" | "fixture";
    readonly sourceReference: string;
    readonly ephemerisRevision: string;
    readonly interpolation: string;
  };
  readonly search: {
    readonly scanStepS: number;
    readonly timeToleranceS: number;
    readonly grazingAngleToleranceRad: number;
    readonly geometryEvaluations: number;
    readonly extremaAssumption: "at-most-one-extremum-per-scan-interval";
  } | null;
}

export interface EclipseSearchOptions {
  readonly start: TdbTime;
  readonly end: TdbTime;
  readonly model: EclipseModel;
  readonly boundaries?: readonly EclipseBoundary[];
  readonly scanStepS?: number;
  readonly timeToleranceS?: number;
  readonly grazingAngleToleranceRad?: number;
  readonly ephemerisRevision: string;
}

export interface MissionEclipseRequest extends EclipseSearchOptions {
  readonly ephemeris: ImportedEphemeris;
  /** Exactly one source segment; searching across gaps requires separate requests. */
  readonly segmentIndex: number;
  readonly evaluator: Pick<EphemerisEvaluator, "bodyState">;
  readonly interpolation?: SourceInterpolation;
  readonly sourceReference?: string;
  readonly craftId?: string;
}

export interface EclipseGeometry {
  readonly separationRad: number;
  readonly sunAngularRadiusRad: number;
  readonly occulterAngularRadiusRad: number;
  readonly occulterInFront: boolean;
  readonly phase: EclipsePhase;
}

export interface EclipseVectors {
  /** Geometric vectors from the spacecraft, at the same epoch, in km and ICRF axes. */
  readonly sunFromCraftKm: Vec3;
  readonly occulterFromCraftKm: Vec3;
}

const EPSILON = 1e-15;

function finite(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new RangeError(`${label} must be finite`);
  return value;
}

function positive(value: number, label: string): number {
  if (!(finite(value, label) > 0)) throw new RangeError(`${label} must be positive`);
  return value;
}

function assertTdb(value: TdbTime, label: string): void {
  if (value.scale !== "TDB" || !Number.isFinite(value.secondsSinceJ2000)) throw new RangeError(`${label} must be finite TDB`);
}

function vectorLength(value: Vec3): number {
  return Math.hypot(...value);
}

function angularSeparation(a: Vec3, b: Vec3): number {
  const aLength = vectorLength(a), bLength = vectorLength(b);
  if (!(aLength > 0) || !(bLength > 0)) throw new RangeError("Eclipse vectors must be nonzero");
  const [ax, ay, az] = a.map(value => value / aLength) as unknown as Vec3;
  const [bx, by, bz] = b.map(value => value / bLength) as unknown as Vec3;
  return Math.atan2(Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx), ax * bx + ay * by + az * bz);
}

function angularRadius(radiusKm: number, distanceKm: number, label: string): number {
  if (!(distanceKm > 0) || radiusKm < 0 || radiusKm > distanceKm) throw new RangeError(`${label} radius is invalid for its distance`);
  return Math.asin(Math.min(1, radiusKm / distanceKm));
}

/** Compute finite-disc contact geometry for same-epoch geometric vectors. */
export function eclipseGeometry(vectors: EclipseVectors, model: EclipseModel): EclipseGeometry {
  const sunDistance = vectorLength(vectors.sunFromCraftKm), occulterDistance = vectorLength(vectors.occulterFromCraftKm);
  const sunAngularRadiusRad = angularRadius(model.sunRadiusKm, sunDistance, "Sun");
  const occulterAngularRadiusRad = angularRadius(model.occulterRadiusKm, occulterDistance, "Occulter");
  const occulterInFront = occulterDistance + EPSILON < sunDistance;
  if (!occulterInFront) return { separationRad: angularSeparation(vectors.sunFromCraftKm, vectors.occulterFromCraftKm), sunAngularRadiusRad, occulterAngularRadiusRad, occulterInFront, phase: "sunlit" };
  const separationRad = angularSeparation(vectors.sunFromCraftKm, vectors.occulterFromCraftKm);
  const externalContact = sunAngularRadiusRad + occulterAngularRadiusRad;
  if (separationRad > externalContact) return { separationRad, sunAngularRadiusRad, occulterAngularRadiusRad, occulterInFront, phase: "sunlit" };
  if (occulterAngularRadiusRad >= sunAngularRadiusRad + separationRad) return { separationRad, sunAngularRadiusRad, occulterAngularRadiusRad, occulterInFront, phase: "umbra" };
  if (sunAngularRadiusRad >= occulterAngularRadiusRad + separationRad) return { separationRad, sunAngularRadiusRad, occulterAngularRadiusRad, occulterInFront, phase: "antumbra" };
  return { separationRad, sunAngularRadiusRad, occulterAngularRadiusRad, occulterInFront, phase: "penumbra" };
}

function boundaryGap(geometry: EclipseGeometry, boundary: EclipseBoundary): number {
  if (!geometry.occulterInFront) return Math.abs(geometry.separationRad) + geometry.sunAngularRadiusRad + geometry.occulterAngularRadiusRad;
  if (boundary === "penumbra") return geometry.separationRad - geometry.sunAngularRadiusRad - geometry.occulterAngularRadiusRad;
  if (boundary === "umbra") return geometry.separationRad + geometry.sunAngularRadiusRad - geometry.occulterAngularRadiusRad;
  return geometry.separationRad + geometry.occulterAngularRadiusRad - geometry.sunAngularRadiusRad;
}

function uniqueBoundaries(boundaries: readonly EclipseBoundary[] | undefined): EclipseBoundary[] {
  const values = boundaries?.length ? [...boundaries] : ["penumbra", "umbra"] as EclipseBoundary[];
  if (new Set(values).size !== values.length) throw new RangeError("Eclipse boundaries must be unique");
  if (values.some(value => !["penumbra", "umbra", "antumbra"].includes(value))) throw new RangeError("Unknown eclipse boundary");
  return values;
}

function interpolateTime(a: number, b: number, fraction: number): number {
  return a + (b - a) * fraction;
}

interface GapSample {
  readonly time: number;
  readonly gap: number;
}

interface EclipseRoot {
  readonly time: number;
  readonly residual: number;
  readonly bracket: readonly [number, number];
}

function signChange(a: number, b: number): boolean {
  return (a < 0 && b > 0) || (a > 0 && b < 0);
}

function bisectRoot(sample: (time: number) => GapSample, left: GapSample, right: GapSample, toleranceS: number): EclipseRoot {
  let lo = left;
  let hi = right;
  while (hi.time - lo.time > toleranceS) {
    const midpoint = interpolateTime(lo.time, hi.time, 0.5);
    if (midpoint === lo.time || midpoint === hi.time) break;
    const mid = sample(midpoint);
    if (mid.gap === 0) return { time: mid.time, residual: 0, bracket: [mid.time, mid.time] };
    if (signChange(lo.gap, mid.gap)) hi = mid;
    else lo = mid;
  }
  const mid = sample(interpolateTime(lo.time, hi.time, 0.5));
  return { time: mid.time, residual: Math.abs(mid.gap), bracket: [lo.time, hi.time] };
}

const GOLDEN_FRACTION = (Math.sqrt(5) - 1) / 2;

/** Seek a minimum for sunlit endpoints or a maximum for two endpoints inside the boundary. */
function interiorExtremum(
  sample: (time: number) => GapSample, left: GapSample, right: GapSample, side: number, toleranceS: number,
): GapSample | undefined {
  let lo = left.time;
  let hi = right.time;
  let a = sample(interpolateTime(lo, hi, 1 - GOLDEN_FRACTION));
  let b = sample(interpolateTime(lo, hi, GOLDEN_FRACTION));
  while (hi - lo > toleranceS && lo < a.time && a.time < b.time && b.time < hi) {
    if (side * a.gap < side * b.gap) {
      hi = b.time;
      b = a;
      a = sample(interpolateTime(lo, hi, 1 - GOLDEN_FRACTION));
    } else {
      lo = a.time;
      a = b;
      b = sample(interpolateTime(lo, hi, GOLDEN_FRACTION));
    }
  }
  const mid = sample(interpolateTime(lo, hi, 0.5));
  const best = [a, b, mid].reduce((x, y) => side * x.gap < side * y.gap ? x : y);
  if (left.time < best.time && best.time < right.time &&
      side * best.gap < Math.min(side * left.gap, side * right.gap)) return best;
}

export interface EclipseStateSearchOptions extends EclipseSearchOptions {
  readonly sourceReference?: string;
  readonly craftId?: string;
  readonly segmentIndex?: number;
  readonly interpolation?: string;
}

/** Search one continuous geometric state source for finite-disc eclipse contacts. */
export function searchEclipseEvents(
  stateAt: (tdb: TdbTime) => EclipseVectors,
  options: EclipseStateSearchOptions,
): EclipseEventSet {
  assertTdb(options.start, "Eclipse search start");
  assertTdb(options.end, "Eclipse search end");
  if (options.start.secondsSinceJ2000 > options.end.secondsSinceJ2000) throw new RangeError("Eclipse search start must not exceed end");
  if (!options.ephemerisRevision) throw new RangeError("Eclipse ephemeris revision is required");
  const boundaries = uniqueBoundaries(options.boundaries);
  const scanStepS = positive(options.scanStepS ?? 30, "Eclipse scan step");
  const timeToleranceS = positive(options.timeToleranceS ?? 1e-6, "Eclipse time tolerance");
  const grazingAngleToleranceRad = positive(options.grazingAngleToleranceRad ?? 1e-10, "Eclipse grazing tolerance");
  const model = options.model;
  if (model.shape !== "sphere" || model.illumination !== "finite-sun-disc" || model.correction !== "geometric-NONE" || model.frame !== "ICRF") throw new RangeError("Unsupported eclipse model");
  positive(model.sunRadiusKm, "Sun radius");
  positive(model.occulterRadiusKm, "Occulter radius");

  const startS = options.start.secondsSinceJ2000, endS = options.end.secondsSinceJ2000;
  const span = finite(endS - startS, "Eclipse window span");
  const intervalCount = Math.max(1, Math.ceil(span / scanStepS));
  const sampleTimes = Array.from({ length: intervalCount + 1 }, (_, index) =>
    index === intervalCount ? endS : interpolateTime(startS, endS, index / intervalCount),
  ).filter((time, index, times) => index === 0 || time > times[index - 1]!);
  const cache = new Map<number, EclipseGeometry>();
  let geometryEvaluations = 0;
  const geometryAt = (secondsSinceJ2000: number): EclipseGeometry => {
    const cached = cache.get(secondsSinceJ2000);
    if (cached) return cached;
    const geometry = eclipseGeometry(stateAt({ scale: "TDB", secondsSinceJ2000 }), model);
    cache.set(secondsSinceJ2000, geometry);
    geometryEvaluations++;
    return geometry;
  };
  const initialPhase = geometryAt(startS).phase, finalPhase = geometryAt(endS).phase;
  const events: DerivedEclipseEvent[] = [], contacts: EclipseContact[] = [];
  const sourceReference = options.sourceReference ?? "derived geometric state source";
  const addContact = (boundary: EclipseBoundary, time: number, kind: EclipseContact["kind"], residual: number) => {
    contacts.push({ tdb: { scale: "TDB", secondsSinceJ2000: time }, boundary, kind, angularResidualRad: residual });
  };
  const addEvent = (boundary: EclipseBoundary, root: EclipseRoot, before: number) => {
    events.push({
      tdb: { scale: "TDB", secondsSinceJ2000: root.time },
      kind: before > 0 ? "eclipse-in" : "eclipse-out", boundary, bodyId: model.occulterBodyId,
      label: `由有限太阳圆盘几何根推导（${boundary}）`, sourceReference,
      bracketTdbSeconds: root.bracket,
      timeUncertaintyS: Math.max(root.time - root.bracket[0], root.bracket[1] - root.time),
      angularResidualRad: root.residual,
    });
  };

  for (const boundary of boundaries) {
    const sample = (time: number): GapSample => ({ time, gap: boundaryGap(geometryAt(time), boundary) });
    const nodes = [sample(sampleTimes[0]!)];
    for (const time of sampleTimes.slice(1)) {
      const left = nodes.at(-1)!;
      const right = sample(time);
      if (!signChange(left.gap, right.gap)) {
        const side = Math.sign(left.gap || right.gap);
        const inside = side === 0
          ? sample(interpolateTime(left.time, right.time, 0.5))
          : interiorExtremum(sample, left, right, side, timeToleranceS / 4);
        if (inside && left.time < inside.time && inside.time < right.time) {
          if (left.gap !== 0 && right.gap !== 0 && Math.abs(inside.gap) <= grazingAngleToleranceRad) {
            addContact(boundary, inside.time, "grazing", Math.abs(inside.gap));
          } else {
            nodes.push(inside);
          }
        }
      }
      nodes.push(right);
    }

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      const next = nodes[i + 1];
      if (node.gap !== 0) {
        if (next && signChange(node.gap, next.gap)) addEvent(boundary, bisectRoot(sample, node, next, timeToleranceS), node.gap);
        continue;
      }
      const before = nodes[i - 1];
      let lastZero = i;
      while (nodes[lastZero + 1]?.gap === 0) lastZero++;
      const after = nodes[lastZero + 1];
      if (!before || !after) {
        if (!before) addContact(boundary, startS, "window-edge", 0);
        if (!after && endS !== startS) addContact(boundary, endS, "window-edge", 0);
      } else if (lastZero === i && signChange(before.gap, after.gap)) {
        addEvent(boundary, { time: node.time, residual: 0, bracket: [node.time, node.time] }, before.gap);
      } else {
        addContact(boundary, node.time, "grazing", 0);
      }
      i = lastZero;
    }
  }
  events.sort((a, b) => a.tdb.secondsSinceJ2000 - b.tdb.secondsSinceJ2000);
  contacts.sort((a, b) => a.tdb.secondsSinceJ2000 - b.tdb.secondsSinceJ2000);
  return {
    craftId: options.craftId ?? "unknown-craft", segmentIndex: options.segmentIndex ?? 0,
    start: { ...options.start }, end: { ...options.end }, initialPhase, finalPhase, model, boundaries,
    events, contacts, provenance: { basis: "derived", sourceReference, ephemerisRevision: options.ephemerisRevision, interpolation: options.interpolation ?? "caller-defined" },
    search: { scanStepS, timeToleranceS, grazingAngleToleranceRad, geometryEvaluations, extremaAssumption: "at-most-one-extremum-per-scan-interval" },
  };
}

function vectorsFromCraft(
  evaluator: Pick<EphemerisEvaluator, "bodyState">, model: EclipseModel, center: ReferenceCenter, tdb: TdbTime, craft: Vec3,
): EclipseVectors {
  const sun = evaluator.bodyState(model.sunBodyId, tdb, "ICRF", center).posKm;
  const occulter = center !== "SSB" && model.occulterBodyId === center.bodyId
    ? [0, 0, 0] as Vec3
    : evaluator.bodyState(model.occulterBodyId, tdb, "ICRF", center).posKm;
  return {
    sunFromCraftKm: [sun[0] - craft[0], sun[1] - craft[1], sun[2] - craft[2]],
    occulterFromCraftKm: [occulter[0] - craft[0], occulter[1] - craft[1], occulter[2] - craft[2]],
  };
}

/** Adapt one source-frame mission segment using the caller's source interpolation. */
export function deriveMissionEclipseEvents(request: MissionEclipseRequest): EclipseEventSet {
  assertTdb(request.start, "Eclipse search start");
  assertTdb(request.end, "Eclipse search end");
  const segment = request.ephemeris.segments[request.segmentIndex];
  if (!segment) throw new RangeError("Missing mission segment");
  if (segment.usableStart.secondsSinceJ2000 > request.start.secondsSinceJ2000 || segment.usableEnd.secondsSinceJ2000 < request.end.secondsSinceJ2000) throw new RangeError("Eclipse search crosses mission segment bounds");
  return searchEclipseEvents(tdb => {
    const craft = sampleMissionIcrf(request.ephemeris, request.segmentIndex, tdb, request.interpolation).posKm;
    return vectorsFromCraft(request.evaluator, request.model, segment.center, tdb, craft);
  }, {
    ...request,
    craftId: request.craftId ?? request.ephemeris.craftId,
    sourceReference: request.sourceReference ?? request.ephemeris.sourceReference,
    interpolation: `${request.interpolation?.method ?? "cubic-Hermite"}-in-source-frame`,
  });
}

/** Search the published replay itself, pairing its ICRF position and velocity knots. */
export function deriveReplayEclipseEvents(
  replay: MissionReplay,
  evaluator: Pick<EphemerisEvaluator, "bodyState">,
  options: EclipseSearchOptions,
): EclipseEventSet {
  const { trajectory, importInfo } = replay;
  if (trajectory.frame !== "ICRF" || trajectory.samples.length < 2) throw new RangeError("Eclipse replay requires ICRF and at least two samples");
  const states = trajectory.samples.map(({ tdb, pos, vel }) => ({ tdb, posKm: pos, velKmPerSec: vel }));
  const segment: ImportedSegment = {
    frame: "ICRF", center: trajectory.origin, timeSystem: "TDB", states,
    usableStart: states[0]!.tdb, usableEnd: states.at(-1)!.tdb,
  };
  if (options.start.secondsSinceJ2000 < segment.usableStart.secondsSinceJ2000 ||
      options.end.secondsSinceJ2000 > segment.usableEnd.secondsSinceJ2000) throw new RangeError("Eclipse window exceeds replay samples");
  return searchEclipseEvents(tdb => {
    const craft = sampleImportedSegment(segment, tdb).posKm;
    return vectorsFromCraft(evaluator, options.model, segment.center, tdb, craft);
  }, {
    ...options, craftId: trajectory.craftId, sourceReference: importInfo.sourceReference,
    interpolation: "cubic-Hermite-in-replay-ICRF",
  });
}
