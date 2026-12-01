"use client";

/**
 * Roadmap F / C1–C4: true-scale geocentric flight view of a contract `Trajectory`.
 *
 * Frame and units: scene axes are the J2000 ecliptic (+X equinox, +Z ecliptic north), as in the
 * main scene, but at true scale, 1 scene unit = KM_PER_UNIT km. Contract states (ICRF) are rotated
 * with `ECLIPTIC_FROM_ICRS` from skyFrame.ts.
 *
 * Floating render origin (C4, floatingOrigin.ts): every frame the render origin O is the focus
 * (Earth, Moon or craft) in float64 geocentric ecliptic km, and the orbit camera's target is the
 * scene origin. The craft, its plume, the Moon and the local trajectory band are placed at
 * (x − O) / KM_PER_UNIT computed in float64 before anything becomes float32, so near the camera
 * every coordinate is small. Static geocentric geometry (Earth, the full-length band, event and
 * planet markers) sits in one group placed at (Earth − O); three composes Object3D transforms in
 * float64 and only the camera-relative product goes to the GPU, so their float32 error is
 * |x − O| · 2⁻²⁴ (≈ 24 m at lunar distance), negligible at that distance from the camera. The
 * full-length band is cut out (a "hole") within ±LOCAL_BAND_HALF_WINDOW_S of the current time,
 * where the local band — resampled every frame relative to O — is drawn instead.
 *
 * Positions and orientations of the Sun, Moon, planets and Earth come from a contract
 * `EphemerisEvaluator` (C3): the provisional service until F2, DE440 after it. The clock is TDB
 * seconds since J2000 (contract review B1).
 *
 * Planet and Sun markers are a display layer (toggleable, labelled): a fixed-size point at the
 * true geocentric position, not the body's angular size. With DE440s, Mars and the outer planets
 * are drawn at their system barycentres, and their labels say so. The craft model (Spacecraft.tsx:
 * NASA crew-module mesh on a schematic service module; SlsVehicle.tsx for the SLS ascent replay,
 * staged by slsStack.ts) is drawn at true size unless the display magnification is on.
 *
 * Plume direction: when the trajectory carries thrust, the plume is drawn from the nozzle along
 * −thrust (the exhaust direction), with thrust taken from the contract sample and brought into the
 * body frame through the conjugate of the sample attitude. The model itself follows the attitude, so
 * a placeholder attitude that disagrees with the thrust shows as a plume leaving the nozzle at an
 * angle; the page then states the largest angle (`thrustMismatchDeg`). Demonstration thrust keeps
 * the plume on the body −X axis.
 *
 * Lighting: one directional light along the ephemeris Sun direction with irradiance
 * SUN_DISPLAY_IRRADIANCE · (1 AU / r)², no ambient term, so the exposure model of exposure.ts
 * (defined for that irradiance at 1 AU) applies unchanged. Earth's shadow on the craft is not
 * modelled. The trajectory band, markers and other annotations are composited after exposure
 * and diffraction, using the depth left by the scene render.
 *
 * Companion tracks (F4-c′, imported replays with several objects): each companion's path is its
 * densified contract trajectory as a thin line, and its position a small depth-tested point, both in
 * the geocentric group (float32 geocentric scene units, so near a focused craft they carry the
 * group's float32 offset — a display approximation of order metres, not used for any readout).
 * Positions use the same cubic Hermite interpolation as the main craft. Event labels of a replay
 * whose events are all derived say so ("推导").
 *
 * Earth shadow (F4-e, optional): umbra and penumbra cones as wireframes in the geocentric group,
 * geometry from earthShadow.ts (spherical Earth of 6378.137 km and Sun, finite disc, the model of the
 * eclipse events), sized once for the Sun distance at the start of the replay and turned every frame
 * so its axis points away from the page's ephemeris Sun. A display schematic: when the page runs on
 * the provisional ephemeris its Sun direction differs slightly from the DE440s one of the events, and
 * the rendered Earth sphere is the mean radius 6371 km.
 *
 * GP catalogue (P3-v, optional): Codex's Starlink snapshot as one point set in the geocentric group
 * (GpCatalogCloud.tsx, model gpCloud.ts); picking hides points behind the drawn Earth sphere.
 */
