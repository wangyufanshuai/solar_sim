"use client";

import { useThree } from "@react-three/fiber";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { Group, Scene } from "three";

export const displayOverlays = new WeakMap<Scene, Set<Group>>();

/** Keep annotations in the scene hierarchy for transforms, picking and renderers without a PSF. */
export default function DisplayOverlay({ children, renderOrder }: { children: ReactNode; renderOrder?: number }) {
  const scene = useThree(state => state.scene);
  const ref = useRef<Group>(null);
  useLayoutEffect(() => {
    const group = ref.current;
    if (!group) return;
    const groups = displayOverlays.get(scene) ?? new Set<Group>();
    displayOverlays.set(scene, groups);
    groups.add(group);
    return () => {
      groups.delete(group);
      if (groups.size === 0) displayOverlays.delete(scene);
    };
  }, [scene]);
  return <group ref={ref} renderOrder={renderOrder}>{children}</group>;
}
