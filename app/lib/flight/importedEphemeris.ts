import type { ReferenceCenter, TdbTime } from "../astro/contract";
import { finiteVector, type ImportFrame, type ImportedState } from "../astro/missionFrames";
export { finiteVector } from "../astro/missionFrames";
export type { ImportFrame, ImportedState } from "../astro/missionFrames";
import type { ImportTimeSystem } from "./importTime";
import { cubicHermiteState, hermiteFourPoint } from "./sourceHermite";

/** Source frames are retained until an explicit, validated conversion to ICRF. */
export type ImportSource = "SGP4" | "OEM" | "Horizons";
export interface ImportedSegment {
  readonly frame: ImportFrame;
  readonly center: ReferenceCenter;
  readonly timeSystem: ImportTimeSystem;
  readonly states: readonly ImportedState[];
  readonly usableStart: TdbTime;
  readonly usableEnd: TdbTime;
  /** Source recommendation is metadata; this module always uses cubic Hermite. */
  readonly interpolation?: { readonly method: string; readonly degree?: number };
}
export interface ImportedEphemeris {
  readonly craftId: string;
  readonly name: string;
  readonly source: ImportSource;
  readonly sourceReference: string;
  readonly segments: readonly ImportedSegment[];
  readonly notes: readonly string[];
  readonly comments?: readonly string[];
}

/** Validate source order without sorting, joining gaps, or changing segment priorities. */
export function validateImportedEphemeris(ephemeris: ImportedEphemeris): ImportedEphemeris {
  if (!ephemeris.craftId || !ephemeris.name || !ephemeris.sourceReference || !ephemeris.segments.length) throw new RangeError("Missing ephemeris identity or source");
  for (const segment of ephemeris.segments) {
    if (!["ICRF", "EME2000", "ECLIPJ2000", "TEME"].includes(segment.frame)) throw new RangeError("Unsupported source frame");
    if (!segment.states.length || segment.states.length > 1_000_000) throw new RangeError("Ephemeris segment has no states or exceeds the row limit");
    let previous = -Infinity;
    for (const state of segment.states) {
      const t = state.tdb.secondsSinceJ2000;
      if (state.tdb.scale !== "TDB" || !Number.isFinite(t) || t <= previous) throw new RangeError("Source epochs must be finite, strictly increasing TDB");
      finiteVector(state.posKm, "Position");
      finiteVector(state.velKmPerSec, "Velocity");
      if (state.accelerationKmPerSec2) finiteVector(state.accelerationKmPerSec2, "Acceleration");
      previous = t;
    }
    const start = segment.usableStart.secondsSinceJ2000, end = segment.usableEnd.secondsSinceJ2000;
    if (segment.usableStart.scale !== "TDB" || segment.usableEnd.scale !== "TDB" ||
        !Number.isFinite(start) || !Number.isFinite(end) || start > end ||
        start < segment.states[0]!.tdb.secondsSinceJ2000 || end > previous) throw new RangeError("Usable interval lies outside source data");
  }
  return ephemeris;
}

export interface SourceInterpolation {
  readonly method?: "cubic-Hermite" | "guarded-Hermite-7";
  /** Known discontinuities must coincide with source-state epochs. */
  readonly boundaries?: readonly TdbTime[];
}

/** Hermite position and its derivative. Higher-order mode never crosses declared boundaries. */
export function sampleImportedSegment(segment: ImportedSegment, tdb: TdbTime, options: SourceInterpolation = {}): ImportedState {
  const t = tdb.secondsSinceJ2000, states = segment.states;
  if (tdb.scale !== "TDB" || !Number.isFinite(t) || t < segment.usableStart.secondsSinceJ2000 ||
      t > segment.usableEnd.secondsSinceJ2000) throw new RangeError("Epoch outside usable source segment");
  let low = 0, high = states.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (states[mid]!.tdb.secondsSinceJ2000 < t) low = mid + 1; else high = mid;
  }
  const b = states[low]!;
  if (b.tdb.secondsSinceJ2000 === t) return { ...b, tdb, posKm: [...b.posKm], velKmPerSec: [...b.velKmPerSec] };
  const a = states[low - 1];
  if (!a) throw new RangeError("No interpolation bracket");
  if (options.method === "guarded-Hermite-7" && states.length >= 4) {
    let start = Math.max(0, Math.min(low - 2, states.length - 4));
    const lowerBound = Math.max(...(options.boundaries ?? []).filter(boundary => boundary.secondsSinceJ2000 <= t).map(boundary => boundary.secondsSinceJ2000), -Infinity);
    const upperBound = Math.min(...(options.boundaries ?? []).filter(boundary => boundary.secondsSinceJ2000 > t).map(boundary => boundary.secondsSinceJ2000), Infinity);
    while (start + 3 < states.length && states[start]!.tdb.secondsSinceJ2000 < lowerBound) start++;
    while (start > 0 && states[start + 3]!.tdb.secondsSinceJ2000 > upperBound) start--;
    const points = states.slice(start, start + 4);
    const insideBounds = points.length === 4 && points[0]!.tdb.secondsSinceJ2000 >= lowerBound && points[3]!.tdb.secondsSinceJ2000 <= upperBound;
    if (insideBounds) {
      const gaps = points.slice(1).map((state, index) => state.tdb.secondsSinceJ2000 - points[index]!.tdb.secondsSinceJ2000);
      if (Math.min(...gaps) > 0 && Math.max(...gaps) / Math.min(...gaps) <= 4) return hermiteFourPoint(points, tdb);
    }
  } else if (options.method && options.method !== "cubic-Hermite") {
    throw new RangeError(`Unknown source interpolation method ${options.method}`);
  }
  const dt = b.tdb.secondsSinceJ2000 - a.tdb.secondsSinceJ2000;
  return { tdb, ...cubicHermiteState(a, b, dt, (t - a.tdb.secondsSinceJ2000) / dt) };
}