import { OrbitControls } from "@react-three/drei";
import { useFrame, useLoader, useThree } from "@react-three/fiber";
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from "react";
import * as THREE from "three";
import type { EphemerisEvaluator, TdbTime, Trajectory, Vec3 } from "../../lib/astro/contract";
import { eventKindName, type FlightDisplayEvent } from "./flightEvents";
import { ECLIPTIC_FROM_ICRS, matMul, mul, type Mat3 } from "../../lib/skyFrame";
import { SUN_DISPLAY_IRRADIANCE } from "../../lib/sunPhotosphereMaterial";
import ScienceBackdrop from "../ScienceBackdrop";
import DisplayOverlay from "../../effects/DisplayOverlay";
import ThreeJsPostPipeline from "../../effects/ThreeJsPostPipeline";
import { BAND_NO_HOLE, createTrajectoryBandGeometry, createTrajectoryBandMaterial, writeBandSegments } from "../../effects/trajectoryBandMaterial";
import {
  burnIntervals,
  densify,
  interpolateTrajectory,
  segmentConsistency,
  type BurnInterval,
  type SegmentConsistency,
  tdbSeconds,
} from "./trajectoryMath";
import { AU_KM } from "./provisionalEphemeris";
import { eclipticFromBodyMatrix } from "./provisionalEphemerisService";
import { relativeToOrigin, writeRelative } from "./floatingOrigin";
import {
  bandPiece,
  displayMagnification,
  engineState,
  localWindowTimes,
  maxThrustAttitudeMismatchDeg,
  modelToBodyQuaternion,
  plumeDisplay,
  rotateByQuaternion,
  thrustDirectionBody,
  trajectoryThrustAxisBody,
  type EngineState,
} from "./spacecraftDisplay";
import SceneLabels, { type SceneLabelSource } from "./SceneLabels";
import { isBarycenterProxy } from "./flightEphemeris";
import Spacecraft, { CRAFT_SPAN_M, type PlumeHandle } from "./Spacecraft";
import SlsVehicle, { type SlsHandle } from "./SlsVehicle";
import { SLS, type SlsStackSource } from "./slsStack";
import { shadowConeSegments, shadowCones } from "./earthShadow";
import GpCatalogCloud from "./GpCatalogCloud";
import type { GpCloudModel } from "./gpCloud";

export const KM_PER_UNIT = 1000;
const M_PER_UNIT = KM_PER_UNIT * 1000;
const EARTH_MEAN_RADIUS_KM = 6371.0;
const MOON_MEAN_RADIUS_KM = 1737.4;
/** densified polyline stays within this distance of the interpolated curve */
const LINE_TOLERANCE_KM = 1;
/** the local, origin-relative band covers now ± this (TDB seconds) */
export const LOCAL_BAND_HALF_WINDOW_S = 1800;
const LOCAL_BAND_SEGMENTS = 256;
/** screen size the display magnification enlarges the craft model to, px */
export const MAGNIFIED_CRAFT_PX = 60;

export type FlightFocus = "earth" | "moon" | "craft";
/** all times are TDB seconds since J2000 */
export type FlightClock = { tdb: number; playing: boolean; /** simulated seconds per real second */ speed: number; t0: number; t1: number };
/** written by the scene every frame, read by the UI */
export type FlightStatus = { magnification: number; engine: EngineState; cameraDistanceKm: number };

/** bodies drawn as markers, in drawing order */
export const MARKER_BODIES = ["sun", "mercury", "venus", "mars", "jupiter", "saturn", "uranus", "neptune"] as const;
const MARKER_LABEL: Record<(typeof MARKER_BODIES)[number], string> = {
  sun: "太阳", mercury: "水星", venus: "金星", mars: "火星", jupiter: "木星", saturn: "土星", uranus: "天王星", neptune: "海王星",
};
const EARTH_CENTER = { bodyId: "earth" } as const;
const tdbTime = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });

export type PreparedFlight = {
  traj: Trajectory;
  ephemeris: EphemerisEvaluator;
  consistency: SegmentConsistency[];
  linear: Set<number>;
  bursts: BurnInterval[];
  thrustAt?: (tdbS: number) => number;
  /** TDB seconds since J2000 of the first and last sample */
  t0: number;
  t1: number;
  /** densified path, scene units, ecliptic frame, geocentric, float64 */
  points: [number, number, number][];
  /** seconds from t0 of each densified point */
  tRel: number[];
  /** per densified piece (point i → i+1): band kind and thrust fraction (spacecraftDisplay.ts) */
  kind: number[];
  thrust: number[];
  events: { event: FlightDisplayEvent; pos: [number, number, number] }[];
  /** the trajectory's nominal thrust axis in body coordinates (contract `thrustAxisBody`, default +X) */
  thrustAxisBody: Vec3;
  /** fixed model → body rotation putting the placeholder's engine axis on `thrustAxisBody` */
  modelToBody: [number, number, number, number];
  /** largest angle between `thrustAxisBody` and the trajectory's thrust, degrees; null when it never thrusts */
  thrustMismatchDeg: number | null;
};

const toScene = (icrfKm: Vec3): [number, number, number] => {
  const e = mul(ECLIPTIC_FROM_ICRS, [icrfKm[0], icrfKm[1], icrfKm[2]]);
  return [e[0] / KM_PER_UNIT, e[1] / KM_PER_UNIT, e[2] / KM_PER_UNIT];
};

