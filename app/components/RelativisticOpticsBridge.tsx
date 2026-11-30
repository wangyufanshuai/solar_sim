"use client";

import { useFrame } from "@react-three/fiber";
import { useRelativisticOpticsStateRef } from "../context/RelativisticOpticsContext";
import type { SimulationViewSettings } from "../lib/simulationViewSettings";

/** Copies the A10 relativistic-camera and A8 exposure settings into the per-frame state read by the post pipeline. */
export default function RelativisticOpticsBridge({ viewSettings }: { viewSettings: SimulationViewSettings }) {
  const stateRef = useRelativisticOpticsStateRef();
  useFrame(() => {
    if (!stateRef) return;
    const s = stateRef.current;
    s.cameraBeta = Math.min(0.99, Math.max(0, viewSettings.relativisticCameraBeta ?? 0));
    s.cameraDoppler = viewSettings.relativisticCameraDoppler ?? true;
    s.exposureAuto = viewSettings.exposureAuto ?? false;
    s.exposureEv100 = viewSettings.exposureEv100 ?? null;
    s.exposureCompensation = viewSettings.exposureCompensation ?? 0;
  });
  return null;
}
