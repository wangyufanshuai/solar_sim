"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, type MutableRefObject } from "react";
import * as THREE from "three";
import { isAtlasDevMode } from "../lib/atlasDevMode";
import { sceneSkyDirection } from "../lib/skyFrame";
import { ECLIPSE_OCCLUDERS, setEarthRefractionEnabled, setEclipsesEnabled, type EclipseUniforms } from "../lib/eclipseShadow";
import { galileanShadowEphemerisState, galileanShadowPositionsKm, requestGalileanShadowEphemeris, setGalileanShadowEphemerisEnabled } from "../lib/galileanShadowSource";
import { EPOCH_JD_TDB, SOLAR_SYSTEM_BODIES } from "../data/planetsJ2000";
import { isPhysicsRuntime } from "../lib/physicsRuntime";
import type { SolarSystemPhysicsRef } from "../lib/solarSystemRef";
import { displayPosAu, displayTdbSeconds, galileanDisplayWeight } from "../lib/displayPositions";
import { presentationPosition } from "../lib/atlasSceneFocusCameraRuntime";
import type { OrbitAtlasScaleMode, SolarPresentationMode } from "../lib/orbitAtlasPresentation";
import type { FloatingOriginState } from "../lib/floatingOrigin";
import { moonHapkeSwitches } from "./moonHapkeSurface";

/**
 * Dev-only measurement hook (scripts/a5-opening-shots.mts): window.__atlasBodyScreenV1() returns
 * every `atlas-body:<id>` group's screen centre and projected radius in CSS px (radius from the
 * group's userData.displayRadius at its world scale; perspective projection of a sphere's
 * angular radius, asin(r/d)), its world position, plus the camera position and the renderer's
 * tone-mapping state so a script can invert the display transform.
 *
 * window.__atlasShadowAxisV1(id) (美 7 shadow-position check, scripts/a11/shadow-position.mts):
 * the clock JD (TDB, from simDaysRef), the JD of the body positions as they are at the moment of
 * the call (with worker physics, the worker's calendar `getSimDays()`; a step the worker finished
 * after this frame's bodies were placed is already included), and, for each occluder of receiver `id`, where the
 * shadow axis meets the receiver. The axis is the line from the Sun's centre through the
 * occluder's centre, continued past the occluder; with the receiver a sphere of radius R
 * (the eclipse uniforms' physical radius) the axis point is O + t·d, d = (O − S)/|O − S|, and
 * the impact distance is |O − (O·d)d| (all km relative to the receiver centre). When the axis
 * hits the sphere, the hit direction q is placed on the display sphere (centre + display radius ·
 * q; the eclipse shader maps fragments to the physical sphere by the same direction) and
 * projected to CSS px.
 * `physics` is the same Sun / occluder geometry read straight from the physics positions
 * (posAu, double precision) together with their JD, for timing checks while the clock runs; it
 * is marked `torn` when the worker finished a step during the read.
 *
 * window.__atlasRingShadowV1(id) (美 7 ring-shadow check, scripts/a11/saturn-ring-shadow.mts): the
 * receiver's eclipse inputs as the shader gets them (uEclSun km relative to the centre, physical
 * radius, ring-plane normal uEclRing in world axes, w = rings on), its world centre and display
 * radius, the camera's projectionMatrixInverse and matrixWorld (column-major) and the canvas size,
 * so a script can cast a ray through each pixel, find the display-sphere point and predict the
 * ring shadow independently of the shader; plus the clock and positions JD.
 *
 * window.__atlasFrameClockV1(n) (clock-lead check, scripts/clock-lead.mts) records the next n
 * frames; window.__atlasFrameClockV1() returns the records and stops. Per frame: at the start of
 * the frame (useFrame priority −1000, before the integrator and the bodies) the worker's
 * completed-step count and calendar (seqStart, posDays); at the first scene render of the frame
 * (scene.onBeforeRender, after every useFrame) the step count again (seqRender) and the clock
 * (clockDays, simDaysRef). When seqStart = seqRender no worker step was published during the
 * frame, so the bodies were placed from the positions of step seqStart, whose time is posDays;
 * the clock shown with them is clockDays. Frames with seqStart ≠ seqRender are ambiguous (the
 * bodies may have read either step) and are flagged. Main-thread physics: seq is −1 and posDays
 * is the clock at the start of the frame.
 *
 * window.__atlasGalileanDisplayV1() (美 7-c body-position check, scripts/a11/galilean-display-check.mts):
 * for Io, Europa, Ganymede and Callisto the drawn globe's screen centre (its `atlas-body:<id>` group,
 * CSS px) and two predictions placed with the scene's own presentation mapping: `ephemerisPx` from
 * Jupiter's N-body position + the Galilean ephemeris vector (galileanShadowPositionsKm, read here
 * directly, not through displayPositions.ts) and `nbodyPx` from the moon's N-body position; plus
 * the positions' TDB time, the blend weight and whether displayPosAu is posAu itself.
 */