/** everything the view derives once from a trajectory */
export function prepareFlight(
  traj: Trajectory,
  ephemeris: EphemerisEvaluator,
  displayEvents: readonly FlightDisplayEvent[] = traj.events,
  thrustAt?: PreparedFlight["thrustAt"],
): PreparedFlight {
  const moonInTrajectoryFrame = (tdbSec: number): Vec3 => ephemeris.bodyState("moon", tdbTime(tdbSec), traj.frame, EARTH_CENTER).posKm;
  const consistency = segmentConsistency(traj, moonInTrajectoryFrame);
  const linear = new Set(consistency.filter((c) => !c.consistent).map((c) => c.segment));
  const bursts = burnIntervals(traj);
  const t0 = tdbSeconds(traj.samples[0]!.tdb), t1 = tdbSeconds(traj.samples[traj.samples.length - 1]!.tdb);
  const line = densify(traj, LINE_TOLERANCE_KM, linear);
  const points = line.points.map(toScene);
  const kind: number[] = [], thrust: number[] = [];
  for (let i = 0; i + 1 < line.tdb.length; i++) {
    const epoch = (line.tdb[i]! + line.tdb[i + 1]!) / 2;
    const p = bandPiece(traj, epoch, bursts, linear, thrustAt?.(epoch));
    kind.push(p.kind); thrust.push(p.thrust);
  }
  const events = displayEvents.map((event) => ({ event, pos: toScene(interpolateTrajectory(traj, tdbSeconds(event.tdb), linear).pos) }));
  return {
    traj, ephemeris, consistency, linear, bursts, thrustAt, t0, t1, points, tRel: line.tdb.map((t) => t - t0), kind, thrust, events,
    thrustAxisBody: trajectoryThrustAxisBody(traj),
    modelToBody: modelToBodyQuaternion(trajectoryThrustAxisBody(traj)),
    thrustMismatchDeg: maxThrustAttitudeMismatchDeg(traj),
  };
}

/** row-major Mat3 → rotation quaternion */
function quatFromMat3(m: Mat3, out: THREE.Quaternion): THREE.Quaternion {
  const m4 = new THREE.Matrix4().set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
  return out.setFromRotationMatrix(m4);
}
const ECLIPTIC_FROM_ICRS_Q = quatFromMat3(ECLIPTIC_FROM_ICRS, new THREE.Quaternion());

/**
 * three's SphereGeometry puts texture u = 0.5 (longitude 0 of an equirectangular map) on local +X,
 * longitude +90° on local −Z and the north pole on +Y. BODY_FROM_LOCAL maps that to a body frame
 * with x through (0°, 0°), y through (0°, 90° E), z through the north pole.
 */
const BODY_FROM_LOCAL: Mat3 = [1, 0, 0, 0, 0, -1, 0, 1, 0];

/** scene rotation of a body's texture sphere from the ephemeris body → ICRF quaternion */
const sceneOrientation = (ephemeris: EphemerisEvaluator, id: string, tdbSec: number): Mat3 =>
  matMul(eclipticFromBodyMatrix(ephemeris.bodyOrientation(id, tdbTime(tdbSec))), BODY_FROM_LOCAL);

function TexturedBody({ url, radius, orientRef }: { url: string; radius: number; orientRef: MutableRefObject<THREE.Mesh | null> }) {
  const map = useLoader(THREE.TextureLoader, url);
  const gl = useThree((s) => s.gl);
  useLayoutEffect(() => {
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = gl.capabilities.getMaxAnisotropy();
    map.needsUpdate = true;
  }, [gl, map]);
  return (
    <mesh ref={orientRef}>
      <sphereGeometry args={[radius, 256, 128]} />
      <meshStandardMaterial map={map} roughness={1} metalness={0} />
    </mesh>
  );
}

type SceneRefs = {
  geoRef: MutableRefObject<THREE.Group | null>;
  earthRef: MutableRefObject<THREE.Mesh | null>;
  moonGroupRef: MutableRefObject<THREE.Group | null>;
  moonRef: MutableRefObject<THREE.Mesh | null>;
  craftGroupRef: MutableRefObject<THREE.Group | null>;
  modelRef: MutableRefObject<THREE.Group | null>;
  plumeRef: MutableRefObject<PlumeHandle | null>;
  slsRef: MutableRefObject<SlsHandle | null>;
  lightRef: MutableRefObject<THREE.DirectionalLight | null>;
};

/** the full-length band (geocentric, static) and the local band (origin-relative, per frame) */
function useBands(flight: PreparedFlight) {
  const globalBand = useMemo(() => {
    const n = flight.points.length;
    const geometry = createTrajectoryBandGeometry(Math.max(1, n - 1));
    const xyz = new Float32Array(n * 3);
    flight.points.forEach((p, i) => { xyz[i * 3] = p[0]; xyz[i * 3 + 1] = p[1]; xyz[i * 3 + 2] = p[2]; });
    writeBandSegments(geometry, xyz, flight.tRel, flight.kind, flight.thrust, n);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    return { geometry, material: createTrajectoryBandMaterial(2.5) };
  }, [flight]);
  const localBand = useMemo(() => {
    const cap = LOCAL_BAND_SEGMENTS + 1;
    const geometry = createTrajectoryBandGeometry(cap);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    return {
      geometry,
      material: createTrajectoryBandMaterial(2.5),
      xyz: new Float32Array((cap + 1) * 3),
      t: new Float32Array(cap + 1),
      kind: new Float32Array(cap),
      thrust: new Float32Array(cap),
    };
  }, []);
  useEffect(() => () => {
    globalBand.geometry.dispose(); globalBand.material.dispose();
  }, [globalBand]);
  useEffect(() => () => {
    localBand.geometry.dispose(); localBand.material.dispose();
  }, [localBand]);
  return { globalBand, localBand };
}

