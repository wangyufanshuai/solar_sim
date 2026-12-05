"use client";
/**
 * Roadmap F7-c: /flight/earth-moon — the Earth–Moon circular restricted three-body model and the
 * southern L2 9:2 NRHO delivered by Codex (app/lib/flight/cr3bp.ts, fixture earth-moon-cr3bp.json).
 * Frames, interpolation and units: earthMoonDisplay.ts.
 *
 * Drawn objects (1 scene unit = 1000 km, origin at the model barycentre, +z along the model orbit's
 * angular momentum):
 * - Earth and Moon: true-size spheres at the model positions (−μ, 0, 0) and (1 − μ, 0, 0) DU of the
 *   rotating frame. The model has no Sun, so they are unlit and show their textures' own colours. The
 *   Moon keeps its near side (longitude 0) toward Earth and its pole along +z; Earth's pole is drawn
 *   along +z and Earth does not spin. Both orientations are display approximations (the real tilts
 *   are 1.5°–6.7° and 23.4° to the model axis). A ring marker around each keeps them findable at
 *   lunar-distance scale; it widens with the sphere so it never covers it.
 * - L1–L5: the fixture's equilibrium points, as dots with labels.
 * - The NRHO: in the rotating frame the one-period closed loop; in the inertial frame its nine-period
 *   path from t = 0, drawn bright for the last period before the clock, dim before that and faint
 *   after it. The spacecraft dot is the interpolated state at the clock.
 * - Zero-velocity curves (rotating frame only): where the plane z = 0 meets the surface 2Ω = C for
 *   the NRHO's Jacobi constant, with the forbidden region 2Ω < C shaded. The fragment shader
 *   evaluates 2Ω − C = x² + y² + 2((1 − μ)/r₁ + μ/r₂) − C exactly, per pixel, in float32.
 * In the inertial frame the Earth, Moon and L points are the rotating-frame set turned by the
 * canonical time t about +z, and a faint circle marks the Moon's model orbit.
 *
 * Roadmap F10-v1 adds a mission picker (?mission=free-return). The free return is Codex's designed
 * Apollo-style CR3BP trajectory (earthMoonMissions.ts), read through flightPlayback.ts. Same model, so
 * the bodies, L points and frames are unchanged; the drawn line is the whole flight (bright before the
 * clock, faint after), in the inertial frame each vertex turned by its own time. The clock stops at the
 * last fixture node. Its Jacobi constant (1.016) is far below the L4/L5 value (2.988), so the plane z = 0
 * has no forbidden region and the zero-velocity layer is off; the NRHO loop can be overlaid for scale in
 * the rotating frame. Events (TLI, perilune, entry interface in and out, vacuum perigee) come from the
 * playback's event list and are listed in the panel; clicking one moves the clock to it.
 * Orion uses the published Earth-centred states and the real Moon from the same DE440 epochs.
 * Roadmap F7-d adds a model switch to the free return (?mission=free-return&model=de440): Codex's
 * DE440-retargeted trajectory (TLI corrected by the closure report's Δv), propagated in the page by
 * freeReturnDe440.ts and drawn Earth-centred in true km like the Orion replay. Event times come from that
 * propagation (integrator root finding, and a bisection for perilune), not from the report.
 * Roadmap 美 10-b adds an Orion close-up inset to that replay (OrionCloseUp.tsx): the /flight Orion
 * model with its main-engine plume on during the four burns, and the burn list in the panel.
 *
 * Markers and labels are a display layer drawn over everything (no depth test). Lines are 1 px.
 * Dev hook: window.__earthMoonViewDebug (time, frame, mission, events, and screen projection of each marker).
 */
