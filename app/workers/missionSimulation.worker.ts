/// <reference lib="webworker" />

import { naifIdForBody } from "../lib/astro/bodyCatalog";
import type { TrajectoryOrigin, TrajectorySample } from "../lib/astro/contract";
import { De440Evaluator } from "../lib/astro/de440Ephemeris";
import { parseDe440Kernel, type De440Kernel } from "../lib/astro/de440Spk";
import { transformInertialVector } from "../lib/astro/frames";
import { loadMissionOrientation, missionOrientationManifest, type MissionOrientation } from "../lib/astro/missionOrientation";
import { missionProgramScript, missionProgramWindow, runMissionProgram, type MissionProgram, type MissionProgramRun } from "../lib/flight/missionProgram";
import { runMissionScript, type MissionContext, type MissionLegResult, type MissionRun } from "../lib/flight/missionRuntime";
import { missionEphemerisBodyIds, missionNeedsOrientation, validateMissionScript, type MissionScript } from "../lib/flight/missionScript";
import type { InertialFrame } from "../lib/flight/spacecraftDynamics";

type OemRequest = Omit<Parameters<typeof import("../lib/flight/missionOem").createMissionOem>[0], "run">;
type OemResult =
  | ({ readonly status: "ready" } & ReturnType<typeof import("../lib/flight/missionOem").createMissionOem>)
  | { readonly status: "error"; readonly message: string };

export type MissionSimulationWorkerRequest =
  | { readonly type: "load"; readonly requestId: number; readonly bytes: ArrayBuffer; readonly revision: string }
  | { readonly type: "run"; readonly requestId: number; readonly script: MissionScript; readonly oem?: OemRequest }
  | { readonly type: "run-program"; readonly requestId: number; readonly program: MissionProgram; readonly oem?: OemRequest }
  | { readonly type: "cancel"; readonly requestId: number };

type SegmentMetadata = Omit<MissionLegResult, "trajectory"> & {
  readonly origin: TrajectoryOrigin;
  readonly sampleCount: number;
};

const displayBodyIds = ["moon", "mars-barycenter"] as const;
export interface MissionThirdBodyTrack {
  readonly bodyId: (typeof displayBodyIds)[number];
  /** Packed xyz positions, relative to the segment origin at the corresponding craft sample epoch. */
  readonly positionsKm: Float64Array<ArrayBuffer>;
}

export type MissionSimulationWorkerResponse =
  | { readonly type: "loaded" | "cancelled"; readonly requestId: number }
  | { readonly type: "error"; readonly requestId: number; readonly message: string }
  | (Omit<Extract<MissionProgramRun, { run: null }>, "run" | "resolvedScript"> & {
    readonly type: "targeting-failed"; readonly requestId: number;
  })
  | { readonly type: "progress"; readonly requestId: number; readonly finishedSegments: number; readonly totalSegments: number }
  | {
    readonly type: "chunk"; readonly requestId: number; readonly segmentId: string;
    readonly sampleOffset: number; readonly values: Float64Array;
    readonly thirdBodyPositions?: readonly MissionThirdBodyTrack[];
  }
  | (Omit<MissionRun, "segments"> & {
    readonly type: "done"; readonly requestId: number; readonly frame: InertialFrame; readonly segments: readonly SegmentMetadata[];
    readonly program?: Omit<Extract<MissionProgramRun, { status: "feasible" }>, "run">;
    readonly oem?: OemResult;
  });

export const MISSION_SAMPLE_STRIDE = 15;
const chunkSize = 256;
const yieldToTaskQueue = () => new Promise<void>(resolve => setTimeout(resolve, 0));

