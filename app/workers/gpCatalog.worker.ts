/// <reference lib="webworker" />

import { validateGpJsonSnapshot, type GpJsonSnapshotManifest } from "../lib/flight/gpCatalogAsset";
import { GpCatalogPropagator, type GpCatalogObject, type GpCatalogFrame, type GpCatalogSampleRequest } from "../lib/flight/gpCatalogPropagation";

export type GpCatalogWorkerRequest =
  | {readonly type: "load"; readonly requestId: number; readonly manifest: GpJsonSnapshotManifest; readonly bytes: ArrayBuffer}
  | {readonly type: "sample"; readonly requestId: number; readonly request: GpCatalogSampleRequest};

export type GpCatalogWorkerResponse =
  | {readonly type: "loaded"; readonly requestId: number; readonly objects: readonly GpCatalogObject[]}
  | {readonly type: "frame"; readonly requestId: number; readonly frame: GpCatalogFrame; readonly computeMs: number}
  | {readonly type: "error"; readonly requestId: number; readonly name: string; readonly message: string};

interface GpCatalogWorkerRuntime {
  propagator?: GpCatalogPropagator;
  loading?: boolean;
}

export async function handleGpCatalogWorkerRequest(
  runtime: GpCatalogWorkerRuntime, message: GpCatalogWorkerRequest,
): Promise<GpCatalogWorkerResponse> {
  const {requestId} = message;
  try {
    if (message.type === "load") {
      if (runtime.loading || runtime.propagator) throw new Error("Worker already has a GP catalogue snapshot");
      runtime.loading = true;
      try {
        const catalog = await validateGpJsonSnapshot(message.bytes, message.manifest);
        runtime.propagator = new GpCatalogPropagator(catalog);
        return {type: "loaded", requestId, objects: runtime.propagator.objects};
      } finally {
        runtime.loading = false;
      }
    }
    if (!runtime.propagator) throw new Error("GP catalogue snapshot has not been initialized");
    const start = performance.now();
    const frame = runtime.propagator.sample(message.request);
    return {type: "frame", requestId, frame, computeMs: performance.now() - start};
  } catch (error) {
    return {type: "error", requestId, name: error instanceof Error ? error.name : "Error",
      message: error instanceof Error ? error.message : String(error)};
  }
}

if (typeof WorkerGlobalScope !== "undefined" && globalThis instanceof WorkerGlobalScope) {
  const runtime: GpCatalogWorkerRuntime = {};
  self.addEventListener("message", async (event: MessageEvent<GpCatalogWorkerRequest>) => {
    const response = await handleGpCatalogWorkerRequest(runtime, event.data);
    const transfer = response.type === "frame" ? [
      response.frame.indices.buffer, response.frame.states.buffer, response.frame.status.buffer, response.frame.sgp4ErrorCodes.buffer,
    ] as ArrayBuffer[] : [];
    self.postMessage(response, transfer);
  });
}
