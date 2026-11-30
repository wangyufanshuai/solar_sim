/// <reference lib="webworker" />

import type { EphemerisWindowRequest } from "../lib/astro/contract";
import { De440Evaluator, type PreparedDe440Window } from "../lib/astro/de440Ephemeris";
import { parseDe440Kernel, type De440Kernel } from "../lib/astro/de440Spk";

export type De440WorkerRequest =
  | { readonly type: "load"; readonly requestId: number; readonly bytes: ArrayBuffer }
  | { readonly type: "prepareWindow"; readonly requestId: number; readonly request: EphemerisWindowRequest; readonly revision: string };

export type De440WorkerResponse =
  | { readonly type: "loaded"; readonly requestId: number; readonly summary: De440Kernel["summary"] }
  | { readonly type: "windowReady"; readonly requestId: number; readonly prepared: PreparedDe440Window }
  | { readonly type: "error"; readonly requestId: number; readonly name: string; readonly message: string };

export interface De440WorkerRuntime {
  kernel: De440Kernel | null;
}

export function createDe440WorkerRuntime(): De440WorkerRuntime {
  return { kernel: null };
}

export function handleDe440WorkerRequest(runtime: De440WorkerRuntime, request: De440WorkerRequest): De440WorkerResponse {
  try {
    if (request.type === "load") {
      const kernel = parseDe440Kernel(request.bytes);
      runtime.kernel = kernel;
      return { type: "loaded", requestId: request.requestId, summary: kernel.summary };
    }
    if (!runtime.kernel) throw new Error("DE440 kernel has not been loaded");
    const evaluator = new De440Evaluator(runtime.kernel, request.request, request.revision);
    return { type: "windowReady", requestId: request.requestId, prepared: evaluator.coefficients() };
  } catch (error) {
    return { type: "error", requestId: request.requestId,
      name: error instanceof Error ? error.name : "Error",
      message: error instanceof Error ? error.message : String(error) };
  }
}

if (typeof WorkerGlobalScope !== "undefined" && globalThis instanceof WorkerGlobalScope) {
  const runtime = createDe440WorkerRuntime();
  self.addEventListener("message", (event: MessageEvent<De440WorkerRequest>) => {
    const response = handleDe440WorkerRequest(runtime, event.data);
    const transfers = response.type === "windowReady"
      ? response.prepared.segments.map((segment) => segment.data.buffer as ArrayBuffer) : [];
    self.postMessage(response, transfers);
  });
}