const AU_KM = 149597870.7;
const BODY_INDEX = new Map(SOLAR_SYSTEM_BODIES.map((d, i) => [d.id, i] as const));
export default function AtlasBodyScreenProbe({ simDaysRef, physicsRef, presentationMode, atlasScaleMode, floatingOriginRef }: {
  simDaysRef?: MutableRefObject<number>; physicsRef?: MutableRefObject<SolarSystemPhysicsRef | null>;
  presentationMode?: SolarPresentationMode; atlasScaleMode?: OrbitAtlasScaleMode; floatingOriginRef?: MutableRefObject<FloatingOriginState>;
} = {}) {
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const frameClock = useRef<{ left: number; rows: { seqStart: number; posDays: number; seqRender: number; clockDays: number }[]; cur: { seqStart: number; posDays: number } | null }>({ left: 0, rows: [], cur: null });
  useFrame(() => {
    const r = frameClock.current;
    if (r.left <= 0) return;
    const p = physicsRef?.current;
    r.cur = p && isPhysicsRuntime(p) ? { seqStart: p.getCompletedStepSeq(), posDays: p.getSimDays() } : { seqStart: -1, posDays: simDaysRef?.current ?? NaN };
  }, -1000);
  useEffect(() => {
    const prev = scene.onBeforeRender;
    scene.onBeforeRender = function (...args: Parameters<THREE.Object3D["onBeforeRender"]>) {
      const r = frameClock.current;
      if (r.cur && r.left > 0) {
        const p = physicsRef?.current;
        r.rows.push({ ...r.cur, seqRender: p && isPhysicsRuntime(p) ? p.getCompletedStepSeq() : -1, clockDays: simDaysRef?.current ?? NaN });
        r.cur = null;
        r.left--;
      }
      prev.apply(this, args);
    };
    (window as unknown as { __atlasFrameClockV1?: (n?: number) => unknown }).__atlasFrameClockV1 = (n?: number) => {
      const r = frameClock.current;
      if (n !== undefined) { r.left = n; r.rows = []; r.cur = null; return n; }
      r.left = 0;
      return r.rows;
    };
    return () => { scene.onBeforeRender = prev; delete (window as unknown as { __atlasFrameClockV1?: unknown }).__atlasFrameClockV1; };
  }, [scene, simDaysRef, physicsRef]);
  const gl = useThree((s) => s.gl);
  const getThree = useThree((s) => s.get);
  useEffect(() => {
    if (!isAtlasDevMode()) return;
    const w = window as unknown as {
      __atlasBodyScreenV1?: () => unknown;
      __atlasEarthEquatorialGainV1?: (enabled: boolean) => number;
    };
    const latitudeTables = new Map<Float32Array, Float32Array>();
    const restoreLatitudeTables = () => {
      const count = latitudeTables.size;
      for (const [table, previous] of latitudeTables) table.set(previous);
      latitudeTables.clear();
      return count;
    };
    w.__atlasEarthEquatorialGainV1 = (enabled) => {
      if (!enabled) return restoreLatitudeTables();
      // Hold only the calibrated latitude multiplier at its equatorial value.
      scene.getObjectByName("atlas-body:earth")?.traverseVisible((object) => {
        const material = (object as THREE.Mesh).material;
        if (!material || Array.isArray(material)) return;
        const properties = gl.properties.get(material) as { uniforms?: { uPhotoLat?: { value: unknown } } };
        const table = properties.uniforms?.uPhotoLat?.value;
        if (!(table instanceof Float32Array) || latitudeTables.has(table)) return;
        latitudeTables.set(table, table.slice());
        table.fill(table[(table.length - 1) / 2]!);
      });
      return latitudeTables.size;
    };
    (window as unknown as { __atlasBodyOverlaysV1?: (on: boolean) => number }).__atlasBodyOverlaysV1 = (on: boolean) => {
      // diagnostic: show/hide the ShaderMaterial overlays on body groups; returns how many were toggled
      let n = 0;
      scene.traverse((o) => {
        if (!o.name.startsWith("atlas-body:")) return;
        for (const c of o.children) if ((c as THREE.Mesh).isMesh && ((c as THREE.Mesh).material as THREE.Material).type === "ShaderMaterial") { c.visible = on; n++; }
      });
      return n;
    };
    (window as unknown as { __atlasBodyPlainMaterialV1?: (on: boolean | "white" | "grey" | "white-only") => unknown }).__atlasBodyPlainMaterialV1 = (on: boolean | "white" | "grey" | "white-only") => {
      // diagnostic: swap each body's MeshPhysicalMaterial surface for a plain Lambert diffuse with
      // the same map (and back), so photometry can separate texture albedo from material terms;
      // "white": Lambert with albedo 1 and no map (tests the lighting); "grey": unlit 0.18 linear
      // (tests the display chain)
      const report: Array<{ id: string; onBeforeCompile: boolean; clearcoat: number; sheen: number; metalness: number; roughness: number; emissiveIntensity: number }> = [];
      scene.traverse((o) => {
        if (!o.name.startsWith("atlas-body:")) return;
        for (const c of o.children) {
          const m = c as THREE.Mesh;
          if (!m.isMesh) continue;
          const original = m.userData.__probeOriginalMaterial as THREE.Material | undefined;
          if (!on) {
            if (original) { m.material = original; delete m.userData.__probeOriginalMaterial; }
            if (m.userData.__probeWasVisible !== undefined) { m.visible = m.userData.__probeWasVisible as boolean; delete m.userData.__probeWasVisible; }
            continue;
          }
          const mat = m.material as THREE.MeshPhysicalMaterial;
          if (original || !mat.isMeshPhysicalMaterial) continue;
          report.push({ id: o.name.slice(11), onBeforeCompile: mat.onBeforeCompile.toString().length > 30, clearcoat: mat.clearcoat, sheen: mat.sheen, metalness: mat.metalness, roughness: mat.roughness, emissiveIntensity: mat.emissiveIntensity });
          m.userData.__probeOriginalMaterial = mat;
          if (on === "white-only") for (const other of o.children) if (other !== m) { other.userData.__probeWasVisible = other.visible; other.visible = false; }
          m.material = on === "white" || on === "white-only" ? new THREE.MeshLambertMaterial({ color: 0xffffff })
            : on === "grey" ? new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(0.18, 0.18, 0.18, THREE.LinearSRGBColorSpace) })
            : new THREE.MeshLambertMaterial({ map: mat.map });
        }
      });
      return report;
    };
    (window as unknown as { __atlasIsolateBodyV1?: (id: string | null) => number }).__atlasIsolateBodyV1 = (id: string | null) => {
      // diagnostic: hide every mesh/sprite/line/points object that is not inside atlas-body:<id>
      // (lights stay), or restore them with null; returns how many objects were toggled
      let n = 0;
      const keep = id ? scene.getObjectByName(`atlas-body:${id}`) : null;
      scene.traverse((o) => {
        if (!id) { if (o.userData.__probeIsolated) { o.visible = true; delete o.userData.__probeIsolated; n++; } return; }
        const drawable = (o as THREE.Mesh).isMesh || (o as THREE.Sprite).isSprite || (o as THREE.Line).isLine || (o as THREE.Points).isPoints;
        if (!drawable || !o.visible) return;
        let inside = false;
        o.traverseAncestors((a) => { if (a === keep) inside = true; });
        if (inside) return;
        o.visible = false; o.userData.__probeIsolated = true; n++;
      });
      return n;
    };
    (window as unknown as { __atlasIsolateObjectV1?: (name: string | null) => number }).__atlasIsolateObjectV1 = (name: string | null) => {
      // diagnostic: like __atlasIsolateBodyV1 but for any named object (e.g. "icrs-sky", "bright-star-catalog")
      let n = 0;
      // name "*points" keeps every Points object (all point-sprite star layers)
      const keep = name && name !== "*points" ? scene.getObjectByName(name) : null;
      scene.traverse((o) => {
        if (!name) { if (o.userData.__probeIsolated) { o.visible = true; delete o.userData.__probeIsolated; n++; } return; }
        const drawable = (o as THREE.Mesh).isMesh || (o as THREE.Sprite).isSprite || (o as THREE.Line).isLine || (o as THREE.Points).isPoints;
        if (!drawable || !o.visible) return;
        if (name === "*points" && (o as THREE.Points).isPoints) return;
        let inside = o === keep; // traverseAncestors does not visit o itself
        o.traverseAncestors((a) => { if (a === keep) inside = true; });
        if (inside) return;
        o.visible = false; o.userData.__probeIsolated = true; n++;
      });
      return n;
    };
    (window as unknown as { __atlasSetVisibleV1?: (name: string, visible: boolean) => number }).__atlasSetVisibleV1 = (name: string, visible: boolean) => {
      // diagnostic: show/hide every object with this name (e.g. "earth-atmosphere" for same-instant on/off shots)
      let n = 0;
      scene.traverse((o) => { if (o.name === name) { o.visible = visible; n++; } });
      return n;
    };
    (window as unknown as { __atlasEclipseV1?: (id: string, enabled?: boolean, refraction?: boolean) => unknown }).__atlasEclipseV1 = (id: string, enabled?: boolean, refraction?: boolean) => {
      // diagnostic (A11): a receiver's eclipse uniforms (km relative to its centre); `enabled` switches all eclipses,
      // `refraction` the light refracted into Earth's shadow (美 7-b)
      if (enabled !== undefined) setEclipsesEnabled(enabled);
      if (refraction !== undefined) setEarthRefractionEnabled(refraction);
      const g = scene.getObjectByName(`atlas-body:${id}`);
      const u = g?.userData.eclipse as EclipseUniforms | undefined;
      if (!u) return null;
      const s = u.uEclSun.value;
      const view = getThree().camera.position.clone().sub(g!.getWorldPosition(new THREE.Vector3())).normalize();
      return { sun: [s.x, s.y, s.z], bodyR: u.uEclBodyR.value, occ: u.uEclOcc.value.map((v) => [v.x, v.y, v.z, v.w]), view: view.toArray() };
    };
    (window as unknown as { __atlasGalileanEphemerisV1?: (enabled?: boolean) => unknown }).__atlasGalileanEphemerisV1 = (enabled?: boolean) => {
      // diagnostic (美 7-c): Jovian shadows from the Galilean shadow ephemeris (true) or N-body positions (false)
      if (enabled !== undefined) setGalileanShadowEphemerisEnabled(enabled);
      requestGalileanShadowEphemeris();
      return galileanShadowEphemerisState();
    };
    (window as unknown as { __atlasShadowAxisV1?: (id: string) => unknown }).__atlasShadowAxisV1 = (id: string) => {
      const g = scene.getObjectByName(`atlas-body:${id}`);
      const u = g?.userData.eclipse as EclipseUniforms | undefined;
      if (!g || !u) return null;
      const cam = camera as THREE.PerspectiveCamera;
      cam.updateMatrixWorld();
      g.updateWorldMatrix(true, false);
      const centre = g.getWorldPosition(new THREE.Vector3());
      const scale = g.getWorldScale(new THREE.Vector3());
      const displayR = (Number(g.userData.displayRadius) || 0) * Math.max(scale.x, scale.y, scale.z);
      const view = cam.position.clone().sub(centre).normalize();
      const toPx = (w: THREE.Vector3) => { const n = w.clone().project(cam); return { x: (n.x + 1) / 2 * size.width, y: (1 - n.y) / 2 * size.height }; };
      const S = u.uEclSun.value, R = u.uEclBodyR.value;
      const shadows = u.uEclOcc.value.map((o, slot) => {
        if (o.w <= 0) return null;
        const O = new THREE.Vector3(o.x, o.y, o.z);
        const d = O.clone().sub(S).normalize();
        const along = O.dot(d);
        const impactKm = O.clone().addScaledVector(d, -along).length();
        // the receiver must lie beyond the occluder on the axis: centre at t = −O·d > 0
        const behind = -along > 0;
        let q: number[] | null = null, px: { x: number; y: number } | null = null, facing: number | null = null;
        const disc = along * along - (O.lengthSq() - R * R);
        if (behind && disc >= 0) {
          const t = -along - Math.sqrt(disc);
          const P = O.clone().addScaledVector(d, t).divideScalar(R);
          q = P.toArray();
          facing = P.dot(view);
          px = toPx(centre.clone().addScaledVector(P, displayR));
        }
        return { slot, occluderKm: O.toArray(), occluderRadiusKm: o.w, impactKm, behind, q, facing, px };
      }).filter((x) => x !== null);
      let physics: { jdTdb: number; torn: boolean; sunKm: number[]; occluders: { id: string; km: number[] }[] } | null = null;
      const ph = physicsRef?.current;
      const bi = BODY_INDEX.get(id), si = BODY_INDEX.get("sun");
      if (ph && bi !== undefined && si !== undefined) {
        const days = () => (isPhysicsRuntime(ph) ? ph.getSimDays() : simDaysRef?.current ?? NaN);
        const d0 = days();
        const pos = displayPosAu(ph); // 美 7-c: the geometry the globes and shadows are drawn from
        const rel = (j: number) => [0, 1, 2].map((k) => (pos[3 * j + k]! - pos[3 * bi + k]!) * AU_KM);
        const occluders = (ECLIPSE_OCCLUDERS[id] ?? []).flatMap((oid) => { const j = BODY_INDEX.get(oid); return j === undefined ? [] : [{ id: oid, km: rel(j) }]; });
        const sunKm = rel(si);
        physics = { jdTdb: EPOCH_JD_TDB + d0, torn: days() !== d0, sunKm, occluders };
      }
      const c = toPx(centre);
      const dist = cam.position.distanceTo(centre);
      const focalPx = size.height / 2 / Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
      return {
        jdTdb: simDaysRef ? EPOCH_JD_TDB + simDaysRef.current : null,
        positionsJdTdb: physicsRef?.current && isPhysicsRuntime(physicsRef.current) ? EPOCH_JD_TDB + physicsRef.current.getSimDays() : simDaysRef ? EPOCH_JD_TDB + simDaysRef.current : null,
        bodyRadiusKm: R,
        sunKm: [S.x, S.y, S.z],
        physics,
        // 美 7-c: the ephemeris vectors (km about Jupiter) the uniforms used, or null when N-body positions were used
        galilean: { ...galileanShadowEphemerisState(), km: physics ? galileanShadowPositionsKm((physics.jdTdb - EPOCH_JD_TDB) * 86400) : null },
        screen: { x: c.x, y: c.y, r: Math.tan(dist > displayR ? Math.asin(displayR / dist) : Math.PI / 2) * focalPx },
        shadows,
      };
    };
    (window as unknown as { __atlasRingShadowV1?: (id: string) => unknown }).__atlasRingShadowV1 = (id: string) => {
      const g = scene.getObjectByName(`atlas-body:${id}`);
      const u = g?.userData.eclipse as EclipseUniforms | undefined;
      if (!g || !u) return null;
      const cam = camera as THREE.PerspectiveCamera;
      cam.updateMatrixWorld();
      g.updateWorldMatrix(true, false);
      const scale = g.getWorldScale(new THREE.Vector3());
      const ph = physicsRef?.current;
      return {
        jdTdb: simDaysRef ? EPOCH_JD_TDB + simDaysRef.current : null,
        positionsJdTdb: ph && isPhysicsRuntime(ph) ? EPOCH_JD_TDB + ph.getSimDays() : simDaysRef ? EPOCH_JD_TDB + simDaysRef.current : null,
        sunKm: u.uEclSun.value.toArray(),
        bodyRadiusKm: u.uEclBodyR.value,
        ring: u.uEclRing.value.toArray(),
        centre: g.getWorldPosition(new THREE.Vector3()).toArray(),
        displayR: (Number(g.userData.displayRadius) || 0) * Math.max(scale.x, scale.y, scale.z),
        projInv: cam.projectionMatrixInverse.toArray(),
        camWorld: cam.matrixWorld.toArray(),
        size: { width: size.width, height: size.height },
      };
    };
    (window as unknown as { __atlasBodyViewV1?: (id: string, dir: number[], radii: number) => unknown }).__atlasBodyViewV1 = (id: string, dir: number[], radii: number) => {
      // diagnostic (美 7 ring-shadow check): camera at the body's centre + radii · display radius
      // along unit world direction dir, looking at the centre (orbit target = centre). The focus
      // camera bridges keep their own field of view and may clamp the distance on later frames.
      const g = scene.getObjectByName(`atlas-body:${id}`);
      if (!g) return null;
      const cam = camera as THREE.PerspectiveCamera;
      const controls = getThree().controls as unknown as { target: THREE.Vector3; update: () => void } | null;
      g.updateWorldMatrix(true, false);
      const centre = g.getWorldPosition(new THREE.Vector3());
      const scale = g.getWorldScale(new THREE.Vector3());
      const displayR = (Number(g.userData.displayRadius) || 0) * Math.max(scale.x, scale.y, scale.z);
      cam.position.copy(centre).addScaledVector(new THREE.Vector3(dir[0], dir[1], dir[2]).normalize(), radii * displayR);
      cam.lookAt(centre);
      if (controls) { controls.target.copy(centre); controls.update(); }
      cam.updateMatrixWorld();
      return { position: cam.position.toArray(), distance: cam.position.distanceTo(centre), displayR };
    };
    (window as unknown as { __atlasMoonHapkeV1?: (o?: { detail?: boolean; normalMap?: boolean; indirect?: boolean }) => unknown }).__atlasMoonHapkeV1 = (o) => {
      // diagnostic (美 11 brightness check): switches of the selected Moon's Hapke surface, and the
      // geometry the CPU reference needs: the surface mesh's world matrix and sphere radius, the Sun
      // light's colour × intensity (the irradiance E; decay 0) and world position
      if (o?.detail !== undefined) moonHapkeSwitches.uHapkeDetail.value = o.detail ? 1 : 0;
      if (o?.normalMap !== undefined) moonHapkeSwitches.uHapkeNormalMap.value = o.normalMap ? 1 : 0;
      if (o?.indirect !== undefined) moonHapkeSwitches.uHapkeIndirect.value = o.indirect ? 1 : 0;
      const mesh = scene.getObjectByName("moon-hapke-surface") as THREE.Mesh | undefined;
      let sun: THREE.PointLight | null = null;
      const pointLights: Array<{ name: string; parent: string; visible: boolean; irradiance: number[]; position: number[] }> = [];
      scene.traverse((x) => {
        const l = x as THREE.PointLight;
        if (!l.isPointLight) return;
        if (!sun && l.visible) sun = l;
        pointLights.push({ name: l.name, parent: l.parent?.name ?? "", visible: l.visible, irradiance: l.color.clone().multiplyScalar(l.intensity).toArray(), position: l.getWorldPosition(new THREE.Vector3()).toArray() });
      });
      const light = sun as THREE.PointLight | null;
      mesh?.updateWorldMatrix(true, false);
      light?.updateWorldMatrix(true, false);
      return {
        active: Boolean(mesh),
        // the program in use was built with the Hapke patch (its uniforms are attached at compile time)
        compiled: Boolean(mesh && (gl.properties.get(mesh.material as THREE.Material) as { uniforms?: Record<string, unknown> }).uniforms?.uHapkeDetail),
        switches: { detail: moonHapkeSwitches.uHapkeDetail.value, normalMap: moonHapkeSwitches.uHapkeNormalMap.value, indirect: moonHapkeSwitches.uHapkeIndirect.value },
        layers: mesh?.parent ? mesh.parent.children.map((c) => ({ name: c.name, type: c.type, material: ((c as THREE.Mesh).material as THREE.Material | undefined)?.type ?? null, visible: c.visible, renderOrder: c.renderOrder })) : null,
        matrixWorld: mesh ? mesh.matrixWorld.toArray() : null,
        radius: mesh ? ((mesh.geometry as THREE.SphereGeometry).parameters?.radius ?? null) : null,
        pointLights,
        sun: light ? { irradiance: light.color.clone().multiplyScalar(light.intensity).toArray(), decay: light.decay, distance: light.distance, position: light.getWorldPosition(new THREE.Vector3()).toArray() } : null,
      };
    };
    (window as unknown as { __atlasObjectInfoV1?: (name: string, plainPoints?: boolean) => unknown }).__atlasObjectInfoV1 = (name: string, plainPoints?: boolean) => {
      // diagnostic: visibility chain, draw count and scalar uniforms of a named object;
      // plainPoints swaps a Points material for a white 6 px PointsMaterial (tests the shader)
      const o = scene.getObjectByName(name);
      if (!o) return null;
      if (plainPoints && (o as THREE.Points).isPoints) (o as THREE.Points).material = new THREE.PointsMaterial({ color: 0xffffff, size: 6, sizeAttenuation: false, depthTest: false });
      let chain = o.visible;
      o.traverseAncestors((a) => { if (!a.visible) chain = false; });
      const m = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
      const uniforms: Record<string, unknown> = {};
      for (const [k, u] of Object.entries(m?.uniforms ?? {})) if (typeof u.value === "number") uniforms[k] = u.value;
      // count draws from here on (onBeforeRender runs once per draw call)
      if (!o.userData.__probeDraws) { o.userData.__probeDraws = 0; const prev = o.onBeforeRender; o.onBeforeRender = (...args) => { o.userData.__probeDraws++; prev.apply(o, args); }; }
      const a = (o as THREE.Points).geometry?.getAttribute?.("position");
      let inView = 0;
      if (a) {
        const v = new THREE.Vector3();
        o.updateWorldMatrix(true, false); camera.updateMatrixWorld();
        for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld).project(camera); if (Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && v.z < 1 && v.z > -1) inView++; }
      }
      const ws = o.getWorldScale(new THREE.Vector3()).toArray();
      return { inView, worldScale: ws, cameraLayers: camera.layers.mask, near: (camera as THREE.PerspectiveCamera).near, far: (camera as THREE.PerspectiveCamera).far, visibleChain: chain, draws: o.userData.__probeDraws, layers: o.layers.mask, firstPoint: a ? [a.getX(0), a.getY(0), a.getZ(0)] : null, sizes: Array.from(((o as THREE.Points).geometry?.getAttribute?.("aSize")?.array ?? []) as ArrayLike<number>).slice(0, 3), color: Array.from(((o as THREE.Points).geometry?.getAttribute?.("aStarColor")?.array ?? []) as ArrayLike<number>).slice(0, 3), count: (o as THREE.Mesh).geometry?.getAttribute?.("position")?.count, uniforms, world: o.getWorldPosition(new THREE.Vector3()).toArray() };
    };
    (window as unknown as { __atlasSkyAimV1?: (raDeg: number, decDeg: number, fovDeg?: number) => unknown }).__atlasSkyAimV1 = (raDeg: number, decDeg: number, fovDeg?: number) => {
      // diagnostic (美 3 star-position check): look from the current camera position toward
      // sceneSkyDirection(α, δ), celestial north up; returns the sky texture width now bound
      const cam = camera as THREE.PerspectiveCamera;
      const controls = getThree().controls as unknown as { target: THREE.Vector3; update: () => void } | null;
      const dir = new THREE.Vector3(...sceneSkyDirection(raDeg, decDeg));
      cam.up.set(...sceneSkyDirection(0, 90));
      if (fovDeg) { cam.fov = fovDeg; cam.updateProjectionMatrix(); }
      const target = cam.position.clone().addScaledVector(dir, 10);
      cam.lookAt(target);
      if (controls) { controls.target.copy(target); controls.update(); }
      const sky = scene.getObjectByName("icrs-sky");
      let width = 0;
      sky?.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined; const img = m?.uniforms?.uMap?.value?.image as { width?: number } | undefined; if (img?.width) width = img.width; });
      return { skyTextureWidth: width, fov: cam.fov };
    };
    (window as unknown as { __atlasSkyProjectV1?: (stars: Array<[number, number]>) => unknown }).__atlasSkyProjectV1 = (stars: Array<[number, number]>) => {
      // diagnostic: CSS-px screen position of each ICRS (α, δ) as the scene frame places it
      const cam = camera as THREE.PerspectiveCamera;
      cam.updateMatrixWorld();
      return stars.map(([ra, dec]) => {
        const p = cam.position.clone().addScaledVector(new THREE.Vector3(...sceneSkyDirection(ra, dec)), 1e4).project(cam);
        return { x: (p.x + 1) / 2 * size.width, y: (1 - p.y) / 2 * size.height, inFront: p.z < 1 };
      });
    };
    (window as unknown as { __atlasBodyTreeV1?: (id: string) => unknown }).__atlasBodyTreeV1 = (id: string) => {
      // diagnostic: every visible drawable under atlas-body:<id> with its material's blending/colour
      const root = scene.getObjectByName(`atlas-body:${id}`);
      const out: unknown[] = [];
      root?.traverseVisible((o) => {
        const m = (o as THREE.Mesh).material as (THREE.Material & { color?: THREE.Color; opacity: number }) | undefined;
        if (!m || Array.isArray(m)) return;
        let depth = 0; let a = o.parent; while (a && a !== root) { depth++; a = a.parent; }
        out.push({ depth, type: o.type, name: o.name, material: m.type, blending: m.blending, transparent: m.transparent, opacity: m.opacity, color: m.color?.getHexString(), toneMapped: m.toneMapped, renderOrder: o.renderOrder, scale: +o.scale.x.toFixed(4) });
      });
      return out;
    };
    w.__atlasBodyScreenV1 = () => {
      const out: Array<{ id: string; x: number; y: number; r: number; visible: boolean; world: number[]; drawn: string[] }> = [];
      const p = new THREE.Vector3();
      const s = new THREE.Vector3();
      const cam = camera as THREE.PerspectiveCamera;
      const focalPx = size.height / 2 / Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
      scene.traverse((o) => {
        if (!o.name.startsWith("atlas-body:")) return;
        o.getWorldPosition(p);
        o.getWorldScale(s);
        const d = p.distanceTo(cam.position);
        const radius = (Number(o.userData.displayRadius) || 0) * Math.max(s.x, s.y, s.z);
        const ndc = p.clone().project(cam);
        let visibleChain = true;
        o.traverseAncestors((a) => { if (!a.visible) visibleChain = false; });
        const angular = d > radius ? Math.asin(radius / d) : Math.PI / 2;
        out.push({
          id: o.name.slice("atlas-body:".length),
          x: (ndc.x + 1) / 2 * size.width,
          y: (1 - ndc.y) / 2 * size.height,
          r: Math.tan(angular) * focalPx,
          visible: visibleChain && o.visible && ndc.z < 1 && Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1,
          world: p.toArray(),
          // which direct children are drawn (sphere mesh vs LOD sprite), for photometry
          drawn: o.children.filter((c) => c.visible && ((c as THREE.Mesh).isMesh || (c as THREE.Sprite).isSprite)).map((c) => `${c.type}:${((c as THREE.Mesh).material as THREE.Material | undefined)?.type ?? ""}`),
        });
      });
      const lights: Array<{ type: string; intensity: number; decay?: number; visible: boolean; name: string }> = [];
      scene.traverse((o) => {
        const l = o as THREE.Light & { decay?: number };
        if (!l.isLight) return;
        let on = l.visible;
        l.traverseAncestors((a) => { if (!a.visible) on = false; });
        lights.push({ type: l.type, intensity: l.intensity, decay: l.decay, visible: on, name: l.name });
      });
      return { bodies: out, lights, camera: cam.position.toArray(), toneMapping: gl.toneMapping, toneMappingExposure: gl.toneMappingExposure };
    };
    (w as { __atlasGalileanDisplayV1?: () => unknown }).__atlasGalileanDisplayV1 = () => {
      const ph = physicsRef?.current;
      if (!ph || !presentationMode || !atlasScaleMode || !floatingOriginRef) return null;
      const t = displayTdbSeconds(ph);
      const eph = galileanShadowPositionsKm(t);
      const ji = BODY_INDEX.get("jupiter")!;
      const cam = camera as THREE.PerspectiveCamera;
      const px = (v: THREE.Vector3) => { const n = v.clone().project(cam); return [(n.x + 1) / 2 * size.width, (1 - n.y) / 2 * size.height]; };
      const place = (x: number, y: number, z: number) => px(presentationPosition(x, y, z, presentationMode, atlasScaleMode, floatingOriginRef.current, new THREE.Vector3()));
      const moons = ["io", "europa", "ganymede", "callisto"].map((id) => {
        const i = BODY_INDEX.get(id)!;
        const g = scene.getObjectByName(`atlas-body:${id}`);
        const drawn = g ? px(g.getWorldPosition(new THREE.Vector3())) : null;
        const e = eph?.[id];
        const ephemerisPx = e ? place(...([0, 1, 2].map((c) => ph.posAu[3 * ji + c]! + e[c]! / AU_KM) as [number, number, number])) : null;
        return { id, drawnPx: drawn, ephemerisPx, nbodyPx: place(ph.posAu[3 * i]!, ph.posAu[3 * i + 1]!, ph.posAu[3 * i + 2]!) };
      });
      return { tdbSeconds: t, weight: galileanDisplayWeight(t), ephemerisLoaded: eph !== null, displayIsPosAu: displayPosAu(ph) === ph.posAu, moons };
    };
    return () => {
      restoreLatitudeTables();
      delete w.__atlasEarthEquatorialGainV1;
      delete w.__atlasBodyScreenV1; delete (window as unknown as { __atlasBodyOverlaysV1?: unknown }).__atlasBodyOverlaysV1; delete (window as unknown as { __atlasBodyPlainMaterialV1?: unknown }).__atlasBodyPlainMaterialV1; delete (window as unknown as { __atlasIsolateBodyV1?: unknown }).__atlasIsolateBodyV1; delete (window as unknown as { __atlasShadowAxisV1?: unknown }).__atlasShadowAxisV1; delete (window as unknown as { __atlasRingShadowV1?: unknown }).__atlasRingShadowV1; delete (window as unknown as { __atlasBodyViewV1?: unknown }).__atlasBodyViewV1; delete (window as unknown as { __atlasGalileanDisplayV1?: unknown }).__atlasGalileanDisplayV1; delete (window as unknown as { __atlasMoonHapkeV1?: unknown }).__atlasMoonHapkeV1; };
  }, [camera, getThree, gl, scene, size, simDaysRef, physicsRef, presentationMode, atlasScaleMode, floatingOriginRef]);
  return null;
}
