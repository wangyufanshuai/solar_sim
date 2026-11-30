"use client";

/**
 * Roadmap P3-v: the GP catalogue as one point set in the flight scene (model: gpCloud.ts).
 *
 * All drawn satellites are the vertices of a single THREE.Points (one draw call): a Float32Array of
 * capacity = catalogue size, of which the first `drawn` vertices are used (setDrawRange). Vertices
 * are geocentric J2000-ecliptic scene units (ICRF km rotated with ECLIPTIC_FROM_ICRS, divided by
 * kmPerUnit in float64), placed inside the scene's geocentric group like the companion tracks; at
 * ≈ 7 scene units from Earth's centre float32 keeps them to ≈ 0.4 m. Points are depth-tested, so
 * Earth hides the far side of the shells. Positions follow the clock by the straight-line
 * extrapolation described in gpCloud.ts (exact while paused). While the points are switched off the
 * component sends no worker requests.
 *
 * Picking: a click (pointer moved < 5 px between down and up) on the canvas projects every drawn
 * vertex with the current camera and picks the nearest one within PICK_RADIUS_PX that is not behind
 * Earth (the camera ray to it does not cross the sphere of the drawn Earth); a click on empty space
 * clears the selection. The selection is drawn as a larger yellow point on top.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import * as THREE from "three";
import DisplayOverlay from "../../effects/DisplayOverlay";
import { ECLIPTIC_FROM_ICRS } from "../../lib/skyFrame";
import type { GpCloudModel } from "./gpCloud";

const PICK_RADIUS_PX = 8;
const CLICK_SLOP_PX = 5;
const CLOUD_COLOR = "#c7d7f5";
const SELECTED_COLOR = "#facc15";

export default function GpCatalogCloud({ model, clockRef, kmPerUnit, earthRadiusKm, visible }: {
  model: GpCloudModel;
  clockRef: MutableRefObject<{ tdb: number }>;
  kmPerUnit: number;
  earthRadiusKm: number;
  visible: boolean;
}) {
  const { gl, camera } = useThree();
  const capacity = useRef(0);
  const cloud = useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
    geometry.setDrawRange(0, 0);
    const material = new THREE.PointsMaterial({ color: CLOUD_COLOR, size: 2.5, sizeAttenuation: false, transparent: true, opacity: 0.9, toneMapped: false });
    const obj = new THREE.Points(geometry, material);
    obj.frustumCulled = false;
    obj.renderOrder = 8;
    const selGeometry = new THREE.BufferGeometry();
    selGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
    selGeometry.setDrawRange(0, 0);
    const sel = new THREE.Points(selGeometry, new THREE.PointsMaterial({ color: SELECTED_COLOR, size: 8, sizeAttenuation: false, depthTest: false, transparent: true, toneMapped: false }));
    sel.frustumCulled = false;
    sel.renderOrder = 11;
    return { obj, sel };
  }, []);
  useEffect(() => () => {
    for (const o of [cloud.obj, cloud.sel]) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
  }, [cloud]);

  // last drawn state, for picking and the check hook
  const drawnAt = useRef({ tdb: Number.NaN, version: -1 });
  const icrf = useMemo<[number, number, number]>(() => [0, 0, 0], []);

  useFrame(() => {
    // hidden: no worker requests and no buffer writes; showing again samples the clock at once
    if (!visible) return;
    const tdb = clockRef.current.tdb;
    model.tick(tdb);
    if (model.drawnIndex.length !== capacity.current) {
      capacity.current = model.drawnIndex.length;
      cloud.obj.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(Math.max(1, capacity.current) * 3), 3));
      drawnAt.current.version = -1;
    }
    if (drawnAt.current.tdb !== tdb || drawnAt.current.version !== model.version) {
      const attr = cloud.obj.geometry.attributes.position as THREE.BufferAttribute;
      const buf = attr.array as Float32Array;
      const m = ECLIPTIC_FROM_ICRS;
      for (let r = 0; r < model.drawn; r++) {
        const [x, y, z] = model.positionAt(r, tdb, icrf);
        // row-major 3×3 (skyFrame.Mat3)
        buf[3 * r] = (m[0] * x + m[1] * y + m[2] * z) / kmPerUnit;
        buf[3 * r + 1] = (m[3] * x + m[4] * y + m[5] * z) / kmPerUnit;
        buf[3 * r + 2] = (m[6] * x + m[7] * y + m[8] * z) / kmPerUnit;
      }
      attr.needsUpdate = true;
      cloud.obj.geometry.setDrawRange(0, model.drawn);
      drawnAt.current = { tdb, version: model.version };
    }
    // selection marker: the selected object's vertex, if it is drawn
    const row = model.selected === null ? -1 : model.rowOf(model.selected);
    const selAttr = cloud.sel.geometry.attributes.position as THREE.BufferAttribute;
    if (row >= 0) {
      const src = cloud.obj.geometry.attributes.position!.array as Float32Array;
      (selAttr.array as Float32Array).set(src.subarray(3 * row, 3 * row + 3));
      selAttr.needsUpdate = true;
    }
    cloud.sel.geometry.setDrawRange(0, row >= 0 ? 1 : 0);
  });

  // click picking (see header)
  useEffect(() => {
    const el = gl.domElement;
    let down: { x: number; y: number } | null = null;
    const v = new THREE.Vector3(), camPos = new THREE.Vector3(), earth = new THREE.Vector3(), dir = new THREE.Vector3();
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) >= CLICK_SLOP_PX || !visible) { down = null; return; }
      down = null;
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left, py = e.clientY - rect.top;
      const src = cloud.obj.geometry.attributes.position!.array as Float32Array;
      cloud.obj.updateMatrixWorld();
      const mw = cloud.obj.matrixWorld;
      camera.getWorldPosition(camPos);
      // Earth's centre is the geocentric group's origin
      earth.setFromMatrixPosition(cloud.obj.parent ? cloud.obj.parent.matrixWorld : mw);
      const rE = earthRadiusKm / kmPerUnit;
      let best = -1, bestD = PICK_RADIUS_PX;
      for (let r = 0; r < model.drawn; r++) {
        v.set(src[3 * r]!, src[3 * r + 1]!, src[3 * r + 2]!).applyMatrix4(mw);
        // behind Earth? segment camera → point against the sphere
        dir.copy(v).sub(camPos);
        const len = dir.length();
        dir.divideScalar(len);
        const tc = earth.clone().sub(camPos).dot(dir);
        if (tc > 0 && tc < len) {
          const closest = camPos.clone().addScaledVector(dir, tc);
          if (closest.distanceTo(earth) < rE) continue;
        }
        v.project(camera);
        if (v.z < -1 || v.z > 1) continue;
        const sx = (v.x * 0.5 + 0.5) * rect.width, sy = (-v.y * 0.5 + 0.5) * rect.height;
        const d = Math.hypot(sx - px, sy - py);
        if (d < bestD) { bestD = d; best = r; }
      }
      model.select(best >= 0 ? model.drawnIndex[best]! : null);
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointerup", onUp);
    return () => { el.removeEventListener("pointerdown", onDown); el.removeEventListener("pointerup", onUp); };
  }, [gl, camera, cloud, model, kmPerUnit, earthRadiusKm, visible]);

  // P3-v check: the worker frame on screen and the matrices that drew it
  useEffect(() => {
    const w = window as unknown as { __flightGp?: unknown };
    w.__flightGp = {
      status: () => model.getStatus(),
      /** cheap per-frame probe: worker frame instant vs the clock instant the buffer was written for */
      sync: () => ({ frameTdb: model.frameTdb, drawnTdb: drawnAt.current.tdb, drawn: model.drawn, version: model.version, roundTripMs: model.roundTripMs }),
      frame: () => ({
        frameTdb: model.frameTdb, drawnTdb: drawnAt.current.tdb, drawn: model.drawn, version: model.version,
        index: Array.from(model.drawnIndex.subarray(0, model.drawn)),
        posKm: Array.from(model.drawnPosKm.subarray(0, 3 * model.drawn)),
        ids: Array.from(model.drawnIndex.subarray(0, model.drawn), (i) => model.objects[i]!.catalogId),
      }),
      view: () => {
        cloud.obj.updateMatrixWorld();
        return {
          projection: camera.projectionMatrix.toArray(), viewInverse: camera.matrixWorldInverse.toArray(),
          cloudWorld: cloud.obj.matrixWorld.toArray(), canvas: [gl.domElement.clientWidth, gl.domElement.clientHeight],
          cameraWorld: camera.getWorldPosition(new THREE.Vector3()).toArray(), kmPerUnit,
        };
      },
    };
    return () => { delete w.__flightGp; };
  }, [model, camera, gl, cloud, kmPerUnit]);

  return (
    <DisplayOverlay>
      <primitive object={cloud.obj} visible={visible} />
      <primitive object={cloud.sel} visible={visible} />
    </DisplayOverlay>
  );
}
