"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, type MutableRefObject } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { dispatchCameraFocusOrigin } from "../lib/camera-bridge";
import { smootherstep01 } from "../lib/cameraFocusCommand";
import { atlasRuntimeStore } from "../lib/atlasRuntimeStore";
import { acquireAtlasResource } from "../lib/atlasResourceLifecycle";
import { releaseAtlasCameraPresentationLeaseV273, requestAtlasCameraPresentationLeaseV273 } from "../lib/atlasCameraPresentationLeaseV273";

// The hole is drawn with r+ = 14 scene units for the default 12 M☉, a = 0.88 (KerrBlackHole
// clamps the display radius), so 1 M ≈ 9.5 scene units. 455 ≈ 48 M frames the 28 M disk
// and its lensed far side in the 52° atlas FOV; portrait screens need ≈ 85 M.
const DESKTOP_KERR_DISTANCE = 455;
const MOBILE_KERR_DISTANCE = 800;
// Observer inclination from the spin axis (scene +Z). Near edge-on shows the lensed far side
// of the disk arching over the shadow; 80° keeps a visible lower arc as well.
const KERR_INCLINATION_RAD = (80 * Math.PI) / 180;
const SPIN_AXIS_UP = new THREE.Vector3(0, 0, 1);

export default function KerrCameraFramingBridge({
  controlsRef,
}: {
  controlsRef: MutableRefObject<OrbitControlsImpl | null>;
}) {
  const camera = useThree((state) => state.camera as THREE.PerspectiveCamera);
  const viewportWidth = useThree((state) => state.size.width);
  const startCameraRef = useRef(new THREE.Vector3());
  const startTargetRef = useRef(new THREE.Vector3());
  const startUpRef = useRef(new THREE.Vector3(0, 1, 0));
  const targetRef = useRef(new THREE.Vector3());
  const destinationRef = useRef(new THREE.Vector3());
  const startedAtRef = useRef(0);
  const durationMsRef = useRef(900);
  const transitioningRef = useRef(false);

  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const mobile = viewportWidth > 0 && viewportWidth < 700;
    startCameraRef.current.copy(camera.position);
    startTargetRef.current.copy(controls.target);
    startUpRef.current.copy(camera.up);
    const previousUp = camera.up.clone();
    // camera on the −Y side looking along +Y with +Z (spin) up: the disk lies horizontal and,
    // for prograde spin, its approaching (Doppler-brightened) side is on the left
    destinationRef.current
      .set(0, -Math.sin(KERR_INCLINATION_RAD), Math.cos(KERR_INCLINATION_RAD))
      .multiplyScalar(mobile ? MOBILE_KERR_DISTANCE : DESKTOP_KERR_DISTANCE);
    startedAtRef.current = performance.now();
    durationMsRef.current = mobile ? 1200 : 1000;
    transitioningRef.current = true;
    atlasRuntimeStore.beginFocusCommand("kerr-strong-field", startedAtRef.current);
    atlasRuntimeStore.setFocusTransition("transition");
    const lease = requestAtlasCameraPresentationLeaseV273("scene-handoff", Math.max(0, Math.floor(startedAtRef.current)));
    const releaseResource = acquireAtlasResource("camera-lock", "atlas", "kerr-scene-handoff-v273", { owner: "camera-presentation" });
    return () => {
      transitioningRef.current = false;
      camera.up.copy(previousUp);
      releaseAtlasCameraPresentationLeaseV273(lease);
      releaseResource();
      dispatchCameraFocusOrigin();
    };
  }, [camera, controlsRef, viewportWidth]);

  useFrame(() => {
    if (!transitioningRef.current) return;
    const controls = controlsRef.current;
    if (!controls) return;
    const u = THREE.MathUtils.clamp(
      (performance.now() - startedAtRef.current) / durationMsRef.current,
      0,
      1,
    );
    const eased = smootherstep01(u);
    controls.target.lerpVectors(startTargetRef.current, targetRef.current, eased);
    camera.position.lerpVectors(startCameraRef.current, destinationRef.current, eased);
    // orbit around the spin axis while in the Kerr view (restored on exit)
    const up = new THREE.Vector3().lerpVectors(startUpRef.current, SPIN_AXIS_UP, eased);
    if (up.lengthSq() > 1e-6) camera.up.copy(up.normalize());
    controls.minDistance = 70;
    controls.maxDistance = 2400;
    controls.update();
    if (u >= 1) {
      transitioningRef.current = false;
      atlasRuntimeStore.setFocusTransition("idle");
    }
  }, 3);

  return null;
}