export type SceneCompanion = { id: string; label: string; traj: Trajectory; color: string };
const NO_LINEAR = new Set<number>();

/** companion paths (static) and positions (per frame), geocentric scene units; see the header */
function Companions({ tracks, clockRef, showPaths }: { tracks: SceneCompanion[]; clockRef: MutableRefObject<FlightClock>; showPaths: boolean }) {
  const lines = useMemo(() => tracks.map((t) => {
    const pts = densify(t.traj, LINE_TOLERANCE_KM, NO_LINEAR).points.map(toScene);
    const geometry = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    const material = new THREE.LineBasicMaterial({ color: t.color, transparent: true, opacity: 0.45, toneMapped: false });
    return new THREE.Line(geometry, material);
  }), [tracks]);
  const points = useMemo(() => {
    const pos = new Float32Array(Math.max(1, tracks.length) * 3);
    const col = new Float32Array(Math.max(1, tracks.length) * 3);
    tracks.forEach((t, i) => { const c = new THREE.Color(t.color); col.set([c.r, c.g, c.b], 3 * i); });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(col, 3));
    geometry.setDrawRange(0, tracks.length);
    const material = new THREE.PointsMaterial({ size: 6, sizeAttenuation: false, vertexColors: true, transparent: true, toneMapped: false });
    const obj = new THREE.Points(geometry, material);
    obj.frustumCulled = false;
    obj.renderOrder = 9;
    return { obj, pos, km: new Float64Array(tracks.length * 3) };
  }, [tracks]);
  useEffect(() => () => {
    lines.forEach((l) => { l.geometry.dispose(); (l.material as THREE.Material).dispose(); });
    points.obj.geometry.dispose(); (points.obj.material as THREE.Material).dispose();
  }, [lines, points]);
  useEffect(() => {
    const w = window as unknown as { __flightCompanions?: unknown };
    // geocentric ecliptic km of each drawn companion for the last frame (F4-c′ check)
    w.__flightCompanions = { ids: tracks.map((t) => t.id), km: () => Array.from(points.km) };
    return () => { delete w.__flightCompanions; };
  }, [tracks, points]);
  useFrame(() => {
    const tdb = clockRef.current.tdb;
    tracks.forEach((t, i) => {
      const e = mul(ECLIPTIC_FROM_ICRS, [...interpolateTrajectory(t.traj, tdb, NO_LINEAR).pos] as [number, number, number]);
      points.km.set(e, 3 * i);
      points.pos.set([e[0] / KM_PER_UNIT, e[1] / KM_PER_UNIT, e[2] / KM_PER_UNIT], 3 * i);
    });
    points.obj.geometry.attributes.position!.needsUpdate = true;
  });
  return (
    <DisplayOverlay>
      {showPaths ? lines.map((l, i) => <primitive key={tracks[i]!.id} object={l} />) : null}
      {tracks.length ? <primitive object={points.obj} /> : null}
    </DisplayOverlay>
  );
}

const X_AXIS = new THREE.Vector3(1, 0, 0);

/** F4-e: wireframe umbra (brighter) and penumbra cones behind Earth, axis away from the Sun */
function EarthShadow({ flight, clockRef }: { flight: PreparedFlight; clockRef: MutableRefObject<FlightClock> }) {
  const group = useRef<THREE.Group | null>(null);
  const lines = useMemo(() => {
    const t0 = tdbTime(clockRef.current.t0);
    const s = flight.ephemeris.bodyState("sun", t0, "ECLIPJ2000", EARTH_CENTER).posKm;
    const cones = shadowCones(Math.hypot(s[0], s[1], s[2]));
    const L = cones.umbraLengthKm;
    const seg = shadowConeSegments(cones, 12, [2e4, 5e4, 1e5, 2e5, 384400, 0.5 * L, 0.8 * L]);
    const make = (km: Float32Array, color: string, opacity: number) => {
      const units = km.map((v) => v / KM_PER_UNIT);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(units, 3));
      const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false });
      const obj = new THREE.LineSegments(geometry, material);
      obj.frustumCulled = false;
      obj.renderOrder = 4;
      return obj;
    };
    return { umbra: make(seg.umbra, "#9db4ff", 0.5), penumbra: make(seg.penumbra, "#8a93a8", 0.18), cones };
  }, [flight, clockRef]);
  useEffect(() => () => {
    for (const l of [lines.umbra, lines.penumbra]) { l.geometry.dispose(); (l.material as THREE.Material).dispose(); }
  }, [lines]);
  useEffect(() => {
    const w = window as unknown as { __flightShadow?: unknown };
    // F4-e check: cone sizes (km) and the scene axis of the last frame
    w.__flightShadow = { cones: lines.cones, axis: () => group.current ? X_AXIS.clone().applyQuaternion(group.current.quaternion).toArray() : null };
    return () => { delete w.__flightShadow; };
  }, [lines]);
  const dir = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const s = flight.ephemeris.bodyState("sun", tdbTime(clockRef.current.tdb), "ECLIPJ2000", EARTH_CENTER).posKm;
    dir.set(-s[0], -s[1], -s[2]).normalize();
    group.current?.quaternion.setFromUnitVectors(X_AXIS, dir);
  });
  return (
    <group ref={group}>
      <DisplayOverlay>
        <primitive object={lines.umbra} />
        <primitive object={lines.penumbra} />
      </DisplayOverlay>
    </group>
  );
}

