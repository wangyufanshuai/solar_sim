import type { TdbTime } from "../astro/contract";
import { LambertRefinementCancelledError, type LambertRefinementJob } from "./lambertRefinement";
import type {
  LambertRefinementOutcome, LambertRefinementWorkerRequest, LambertRefinementWorkerResponse,
} from "../../workers/lambertRefinement.worker";

export interface LambertRefinementWorkerResult extends LambertRefinementOutcome {
  readonly requestId: number;
  readonly cellIndex: number;
  readonly departureTdb: TdbTime;
  readonly timeOfFlightS: number;
  readonly kernelRevision: string;
  readonly cacheHit: boolean;
}

interface ActiveRefinement {
  readonly requestId: number;
  readonly job: LambertRefinementJob;
  readonly key: string;
  readonly resolve: (response: LambertRefinementWorkerResult) => void;
  readonly reject: (error: Error) => void;
  readonly signal?: AbortSignal;
  readonly abort: () => void;
}

const CACHE_LIMIT = 4;

/** One selected grid cell at a time. Replacing or aborting it terminates the worker. */
export class LambertRefinementWorkerService {
  private nextRequestId = 0;
  private active?: ActiveRefinement;
  private worker?: Worker;
  private disposed = false;
  private readonly sourceBytes: ArrayBuffer;
  private readonly cache = new Map<string, LambertRefinementOutcome>();

  constructor(private readonly workerFactory: () => Worker, bytes: ArrayBuffer, private readonly revision: string) {
    if (!revision) throw new RangeError("Lambert refinement requires a DE440 revision");
    this.sourceBytes = bytes.slice(0);
  }

  async refine(job: LambertRefinementJob, {signal}: {readonly signal?: AbortSignal} = {}): Promise<LambertRefinementWorkerResult> {
    if (this.disposed) throw new Error("Lambert refinement worker was disposed");
    if (signal?.aborted) throw new LambertRefinementCancelledError();
    if (!Number.isSafeInteger(job.cellIndex) || job.cellIndex < 0) throw new RangeError("Invalid launch-window cell index");
    const snapshot = structuredClone(job);
    // The immutable kernel revision and every solve parameter scope the cache to this model.
    const key = JSON.stringify([this.revision, snapshot], (_key, value: unknown) => {
      if (typeof value === "number" && !Number.isFinite(value)) throw new RangeError("Lambert refinement parameters must be finite");
      return value;
    });
    this.cancel();
    const request = {requestId: ++this.nextRequestId, job: snapshot};
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return this.result(request, structuredClone(cached), true);
    }

    return new Promise((resolve, reject) => {
      const active: ActiveRefinement = {...request, key, resolve, reject, signal, abort: () => this.cancel()};
      this.active = active;
      signal?.addEventListener("abort", active.abort, {once: true});
      if (this.worker) {
        this.send({type: "refine", requestId: active.requestId, job: active.job});
        return;
      }
      try {
        this.worker = this.workerFactory();
        this.worker.addEventListener("message", this.onMessage);
        this.worker.addEventListener("error", this.onFailure);
        this.worker.addEventListener("messageerror", this.onFailure);
        const bytes = this.sourceBytes.slice(0);
        this.send({type: "load", requestId: active.requestId, bytes, revision: this.revision}, [bytes]);
      } catch (error) {
        this.fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private result(
    {requestId, job}: Pick<ActiveRefinement, "requestId" | "job">,
    outcome: LambertRefinementOutcome, cacheHit: boolean,
  ): LambertRefinementWorkerResult {
    return {...outcome, requestId, cellIndex: job.cellIndex, departureTdb: job.refinement.departureTdb,
      timeOfFlightS: job.refinement.tofS, kernelRevision: this.revision, cacheHit};
  }

  private readonly onMessage = (event: MessageEvent<LambertRefinementWorkerResponse>) => {
    const active = this.active;
    const response = event.data;
    if (!active || event.currentTarget !== this.worker || response.requestId !== active.requestId) return;
    if (response.type === "loaded") {
      this.send({type: "refine", requestId: active.requestId, job: active.job});
      return;
    }
    if (response.type === "load-error") {
      this.fail(new RangeError(response.message));
      return;
    }
    this.releaseActive();
    if (response.outcome.status === "converged") {
      this.cache.set(active.key, structuredClone(response.outcome));
      if (this.cache.size > CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value!);
    }
    active.resolve(this.result(active, response.outcome, false));
  };

  private readonly onFailure = (event: Event) => {
    if (event.currentTarget === this.worker) this.fail(new Error("Lambert refinement worker transport failed"));
  };

  private send(message: LambertRefinementWorkerRequest, transfer: Transferable[] = []): void {
    try {
      this.worker!.postMessage(message, transfer);
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private releaseActive(): ActiveRefinement | undefined {
    const active = this.active;
    this.active = undefined;
    active?.signal?.removeEventListener("abort", active.abort);
    return active;
  }

  private fail(error: Error): void {
    const active = this.releaseActive();
    const worker = this.worker;
    this.worker = undefined;
    if (worker) {
      worker.removeEventListener("message", this.onMessage);
      worker.removeEventListener("error", this.onFailure);
      worker.removeEventListener("messageerror", this.onFailure);
      worker.terminate();
    }
    active?.reject(error);
  }

  cancel(): boolean {
    if (!this.active) return false;
    this.fail(new LambertRefinementCancelledError());
    return true;
  }

  dispose(): void {
    this.disposed = true;
    this.cache.clear();
    this.fail(new Error("Lambert refinement worker was disposed"));
  }
}

export function createLambertRefinementWorkerService(bytes: ArrayBuffer, revision: string): LambertRefinementWorkerService {
  return new LambertRefinementWorkerService(
    () => new Worker(new URL("../../workers/lambertRefinement.worker.ts", import.meta.url), {type: "module"}),
    bytes, revision,
  );
}
