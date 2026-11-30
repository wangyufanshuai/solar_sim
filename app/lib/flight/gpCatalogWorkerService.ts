import { parseGpJsonSnapshotManifest, type GpJsonSnapshotManifest } from "./gpCatalogAsset";
import type { GpCatalogObject, GpCatalogSampleRequest } from "./gpCatalogPropagation";
import type { GpCatalogWorkerRequest, GpCatalogWorkerResponse } from "../../workers/gpCatalog.worker";

type Pending = {resolve: (response: GpCatalogWorkerResponse) => void; reject: (error: Error) => void};

export class GpCatalogWorkerService {
  private requestId = 0;
  private readonly pending = new Map<number, Pending>();
  private closed?: Error;
  readonly loaded: Promise<readonly GpCatalogObject[]>;

  constructor(private readonly worker: Worker, bytes: ArrayBuffer, readonly manifest: GpJsonSnapshotManifest) {
    worker.addEventListener("message", this.onMessage);
    worker.addEventListener("messageerror", this.onFailure);
    worker.addEventListener("error", this.onFailure);
    this.loaded = this.send({type: "load", requestId: ++this.requestId, manifest, bytes}, [bytes]).then(reply => {
      if (reply.type !== "loaded") throw new Error("Unexpected worker catalogue response");
      return reply.objects;
    });
  }

  private send(message: GpCatalogWorkerRequest, transfer: Transferable[] = []): Promise<GpCatalogWorkerResponse> {
    if (this.closed) return Promise.reject(this.closed);
    return new Promise((resolve, reject) => {
      this.pending.set(message.requestId, {resolve, reject});
      try {
        this.worker.postMessage(message, transfer);
      } catch (error) {
        this.pending.delete(message.requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private readonly onMessage = ({data: reply}: MessageEvent<GpCatalogWorkerResponse>) => {
    const pending = this.pending.get(reply.requestId);
    if (!pending) return;
    this.pending.delete(reply.requestId);
    if (reply.type === "error") {
      pending.reject(reply.name === "RangeError" ? new RangeError(reply.message) : new Error(reply.message));
    } else {
      pending.resolve(reply);
    }
  };

  private readonly onFailure = () => this.dispose(new Error("GP catalogue worker transport failed"));

  async sample(request: GpCatalogSampleRequest) {
    await this.loaded;
    const reply = await this.send({type: "sample", requestId: ++this.requestId, request});
    if (reply.type !== "frame") throw new Error("Unexpected worker sample response");
    return reply;
  }

  dispose(error = new Error("GP catalogue worker was disposed")): void {
    if (this.closed) return;
    this.closed = error;
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
    this.worker.removeEventListener("message", this.onMessage);
    this.worker.removeEventListener("messageerror", this.onFailure);
    this.worker.removeEventListener("error", this.onFailure);
    this.worker.terminate();
  }
}

/** Load an explicitly configured, pinned snapshot for the lifetime of a worker. */
export async function createGpCatalogWorkerService(
  url: string | URL, {fetcher = fetch, signal}: {fetcher?: typeof fetch; signal?: AbortSignal} = {},
): Promise<GpCatalogWorkerService> {
  const manifestUrl = new URL(url, globalThis.location?.href);
  const response = await fetcher(manifestUrl, {signal, cache: "no-cache"});
  if (!response.ok) throw new Error(`GP snapshot manifest HTTP ${response.status}`);
  const manifest = parseGpJsonSnapshotManifest(await response.json());
  const assetUrl = new URL(manifest.fileName, response.url || manifestUrl);
  assetUrl.searchParams.set("revision", manifest.revision);
  const bytesResponse = await fetcher(assetUrl, {signal, cache: "force-cache"});
  if (!bytesResponse.ok) throw new Error(`GP snapshot HTTP ${bytesResponse.status}`);
  const bytes = await bytesResponse.arrayBuffer();
  if (bytes.byteLength !== manifest.byteLength) throw new RangeError("GP snapshot size mismatch");
  const worker = new Worker(new URL("../../workers/gpCatalog.worker.ts", import.meta.url), {type: "module"});
  const service = new GpCatalogWorkerService(worker, bytes, manifest);
  const abort = () => service.dispose(new DOMException("GP catalogue load aborted", "AbortError"));
  try {
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort, {once: true});
    await service.loaded;
    return service;
  } catch (error) {
    service.dispose();
    throw error;
  } finally {
    signal?.removeEventListener("abort", abort);
  }
}