/** pushes float64 state into the scene every frame; also exposes it for the A7 projection check */
function FlightFrame({
  flight,
  clockRef,
  focusRef,
  refs,
  bands,
  demoThrust,
  magnify,
  statusRef,
  sls,
}: {
  flight: PreparedFlight;
  clockRef: MutableRefObject<FlightClock>;
  focusRef: MutableRefObject<FlightFocus>;
  refs: SceneRefs;
  bands: ReturnType<typeof useBands>;
  demoThrust: boolean;
  magnify: boolean;
  statusRef: MutableRefObject<FlightStatus | null>;
  sls: SlsStackSource | null;
}) {
  const q = useMemo(() => new THREE.Quaternion(), []);
  const plumeAxis = useMemo(() => ({ from: new THREE.Vector3(0, -1, 0), to: new THREE.Vector3() }), []);
  const debug = useRef({ tdb: 0, originKm: [0, 0, 0] as Vec3, focusKm: [0, 0, 0] as Vec3, craftKm: [0, 0, 0] as Vec3, moonKm: [0, 0, 0] as Vec3, sunKm: [0, 0, 0] as Vec3, earthQuat: [0, 0, 0, 1] as number[] });
  const { camera, size } = useThree();
  const controls = useThree((s) => s.controls) as unknown as { update?: () => void } | null;

  useEffect(() => {
    const w = window as unknown as { __flightDebug?: unknown };
    w.__flightDebug = {
      /** float64 geocentric ecliptic km of the render origin (= focus), craft and Moon used for the last frame */
      state: () => ({ ...debug.current, kmPerUnit: KM_PER_UNIT }),
      camera: () => ({
        position: camera.position.toArray(),
        quaternion: camera.quaternion.toArray(),
        fov: (camera as THREE.PerspectiveCamera).fov,
        aspect: (camera as THREE.PerspectiveCamera).aspect,
        near: (camera as THREE.PerspectiveCamera).near,
        width: size.width,
        height: size.height,
      }),
      /**
       * evidence scripts: put the camera `distanceKm` from the orbit target, along `direction`
       * (scene axes) when given, else along its current direction
       */
      setView: ({ distanceKm, direction }: { distanceKm: number; direction?: [number, number, number] }) => {
        const dir = direction ? new THREE.Vector3(...direction) : camera.position.clone();
        if (dir.lengthSq() < 1e-30) dir.set(1, -1, 0.5);
        camera.position.copy(dir.normalize().multiplyScalar(distanceKm / KM_PER_UNIT));
        controls?.update?.();
      },
      /** 美 10-a: the SLS stack's attached parts and plumes at the last frame (null without the stack) */
      sls: () => (sls ? sls.stateAt(debug.current.tdb) : null),
    };
    return () => { delete w.__flightDebug; };
  }, [camera, size, controls, sls]);

  useFrame((_, dt) => {
    const clock = clockRef.current;
    if (clock.playing) {
      clock.tdb += Math.min(dt, 0.1) * clock.speed;
      if (clock.tdb >= clock.t1) { clock.tdb = clock.t1; clock.playing = false; }
    }
    const tdb = clock.tdb;
    const st = interpolateTrajectory(flight.traj, tdb, flight.linear);
    const craftEcl = mul(ECLIPTIC_FROM_ICRS, [st.pos[0], st.pos[1], st.pos[2]]);
    const eph = flight.ephemeris, t = tdbTime(tdb);
    const moonEcl = eph.bodyState("moon", t, "ECLIPJ2000", EARTH_CENTER).posKm;
    const sunEcl = eph.bodyState("sun", t, "ECLIPJ2000", EARTH_CENTER).posKm;
    // render origin O, float64 geocentric ecliptic km
    const origin: Vec3 = focusRef.current === "moon" ? moonEcl : focusRef.current === "craft" ? craftEcl : [0, 0, 0];

    refs.geoRef.current?.position.set(...relativeToOrigin([0, 0, 0], origin, KM_PER_UNIT));
    if (refs.earthRef.current) refs.earthRef.current.quaternion.copy(quatFromMat3(sceneOrientation(eph, "earth", tdb), q));
    debug.current = { tdb, originKm: origin, focusKm: origin, craftKm: craftEcl, moonKm: moonEcl, sunKm: sunEcl, earthQuat: q.toArray() };
    refs.moonGroupRef.current?.position.set(...relativeToOrigin(moonEcl, origin, KM_PER_UNIT));
    if (refs.moonRef.current) refs.moonRef.current.quaternion.copy(quatFromMat3(sceneOrientation(eph, "moon", tdb), q));

    // craft: origin-relative position, attitude (craft body → ICRF, then ICRF → ecliptic), size
    const distKm = camera.position.length() * KM_PER_UNIT;
    const persp = camera as THREE.PerspectiveCamera;
    const craftGroup = refs.craftGroupRef.current;
    if (craftGroup) craftGroup.position.set(...relativeToOrigin(craftEcl, origin, KM_PER_UNIT));
    const craftCamKm = Math.max(1e-6, craftGroup ? craftGroup.position.distanceTo(camera.position) * KM_PER_UNIT : distKm);
    const spanM = sls ? SLS.heightM : CRAFT_SPAN_M;
    const magnification = magnify ? displayMagnification(craftCamKm, spanM, MAGNIFIED_CRAFT_PX, persp.fov, size.height) : 1;
    const model = refs.modelRef.current;
    if (model) {
      const a = st.attitude;
      model.quaternion.copy(ECLIPTIC_FROM_ICRS_Q).multiply(q.set(a[0], a[1], a[2], a[3]));
      model.scale.setScalar(magnification / M_PER_UNIT);
    }
    const engine = engineState(flight.traj, tdb, flight.bursts, demoThrust, flight.linear);
    // exhaust direction in the plume's parent frame. Body → model is the inverse of the fixed
    // model → body rotation; the parent frame is the model rotated −90° about Z (Spacecraft.tsx,
    // SlsVehicle.tsx), so model (x, y, z) is (−y, x, z) there; the plume's rest axis is −Y there.
    const tBody = engine.source === "trajectory" ? thrustDirectionBody(st.attitude, st.thrustN) : null;
    const mb = flight.modelToBody;
    const tb = tBody ? rotateByQuaternion([-mb[0], -mb[1], -mb[2], mb[3]], tBody) : null;
    const exhaust = tb ? plumeAxis.to.set(tb[1], -tb[0], -tb[2]) : null;
    const plume = refs.plumeRef.current;
    if (plume?.group) {
      const pd = plumeDisplay(engine);
      plume.group.visible = pd.intensity > 0;
      plume.group.scale.set(1, pd.lengthM, 1);
      plume.setIntensity(pd.intensity);
      if (exhaust) plume.group.quaternion.setFromUnitVectors(plumeAxis.from, exhaust);
      else plume.group.quaternion.identity();
    }
    if (sls) refs.slsRef.current?.update(sls.stateAt(tdb), exhaust);
    statusRef.current = { magnification, engine, cameraDistanceKm: distKm };

    // near plane follows the camera distance (log depth buffer keeps the far range)
    const near = Math.min(1e-3, Math.max(1e-9, (distKm / KM_PER_UNIT) * 1e-3));
    if (Math.abs(persp.near - near) > near * 0.01) { persp.near = near; persp.updateProjectionMatrix(); }

    // bands: shared uniforms; global band has a hole where the local band is drawn
    const now = tdb - flight.t0;
    const W = LOCAL_BAND_HALF_WINDOW_S;
    for (const m of [bands.globalBand.material, bands.localBand.material]) {
      m.uniforms.uResolution.value.set(size.width, size.height);
      m.uniforms.uNear.value = near;
      m.uniforms.uNow.value = now;
    }
    bands.globalBand.material.uniforms.uHole.value.set(now - W, now + W);
    bands.localBand.material.uniforms.uHole.value.copy(BAND_NO_HOLE);
    const lb = bands.localBand;
    const times = localWindowTimes(tdb, flight.t0, flight.t1, W, LOCAL_BAND_SEGMENTS);
    times.forEach((ti, i) => {
      const p = interpolateTrajectory(flight.traj, ti, flight.linear).pos;
      writeRelative(lb.xyz, i, mul(ECLIPTIC_FROM_ICRS, [p[0], p[1], p[2]]), origin, KM_PER_UNIT);
      lb.t[i] = ti - flight.t0;
      if (i > 0) {
        const epoch = (ti + times[i - 1]!) / 2;
        const piece = bandPiece(flight.traj, epoch, flight.bursts, flight.linear, flight.thrustAt?.(epoch));
        lb.kind[i - 1] = piece.kind; lb.thrust[i - 1] = piece.thrust;
      }
    });
    writeBandSegments(lb.geometry, lb.xyz, lb.t, lb.kind, lb.thrust, times.length);

    const light = refs.lightRef.current;
    if (light) {
      const sun = sunEcl, r = Math.hypot(...sun);
      light.position.set(sun[0] / r, sun[1] / r, sun[2] / r).multiplyScalar(100);
      light.intensity = SUN_DISPLAY_IRRADIANCE * (AU_KM / r) ** 2;
    }
  }, -10);
  return null;
}

