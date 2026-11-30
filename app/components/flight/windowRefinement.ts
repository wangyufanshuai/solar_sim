/**
 * Roadmap F5-w: per-cell refinement requests of /flight/windows, without React.
 *
 * A request for a grid cell builds Codex's job (`earthMarsRefinementJob`) from the cell's UTC
 * departure and arrival strings converted with the F1 time scales. For all 4,323 cells of the grid
 * this gives exactly the TDB instants of Codex's grid file (checked bit for bit). The job then goes
 * to Codex's worker service (`LambertRefinementWorkerService`).
 *
 * States: idle → queued (the DE440 kernel is still being fetched and verified, or the service is
 * being built) → computing → one of converged / not-converged / no-lambert-solution / error, or
 * cancelled / failed (transport or kernel failure). Only one request is live. A new request or
 * `cancel()` cancels the live one: the service terminates its worker, and this controller ignores
 * any answer whose token is no longer current, so a cancelled request's result never lands.
 * Converged results are kept for the session by cell index (`refined`), for the "精化 C3" column;
 * the heatmap's screening values are never changed.
 */
import type { TdbTime } from "../../lib/astro/contract";
import { timeScales } from "../../lib/astro/timeScales";
import { earthMarsRefinementJob, LambertRefinementCancelledError, type LambertRefinementJob } from "../../lib/flight/lambertRefinement";
import type { LambertRefinementWorkerResult } from "../../lib/flight/lambertRefinementWorkerService";

/** the part of Codex's service the controller uses */
export type RefinementService = {
  refine(job: LambertRefinementJob, options?: { signal?: AbortSignal }): Promise<LambertRefinementWorkerResult>;
  cancel(): boolean;
  dispose(): void;
};

export type RefinementCell = { index: number; departureUtc: string; arrivalUtc: string };

export type RefinementState =
  | { phase: "idle" }
  | { phase: "queued"; cellIndex: number; since: number }
  | { phase: "computing"; cellIndex: number; since: number }
  | { phase: "done"; cellIndex: number; result: LambertRefinementWorkerResult; elapsedMs: number }
  | { phase: "cancelled"; cellIndex: number }
  | { phase: "failed"; cellIndex: number; message: string };

const tdbOf = (utc: string): TdbTime => timeScales(new Date(utc)).tdb;

/**
 * Whether the grid was screened with the kernel the worker will load. Codex names the same file two
 * ways: the asset manifest by date ("de440s-2020-12-21"), the grid scripts by the first 8 hex digits
 * of its SHA-256 ("de440s-c1c7feea"). Either name of the verified file is accepted.
 */
export function sameKernel(gridRevision: string | null, manifest: { revision: string; sha256: string }): boolean {
  return gridRevision === manifest.revision || gridRevision === `de440s-${manifest.sha256.slice(0, 8)}`;
}

/** Codex's job for a cell, from its UTC strings (see header) */
export function cellRefinementJob(cell: RefinementCell): LambertRefinementJob {
  return earthMarsRefinementJob(cell.index, { departureTdb: tdbOf(cell.departureUtc), arrivalTdb: tdbOf(cell.arrivalUtc) });
}

export class CellRefinementController {
  private token = 0;
  private servicePromise: Promise<RefinementService> | null = null;
  private service: RefinementService | null = null;
  private disposed = false;
  state: RefinementState = { phase: "idle" };
  /** converged results of this session, by cell index */
  readonly refined = new Map<number, LambertRefinementWorkerResult>();

  constructor(
    /** fetches and verifies the kernel and builds the service; called on the first request only */
    private readonly createService: () => Promise<RefinementService>,
    private readonly onChange: (state: RefinementState) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  private set(token: number, state: RefinementState): void {
    if (token !== this.token || this.disposed) return;
    this.state = state;
    this.onChange(state);
  }

  private getService(): Promise<RefinementService> {
    if (!this.servicePromise) {
      const p = this.createService().then((s) => {
        if (this.disposed) { s.dispose(); throw new Error("disposed"); }
        this.service = s;
        return s;
      });
      // a failed load is forgotten so the next request retries
      p.catch(() => { if (this.servicePromise === p) this.servicePromise = null; });
      this.servicePromise = p;
    }
    return this.servicePromise;
  }

  async request(cell: RefinementCell): Promise<void> {
    if (this.disposed) return;
    this.service?.cancel();
    const token = ++this.token, cellIndex = cell.index;
    const job = cellRefinementJob(cell);
    const since = this.now();
    this.set(token, this.service ? { phase: "computing", cellIndex, since } : { phase: "queued", cellIndex, since });
    let service: RefinementService;
    try {
      service = await this.getService();
    } catch (e) {
      this.set(token, { phase: "failed", cellIndex, message: `DE440 未就绪：${e instanceof Error ? e.message : String(e)}` });
      return;
    }
    if (token !== this.token) return;
    this.set(token, { phase: "computing", cellIndex, since: this.now() });
    const started = this.now();
    try {
      const result = await service.refine(job);
      if (token !== this.token) return;
      if (result.cellIndex !== cellIndex) {
        this.set(token, { phase: "failed", cellIndex, message: `回复的格点 ${result.cellIndex} 不是所选的 ${cellIndex}` });
        return;
      }
      if (result.status === "converged" && result.result) this.refined.set(cellIndex, result);
      this.set(token, { phase: "done", cellIndex, result, elapsedMs: this.now() - started });
    } catch (e) {
      if (token !== this.token) return;
      if (e instanceof LambertRefinementCancelledError) this.set(token, { phase: "cancelled", cellIndex });
      else this.set(token, { phase: "failed", cellIndex, message: e instanceof Error ? e.message : String(e) });
    }
  }

  /** cancel the live request; its result, if it still arrives, is dropped */
  cancel(): void {
    const s = this.state;
    if (s.phase !== "queued" && s.phase !== "computing") return;
    const token = ++this.token;
    this.service?.cancel();
    this.set(token, { phase: "cancelled", cellIndex: s.cellIndex });
  }

  dispose(): void {
    this.disposed = true;
    this.token++;
    this.service?.dispose();
  }
}