export function createMissionSimulationWorkerHandler(
  send: (response: MissionSimulationWorkerResponse, transfer: readonly Transferable[]) => void,
  yieldToHost: () => Promise<void> = yieldToTaskQueue,
  readOrientation: (signal: AbortSignal) => Promise<MissionOrientation> =
    signal => loadMissionOrientation(missionOrientationManifest.url, { signal }),
): (request: MissionSimulationWorkerRequest) => Promise<void> {
  let asset: { kernel: De440Kernel; revision: string } | undefined;
  let orientation: MissionOrientation | undefined;
  let active: { id: number; controller: AbortController } | undefined;
  const post = (message: MissionSimulationWorkerResponse, transfer: readonly Transferable[] = []) => send(message, transfer);
  const postError = (requestId: number, error: unknown) =>
    post({ type: "error", requestId, message: error instanceof Error ? error.message : String(error) });

  return async request => {
    const { requestId } = request;
    if (request.type === "cancel") {
      if (active?.id === requestId) active.controller.abort();
      return;
    }
    if (active) {
      if (requestId !== active.id) postError(requestId, "Another mission simulation request is running");
      return;
    }
    if (request.type === "load") {
      try {
        if (!request.revision.trim()) throw new RangeError("An ephemeris revision is required");
        asset = { kernel: parseDe440Kernel(request.bytes), revision: request.revision };
        post({ type: "loaded", requestId });
      } catch (error) {
        postError(requestId, error);
      }
      return;
    }

    const job = { id: requestId, controller: new AbortController() };
    active = job;
    const { signal } = job.controller;
    try {
      const script = request.type === "run-program" ? missionProgramScript(request.program) : request.script;
      validateMissionScript(script);
      const totalSegments = script.segments.length;
      post({ type: "progress", requestId, finishedSegments: 0, totalSegments });
      await yieldToHost();
      signal.throwIfAborted();
      const bodyIds = missionEphemerisBodyIds(script);
      const window = request.type === "run-program" ? missionProgramWindow(request.program, script)
        : { start: script.epochTdbS, end: script.epochTdbS + script.segments.at(-1)!.endS };
      const ephemeris = bodyIds.length ? prepareMissionEphemeris(asset, script.frame, bodyIds, window) : undefined;
      if (missionNeedsOrientation(script)) orientation ??= await readOrientation(signal);
      const context: MissionContext = {
        ephemeris, signal, yieldToHost,
        orientations: orientation ? { axesAt: orientation.bodyFixedAxesAt, revision: missionOrientationManifest.sha256 } : undefined,
        onSegment: finishedSegments => post({ type: "progress", requestId, finishedSegments, totalSegments }),
      };
      let run: MissionRun;
      let program: Extract<MissionSimulationWorkerResponse, { type: "done" }>["program"];
      if (request.type === "run-program") {
        const result = await runMissionProgram(request.program, context);
        signal.throwIfAborted();
        if (result.status !== "feasible") {
          post({ type: "targeting-failed", requestId, status: result.status, targeting: result.targeting });
          return;
        }
        ({ run, ...program } = result);
      } else run = await runMissionScript(script, context);
      let oem: OemResult | undefined;
      if (request.oem) {
        try {
          const { createMissionOem } = await import("../lib/flight/missionOem");
          signal.throwIfAborted();
          oem = { status: "ready", ...createMissionOem({ ...request.oem, run }) };
        } catch (error) {
          signal.throwIfAborted();
          oem = { status: "error", message: error instanceof Error ? error.message : String(error) };
        }
      }
      const { segments, ...summary } = run;
      const chunks: Extract<MissionSimulationWorkerResponse, { type: "chunk" }>[] = [];
      for (const { id, trajectory } of segments) {
        for (let offset = 0; offset < trajectory.samples.length; offset += chunkSize) {
          await yieldToHost();
          signal.throwIfAborted();
          const samples = trajectory.samples.slice(offset, offset + chunkSize);
          const values = new Float64Array(samples.length * MISSION_SAMPLE_STRIDE);
          samples.forEach((sample, i) => values.set([
            sample.tdb.secondsSinceJ2000, ...sample.pos, ...sample.vel, sample.massKg, ...sample.thrustN, ...sample.attitude,
          ], i * MISSION_SAMPLE_STRIDE));
          const tracks = asset ? sampleThirdBodies(asset.kernel, trajectory.origin, script.frame, samples) : [];
          chunks.push({ type: "chunk", requestId, segmentId: id, sampleOffset: offset, values,
            ...(tracks.length ? { thirdBodyPositions: tracks } : {}) });
        }
      }
      await yieldToHost();
      signal.throwIfAborted();
      // Publish the completed result in one Worker task. Cancellation can interrupt preparation without exposing a partial result.
      for (const chunk of chunks) {
        post(chunk, [chunk.values.buffer, ...(chunk.thirdBodyPositions ?? []).map(track => track.positionsKm.buffer)]);
      }
      post({ type: "done", requestId, frame: script.frame, ...summary, ...(program ? { program } : {}), ...(oem ? { oem } : {}), segments: segments.map(({ trajectory, ...leg }) => ({
        ...leg, sampleCount: trajectory.samples.length, origin: trajectory.origin,
      })) });
    } catch (error) {
      if (signal.aborted) post({ type: "cancelled", requestId });
      else postError(requestId, error);
    } finally {
      if (active === job) active = undefined;
    }
  };
}

/** Use the loaded DE440 states for display, independently of the selected forces. */
function sampleThirdBodies(
  kernel: De440Kernel, origin: TrajectoryOrigin, frame: InertialFrame, samples: readonly TrajectorySample[],
): MissionThirdBodyTrack[] {
  const center = origin === "SSB" ? "ssb" : origin.bodyId;
  if (!kernel.hasTarget(center, samples[0]!.tdb.secondsSinceJ2000)) return [];
  const centerNaifId = naifIdForBody(center);
  const tracks: MissionThirdBodyTrack[] = [];
  for (const bodyId of displayBodyIds) {
    if (naifIdForBody(bodyId) === centerNaifId) continue;
    const positionsKm = new Float64Array(samples.length * 3);
    try {
      for (const [i, { tdb }] of samples.entries()) {
        const state = kernel.evaluateBodyRelative(bodyId, center, tdb.secondsSinceJ2000);
        positionsKm.set(transformInertialVector(state.posKm, "ICRF", frame), 3 * i);
      }
      tracks.push({ bodyId, positionsKm });
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      // A missing SPK interval makes the entire body track unavailable for this chunk.
    }
  }
  return tracks;
}

function prepareMissionEphemeris(
  asset: { kernel: De440Kernel; revision: string } | undefined, frame: InertialFrame,
  bodies: readonly string[], window: { start: number; end: number },
) {
  if (!asset) throw new Error("Load DE440 before running a mission with origin changes or ephemeris forces");
  return new De440Evaluator(asset.kernel, {
    start: { scale: "TDB", secondsSinceJ2000: window.start },
    end: { scale: "TDB", secondsSinceJ2000: window.end },
    frame, center: "SSB", bodyIds: bodies,
  }, asset.revision);
}

if (typeof WorkerGlobalScope !== "undefined" && globalThis instanceof WorkerGlobalScope) {
  const handle = createMissionSimulationWorkerHandler((response, transfer) => self.postMessage(response, [...transfer]));
  self.addEventListener("message", (event: MessageEvent<MissionSimulationWorkerRequest>) => void handle(event.data));
}
