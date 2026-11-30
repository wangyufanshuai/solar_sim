/**
 * Roadmap P3-v: the Starlink GP catalogue on /flight (`?traj=starlink-gp`), without React.
 *
 * Source: Codex's pinned GP snapshot and worker (`createGpCatalogWorkerService`, see
 * docs/handoff/f4-gp-catalog.md). The worker propagates every requested object with SGP4 to one TDB
 * instant and returns geocentric ICRF states (km, km/s) and a status per object: 0 valid, 1 stale
 * (more than 7 UTC days from its element epoch), 2 SGP4 failure. Stale and failed objects are
 * counted, never drawn.
 *
 * Density: 500, 2000 or all objects. A subset of m out of n is the snapshot indices floor(k·n/m),
 * k = 0…m−1 — evenly spread over the snapshot order (which follows the NORAD number, so roughly the
 * launch order) and the same on every load.
 *
 * Sampling: at most one request is in flight. Each frame `tick(tdb)` sends a new request when the
 * worker is idle and the clock (or the density) changed since the last one. The page draws the last
 * returned frame moved to the clock instant with its own velocities, x + v·(t − t_frame): a
 * first-order (straight-line) extrapolation over the worker latency, an approximation. With the clock
 * paused t = t_frame and the drawn positions are the worker states themselves. While playing, the
 * straight line departs from the orbit by ≈ ½·g·Δt² (g ≈ 8.4 m/s² at 550 km): at 60 s/s the P3-v
 * check measured Δt ≤ 2.5 s of simulated time at 500 / 2000 objects (≤ 26 m) and ≤ 5 s for all
 * 10,605 (≤ 105 m), on an RTX 4060 laptop.
 *
 * Altitude readout: geocentric distance minus the equatorial radius 6378.137 km — a spherical
 * approximation (not geodetic height; the difference reaches ≈ 21 km at the poles).
 */
import { tdbTime } from "./calendarLabels";
import type { GpJsonSnapshotManifest } from "../../lib/flight/gpCatalogAsset";
import type { GpCatalogFrame, GpCatalogObject, GpCatalogSampleRequest } from "../../lib/flight/gpCatalogPropagation";

/** the snapshot manifest: production sets the static asset URL, dev uses the C8 route */
export const GP_MANIFEST_URL = process.env.NEXT_PUBLIC_GP_CATALOG_URL || "/api/ephemeris/gp-catalog/manifest.json";
export const EARTH_EQUATORIAL_RADIUS_KM = 6378.137;

export type GpDensity = 500 | 2000 | "all";
export const GP_DENSITIES: readonly GpDensity[] = [500, 2000, "all"];

/** the part of Codex's service the model uses */
export type GpCloudService = {
  readonly manifest: GpJsonSnapshotManifest;
  readonly loaded: Promise<readonly GpCatalogObject[]>;
  sample(request: GpCatalogSampleRequest): Promise<{ readonly frame: GpCatalogFrame; readonly computeMs: number }>;
  dispose(): void;
};

/** snapshot indices drawn at a density (see header); null = all */
export function densitySubset(n: number, density: GpDensity): Uint32Array | null {
  if (density === "all" || density >= n) return null;
  const out = new Uint32Array(density);
  for (let k = 0; k < density; k++) out[k] = Math.floor((k * n) / density);
  return out;
}

export type GpCloudStatus =
  | { phase: "loading" }
  | { phase: "failed"; message: string }
  | {
    phase: "ready";
    manifest: GpJsonSnapshotManifest;
    objects: number;
    /** element epochs of the snapshot, UTC ISO strings */
    epochFirstUtc: string;
    epochLastUtc: string;
    density: GpDensity;
    requested: number;
    drawn: number;
    stale: number;
    failed: number;
    /** TDB s of the frame on screen, or null before the first frame */
    frameTdb: number | null;
    /** last worker round trip and the SGP4 time inside it, ms */
    roundTripMs: number | null;
    computeMs: number | null;
    selected: number | null;
  };

export class GpCloudModel {
  private service: GpCloudService | null = null;
  private disposed = false;
  private busy = false;
  private lastTdb = Number.NaN;
  private lastSubsetKey = "";
  private requestStarted = 0;
  private listeners = new Set<() => void>();
  private statusCache: GpCloudStatus = { phase: "loading" };
  private epochRange = { first: "", last: "" };
  private lastEmit = -Infinity;
  objects: readonly GpCatalogObject[] = [];
  density: GpDensity = 500;
  subset: Uint32Array | null = null;
  private subsetIds: string[] | undefined;
  /** the last frame, valid rows only: object index, ICRF km, ICRF km/s */
  drawnIndex = new Uint32Array(0);
  drawnPosKm = new Float64Array(0);
  drawnVelKmS = new Float64Array(0);
  drawn = 0;
  stale = 0;
  failed = 0;
  requested = 0;
  frameTdb: number | null = null;
  roundTripMs: number | null = null;
  /** SGP4 time inside the worker for the last frame, ms */
  computeMs: number | null = null;
  /** incremented whenever a new frame lands */
  version = 0;
  selected: number | null = null;

  constructor(private readonly create: () => Promise<GpCloudService>, private readonly now: () => number = () => performance.now()) {}