import Link from "next/link";
import { Html, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import * as THREE from "three";
import {
  EARTH_MOON_REPLAY as REPLAY, KM_PER_UNIT, NRHO_REVOLUTIONS_SHOWN, canonicalFromDays, daysFromCanonical, frameAngle, nrhoPath,
  nrhoReadout, nrhoRotatingState, type EarthMoonFrame, type Vec3,
} from "./earthMoonDisplay";
import { loadApolloFreeReturnPlayback } from "../../lib/flight/flightPlayback";
import { loadArtemisEarthMoonPlayback, type ArtemisEarthMoonPlayback } from "../../lib/flight/artemisEarthMoon";
import type { ArtemisTimelineEvent } from "../../lib/flight/artemisReplay";
import artemisEngineering from "../../../docs/handoff/f7-artemis-engineering-report.json";
import apolloReport from "../../../docs/handoff/f7-apollo-free-return-report.json";
// F7-d: the same TLI state under DE440 Moon + Sun gravity, no retargeting (Codex sensitivity report)
import apolloDe440 from "../../../docs/handoff/f7-apollo-free-return-de440-report.json";
import { loadDe440Service } from "./flightEphemeris";
import type { FreeReturnDe440 } from "./freeReturnDe440";
import OrionCloseUp, { OrionBurnList, useOrionCloseUpData, type CloseUpView } from "./OrionCloseUp";
import {
  FREE_RETURN_EVENT_LABEL, formatElapsed, freeReturnEndCanonical, freeReturnPath, freeReturnReadout, freeReturnRotatingState, freeReturnTimeline,
  type EarthMoonMissionId, type FreeReturnPlayback, type TimelineTick,
} from "./earthMoonMissions";

const EARTH_MEAN_RADIUS_KM = 6371.0;
const MOON_MEAN_RADIUS_KM = 1737.4;
const DU = REPLAY.parameters.distanceKm / KM_PER_UNIT;
const MU = REPLAY.parameters.massParameter;
const PERIOD = REPLAY.nrho.periodNormalized;
const T_END = PERIOD * NRHO_REVOLUTIONS_SHOWN;
const JACOBI = REPLAY.nrho.samples[0]!.jacobiConstant;
const EARTH_POS: Vec3 = [-MU * DU, 0, 0];
const MOON_POS: Vec3 = [(1 - MU) * DU, 0, 0];

/** reference palette, dark steps: categorical slots for NRHO craft, Earth, Moon, free return; text ink for annotations */
const COLOR = { nrho: "#d95926", earth: "#3987e5", moon: "#c3c2b7", freeReturn: "#199e70", artemis: "#f0b871", lpoint: "#f0efec", zvc: "#7d8fb8", orbit: "#6b6a64" };
const TEXT = { primary: "#f0efec", secondary: "#c3c2b7", muted: "#8f8e86" };
const SPEEDS = [
  { label: "1 时/秒", daysPerSec: 1 / 24 },
  { label: "6 时/秒", daysPerSec: 0.25 },
  { label: "1 天/秒", daysPerSec: 1 },
] as const;

type Focus = "system" | "moon";
/**
 * Camera placement (scene units). The system view aims left of and toward the camera from the barycentre so
 * the whole Earth–Moon system clears the 300 px panel and the timebar on a 1440×900 screen. The Moon view
 * looks at the x–z plane the NRHO lies near, aimed 30 Mm south of the Moon so perilune (north) and apolune
 * (~71 Mm south) both fit.
 */
const CAMERA: Record<Focus, { offset: Vec3; minDistance: number }> = {
  system: { offset: [0, -780, 600], minDistance: 20 },
  moon: { offset: [50, -200, 75], minDistance: 2.5 },
};
const SYSTEM_TARGET: Vec3 = [-40, -60, 0];
const MOON_TARGET_OFFSET: Vec3 = [0, 0, -30];
/**
 * Below the lg breakpoint the panel sits on top (up to 48% of the height) instead of on the left. The
 * camera then aims at the barycentre, backs off by the ratio of the desktop aspect (1.6) to the screen's
 * (at most 3.5×) so the same width fits, and the projection centre moves down by NARROW_SHIFT of the
 * height so the scene centres in the space under the panel.
 */
const NARROW_MAX_PX = 1024;
const NARROW_SHIFT = 0.24;
const CRAFT_LABEL_MIN_PX = 40;
const AT_ORIGIN: Vec3[] = [[0, 0, 0]];
const EARTH_COLORS = [COLOR.earth], MOON_COLORS = [COLOR.moon];

type Clock = { t: number; playing: boolean; daysPerSec: number };
type Layers = { lagrange: boolean; zvc: boolean; path: boolean; nrhoRef: boolean };
type PathData = { positions: Float32Array; times: Float32Array };
type MissionId = EarthMoonMissionId | "artemis";
type FreeReturnModelId = "cr3bp" | "de440";
type MissionTick = TimelineTick | (Omit<TimelineTick, "kind"> & { kind: string; source: ArtemisTimelineEvent });

/** The display clock uses the same seconds per slider unit in every mission. */
type MissionModel = {
  /** end of the time slider */
  tEnd: number;
  loop: boolean;
  path: (frame: EarthMoonFrame) => PathData;
  /** fade the path by age (bright for the last fadeSpan before the clock, faint after it) in this frame */
  fades: (frame: EarthMoonFrame) => boolean;
  fadeSpan: number;
  color: string;
  craftLabel: string;
  pathLabel: string;
  timeline: MissionTick[];
  eventsAt: (timeS: number) => string[];
} & (
  | { id: EarthMoonMissionId; craftDu: (t: number) => Vec3 }
  | { id: "artemis"; replay: ArtemisEarthMoonPlayback }
  | { id: "free-return-de440"; replay: FreeReturnDe440 }
);

const NRHO_MODEL: MissionModel = {
  id: "nrho", tEnd: T_END, loop: true,
  craftDu: (t) => nrhoRotatingState(REPLAY, t).pos,
  path: (frame) => nrhoPath(REPLAY, frame),
  fades: (frame) => frame === "inertial", fadeSpan: PERIOD,
  color: COLOR.nrho, craftLabel: "NRHO 航天器", pathLabel: "NRHO 轨道",
  timeline: [], eventsAt: () => [],
};

function freeReturnModel(pb: FreeReturnPlayback): MissionModel {
  const end = freeReturnEndCanonical(pb);
  return {
    id: "free-return", tEnd: end, loop: false,
    craftDu: (t) => freeReturnRotatingState(pb, t).pos,
    path: (frame) => freeReturnPath(pb, frame),
    fades: () => true, fadeSpan: end,
    color: COLOR.freeReturn, craftLabel: "自由返回飞船", pathLabel: "自由返回轨道",
    timeline: freeReturnTimeline(pb),
    eventsAt: (timeS) => pb.eventsAt(timeS).map((e) => e.source.kind),
  };
}

async function artemisModel(replay: ArtemisEarthMoonPlayback, signal: AbortSignal): Promise<Extract<MissionModel, { id: "artemis" }>> {
  const secondsPerUnit = REPLAY.parameters.timeUnitS;
  const samples = replay.playback.segments[0]!.samples;
  const times = new Float32Array(samples.length);
  const paths = { rotating: new Float32Array(samples.length * 3), inertial: new Float32Array(samples.length * 3) };
  for (const [i, sample] of samples.entries()) {
    if (i > 0 && i % 512 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      signal.throwIfAborted();
    }
    const timeS = sample.tdb.secondsSinceJ2000;
    times[i] = (timeS - replay.startS) / secondsPerUnit;
    for (const frame of ["rotating", "inertial"] as const) {
      const pos = replay.projectSample(timeS, sample.pos, frame);
      paths[frame].set(scaled(pos, 1 / KM_PER_UNIT), i * 3);
    }
  }
  return {
    id: "artemis", replay, tEnd: (replay.endS - replay.startS) / secondsPerUnit, loop: false,
    path: (frame) => ({ positions: paths[frame], times }),
    fades: () => true, fadeSpan: (replay.endS - replay.startS) / secondsPerUnit,
    color: COLOR.artemis, craftLabel: "Orion", pathLabel: "Orion 执飞轨迹",
    timeline: replay.playback.events.map(({ timeS, source }) => ({
      id: source.id, kind: source.id, label: source.label, timeS: timeS - replay.startS,
      t: (timeS - replay.startS) / secondsPerUnit, source,
    })),
    eventsAt: (timeS) => replay.playback.eventsAt(replay.startS + timeS).map(({ source }) => source.id),
  };
}

/** F7-d: the DE440 free return, drawn like the Orion replay (Earth-centred km, every propagation sample) */
async function freeReturnDe440Model(signal: AbortSignal): Promise<Extract<MissionModel, { id: "free-return-de440" }>> {
  const [{ prepareFreeReturnDe440, freeReturnDe440Timeline }, { default: fixture }, service] = await Promise.all([
    import("./freeReturnDe440"), import("../../lib/flight/fixtures/apollo-free-return.json"), loadDe440Service(),
  ]);
  signal.throwIfAborted();
  const replay = await prepareFreeReturnDe440(fixture as never, service, signal);
  const secondsPerUnit = REPLAY.parameters.timeUnitS;
  const n = replay.times.length;
  const times = new Float32Array(n);
  const paths = { rotating: new Float32Array(n * 3), inertial: new Float32Array(n * 3) };
  for (let i = 0; i < n; i++) {
    if (i > 0 && i % 2048 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      signal.throwIfAborted();
    }
    times[i] = replay.times[i]! / secondsPerUnit;
    for (const frame of ["rotating", "inertial"] as const) paths[frame].set(scaled(replay.projectSample(i, frame), 1 / KM_PER_UNIT), i * 3);
  }
  const end = replay.endS / secondsPerUnit;
  return {
    id: "free-return-de440", replay, tEnd: end, loop: false,
    path: (frame) => ({ positions: paths[frame], times }),
    fades: () => true, fadeSpan: end,
    color: COLOR.freeReturn, craftLabel: "自由返回飞船", pathLabel: "自由返回轨道（DE440 打靶）",
    timeline: freeReturnDe440Timeline(replay, FREE_RETURN_EVENT_LABEL, secondsPerUnit),
    eventsAt: (timeS) => replay.events.filter((e) => e.timeS === timeS).map((e) => e.kind),
  };
}

type DebugMarker = "earth" | "moon" | "craft" | "L1" | "L2" | "L3" | "L4" | "L5";
type DebugHook = {
  t: () => number;
  /** model seconds: since TLI for the free return, since the fixture epoch for the NRHO */
  seconds: () => number;
  frame: () => EarthMoonFrame;
  /** the drawn model: the mission id, or "free-return-de440" for the DE440 free return */
  mission: () => MissionModel["id"];
  /** the playback's eventsAt(timeS), as event kinds */
  eventsAt: (timeS: number) => string[];
  setDays: (days: number) => void;
  pause: () => void;
  /** CSS-pixel position of a marker's centre in the canvas, from the last rendered camera */
  project: (id: DebugMarker) => [number, number] | null;
  worldOf: (id: DebugMarker) => Vec3 | null;
};
declare global {
  interface Window { __earthMoonViewDebug?: DebugHook }
}

const rotZ = (p: Vec3, a: number): Vec3 => [Math.cos(a) * p[0] - Math.sin(a) * p[1], Math.sin(a) * p[0] + Math.cos(a) * p[1], p[2]];
const scaled = (p: Vec3, s: number): Vec3 => [p[0] * s, p[1] * s, p[2] * s];

/* ------------------------------------------------------------------ shaders */

const DOT_VERTEX = /* glsl */ `
attribute vec3 color;
uniform float uSize;
varying vec3 vColor;
void main() {
  vColor = color;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = uSize;
}`;
/**
 * Colours: THREE.Color converts the palette's sRGB hex to linear; each fragment shader ends with
 * three's colorspace_fragment, which encodes back to the renderer's sRGB output, so the drawn colour
 * is the palette hex (before F10-v1 the shaders wrote linear values and every mark drew darker).
 */
/** a filled disc (uRing = 0) or a ring uRing device pixels wide, antialiased over 1 px */
const DOT_FRAGMENT = /* glsl */ `
uniform float uSize;
uniform float uRing;
varying vec3 vColor;
void main() {
  float r = length(gl_PointCoord - 0.5) * uSize;
  float outer = 0.5 * uSize;
  float a = clamp(outer - r, 0.0, 1.0);
  if (uRing > 0.0) a *= clamp(r - (outer - uRing), 0.0, 1.0);
  if (a <= 0.0) discard;
  gl_FragColor = vec4(vColor, a);
  #include <colorspace_fragment>
}`;

const PATH_VERTEX = /* glsl */ `
attribute float aTime;
uniform float uNow;
uniform float uPeriod;
uniform float uFade;
varying float vAlpha;
void main() {
  float age = uNow - aTime;
  vAlpha = uFade < 0.5 ? 1.0 : (age < 0.0 ? 0.16 : (age <= uPeriod ? 1.0 - 0.55 * age / uPeriod : 0.3));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const PATH_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
varying float vAlpha;
void main() {
  gl_FragColor = vec4(uColor, vAlpha * uAlpha);
  #include <colorspace_fragment>
}`;

const ZVC_VERTEX = /* glsl */ `
uniform float uDu;
varying vec2 vP;
void main() {
  vP = position.xy / uDu;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const ZVC_FRAGMENT = /* glsl */ `
uniform float uMu;
uniform float uC;
uniform vec3 uColor;
varying vec2 vP;
void main() {
  float r1 = length(vec2(vP.x + uMu, vP.y));
  float r2 = length(vec2(vP.x - 1.0 + uMu, vP.y));
  float f = dot(vP, vP) + 2.0 * ((1.0 - uMu) / r1 + uMu / r2) - uC;
  float edge = 1.0 - smoothstep(0.0, 1.25 * fwidth(f), abs(f));
  float a = max(f < 0.0 ? 0.2 : 0.0, 0.8 * edge);
  if (a <= 0.0) discard;
  gl_FragColor = vec4(uColor, a);
  #include <colorspace_fragment>
}`;

/* ------------------------------------------------------------------ scene parts */

function Dots({ positions, colors, size, ring = 0, sizeRef }: { positions: Vec3[]; colors: string[]; size: number; ring?: number; sizeRef?: MutableRefObject<THREE.ShaderMaterial | null> }) {
  const dpr = useThree((s) => s.viewport.dpr);
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(positions.flatMap((p) => [...p]), 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(colors.flatMap((c) => new THREE.Color(c).toArray()), 3));
    return g;
  }, [positions, colors]);
  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: DOT_VERTEX, fragmentShader: DOT_FRAGMENT, transparent: true, depthTest: false, depthWrite: false,
    uniforms: { uSize: { value: size * dpr }, uRing: { value: ring * dpr } },
  }), [size, dpr, ring]);
  useLayoutEffect(() => { if (sizeRef) sizeRef.current = material; }, [material, sizeRef]);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={20} />;
}

function Label({ at, children, color = TEXT.secondary, testId, elRef }: { at: Vec3; children: ReactNode; color?: string; testId?: string; elRef?: MutableRefObject<HTMLDivElement | null> }) {
  return (
    <Html position={at as [number, number, number]} style={{ pointerEvents: "none" }} zIndexRange={[10, 0]}>
      <div ref={elRef} className="whitespace-nowrap pl-2.5 text-[11px] leading-none" style={{ color, transform: "translateY(-50%)" }} data-earth-moon-label={testId}>{children}</div>
    </Html>
  );
}

function TexturedSphere({ url, radius, nearSideToMinusX }: { url: string; radius: number; nearSideToMinusX: boolean }) {
  const map = useLoader(THREE.TextureLoader, url);
  const gl = useThree((s) => s.gl);
  useLayoutEffect(() => {
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = gl.capabilities.getMaxAnisotropy();
    map.needsUpdate = true;
  }, [gl, map]);
  // three's sphere has its pole on +y and longitude 0 (texture u = 0.5) on +x: turn the pole to +z,
  // then (Moon) longitude 0 to −x, toward Earth
  return (
    <group rotation={[0, 0, nearSideToMinusX ? Math.PI : 0]}>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <sphereGeometry args={[radius, 128, 64]} />
        <meshBasicMaterial map={map} toneMapped={false} />
      </mesh>
    </group>
  );
}

function PathLine({ data, fade, fadeSpan, color, alpha = 1, clockRef }: { data: PathData; fade: boolean; fadeSpan: number; color: string; alpha?: number; clockRef: MutableRefObject<Clock> }) {
  const { geometry, material } = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute("aTime", new THREE.BufferAttribute(data.times, 1));
    const m = new THREE.ShaderMaterial({
      vertexShader: PATH_VERTEX, fragmentShader: PATH_FRAGMENT, transparent: true, depthWrite: false,
      uniforms: { uNow: { value: 0 }, uPeriod: { value: fadeSpan }, uFade: { value: fade ? 1 : 0 }, uColor: { value: new THREE.Color(color) }, uAlpha: { value: alpha } },
    });
    return { geometry: g, material: m };
  }, [data, fade, fadeSpan, color, alpha]);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  const line = useMemo(() => new THREE.Line(geometry, material), [geometry, material]);
  useFrame(() => { material.uniforms.uNow!.value = clockRef.current.t; });
  return <primitive object={line} frustumCulled={false} renderOrder={5} />;
}

function ZeroVelocityPlane() {
  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: ZVC_VERTEX, fragmentShader: ZVC_FRAGMENT, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uDu: { value: DU }, uMu: { value: MU }, uC: { value: JACOBI }, uColor: { value: new THREE.Color(COLOR.zvc) } },
  }), []);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh material={material} renderOrder={1}>
      <planeGeometry args={[3.2 * DU, 3.2 * DU]} />
    </mesh>
  );
}

function MoonOrbitCircle() {
  const line = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 720; k++) { const a = (k / 720) * 2 * Math.PI; pts.push(new THREE.Vector3((1 - MU) * DU * Math.cos(a), (1 - MU) * DU * Math.sin(a), 0)); }
    return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: COLOR.orbit, transparent: true, opacity: 0.6, depthWrite: false }));
  }, []);
  useEffect(() => () => { line.geometry.dispose(); (line.material as THREE.Material).dispose(); }, [line]);
  return <primitive object={line} />;
}

function Scene({ model, frame, layers, focus, focusSeq, clockRef }: { model: MissionModel; frame: EarthMoonFrame; layers: Layers; focus: Focus; focusSeq: number; clockRef: MutableRefObject<Clock> }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  const synodic = useRef<THREE.Group | null>(null);
  const earthGroup = useRef<THREE.Group | null>(null);
  const moonGroup = useRef<THREE.Group | null>(null);
  const nrhoReference = useRef<THREE.Group | null>(null);
  const craft = useRef<THREE.Group | null>(null);
  const earthRing = useRef<THREE.ShaderMaterial | null>(null);
  const moonRing = useRef<THREE.ShaderMaterial | null>(null);
  const lastMoon = useRef<Vec3 | null>(null);
  const craftLabel = useRef<HTMLDivElement | null>(null);
  const placedKey = useRef("");
  const gl = useThree((s) => s.gl);
  const lPoints = useMemo(() => REPLAY.lagrangePoints.map((p) => ({ id: p.id, pos: scaled(p.positionNormalized as Vec3, DU) })), []);
  const lPositions = useMemo(() => lPoints.map((p) => p.pos), [lPoints]);
  const lColors = useMemo(() => lPoints.map(() => COLOR.lpoint), [lPoints]);
  const craftColors = useMemo(() => [model.color], [model]);
  const pathData = useMemo(() => model.path(frame), [model, frame]);
  const nrhoRefData = useMemo(() => (model.id !== "nrho" && frame === "rotating" ? nrhoPath(REPLAY, "rotating") : null), [model, frame]);

  const narrow = size.width < NARROW_MAX_PX;
  useEffect(() => {
    if (narrow) camera.setViewOffset(size.width, size.height, 0, -NARROW_SHIFT * size.height, size.width, size.height);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }, [camera, narrow, size.width, size.height]);

  const poseAt = (t: number) => {
    if (!("replay" in model)) return { a: frameAngle(frame, t), earth: EARTH_POS, moon: MOON_POS, craft: scaled(model.craftDu(t), DU) };
    const timeS = Math.min(model.replay.endS, model.replay.startS + t * REPLAY.parameters.timeUnitS);
    const state = model.replay.stateAt(timeS, frame);
    return {
      a: 0, earth: AT_ORIGIN[0]!, moon: state ? scaled(state.moonKm, 1 / KM_PER_UNIT) : MOON_POS,
      craft: state?.craftKm ? scaled(state.craftKm, 1 / KM_PER_UNIT) : null,
    };
  };
  const worldOf = (id: DebugMarker): Vec3 | null => {
    const pose = poseAt(clockRef.current.t);
    if (id === "earth") return rotZ(pose.earth, pose.a);
    if (id === "moon") return rotZ(pose.moon, pose.a);
    if (id === "craft") return pose.craft ? rotZ(pose.craft, pose.a) : null;
    return "replay" in model ? null : rotZ(lPoints.find((p) => p.id === id)!.pos, pose.a);
  };

  useFrame((_, dt) => {
    const clock = clockRef.current;
    if (clock.playing) {
      clock.t += canonicalFromDays(REPLAY, Math.min(dt, 0.1) * clock.daysPerSec);
      if (clock.t > model.tEnd) {
        if (model.loop) clock.t -= model.tEnd;
        else { clock.t = model.tEnd; clock.playing = false; }
      }
    }
    const { a, earth, moon: localMoon, craft: localCraft } = poseAt(clock.t);
    synodic.current?.rotation.set(0, 0, a);
    const e = rotZ(earth, a);
    earthGroup.current?.position.set(...e);
    moonGroup.current?.position.set(...localMoon);
    nrhoReference.current?.position.set(localMoon[0] - MOON_POS[0], localMoon[1], localMoon[2]);
    if (craft.current) {
      craft.current.visible = localCraft !== null;
      if (localCraft) craft.current.position.set(...localCraft);
    }
    // camera: place on a new focus request; while focused on the Moon, follow it
    const moon = rotZ(localMoon, a);
    // re-placed on a new focus request and on a canvas resize (the first frames can report a provisional size)
    const placeKey = `${focusSeq}|${size.width}x${size.height}`;
    if (controls) {
      if (placedKey.current !== placeKey) {
        const target: Vec3 = focus === "moon" ? [moon[0] + MOON_TARGET_OFFSET[0], moon[1] + MOON_TARGET_OFFSET[1], moon[2] + MOON_TARGET_OFFSET[2]]
          : narrow ? [0, 0, 0] : SYSTEM_TARGET;
        const k = narrow ? Math.min(3.5, Math.max(1, (1.6 * size.height) / size.width)) : 1;
        const off = CAMERA[focus].offset;
        controls.target.set(...target);
        camera.position.set(target[0] + k * off[0], target[1] + k * off[1], target[2] + k * off[2]);
        controls.update();
        placedKey.current = placeKey;
      } else if (focus === "moon" && lastMoon.current) {
        const d = new THREE.Vector3(moon[0] - lastMoon.current[0], moon[1] - lastMoon.current[1], moon[2] - lastMoon.current[2]);
        controls.target.add(d);
        camera.position.add(d);
      }
    }
    lastMoon.current = moon;
    // the craft label gives way to the Moon's when the two anchors are closer than CRAFT_LABEL_MIN_PX on screen
    if (craftLabel.current) {
      if (localCraft) {
        const pc = new THREE.Vector3(...rotZ(localCraft, a)).project(camera);
        const pm = new THREE.Vector3(...moon).project(camera);
        const px = Math.hypot(((pc.x - pm.x) / 2) * size.width, ((pc.y - pm.y) / 2) * size.height);
        craftLabel.current.style.visibility = px < CRAFT_LABEL_MIN_PX ? "hidden" : "visible";
      } else craftLabel.current.style.visibility = "hidden";
    }
    // ring markers stay 6 px wider than the sphere's projected diameter
    const pxPerUnitAt = (p: Vec3) => size.height / (2 * Math.tan((camera.fov * Math.PI) / 360) * camera.position.distanceTo(new THREE.Vector3(...p)));
    const dpr = gl.getPixelRatio();
    if (earthRing.current) earthRing.current.uniforms.uSize!.value = Math.max(16, 2 * (EARTH_MEAN_RADIUS_KM / KM_PER_UNIT) * pxPerUnitAt(e) + 8) * dpr;
    if (moonRing.current) moonRing.current.uniforms.uSize!.value = Math.max(13, 2 * (MOON_MEAN_RADIUS_KM / KM_PER_UNIT) * pxPerUnitAt(moon) + 8) * dpr;
  });

  useEffect(() => {
    const v = new THREE.Vector3();
    window.__earthMoonViewDebug = {
      t: () => clockRef.current.t,
      seconds: () => clockRef.current.t * REPLAY.parameters.timeUnitS,
      frame: () => frame,
      mission: () => model.id,
      eventsAt: (timeS) => model.eventsAt(timeS),
      setDays: (days) => { clockRef.current.t = canonicalFromDays(REPLAY, days); },
      pause: () => { clockRef.current.playing = false; },
      worldOf,
      project: (id) => {
        const world = worldOf(id);
        if (!world) return null;
        v.set(...world).project(camera);
        return [((v.x + 1) / 2) * size.width, ((1 - v.y) / 2) * size.height];
      },
    };
    return () => { delete window.__earthMoonViewDebug; };
  });

  return (
    <>
      <OrbitControls makeDefault enableDamping dampingFactor={0.12} minDistance={CAMERA[focus].minDistance} maxDistance={4000} />
      <group ref={earthGroup}>
        <Suspense fallback={null}><TexturedSphere url="/textures/planets/earth.jpg" radius={EARTH_MEAN_RADIUS_KM / KM_PER_UNIT} nearSideToMinusX={false} /></Suspense>
        <Dots positions={AT_ORIGIN} colors={EARTH_COLORS} size={16} ring={1.5} sizeRef={earthRing} />
        <Label at={[0, 0, 0]} color={COLOR.earth} testId="earth"><span className="pl-2">地球</span></Label>
      </group>
      <group ref={synodic}>
        <group ref={moonGroup} position={MOON_POS as [number, number, number]}>
          <Suspense fallback={null}><TexturedSphere url="/textures/candidate-v589/lite/desktop/moon-albedo.webp" radius={MOON_MEAN_RADIUS_KM / KM_PER_UNIT} nearSideToMinusX /></Suspense>
          <Dots positions={AT_ORIGIN} colors={MOON_COLORS} size={13} ring={1.5} sizeRef={moonRing} />
          <Label at={[0, 0, 0]} color={COLOR.moon} testId="moon"><span className="pl-1.5">月球</span></Label>
        </group>
        {layers.lagrange && !("replay" in model) ? (
          <>
            <Dots positions={lPositions} colors={lColors} size={7} />
            {lPoints.map((p) => <Label key={p.id} at={p.pos} color={TEXT.primary} testId={p.id}>{p.id}</Label>)}
          </>
        ) : null}
        {layers.zvc && frame === "rotating" && model.id === "nrho" ? <ZeroVelocityPlane /> : null}
        {layers.nrhoRef && nrhoRefData ? (
          <group ref={nrhoReference}><PathLine data={nrhoRefData} fade={false} fadeSpan={PERIOD} color={COLOR.nrho} alpha={0.45} clockRef={clockRef} /></group>
        ) : null}
        {layers.path && frame === "rotating" ? <PathLine data={pathData} fade={model.fades(frame)} fadeSpan={model.fadeSpan} color={model.color} clockRef={clockRef} /> : null}
        <group ref={craft}>
          <Dots positions={AT_ORIGIN} colors={craftColors} size={8} />
          <Label at={[0, 0, 0]} color={model.color} testId="craft" elRef={craftLabel}>{model.craftLabel}</Label>
        </group>
      </group>
      {layers.path && frame === "inertial" ? <PathLine data={pathData} fade={model.fades(frame)} fadeSpan={model.fadeSpan} color={model.color} clockRef={clockRef} /> : null}
      {frame === "inertial" && !("replay" in model) ? <MoonOrbitCircle /> : null}
    </>
  );
}

/* ------------------------------------------------------------------ page */

function Toggle<T extends string>({ value, options, onChange, label }: { value: T; options: readonly { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="grid grid-flow-col gap-1">
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)}
          className={`min-h-8 rounded border px-2 text-[12px] ${value === o.id ? "border-cyan-300/70 bg-cyan-300/15 text-cyan-100" : "border-white/15 text-slate-300 hover:border-white/30"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const REPORT = { periodDays: REPLAY.nrho.periodDays, nasaPeriodDays: 6.5624, periluneKm: 3249.0, apoluneKm: 71221.401, nasaApoluneKm: 71000 };

/** Codex's Artemis I engineering benchmark (docs/handoff/f7-artemis-engineering.md), against the Horizons archive */
const ARTEMIS = (() => {
  const r = artemisEngineering, p = r.poweredFlyby.perilune;
  return {
    coast: r.coast.horizons.map((h) => ({ hours: h.hours, errorM: h.positionErrorKm * 1000 })),
    gmatCoastM: r.gmat.coast.worstPosition.positionErrorM,
    gmatFlybyM: r.gmat.poweredFlyby.worstPosition.positionErrorM,
    /** model perilune minus the archive's */
    periluneDtS: p.model.tdbSeconds - p.archive.tdbSeconds,
    periluneDhM: (p.model.altitudeKm - p.archive.altitudeKm) * 1000,
    burnS: r.poweredFlyby.burn.durationS,
    thrustKn: r.poweredFlyby.burn.thrustN / 1000,
  };
})();

const FREE_RETURN_MODELS = [{ id: "cr3bp", label: "CR3BP 设计" }, { id: "de440", label: "DE440 打靶" }] as const;
const MISSIONS = [{ id: "nrho", label: "NRHO" }, { id: "free-return", label: "自由返回" }, { id: "artemis", label: "Orion 执飞" }] as const;
const TITLE: Record<MissionId, string> = {
  nrho: "地月 CR3BP · L2 南族 9:2 NRHO", "free-return": "地月 CR3BP · 阿波罗式自由返回", artemis: "Artemis I · Orion 执飞",
};
/** a tick counts as reached when the clock is within this much canonical time of it (float rounding of the slider) */
const EVENT_EPS = 1e-9;

export default function EarthMoonView() {
  const [mission, setMission] = useState<MissionId>("nrho");
  const [freeReturn, setFreeReturn] = useState<FreeReturnPlayback | null>(null);
  const [artemis, setArtemis] = useState<Extract<MissionModel, { id: "artemis" }> | null>(null);
  const [artemisError, setArtemisError] = useState<string | null>(null);
  const [retryArtemis, setRetryArtemis] = useState(0);
  const [frame, setFrame] = useState<EarthMoonFrame>("rotating");
  const [focus, setFocus] = useState<Focus>("system");
  const [focusSeq, setFocusSeq] = useState(0);
  const [closeUpView, setCloseUpView] = useState<CloseUpView>("craft");
  const [frModel, setFrModel] = useState<FreeReturnModelId>("cr3bp");
  const [frDe440, setFrDe440] = useState<Extract<MissionModel, { id: "free-return-de440" }> | null>(null);
  const [frDe440Error, setFrDe440Error] = useState<string | null>(null);
  const [retryDe440, setRetryDe440] = useState(0);
  // Read the initial mission, frame and camera query after mounting the server-rendered page.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const selectedMission = MISSIONS.find(({ id }) => id === q.get("mission"));
    if (selectedMission) setMission(selectedMission.id);
    if (q.get("model") === "de440") setFrModel("de440");
    if (q.get("frame") === "inertial") setFrame("inertial");
    if (q.get("view") === "moon") { setFocus("moon"); setFocusSeq((n) => n + 1); }
  }, []);
  // the free-return fixture (0.55 MB) loads on first selection
  useEffect(() => {
    if (mission !== "free-return" || frModel !== "cr3bp" || freeReturn) return;
    let live = true;
    void loadApolloFreeReturnPlayback("earth-moon-synodic").then((pb) => { if (live) setFreeReturn(pb); });
    return () => { live = false; };
  }, [mission, frModel, freeReturn]);
  // the DE440 free return: the DE440 service (shared with the Orion replay), then about 18k integrator steps in the page
  useEffect(() => {
    if (mission !== "free-return" || frModel !== "de440" || frDe440) return;
    const controller = new AbortController();
    const { signal } = controller;
    setFrDe440Error(null);
    void freeReturnDe440Model(signal)
      .then((m) => { if (!signal.aborted) setFrDe440(m); })
      .catch((error: unknown) => { if (!signal.aborted) setFrDe440Error(error instanceof Error ? error.message : String(error)); });
    return () => controller.abort();
  }, [mission, frModel, frDe440, retryDe440]);
  useEffect(() => {
    if (mission !== "artemis" || artemis) return;
    const controller = new AbortController();
    const { signal } = controller;
    setArtemisError(null);
    void loadArtemisEarthMoonPlayback(loadDe440Service, signal)
      .then((replay) => artemisModel(replay, signal))
      .then((model) => { if (!signal.aborted) setArtemis(model); })
      .catch((error: unknown) => { if (!signal.aborted) setArtemisError(error instanceof Error ? error.message : String(error)); });
    return () => controller.abort();
  }, [mission, artemis, retryArtemis]);
  const model = useMemo(() => {
    if (mission === "artemis" && artemis) return artemis;
    if (mission === "free-return" && frModel === "de440" && frDe440) return frDe440;
    if (mission === "free-return" && frModel === "cr3bp" && freeReturn) return freeReturnModel(freeReturn);
    return NRHO_MODEL;
  }, [mission, frModel, artemis, frDe440, freeReturn]);
  const [layers, setLayers] = useState<Layers>({ lagrange: true, zvc: true, path: true, nrhoRef: true });
  const clockRef = useRef<Clock>({ t: 0, playing: false, daysPerSec: SPEEDS[1].daysPerSec });
  // a mission switch restarts its clock at t = 0, paused
  useEffect(() => { clockRef.current.t = 0; clockRef.current.playing = false; }, [model]);
  const [ui, setUi] = useState({ t: 0, playing: false, daysPerSec: clockRef.current.daysPerSec });
  useEffect(() => {
    const id = window.setInterval(() => {
      const c = clockRef.current;
      setUi((u) => (u.t === c.t && u.playing === c.playing && u.daysPerSec === c.daysPerSec ? u : { t: c.t, playing: c.playing, daysPerSec: c.daysPerSec }));
    }, 100);
    return () => window.clearInterval(id);
  }, []);
  const isNrho = model.id === "nrho" && mission === "nrho";
  const artemisReplay = model.id === "artemis" ? model.replay : null;
  const de440Selected = mission === "free-return" && frModel === "de440";
  const frDe = model.id === "free-return-de440" ? model.replay : null;
  const replayModel = "replay" in model;
  const showScene = (mission !== "artemis" || artemisReplay !== null) && (!de440Selected || frDe !== null);
  const loading = mission === "free-return" && frModel === "cr3bp" && !freeReturn;
  const nrho = isNrho ? nrhoReadout(REPLAY, ui.t) : null;
  const fr = model.id === "free-return" && freeReturn ? freeReturnReadout(freeReturn, ui.t) : null;
  const elapsedS = ui.t * REPLAY.parameters.timeUnitS;
  const frDeState = frDe?.stateAt(elapsedS, frame);
  const frDeEvent = (kind: string) => frDe?.events.find((e) => e.kind === kind);
  const orion = artemisReplay?.stateAt(Math.min(artemisReplay.endS, artemisReplay.startS + elapsedS), frame);
  const closeUp = useOrionCloseUpData(artemisReplay);
  const closeUpTimeS = () => artemisReplay ? Math.min(artemisReplay.endS, artemisReplay.startS + clockRef.current.t * REPLAY.parameters.timeUnitS) : 0;
  const days = daysFromCanonical(REPLAY, ui.t);
  const endDays = daysFromCanonical(REPLAY, model.tEnd);
  const chooseFocus = (f: Focus) => { setFocus(f); setFocusSeq((s) => s + 1); };
  const ticks = model.timeline;
  const current = ticks.filter((k) => k.t <= ui.t + EVENT_EPS).at(-1);
  const next = ticks.find((k) => k.t > ui.t + EVENT_EPS);
  const seekTo = (t: number) => { clockRef.current.t = t; clockRef.current.playing = false; };
  const frC = freeReturn?.archive.samples[0]!.jacobiConstant ?? 0;

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-black text-slate-200" data-testid="earth-moon-view">
      {showScene ? <Canvas
        className="absolute inset-0 max-lg:touch-none"
        flat
        camera={{ fov: 45, near: 0.05, far: 1e5, up: [0, 0, 1], position: [SYSTEM_TARGET[0] + CAMERA.system.offset[0], SYSTEM_TARGET[1] + CAMERA.system.offset[1], SYSTEM_TARGET[2] + CAMERA.system.offset[2]] }}
        gl={{ antialias: true, alpha: false, preserveDrawingBuffer: true }}
        onCreated={({ gl }) => { gl.setClearColor(0x000000, 1); }}
        data-testid="earth-moon-canvas"
      >
        <Scene model={model} frame={frame} layers={layers} focus={focus} focusSeq={focusSeq} clockRef={clockRef} />
      </Canvas> : null}

      <aside className="absolute left-3 top-3 z-20 max-h-[calc(100dvh-96px)] w-[300px] max-w-[calc(100vw-24px)] space-y-2.5 overflow-y-auto rounded border border-white/10 bg-black/85 p-3 text-[12px] leading-snug max-lg:max-h-[48dvh]" data-testid="earth-moon-panel">
        <div className="flex items-baseline justify-between gap-2">
          <h1 className="text-[13px] font-semibold" style={{ color: TEXT.primary }}>{de440Selected ? "地月 DE440 · 阿波罗式自由返回（重新打靶）" : TITLE[mission]}</h1>
          <Link href="/flight" className="shrink-0 text-[11px] text-cyan-300/80 hover:underline">← 飞行视图</Link>
        </div>
        <Toggle label="任务" value={mission} onChange={setMission} options={MISSIONS} />
        {mission === "free-return" ? <Toggle label="自由返回模型" value={frModel} onChange={setFrModel} options={FREE_RETURN_MODELS} /> : null}
        {mission === "artemis" ? (
          <Link href="/flight?traj=sls-ascent" prefetch={false} className="inline-flex items-center text-[11px] text-cyan-300/80 hover:underline max-lg:min-h-10">← SLS 近地回放（模型）</Link>
        ) : null}
        {loading ? <div style={{ color: TEXT.muted }}>正在读取自由返回数据…</div> : null}
        {de440Selected && !frDe ? (
          <div role="status" className="space-y-2" data-testid="free-return-de440-status">
            <p>{frDe440Error ? "DE440 星历读取或自由返回积分失败。" : "正在读取 DE440 星历并在页面里积分 DE440 自由返回（约 1.8 万步）…"}</p>
            {frDe440Error ? <button type="button" className="rounded border border-white/20 px-2 py-1" title={frDe440Error}
              onClick={() => setRetryDe440((count) => count + 1)}>重试</button> : null}
          </div>
        ) : null}
        {mission === "artemis" && !artemisReplay ? (
          <div role="status" className="space-y-2">
            <p>{artemisError ? "Orion 档案或 DE440 月球星历读取失败。" : "正在读取 Orion 档案与 DE440 月球星历…"}</p>
            {artemisError ? <button type="button" className="rounded border border-white/20 px-2 py-1" title={artemisError}
              onClick={() => setRetryArtemis((count) => count + 1)}>重试</button> : null}
          </div>
        ) : null}
        <Toggle label="坐标系" value={frame} onChange={setFrame} options={[{ id: "rotating", label: "共转系" }, { id: "inertial", label: "惯性系" }] as const} />
        <div style={{ color: TEXT.muted }} data-testid="earth-moon-frame-note">
          {mission === "artemis"
            ? frame === "rotating" ? "地心共转系。x 轴沿同历元的地月连线，z 轴沿月球瞬时轨道法向。"
              : "地心惯性系。显示轴固定于档案首个历元的地月方向和月球轨道平面。"
            : de440Selected
            ? frame === "rotating" ? "地心共转系，按真实公里画。x 轴沿同历元 DE440 的地月连线，z 轴沿月球瞬时轨道法向；月球离地距离随时间变。"
              : "地心惯性系，按真实公里画。显示轴固定于 TLI 时刻的 DE440 地月方向和月球轨道平面。"
            : frame === "rotating"
            ? isNrho
              ? "x 轴从质心指向月球，随地月一起转；地球、月球和 L 点不动，NRHO 是一条闭合曲线。"
              : "x 轴从质心指向月球，随地月一起转；地球、月球和 L 点不动。飞船绕到月球背面再回地球，轨道画整段：时钟之前亮、之后淡。"
            : isNrho
              ? "参考历元时与共转系重合的不转动坐标系（轴为 ICRF 中的固定方向，按模型月轨平面摆正）。L 点随地月转动；轨道画 9 圈：最近一圈亮、更早的暗、之后的最淡。"
              : "TLI 时刻与共转系重合的不转动坐标系（轴为 ICRF 中的固定方向，按模型月轨平面摆正）。每个轨道点按它自己的时刻转过去，画的是惯性系里实际走过的路径。"}
        </div>
        <Toggle label="视角" value={focus} onChange={chooseFocus} options={[{ id: "system", label: "地月全景" }, { id: "moon", label: "月球附近" }] as const} />
        {showScene ? <div className="space-y-1">
          {!replayModel ? <label className="flex items-center justify-between gap-2">
            <span>拉格朗日点 L1–L5</span>
            <input type="checkbox" checked={layers.lagrange} onChange={(e) => setLayers((l) => ({ ...l, lagrange: e.target.checked }))} />
          </label> : null}
          {isNrho ? (
            <label className="flex items-center justify-between gap-2">
              <span>零速度曲线（z = 0 平面，仅共转系）</span>
              <input type="checkbox" checked={layers.zvc} onChange={(e) => setLayers((l) => ({ ...l, zvc: e.target.checked }))} />
            </label>
          ) : fr ? (
            <div style={{ color: TEXT.muted }}>零速度曲线不画：C = {frC.toFixed(4)}，低于 L4、L5 的 2.988，z = 0 平面上处处可达。</div>
          ) : null}
          <label className="flex items-center justify-between gap-2">
            <span>{model.pathLabel}</span>
            <input type="checkbox" checked={layers.path} onChange={(e) => setLayers((l) => ({ ...l, path: e.target.checked }))} />
          </label>
          {!isNrho && (!replayModel || frame === "rotating") ? (
            <label className="flex items-center justify-between gap-2">
              <span>{replayModel ? "NRHO 参考轨道（圆轨道模型，月心对齐）" : "NRHO 参考轨道（仅共转系）"}</span>
              <input type="checkbox" checked={layers.nrhoRef} onChange={(e) => setLayers((l) => ({ ...l, nrhoRef: e.target.checked }))} />
            </label>
          ) : null}
        </div> : null}
        {nrho ? (
          <div className="space-y-0.5 font-mono text-[11px]" data-testid="earth-moon-readout">
            <div>第 {nrho.revolution} 圈 · t = {days.toFixed(3)} 天</div>
            <div>距月心 {Math.round(nrho.moonDistanceKm).toLocaleString("zh-CN")} km · 距地心 {Math.round(nrho.earthDistanceKm).toLocaleString("zh-CN")} km</div>
            <div>速度 共转系 {nrho.rotatingSpeedKmPerSec.toFixed(3)} · 惯性系 {nrho.inertialSpeedKmPerSec.toFixed(3)} km/s</div>
            <div>雅可比常数 {JACOBI.toFixed(9)}（插值状态 {nrho.jacobiFromInterpolation.toFixed(9)}）</div>
          </div>
        ) : null}
        {fr ? (
          <div className="space-y-0.5 font-mono text-[11px]" data-testid="earth-moon-readout">
            <div>TLI 后 {formatElapsed(fr.timeSinceTliS)} · t = {days.toFixed(3)} 天</div>
            <div>高度 地球 {Math.round(fr.earthAltitudeKm).toLocaleString("zh-CN")} km · 月球 {Math.round(fr.moonAltitudeKm).toLocaleString("zh-CN")} km</div>
            <div>速度 共转系 {fr.rotatingSpeedKmPerSec.toFixed(3)} · 惯性系 {fr.inertialSpeedKmPerSec.toFixed(3)} km/s</div>
            <div>雅可比常数 {frC.toFixed(9)}（插值状态 {fr.jacobiFromInterpolation.toFixed(9)}）</div>
          </div>
        ) : null}
        {frDeState ? (
          <div className="space-y-0.5 font-mono text-[11px]" data-testid="earth-moon-readout">
            <div>TLI 后 {formatElapsed(frDeState.timeS)} · t = {days.toFixed(3)} 天</div>
            <div>高度 地球 {Math.round(frDeState.earthAltitudeKm).toLocaleString("zh-CN")} km · 月球 {Math.round(frDeState.moonAltitudeKm).toLocaleString("zh-CN")} km</div>
            <div>地心惯性速度 {frDeState.inertialSpeedKmPerSec.toFixed(3)} km/s</div>
          </div>
        ) : null}
        {artemisReplay ? (
          <div className="space-y-0.5 font-mono text-[11px]" data-testid="orion-readout" data-covered={orion?.craftKm ? "yes" : "no"}>
            <div>发射后 {formatElapsed(elapsedS)} · {days.toFixed(3)} 天</div>
            {orion?.earthDistanceKm != null && orion.moonDistanceKm != null && orion.inertialSpeedKmPerSec != null ? (
              <>
                <div>距地心 {Math.round(orion.earthDistanceKm).toLocaleString("zh-CN")} km · 距月心 {Math.round(orion.moonDistanceKm).toLocaleString("zh-CN")} km</div>
                <div>地心惯性速度 {orion.inertialSpeedKmPerSec.toFixed(3)} km/s</div>
              </>
            ) : <div>当前时刻在 Orion 状态档案覆盖范围外</div>}
            <div>位置 JPL Horizons · 月球 DE440s · 天体纹理朝向为示意</div>
          </div>
        ) : null}
        {artemisReplay ? <OrionBurnList data={closeUp} onSeek={(tdbS) => { seekTo((tdbS - artemisReplay.startS) / REPLAY.parameters.timeUnitS); setCloseUpView("earth"); }} /> : null}
        {ticks.length ? (
          <div className="space-y-1" data-testid="earth-moon-events">
            <div style={{ color: TEXT.secondary }}>
              事件（点击跳到该时刻）{next ? ` · 下一个：${next.label}，还有 ${formatElapsed((next.t - ui.t) * REPLAY.parameters.timeUnitS)}` : " · 已到终点"}
            </div>
            <ol className="space-y-0.5">
              {ticks.map((k) => {
                const passed = k.t <= ui.t + EVENT_EPS;
                return (
                  <li key={k.id}>
                    <button type="button" data-earth-moon-event={k.kind} data-time-s={k.timeS}
                      data-coverage={"source" in k ? k.source.coverage : undefined}
                      data-tdb-s={"source" in k ? k.source.tdb.secondsSinceJ2000 : undefined}
                      onClick={() => seekTo(k.t)} aria-current={k === current ? "step" : undefined}
                      className={`flex w-full items-baseline justify-between gap-2 rounded px-1.5 py-0.5 text-left ${k === current ? "bg-white/10" : "hover:bg-white/5"}`}
                      style={{ color: passed ? TEXT.primary : TEXT.muted }}>
                      <span>{k.label}{"source" in k && k.source.coverage !== "covered" ? <small className="ml-1">档案覆盖外</small> : null}</span>
                      <span className="shrink-0 font-mono text-[11px]">{formatElapsed(k.timeS)}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : null}
        {isNrho ? (
          <>
            <div className="space-y-0.5" style={{ color: TEXT.secondary }}>
              <div>周期 {REPORT.periodDays.toFixed(4)} 天（NASA 表列 {REPORT.nasaPeriodDays} 天）</div>
              <div>近月距 {REPORT.periluneKm.toLocaleString("zh-CN")} km（固定为 NASA 设计值）· 远月距 {Math.round(REPORT.apoluneKm).toLocaleString("zh-CN")} km（NASA 约 {REPORT.nasaApoluneKm.toLocaleString("zh-CN")}）</div>
              <div>零速度曲线 C = {JACOBI.toFixed(5)}：阴影区 2Ω &lt; C，航天器到不了；L1、L2 的颈口开着。</div>
            </div>
            <div style={{ color: TEXT.muted }}>
              模型：地球、月球为圆轨道点质量（μ = {MU.toFixed(9)}，地月距 384,400 km），不含太阳、月球偏心运动、非球形引力和轨道维持。数据与误差：Codex F7-c（
              <code>cr3bp.ts</code>）。地月按真实大小画，不打光（模型里没有太阳）；月球近侧朝地球，地球不自转，两者自转轴都画成沿模型 +z（示意）。
            </div>
          </>
        ) : fr && freeReturn ? (
          <>
            <div className="space-y-0.5" style={{ color: TEXT.secondary }}>
              <div>TLI：200 km 停泊轨道上单次脉冲 {freeReturn.archive.design.burns[0]!.magnitudeKmPerSec.toFixed(4)} km/s</div>
              <div>近月高度 {freeReturn.archive.moonPeriluneAltitudeKm.toFixed(6)} km（目标 250）· 真空近地点 {freeReturn.archive.earthReturnAltitudeKm.toFixed(6)} km（目标 45）</div>
              <div>再入界面 {freeReturn.archive.returnWindow.interfaceAltitudeKm} km：速度 {freeReturn.archive.returnWindow.inboundSpeedKmPerSec.toFixed(3)} km/s，航迹角 {freeReturn.archive.returnWindow.inboundFlightPathAngleDeg.toFixed(3)}°</div>
              <div>积分全程雅可比常数漂移 {freeReturn.archive.maxJacobiDrift.toExponential(1)}。</div>
              <div data-testid="apollo-interpolation">
                TLI 后首个节点间隔 {freeReturn.archive.samples[1]!.timeS - freeReturn.archive.samples[0]!.timeS} s。
                {apolloReport.playbackInterpolation.probes.toLocaleString("zh-CN")} 个全程插值探针中，
                最大位置差 {apolloReport.playbackInterpolation.maxPosition.errorM.toFixed(4)} m，
                最大雅可比常数误差 {apolloReport.playbackInterpolation.maxJacobi.error.toExponential(2)}。
              </div>
            </div>
            <div style={{ color: TEXT.muted }}>
              模型：同一个地月 CR3BP（μ = {MU.toFixed(9)}），平面轨道，不含月球偏心运动、太阳摄动、非球形引力、大气，也没有导航与制导误差；近地点以下按真空计算。设计与数据：Codex（<code>apolloFreeReturn.ts</code>），经 <code>flightPlayback.ts</code> 读取。
            </div>
            <div style={{ color: TEXT.muted }} data-testid="apollo-de440-note">
              这条轨迹只在上述 CR3BP 里成立：把同一 TLI 初态放进 DE440 月球与太阳引力、不重新打靶，最低月面高度为 {apolloDe440.minLunarAltitudeKm.value.toFixed(0).replace("-", "−")} km，即撞上月球，到不了地球再入界面（Codex 敏感性报告 <code>f7-apollo-free-return-de440</code>）。
              在 DE440 里重新打靶后的轨迹见上方“DE440 打靶”。
            </div>
          </>
        ) : frDe ? (
          <>
            <div className="space-y-0.5" style={{ color: TEXT.secondary }} data-testid="free-return-de440-summary"
              data-propagation-ms={Math.round(frDe.propagationMs)} data-steps={frDe.diagnostics.acceptedSteps}>
              <div>TLI：CR3BP 设计的 TLI 状态再加修正 Δv {frDe.deltaVMagnitudeMPerSec.toFixed(1)} m/s（Codex 在 DE440 里打靶）</div>
              <div>近月高度 {frDeEvent("lunar-perilune")!.altitudeKm.toFixed(4)} km（目标 250）· 真空近地点 {frDeEvent("earth-perigee")!.altitudeKm.toFixed(4)} km（目标 45）</div>
              <div>再入界面 121.92 km：速度 {frDeEvent("earth-interface-in")!.speedKmPerSec.toFixed(3)} km/s，航迹角 {frDeEvent("earth-interface-in")!.flightPathAngleDeg.toFixed(3).replace("-", "−")}°</div>
              <div>页面内积分 {frDe.diagnostics.acceptedSteps.toLocaleString("zh-CN")} 步，用时 {(frDe.propagationMs / 1000).toFixed(1)} s。</div>
            </div>
            <div style={{ color: TEXT.muted }}>
              模型：地心 ICRF，地球点质量加 DE440 月球、太阳差分点质量引力，DOP853 相对容差 2e-14、最大步长 30 s；不含非球形引力、太阳光压、大气，近地点以下按真空计算。
              样本间隔 30 s，样本之间三次 Hermite 插值（近似，近地点处位置误差约 0.1 m）。模型与修正量：Codex（<code>apolloFreeReturnHighFidelity.ts</code>、闭合报告 <code>f7-apollo-free-return-closure</code>）。天体纹理朝向为示意。
            </div>
          </>
        ) : null}
        <div className="space-y-0.5 border-t border-white/10 pt-2" data-testid="earth-moon-artemis">
          <div style={{ color: TEXT.secondary }}>Artemis I 工程基准（Codex，DE440s 星历，对 Horizons 档案）</div>
          <div className="font-mono text-[11px]">滑行 {ARTEMIS.coast.map((c) => `${c.hours} h ${c.errorM.toFixed(1)} m`).join(" · ")}</div>
          <div className="font-mono text-[11px]">去程近月点火 {ARTEMIS.burnS} s / {ARTEMIS.thrustKn.toFixed(1)} kN：近月点{ARTEMIS.periluneDtS < 0 ? "早" : "晚"} {Math.abs(ARTEMIS.periluneDtS).toFixed(3)} s、{ARTEMIS.periluneDhM >= 0 ? "高" : "低"} {Math.abs(ARTEMIS.periluneDhM).toFixed(1)} m</div>
          <div className="font-mono text-[11px]">同输入 GMAT：滑行最大差 {ARTEMIS.gmatCoastM.toFixed(3)} m · 点火段 {ARTEMIS.gmatFlybyM.toFixed(3)} m</div>
          <div style={{ color: TEXT.muted }}>
            Orion 时间轴从发射到溅落，轨迹显示 Horizons 的覆盖区间。
          </div>
        </div>
      </aside>

      {showScene && artemisReplay ? <OrionCloseUp data={closeUp} timeSAt={closeUpTimeS} tdbS={artemisReplay.startS + elapsedS} view={closeUpView} onViewChange={setCloseUpView} /> : null}

      {showScene ? <div className="absolute inset-x-3 bottom-3 z-20 rounded border border-white/10 bg-black/70 px-3 py-2 text-[12px]" data-testid="earth-moon-timebar">
        {ticks.length ? (
          <div className="relative mb-1 h-3" aria-hidden data-testid="earth-moon-event-strip">
            <div className="absolute inset-x-0 top-1/2 h-px bg-white/15" />
            {ticks.map((k) => (
              <div key={k.id} title={"source" in k ? k.label + " · " + k.source.utc : k.label + " · TLI 后 " + formatElapsed(k.timeS)} className="absolute top-0 h-3 w-px"
                style={{ left: `${(100 * k.t) / model.tEnd}%`, background: k.t <= ui.t + EVENT_EPS ? model.color : TEXT.muted }} />
            ))}
            <div className="absolute top-0 h-3 w-0.5" style={{ left: `${(100 * Math.min(ui.t, model.tEnd)) / model.tEnd}%`, background: TEXT.primary }} />
          </div>
        ) : null}
        <div className="flex items-center gap-2">
          <button type="button" className="min-h-8 min-w-14 rounded border border-white/20 px-2" aria-label={ui.playing ? "暂停" : "播放"}
            onClick={() => {
              const c = clockRef.current;
              if (!c.playing && !model.loop && c.t >= model.tEnd) c.t = 0;
              c.playing = !c.playing;
            }}>
            {ui.playing ? "暂停" : "播放"}
          </button>
          <select aria-label="播放速度" className="min-h-8 rounded border border-white/20 bg-black px-1" value={ui.daysPerSec}
            onChange={(e) => { clockRef.current.daysPerSec = Number(e.target.value); }}>
            {SPEEDS.map((s) => <option key={s.label} value={s.daysPerSec}>{s.label}</option>)}
          </select>
          <input type="range" className="min-w-0 flex-1" aria-label="模型时间（天）" min={0} max={endDays} step={0.001} value={Math.min(days, endDays)}
            onChange={(e) => { clockRef.current.t = canonicalFromDays(REPLAY, Number(e.target.value)); }} />
          <span className="shrink-0 font-mono text-[11px]" style={{ color: TEXT.secondary }}>{days.toFixed(2)} / {endDays.toFixed(2)} 天</span>
        </div>
      </div> : null}
    </div>
  );
}
