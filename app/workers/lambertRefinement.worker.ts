/// <reference lib="webworker" />

import { De440Evaluator } from "../lib/astro/de440Ephemeris";
import { parseDe440Kernel, type De440Kernel } from "../lib/astro/de440Spk";
import { LambertNoSolutionError } from "../lib/flight/lambert";
import { LambertRefinementConvergenceError, refineLambertTransfer, type LambertRefinementJob, type LambertRefinementResult } from "../lib/flight/lambertRefinement";

export type LambertRefinementStatus = "converged" | "not-converged" | "no-lambert-solution" | "error";
export interface LambertRefinementOutcome {
  readonly status: LambertRefinementStatus;
  readonly result?: LambertRefinementResult;
  readonly message?: string;
}

export type LambertRefinementWorkerRequest =
  | { readonly type: "load"; readonly requestId: number; readonly bytes: ArrayBuffer; readonly revision: string }
  | { readonly type: "refine"; readonly requestId: number; readonly job: LambertRefinementJob };

export type LambertRefinementWorkerResponse =
  | { readonly type: "loaded"; readonly requestId: number }
  | { readonly type: "load-error"; readonly requestId: number; readonly message: string }
  | { readonly type: "result"; readonly requestId: number; readonly outcome: LambertRefinementOutcome };

interface LambertRefinementWorkerRuntime {
  asset?: { readonly kernel: De440Kernel; readonly revision: string };
}

export function createLambertRefinementWorkerRuntime(): LambertRefinementWorkerRuntime {
  return {};
}

const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);

export function handleLambertRefinementWorkerRequest(
  runtime: LambertRefinementWorkerRuntime, request: LambertRefinementWorkerRequest,
): LambertRefinementWorkerResponse {
  const {requestId} = request;
  if (request.type === "load") {
    runtime.asset = undefined;
    try {
      runtime.asset = {kernel: parseDe440Kernel(request.bytes), revision: request.revision};
      return {type: "loaded", requestId};
    } catch (error) {
      return {type: "load-error", requestId, message: messageOf(error)};
    }
  }
  try {
    if (!runtime.asset) throw new Error("DE440 kernel has not been loaded");
    const {kernel, revision} = runtime.asset;
    const options = request.job.refinement;
    const start = options.departureTdb;
    const end = {scale: "TDB" as const, secondsSinceJ2000: start.secondsSinceJ2000 + options.tofS};
    const bodyIds = [...new Set([options.centralBodyId, options.departureBodyId, options.arrivalBodyId, ...options.perturbingBodies.map(body => body.id)])];
    const evaluator = new De440Evaluator(kernel, {start, end, bodyIds, frame: "ICRF", center: "SSB"}, revision);
    const result = refineLambertTransfer({...options, evaluator, ephemerisRevision: revision});
    const status = result.arrivalPositionErrorKm <= (options.positionToleranceKm ?? 0.01) ? "converged" : "not-converged";
    return {type: "result", requestId, outcome: {status, result}};
  } catch (error) {
    const status = error instanceof LambertNoSolutionError ? "no-lambert-solution"
      : error instanceof LambertRefinementConvergenceError ? "not-converged" : "error";
    return {type: "result", requestId, outcome: {status, message: messageOf(error)}};
  }
}

if (typeof WorkerGlobalScope !== "undefined" && globalThis instanceof WorkerGlobalScope) {
  const runtime = createLambertRefinementWorkerRuntime();
  self.addEventListener("message", (event: MessageEvent<LambertRefinementWorkerRequest>) => {
    self.postMessage(handleLambertRefinementWorkerRequest(runtime, event.data));
  });
}
