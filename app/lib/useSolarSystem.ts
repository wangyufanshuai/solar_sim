import {
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { createPhysicsBufferViews, createSharedPhysicsArrayBuffer } from "./physicsSharedBuffer";
import { PhysicsRuntime } from "./physicsRuntime";
import { SolarSystemPhysics } from "./solarSystemPhysics";
import type { SolarSystemPhysicsRef } from "./solarSystemRef";
import { acquireAtlasResource } from "./atlasResourceLifecycle";
import { normalizePhysicsExecutionPolicy, type PhysicsExecutionPolicyInput } from "./physicsExecutionPolicy";
import type { PhysicsInitialState } from "./astro/initialEpochState";
import { resolveV595ExactAbSearch } from "./v595ExactAbContract";
import { resolveV596VisualCheckpointSearch } from "./v596VisualCheckpointContract";

export type { SolarSystemPhysicsRef } from "./solarSystemRef";

function readFixedRk4FromEnv(): boolean {
  if (typeof process === "undefined") return false;
  return process.env.NEXT_PUBLIC_SOLAR_FIXED_RK4 === "1";
}

type SolarSystemRuntimeOptions = Readonly<{
  forceMainThread?: boolean;
  executionPolicy?: PhysicsExecutionPolicyInput;
  onInitialEpoch?: (simDays: number) => void;
}>;

export function useSolarSystemPhysics({ forceMainThread, executionPolicy: policy, onInitialEpoch }: SolarSystemRuntimeOptions = {}): {
  physicsRef: MutableRefObject<SolarSystemPhysicsRef | null>;
  physicsReady: boolean;
  physicsUsesSharedBuffer: boolean;
} {
  const physicsRef = useRef<SolarSystemPhysicsRef | null>(null);
  const [physicsReady, setPhysicsReady] = useState(false);
  const [usesShared, setUsesShared] = useState(false);
  const policyKey = JSON.stringify(normalizePhysicsExecutionPolicy(policy));

  useLayoutEffect(() => {
    const executionPolicy = normalizePhysicsExecutionPolicy(JSON.parse(policyKey));
    let cancelled = false;
    let stopWorker: (() => void) | undefined;
    const start = (initialState?: PhysicsInitialState) => {
      if (cancelled) return;
      const publish = (physics: SolarSystemPhysicsRef) => {
        physicsRef.current = physics;
        if (initialState) onInitialEpoch?.(initialState.simDays);
        setUsesShared(!physics.integratesOnMainThread);
        setPhysicsReady(true);
      };
      const startOnMain = () => publish(new SolarSystemPhysics({ executionPolicy, initialState }));
      if (forceMainThread || !self.crossOriginIsolated || typeof SharedArrayBuffer === "undefined") {
        startOnMain();
        return;
      }

      const sab = createSharedPhysicsArrayBuffer();
      const views = createPhysicsBufferViews(sab);
      const w = new Worker(new URL("../workers/physics.worker.ts", import.meta.url));
      const releaseWorker = acquireAtlasResource("worker", "atlas", "solar-system-physics");
      const onMsg = (e: MessageEvent) => {
        if (cancelled || e.data?.type !== "ready") return;
        if (JSON.stringify(e.data.executionPolicy) !== policyKey) {
          console.error("[physics] Worker execution policy mismatch; refusing initialization.");
          return;
        }
        window.clearTimeout(timeout);
        w.removeEventListener("message", onMsg);
        publish(new PhysicsRuntime(views, w, executionPolicy));
      };
      const timeout = window.setTimeout(() => {
        stopWorker?.();
        if (executionPolicy.mode === "scientific-shadow") {
          console.error("[physics] Scientific worker init failed; automatic backend fallback is disabled.");
          return;
        }
        console.warn("[physics] Worker init timeout; falling back to main-thread integrator.");
        startOnMain();
      }, 4000);
      stopWorker = () => {
        stopWorker = undefined;
        window.clearTimeout(timeout);
        w.removeEventListener("message", onMsg);
        w.terminate();
        releaseWorker();
      };
      w.addEventListener("message", onMsg);
      w.postMessage({
        type: "init",
        sab,
        forceFixedRk4: readFixedRk4FromEnv(),
        executionPolicy,
        initialState,
      });
    };

    let controller: AbortController | undefined;
    let epoch: string | null = null;
    if (process.env.NODE_ENV === "development" && onInitialEpoch && executionPolicy.mode !== "scientific-shadow") {
      const search = window.location.search;
      // These two capture modes require a paused J2000 scene.
      if (resolveV595ExactAbSearch(search).status !== "active" &&
          resolveV596VisualCheckpointSearch(search).status !== "active") {
        epoch = new URLSearchParams(search).get("epoch");
      }
    }
    if (epoch !== null) {
      controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
      void import("./astro/initialEpochState")
        .then(({ loadInitialEpochState }) => loadInitialEpochState(epoch, signal))
        .then(start, (error: unknown) => {
          if (cancelled) return;
          console.warn("[physics] Initial epoch unavailable; starting from J2000.", error);
          start();
        });
    } else start();

    return () => {
      cancelled = true;
      controller?.abort();
      stopWorker?.();
      physicsRef.current = null;
      setPhysicsReady(false);
      setUsesShared(false);
    };
  }, [forceMainThread, onInitialEpoch, policyKey]);

  return {
    physicsRef,
    physicsReady,
    physicsUsesSharedBuffer: usesShared,
  };
}