/**
 * Display markers for the Sun and planets: one fixed-size screen point per body at its geocentric
 * ECLIPJ2000 position from the evaluator. The name labels are drawn by SceneLabels from `markerPos`
 * (float64 geocentric scene units, written here each frame). Not the body's angular size or brightness.
 */
function BodyMarkers({ flight, clockRef, markerPos }: { flight: PreparedFlight; clockRef: MutableRefObject<FlightClock>; markerPos: Float64Array }) {
  const pointsRef = useRef<THREE.Points | null>(null);
  const positions = useMemo(() => new Float32Array(MARKER_BODIES.length * 3), []);
  const colors = useMemo(
    () => new Float32Array(MARKER_BODIES.flatMap((id) => (id === "sun" ? [1, 0.85, 0.4] : [0.55, 0.85, 1]))),
    [],
  );
  useFrame(() => {
    const t = tdbTime(clockRef.current.tdb);
    const attr = pointsRef.current?.geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
    MARKER_BODIES.forEach((id, i) => {
      const p = flight.ephemeris.bodyState(id, t, "ECLIPJ2000", EARTH_CENTER).posKm;
      const x = p[0] / KM_PER_UNIT, y = p[1] / KM_PER_UNIT, z = p[2] / KM_PER_UNIT;
      attr?.setXYZ(i, x, y, z);
      markerPos[3 * i] = x; markerPos[3 * i + 1] = y; markerPos[3 * i + 2] = z;
    });
    if (attr) attr.needsUpdate = true;
  }, -9);
  return (
    <DisplayOverlay>
      <points ref={pointsRef} frustumCulled={false} renderOrder={9}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[positions, 3]} />
          <bufferAttribute attach="attributes-color" args={[colors, 3]} />
        </bufferGeometry>
        <pointsMaterial vertexColors size={6} sizeAttenuation={false} transparent toneMapped={false} />
      </points>
    </DisplayOverlay>
  );
}