  async start(): Promise<void> {
    try {
      const service = await this.create();
      if (this.disposed) { service.dispose(); return; }
      this.service = service;
      this.objects = await service.loaded;
      const n = this.objects.length;
      let first = this.objects[0]!, last = first;
      for (const o of this.objects) {
        if (o.epochTdb.secondsSinceJ2000 < first.epochTdb.secondsSinceJ2000) first = o;
        if (o.epochTdb.secondsSinceJ2000 > last.epochTdb.secondsSinceJ2000) last = o;
      }
      this.epochRange = { first: first.epochUtc, last: last.epochUtc };
      this.drawnIndex = new Uint32Array(n);
      this.drawnPosKm = new Float64Array(3 * n);
      this.drawnVelKmS = new Float64Array(3 * n);
      this.setDensity(this.density);
    } catch (e) {
      this.statusCache = { phase: "failed", message: e instanceof Error ? e.message : String(e) };
      this.emit();
    }
  }

  setDensity(density: GpDensity): void {
    this.density = density;
    this.subset = densitySubset(this.objects.length, density);
    this.subsetIds = this.subset ? Array.from(this.subset, (i) => this.objects[i]!.catalogId) : undefined;
    this.refreshStatus();
  }

  select(objectIndex: number | null): void {
    this.selected = objectIndex;
    this.refreshStatus();
  }

  /** call every frame with the clock; sends a request when idle and something changed */
  tick(tdb: number): void {
    const service = this.service;
    if (!service || this.busy || this.disposed) return;
    const key = `${this.density}`;
    if (tdb === this.lastTdb && key === this.lastSubsetKey) return;
    this.busy = true;
    this.lastTdb = tdb;
    this.lastSubsetKey = key;
    this.requestStarted = this.now();
    service.sample({ tdb: tdbTime(tdb), catalogIds: this.subsetIds }).then(
      (reply) => {
        this.busy = false;
        if (!this.disposed && key === `${this.density}`) { this.computeMs = reply.computeMs; this.accept(reply.frame); } else this.lastTdb = Number.NaN;
      },
      (e: unknown) => {
        this.busy = false;
        if (this.disposed) return;
        this.statusCache = { phase: "failed", message: e instanceof Error ? e.message : String(e) };
        this.emit();
      },
    );
  }

  /** keep the valid rows of a worker frame (exported for tests through the model) */
  accept(frame: GpCatalogFrame): void {
    let drawn = 0, stale = 0, failed = 0;
    const rows = frame.status.length;
    for (let r = 0; r < rows; r++) {
      const s = frame.status[r]!;
      if (s === 1) { stale++; continue; }
      if (s !== 0) { failed++; continue; }
      this.drawnIndex[drawn] = frame.indices[r]!;
      for (let j = 0; j < 3; j++) {
        this.drawnPosKm[3 * drawn + j] = frame.states[6 * r + j]!;
        this.drawnVelKmS[3 * drawn + j] = frame.states[6 * r + 3 + j]!;
      }
      drawn++;
    }
    const countsChanged = drawn !== this.drawn || stale !== this.stale || failed !== this.failed || rows !== this.requested;
    this.drawn = drawn;
    this.stale = stale;
    this.failed = failed;
    this.requested = rows;
    this.frameTdb = frame.tdb.secondsSinceJ2000;
    this.roundTripMs = this.now() - this.requestStarted;
    this.version++;
    // the panel follows counts at once and the frame time / round trip at ≤ 4 Hz (not every frame)
    if (countsChanged || this.now() - this.lastEmit >= 250) this.refreshStatus();
  }

  /** drawn row of an object index in the last frame, or −1 */
  rowOf(objectIndex: number): number {
    for (let r = 0; r < this.drawn; r++) if (this.drawnIndex[r] === objectIndex) return r;
    return -1;
  }

  /** position of a drawn row at `tdb`, ICRF km (straight-line extrapolation, see header) */
  positionAt(row: number, tdb: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
    const dt = this.frameTdb === null ? 0 : tdb - this.frameTdb;
    for (let j = 0; j < 3; j++) out[j] = this.drawnPosKm[3 * row + j]! + this.drawnVelKmS[3 * row + j]! * dt;
    return out;
  }

  private refreshStatus(): void {
    if (!this.service || this.objects.length === 0) return;
    this.statusCache = {
      phase: "ready", manifest: this.service.manifest, objects: this.objects.length,
      epochFirstUtc: this.epochRange.first, epochLastUtc: this.epochRange.last,
      density: this.density, requested: this.requested, drawn: this.drawn, stale: this.stale, failed: this.failed,
      frameTdb: this.frameTdb, roundTripMs: this.roundTripMs, computeMs: this.computeMs, selected: this.selected,
    };
    this.emit();
  }

  private emit(): void { this.lastEmit = this.now(); this.listeners.forEach((l) => l()); }

  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  readonly getStatus = (): GpCloudStatus => this.statusCache;

  dispose(): void {
    this.disposed = true;
    this.service?.dispose();
    this.listeners.clear();
  }
}

/** spherical altitude (see header), km */
export const sphericalAltitudeKm = (posKm: ArrayLike<number>) => Math.hypot(posKm[0]!, posKm[1]!, posKm[2]!) - EARTH_EQUATORIAL_RADIUS_KM;
