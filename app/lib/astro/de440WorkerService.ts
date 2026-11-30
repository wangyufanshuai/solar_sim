import type { EphemerisService, EphemerisWindowRequest } from "./contract";
import { astroTime } from "./timeScales";
import { evaluatorFromWindow } from "./de440Ephemeris";
import type { De440WorkerRequest, De440WorkerResponse } from "../../workers/de440Ephemeris.worker";

type PendingRequest = {
  resolve: (response: De440WorkerResponse) => void;
  reject: (error: Error) => void;
};

/** Load the SPK once in a worker, then evaluate each transferred window locally. */
export class De440WorkerService implements EphemerisService {
  readonly timeScales = astroTime.timeScales;
  readonly fromTdb = astroTime.fromTdb;
  private requestId = 0;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly loaded: Promise<De440WorkerResponse>;
  private failure?: Error;

  constructor(private readonly worker: Worker, bytes: ArrayBuffer, private readonly revision = "de440s") {
    worker.addEventListener("message", this.onMessage);
    worker.addEventListener("error", this.onFailure);
    worker.addEventListener("messageerror", this.onFailure);
    this.loaded = this.send({ type: "load", requestId: ++this.requestId, bytes }, [bytes]);
    void this.loaded.catch(() => {});
  }

  private readonly onMessage = (event: MessageEvent<De440WorkerResponse>) => {
    const response = event.data;
    const pending = this.pending.get(response.requestId);
    if (!pending) return;
    this.pending.delete(response.requestId);
    if (response.type === "error") {
      const error = response.name === "RangeError" ? new RangeError(response.message) : new Error(response.message);
      pending.reject(error);
    } else pending.resolve(response);
  };

  private readonly onFailure = () => this.dispose(new Error("DE440 worker transport failed"));

  private send(request: De440WorkerRequest, transfer: Transferable[] = []): Promise<De440WorkerResponse> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.pending.set(request.requestId, { resolve, reject });
      try {
        this.worker.postMessage(request, transfer);
      } catch (error) {
        this.pending.delete(request.requestId);
        reject(error);
      }
    });
  }

  async prepareWindow(request: EphemerisWindowRequest) {
    await this.loaded;
    const response = await this.send({ type: "prepareWindow", requestId: ++this.requestId, request, revision: this.revision });
    if (response.type !== "windowReady") throw new Error("Unexpected DE440 worker response");
    return evaluatorFromWindow(response.prepared);
  }

  dispose(error = new Error("DE440 worker service was disposed")): void {
    if (this.failure) return;
    this.failure = error;
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
    this.worker.removeEventListener("message", this.onMessage);
    this.worker.removeEventListener("error", this.onFailure);
    this.worker.removeEventListener("messageerror", this.onFailure);
    this.worker.terminate();
  }
}

export function createDe440WorkerService(bytes: ArrayBuffer, revision?: string): De440WorkerService {
  const worker = new Worker(new URL("../../workers/de440Ephemeris.worker.ts", import.meta.url), { type: "module" });
  return new De440WorkerService(worker, bytes, revision);
}