/** camera distance from the focus when it is selected, scene units */
export const FOCUS_DISTANCE: Record<FlightFocus, number> = { earth: 30, moon: 9, craft: 40 };
/** closest approach of the orbit camera, scene units: 20 km for bodies, 4 m for the craft */
const MIN_DISTANCE: Record<FlightFocus, number> = { earth: 0.02, moon: 0.02, craft: 4 / M_PER_UNIT };
/** a camera placement request: distance from the focus (scene units); a new `id` re-applies it */
export type ViewRequest = { distance: number; id: number };

function FocusCamera({ focus, view }: { focus: FlightFocus; view: ViewRequest }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as { update?: () => void } | null;
  useEffect(() => {
    const dir = camera.position.clone();
    if (dir.lengthSq() < 1e-30) dir.set(1, -1, 0.5);
    camera.position.copy(dir.normalize().multiplyScalar(view.distance));
    controls?.update?.();
    // view.id re-applies the same distance on a repeated request
  }, [camera, controls, focus, view.distance, view.id]);
  return null;
}

export default function FlightScene({
  flight,
  clockRef,
  focus,
  focusRef,
  view,
  showEvents,
  showMarkers,
  barycenterProxies = false,
  earthRadiusKm = EARTH_MEAN_RADIUS_KM,
  showCraftMarker,
  showCraftModel = true,
  sls = null,
  demoThrust,
  magnify,
  statusRef,
  craftLabel,
  onSelectEvent,
  companions = [],
  showCompanionPaths = true,
  derivedEvents = false,
  showShadow = false,
  gpCloud = null,
  showGp = true,
}: {
  flight: PreparedFlight;
  clockRef: MutableRefObject<FlightClock>;
  focus: FlightFocus;
  focusRef: MutableRefObject<FlightFocus>;
  view: ViewRequest;
  showEvents: boolean;
  showMarkers: boolean;
  /** the ephemeris gives system barycentres for some markers (DE440s): label them as such */
  barycenterProxies?: boolean;
  earthRadiusKm?: number;
  showCraftMarker: boolean;
  /** draw the Orion placeholder model; false for objects it does not depict (F4 imported replays) */
  showCraftModel?: boolean;
  /** 美 10-a: draw the SLS launch stack (staged by this source) instead of the Orion model */
  sls?: SlsStackSource | null;
  demoThrust: boolean;
  magnify: boolean;
  statusRef: MutableRefObject<FlightStatus | null>;
  craftLabel: string;
  /** a merged event label's hover list: jump the clock to that event (TDB s) */
  onSelectEvent?: (tdb: number) => void;
  /** other objects of an imported replay, drawn as thin tracks and points (F4-c′) */
  companions?: SceneCompanion[];
  showCompanionPaths?: boolean;
  /** every event was derived by the import layer: labels say "推导" */
  derivedEvents?: boolean;
  /** F4-e: draw Earth's umbra and penumbra cones (schematic) */
  showShadow?: boolean;
  /** P3-v: the GP catalogue model to draw, and whether its points are shown */
  gpCloud?: GpCloudModel | null;
  showGp?: boolean;
}) {
  const refs: SceneRefs = {
    geoRef: useRef<THREE.Group | null>(null),
    earthRef: useRef<THREE.Mesh | null>(null),
    moonGroupRef: useRef<THREE.Group | null>(null),
    moonRef: useRef<THREE.Mesh | null>(null),
    craftGroupRef: useRef<THREE.Group | null>(null),
    modelRef: useRef<THREE.Group | null>(null),
    plumeRef: useRef<PlumeHandle | null>(null),
    slsRef: useRef<SlsHandle | null>(null),
    lightRef: useRef<THREE.DirectionalLight | null>(null),
  };
  const bands = useBands(flight);
  // the craft marker sits at the craft group's own origin: its float32 vertex is exactly zero
  const craftPosition = useMemo(() => new Float32Array(3), []);
  const labelSource = useMemo<SceneLabelSource>(
    () => ({
      events: flight.events.map(({ event, pos }, i) => ({ id: String(i), text: derivedEvents ? `${eventKindName(event)}（推导）` : eventKindName(event), tdb: tdbSeconds(event.tdb), pos })),
      markers: {
        names: MARKER_BODIES.map((id) => (barycenterProxies && isBarycenterProxy(id) ? `${MARKER_LABEL[id]}（系统质心）` : MARKER_LABEL[id])),
        pos: new Float64Array(MARKER_BODIES.length * 3),
      },
    }),
    [flight, barycenterProxies, derivedEvents],
  );

  return (
    <>
      <ScienceBackdrop />
      <directionalLight ref={refs.lightRef} />
      <OrbitControls makeDefault enableDamping dampingFactor={0.12} minDistance={MIN_DISTANCE[focus]} maxDistance={3000} />
      <FocusCamera focus={focus} view={view} />
      <FlightFrame flight={flight} clockRef={clockRef} focusRef={focusRef} refs={refs} bands={bands} demoThrust={demoThrust} magnify={magnify} statusRef={statusRef} sls={sls} />
      <group ref={refs.geoRef}>
        <Suspense fallback={null}>
          <TexturedBody url="/textures/planets/earth.jpg" radius={earthRadiusKm / KM_PER_UNIT} orientRef={refs.earthRef} />
        </Suspense>
        {flight.points.length > 1 ? (
          <DisplayOverlay>
            <mesh geometry={bands.globalBand.geometry} material={bands.globalBand.material} frustumCulled={false} renderOrder={5} />
          </DisplayOverlay>
        ) : null}
        {showMarkers ? <BodyMarkers flight={flight} clockRef={clockRef} markerPos={labelSource.markers.pos} /> : null}
        {companions.length ? <Companions tracks={companions} clockRef={clockRef} showPaths={showCompanionPaths} /> : null}
        {showShadow ? <EarthShadow flight={flight} clockRef={clockRef} /> : null}
        {gpCloud ? <GpCatalogCloud model={gpCloud} clockRef={clockRef} kmPerUnit={KM_PER_UNIT} earthRadiusKm={EARTH_MEAN_RADIUS_KM} visible={showGp} /> : null}
      </group>
      <group ref={refs.moonGroupRef}>
        <Suspense fallback={null}>
          <TexturedBody url="/textures/candidate-v589/lite/desktop/moon-albedo.webp" radius={MOON_MEAN_RADIUS_KM / KM_PER_UNIT} orientRef={refs.moonRef} />
        </Suspense>
      </group>
      {/* local band: vertices already relative to the render origin */}
      <DisplayOverlay>
        <mesh geometry={bands.localBand.geometry} material={bands.localBand.material} frustumCulled={false} renderOrder={6} />
      </DisplayOverlay>
      <group ref={refs.craftGroupRef}>
        {!showCraftModel ? null : sls ? (
          <SlsVehicle ref={refs.modelRef} vehicleRef={refs.slsRef} modelToBody={flight.modelToBody} />
        ) : (
          <Spacecraft ref={refs.modelRef} plumeRef={refs.plumeRef} modelToBody={flight.modelToBody} />
        )}
        {showCraftMarker && <DisplayOverlay>
          <points frustumCulled={false} renderOrder={10}>
            <bufferGeometry>
              <bufferAttribute attach="attributes-position" args={[craftPosition, 3]} />
            </bufferGeometry>
            {/* Transparent so it renders after the trajectory band. */}
            <pointsMaterial color="#ff4fd8" size={9} sizeAttenuation={false} depthTest={false} transparent toneMapped={false} />
          </points>
        </DisplayOverlay>}
      </group>
      <SceneLabels
        source={labelSource}
        clockRef={clockRef}
        geoRef={refs.geoRef}
        craftRef={refs.craftGroupRef}
        showEvents={showEvents}
        showMarkers={showMarkers}
        craftLabel={showCraftMarker ? craftLabel : null}
        onSelectEvent={onSelectEvent}
      />
      <ThreeJsPostPipeline />
    </>
  );
}
