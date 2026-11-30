"use client";
/**
 * Roadmap F6-v: /flight/relativistic — Codex's hypothetical 1g worldline seen from the ship.
 *
 * HUD: the two clocks of the worldline (ship clock τ, reference clock t of the departure rest frame),
 * t − τ, β, γ, γ − 1 and distance, interpolated as in localWorldline.ts. The mode / model labels, the
 * "no UTC/TDB anchor" and "no propellant, mass or thrust" notes and the heading assumption sit in the
 * always-visible panel (review R6 §4). No UTC/TDB readout, no plume, no mass or fuel readout.
 * Worldline (S6): default Codex's flip worldline to Proxima (1 g out to the midpoint, turnaround, 1 g
 * braking to rest at the star, hypothetical-1g-flip-to-proxima.json); the F6 0 → 0.9c run stays
 * selectable (the A10 and S6 parallax checks use its β = 0.9 end). The phase is read from the
 * turnaround sample (the shared midpoint of the two legs).
 * Trip (S6), for a heading aimed at a near-star table row (default: Proxima): fraction of the
 * Sun → target distance travelled, remaining distance, the target's V in the rest frame (distance
 * only, exact) and seen from the ship (plus the blackbody Doppler shift at one V wavelength,
 * nearStars.ts dopplerMagnitudeShift — an approximation of the V band), and the phase
 * (accelerating / decelerating, from β along the current sample interval).
 *
 * Camera (A10): RelativisticCameraPass through ThreeJsPostPipeline. The observer is at the scene
 * origin and moves with the worldline's β along the heading direction (cameraVelocityDirection),
 * independent of where the camera looks. Sky, at rest in the departure frame (S6 parallax):
 *  - the stars within 20 pc (NearStarField, S6 table: Gaia DR3 + Hipparcos) at their direction and magnitude
 *    seen from the ship's position along the heading (nearStars.ts); the target star, once its
 *    angular radius passes 0.2° in the last day of the trip, as a uniform disc of the same flux
 *    (ResolvedStarDisc), and not at all while the ship is inside its radius (the worldline ends at
 *    the star's centre);
 *  - everything farther away (backdrop texture, the other catalogue stars) treated as infinitely
 *    far. The near stars are taken out of the texture (discs of 0.2–0.5°, V ≤ 5 as seen from the
 *    Sun; the disc is filled by interpolating the surrounding sky) and left out of
 *    BrightStarCatalog so they are not drawn twice. The heading is a
 * scenario assumption (which sky direction local +X points to), labelled on screen. Optional
 * rest-frame rings at fixed angles θ from the heading show how aberration crowds the sky forward.
 */
import Link from "next/link";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import * as THREE from "three";
import IcrsSkySphere from "../IcrsSkySphere";
import BrightStarCatalog from "../BrightStarCatalog";
import NearStarField, { ResolvedStarDisc, type ResolvedStar } from "./NearStarField";
import ExposureControl from "../ExposureControl";
import ThreeJsPostPipeline from "../../effects/ThreeJsPostPipeline";
import { RelativisticOpticsProvider, useRelativisticOpticsStateRef } from "../../context/RelativisticOpticsContext";
import { sceneSkyDirection, type Vec3 } from "../../lib/skyFrame";
import type { SkyMask } from "../../lib/skyPhotometry";
import { validateLocalRelativisticTrajectory, type RelativisticTrajectory } from "../../lib/flight/relativisticFlight";
import {
  formatClock, HEADINGS, LIGHT_YEAR_M, MODE_LABEL, MODEL_LABEL, properTimeAtDistance, turnaroundProperTime, worldlineAtProperTime,
  type WorldlineState,
} from "./localWorldline";
import {
  NEAR_STAR_MASK_V_MAX, nearStarMaskRadiusDeg, nearStarView, parseNearStars, PARSEC_M, RESOLVED_SWITCH_RAD, shipPositionPc, starDisc, tripReadout,
  type NearStar, type NearStarTable,
} from "./nearStars";

type V3 = [number, number, number];
const RING_THETAS = [30, 60, 90, 120, 150];
const RING_RADIUS = 1e5;
const NIGHT_EV100 = -6;
/** linear radiance of the rings: a dim grey at EV100 −6 (scales with exposure like the sky) */
const RING_RADIANCE = 4e-8;
/** a whole worldline on "play", seconds of wall time */
const PLAY_SECONDS = 60;
const AU_M = 1.495978707e11;

const WORLDLINES = [
  {
    id: "proxima", label: "去比邻星：加速、掉头、减速（S6）",
    load: () => import("../../lib/flight/fixtures/hypothetical-1g-flip-to-proxima.json")
      .then((m): RelativisticTrajectory => validateLocalRelativisticTrajectory(m.default, { requireSampling: true, mode: "hypothetical-1g-flip" })),
  },
  {
    id: "to-09c", label: "0 → 0.9c 加速段（F6）",
    load: () => import("../../lib/flight/fixtures/hypothetical-1g-to-09c.json")
      .then((m): RelativisticTrajectory => validateLocalRelativisticTrajectory(m.default, { requireSampling: true })),
  },
] as const;
type WorldlineId = (typeof WORLDLINES)[number]["id"];
/** S6 jump points on the way in, as distance left to the target star */
const ARRIVAL_STOPS: { label: string; remainingM: number }[] = [
  { label: "距星 0.01 pc", remainingM: 0.01 * PARSEC_M },
  { label: "距星 0.05 AU", remainingM: 0.05 * AU_M },
];

/** orthonormal basis around the heading h: right, up (ecliptic north projected), forward */
function headingBasis(h: V3): { right: THREE.Vector3; up: THREE.Vector3; fwd: THREE.Vector3 } {
  const fwd = new THREE.Vector3(...h).normalize();
  const ref = Math.abs(fwd.z) > 0.95 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
  const right = new THREE.Vector3().crossVectors(fwd, ref).normalize();
  const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
  return { right, up, fwd };
}
/** rest-frame direction at angle θ from the heading, azimuth φ from `right` towards `up` (degrees) */
function directionAt(h: V3, thetaDeg: number, phiDeg: number): V3 {
  const { right, up, fwd } = headingBasis(h), t = (thetaDeg * Math.PI) / 180, p = (phiDeg * Math.PI) / 180;
  const v = fwd.clone().multiplyScalar(Math.cos(t)).addScaledVector(right, Math.sin(t) * Math.cos(p)).addScaledVector(up, Math.sin(t) * Math.sin(p));
  return [v.x, v.y, v.z];
}

type ViewState = { yawDeg: number; pitchDeg: number; fovDeg: number };
type Marker = { thetaDeg: number; phiDeg: number; radiusDeg: number; gain: number };
type SceneRefs = {
  state: MutableRefObject<WorldlineState>;
  heading: MutableRefObject<V3>;
  view: MutableRefObject<ViewState>;
  doppler: MutableRefObject<boolean>;
  /** dev hook only: render the departure rest frame (β = 0) at the ship's position, to show parallax alone */
  restFrame: MutableRefObject<boolean>;
};

function LookCamera({ heading, view }: Pick<SceneRefs, "heading" | "view">) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  useFrame(() => {
    const { right, up, fwd } = headingBasis(heading.current);
    const v = view.current, yaw = (v.yawDeg * Math.PI) / 180, pitch = (v.pitchDeg * Math.PI) / 180;
    // yaw about `up` (positive turns right), then pitch about the turned right axis
    const d = fwd.clone().multiplyScalar(Math.cos(yaw)).addScaledVector(right, Math.sin(yaw));
    const r = right.clone().multiplyScalar(Math.cos(yaw)).addScaledVector(fwd, -Math.sin(yaw));
    const look = d.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(up, Math.sin(pitch));
    const camUp = new THREE.Vector3().crossVectors(r, look).normalize();
    camera.position.set(0, 0, 0);
    camera.up.copy(camUp);
    camera.lookAt(look);
    if (camera.fov !== v.fovDeg) { camera.fov = v.fovDeg; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
  }, -1000);
  return null;
}

/** dev hook only: hands the render camera to the measurement script (pixel ↔ direction) */
function CameraProbe({ probe }: { probe: MutableRefObject<THREE.PerspectiveCamera | null> }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  probe.current = camera;
  return null;
}

function OpticsBridge({ state, heading, doppler, restFrame }: Pick<SceneRefs, "state" | "heading" | "doppler" | "restFrame">) {
  const optics = useRelativisticOpticsStateRef();
  useFrame(() => {
    if (!optics) return;
    optics.current.cameraBeta = restFrame.current ? 0 : state.current.beta;
    optics.current.cameraDoppler = doppler.current;
    optics.current.cameraVelocityDirection = heading.current;
  }, -999);
  return null;
}

/** rest-frame rings at θ = 30°…150° from the heading, and a small cross on the heading itself */
function TravelRings({ heading }: { heading: V3 }) {
  const geometry = useMemo(() => {
    const pts: number[] = [];
    for (const th of RING_THETAS) for (let k = 0; k < 256; k++) {
      const a = directionAt(heading, th, (k * 360) / 256), b = directionAt(heading, th, ((k + 1) * 360) / 256);
      pts.push(...a.map((c) => c * RING_RADIUS), ...b.map((c) => c * RING_RADIUS));
    }
    for (const phi of [0, 90, 180, 270]) {
      const a = directionAt(heading, 0, 0), b = directionAt(heading, 2, phi);
      pts.push(...a.map((c) => c * RING_RADIUS), ...b.map((c) => c * RING_RADIUS));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [heading]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <lineSegments geometry={geometry} frustumCulled={false}>
      <lineBasicMaterial color={new THREE.Color(RING_RADIANCE, RING_RADIANCE, RING_RADIANCE * 0.9)} depthWrite={false} />
    </lineSegments>
  );
}

/** measurement dots (dev hook only): uniform discs of linear radiance `gain` at rest-frame directions */
function Markers({ heading, markers }: { heading: V3; markers: Marker[] }) {
  return (
    <>
      {markers.map((m, i) => {
        const d = directionAt(heading, m.thetaDeg, m.phiDeg), R = RING_RADIUS;
        return (
          <mesh key={i} position={[d[0] * R, d[1] * R, d[2] * R]}>
            <sphereGeometry args={[R * Math.tan((m.radiusDeg * Math.PI) / 180), 32, 16]} />
            <meshBasicMaterial color={new THREE.Color(m.gain, m.gain, m.gain)} toneMapped={false} />
          </mesh>
        );
      })}
    </>
  );
}

type NearSky = { stars: NearStar[]; brightIds: ReadonlySet<string>; masks: SkyMask[] };

/** sky of this page: texture with the near stars masked, the far catalogue stars, the near-star layer */
function FlightSky({ near, shipPc, nearOnly, resolved }: { near: NearSky; shipPc: MutableRefObject<Vec3>; nearOnly: boolean; resolved: ResolvedStar | null }) {
  const resolvedStar = resolved ? near.stars.find((s) => s.name === resolved.name) ?? null : null;
  return (
    <group renderOrder={-500}>
      {nearOnly ? null : <IcrsSkySphere masks={near.masks} />}
      {nearOnly ? null : <BrightStarCatalog excludeIds={near.brightIds} />}
      <NearStarField stars={near.stars} shipPc={shipPc} resolved={resolved} />
      {resolved && resolvedStar ? <ResolvedStarDisc star={resolvedStar} radiusPc={resolved.radiusPc} shipPc={shipPc} /> : null}
    </group>
  );
}

function loadNearSky(table: NearStarTable): NearSky {
  const stars = parseNearStars(table);
  const masks: SkyMask[] = [];
  for (const st of stars) {
    const v = nearStarView(st, [0, 0, 0]);
    if (v.distancePc > 0 && v.vMag <= NEAR_STAR_MASK_V_MAX) masks.push({ sceneDir: sceneSkyDirection(...raDec(v.dir)), radiusDeg: nearStarMaskRadiusDeg(v.vMag) });
  }
  return { stars, brightIds: new Set(table.brightCatalogIds), masks };
}
const raDec = (d: Vec3): [number, number] => [((Math.atan2(d[1], d[0]) * 180) / Math.PI + 360) % 360, (Math.asin(Math.max(-1, Math.min(1, d[2]))) * 180) / Math.PI];

function ExposurePanel() {
  const optics = useRelativisticOpticsStateRef();
  // night-sky exposure: the catalogue stars and Milky Way are physical radiance (A8), invisible at the
  // scene default (EV100 ≈ 15); EV100 −6 is the setting of the A9 sky comparison shots
  const [exp, setExp] = useState({ exposureAuto: false, exposureEv100: NIGHT_EV100 as number | null, exposureCompensation: 0 });
  useEffect(() => { if (optics) Object.assign(optics.current, exp); }, [exp, optics]);
  // dev-only measurement hook: fixed exposure for the S6 arrival photometry shots
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    (window as unknown as { __relFlightExposure?: unknown }).__relFlightExposure = (p: Partial<typeof exp>) => setExp((e) => ({ ...e, ...p }));
  }, []);
  return <ExposureControl auto={exp.exposureAuto} ev100={exp.exposureEv100} compensation={exp.exposureCompensation} onChange={(p) => setExp((e) => ({ ...e, ...p }))} />;
}

const VIEWS: { label: string; yawDeg: number; pitchDeg: number }[] = [
  { label: "前方", yawDeg: 0, pitchDeg: 0 },
  { label: "右侧", yawDeg: 90, pitchDeg: 0 },
  { label: "后方", yawDeg: 180, pitchDeg: 0 },
];

function Row({ k, v, testid, narrowHidden }: { k: string; v: string; testid?: string; narrowHidden?: boolean }) {
  return <div className={`flex justify-between gap-3 ${narrowHidden ? "max-lg:hidden" : ""}`}><span className="text-slate-400">{k}</span><span className="font-mono tabular-nums" data-testid={testid}>{v}</span></div>;
}

export default function RelativisticFlightView() {
  const [worldlineId, setWorldlineId] = useState<WorldlineId>("proxima");
  const [w, setW] = useState<RelativisticTrajectory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tau, setTau] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [headingId, setHeadingId] = useState(HEADINGS[0]!.id);
  const [doppler, setDoppler] = useState(true);
  const [rings, setRings] = useState(true);
  const [viewIdx, setViewIdx] = useState(0);
  const [narrowSheet, setNarrowSheet] = useState<"clocks" | "camera" | null>(null);
  const hudRef = useRef<HTMLElement>(null);
  const [debug, setDebug] = useState<{ hideSky: boolean; hideHud: boolean; nearOnly: boolean; restFrame: boolean; markers: Marker[] }>({ hideSky: false, hideHud: false, nearOnly: false, restFrame: false, markers: [] });
  const [near, setNear] = useState<NearSky | null>(null);

  useEffect(() => {
    let live = true;
    setPlaying(false);
    WORLDLINES.find((x) => x.id === worldlineId)!.load()
      .then((t) => { if (live) { setW(t); setTau(0); } })
      .catch((e: unknown) => setError(`世界线数据未通过检查：${e instanceof Error ? e.message : String(e)}`));
    return () => { live = false; };
  }, [worldlineId]);
  useEffect(() => {
    import("./data/near-stars.json")
      .then((m) => setNear(loadNearSky(m.default as unknown as NearStarTable)))
      .catch((e: unknown) => setError(`近邻星表载入失败：${String(e)}`));
  }, []);

  const heading = HEADINGS.find((h) => h.id === headingId)!;
  const headingVec = useMemo(() => sceneSkyDirection(heading.raDeg, heading.decDeg) as V3, [heading]);
  const state = useMemo(() => (w ? worldlineAtProperTime(w, tau) : null), [w, tau]);
  const tauEnd = w ? w.samples.at(-1)!.properTimeS : 0;
  const tauTurn = w ? turnaroundProperTime(w) : null;
  // S6 trip: only for a heading aimed at a star of the near-star table
  const target = heading.targetStar && near ? near.stars.find((s) => s.name === heading.targetStar) ?? null : null;
  const resolved = useMemo<ResolvedStar | null>(
    () => (target && heading.targetRadiusM ? { name: target.name, radiusPc: heading.targetRadiusM / PARSEC_M } : null),
    [target, heading.targetRadiusM],
  );
  /** ship proper time at `remainingM` before the target (null when the worldline does not get there) */
  const tauAtRemaining = useCallback((remainingM: number) => {
    if (!w || !target) return null;
    const along = Math.hypot(...target.pos) * PARSEC_M - remainingM;
    return along > 0 && along <= Math.hypot(...w.samples.at(-1)!.posM) ? properTimeAtDistance(w, along) : null;
  }, [w, target]);

  const refs: SceneRefs = {
    state: useRef<WorldlineState>({ properTimeS: 0, coordinateTimeS: 0, distanceM: 0, beta: 0, gamma: 1, gammaMinusOne: 0, interval: 0 }),
    heading: useRef<V3>(headingVec),
    view: useRef<ViewState>({ yawDeg: 0, pitchDeg: 0, fovDeg: 60 }),
    doppler: useRef(true),
    restFrame: useRef(false),
  };
  const shipPc = useRef<Vec3>([0, 0, 0]);
  if (state) {
    refs.state.current = state;
    shipPc.current = shipPositionPc(state.distanceM, heading.raDeg, heading.decDeg);
  }
  refs.heading.current = headingVec;
  refs.doppler.current = doppler;
  refs.restFrame.current = debug.restFrame;
  const viewRef = refs.view;
  const cameraProbe = useRef<THREE.PerspectiveCamera | null>(null);

  // play: the ship clock runs through the whole worldline in PLAY_SECONDS
  useEffect(() => {
    if (!playing || !w) return;
    let raf = 0, last = performance.now();
    const step = (now: number) => {
      const dt = (now - last) / 1000; last = now;
      setTau((t) => { const n = t + (dt * tauEnd) / PLAY_SECONDS; if (n >= tauEnd) { setPlaying(false); return tauEnd; } return n; });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, w, tauEnd]);

  // drag to look around (yaw / pitch about the heading basis)
  const drag = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => { drag.current = { x: e.clientX, y: e.clientY }; (e.target as Element).setPointerCapture?.(e.pointerId); };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const v = viewRef.current, k = v.fovDeg / window.innerHeight;
    v.yawDeg -= (e.clientX - drag.current.x) * k;
    v.pitchDeg = Math.max(-89, Math.min(89, v.pitchDeg + (e.clientY - drag.current.y) * k));
    drag.current = { x: e.clientX, y: e.clientY };
    setViewIdx(-1); // free look: no preset button lit
  };
  const setView = useCallback((i: number) => { setViewIdx(i); Object.assign(viewRef.current, { yawDeg: VIEWS[i]!.yawDeg, pitchDeg: VIEWS[i]!.pitchDeg }); }, [viewRef]);

  // dev-only measurement hook (scripts/flight/f6-relativistic-check.mts)
  useEffect(() => {
    if (process.env.NODE_ENV === "production" || !w) return;
    (window as unknown as { __relFlight?: unknown }).__relFlight = {
      setTau: (t: number) => { setPlaying(false); setTau(Math.min(Math.max(t, 0), tauEnd)); },
      tauEnd,
      setView: (v: Partial<ViewState>) => { const c = Object.assign(viewRef.current, v); setViewIdx(VIEWS.findIndex((p) => p.yawDeg === c.yawDeg && p.pitchDeg === c.pitchDeg)); },
      setDebug: (d: Partial<typeof debug>) => setDebug((o) => ({ ...o, ...d })),
      setRings, setDoppler, setHeading: setHeadingId, setWorldline: (id: WorldlineId) => setWorldlineId(id), worldline: worldlineId,
      tauTurn, tauAtRemaining,
      directionAt: (th: number, ph: number) => directionAt(refs.heading.current, th, ph),
      state: () => ({ ...refs.state.current, heading: refs.heading.current, view: { ...viewRef.current }, shipPc: [...shipPc.current] }),
      // camera of the last rendered frame: world matrix and inverse projection (column-major)
      camera: () => { const c = cameraProbe.current; return c ? { matrixWorld: [...c.matrixWorld.elements], projectionMatrixInverse: [...c.projectionMatrixInverse.elements], fov: c.fov, aspect: c.aspect } : null; },
    };
  }, [w, tauEnd, tauTurn, tauAtRemaining, worldlineId, viewRef, refs.heading, refs.state, shipPc]);

  if (error) return <div className="p-6 text-sm text-red-300">{error}</div>;
  if (!w || !state) return <div className="flex h-[100dvh] items-center justify-center bg-black text-sm text-slate-400">加载假想世界线…</div>;
  const dFwd = Math.sqrt((1 + state.beta) / (1 - state.beta));
  const trip = target ? tripReadout(target, shipPc.current, state.beta) : null;
  const phase = tauTurn == null || tau < tauTurn ? "加速段" : tau === tauTurn ? "掉头点" : "减速段";
  const disc = trip && resolved ? starDisc(trip.remainingPc, resolved.radiusPc) : null;
  const endFraction = target ? w.samples.at(-1)!.posM.reduce((s, c) => s + c * c, 0) ** 0.5 / PARSEC_M / Math.hypot(...target.pos) : 1;
  const endsShort = endFraction < 1 - 1e-6;
  const sampling = w.sampling;
  const hideClockDetails = narrowSheet !== "clocks";
  const cameraSheetClass = narrowSheet === "camera" ? "" : "max-lg:hidden";

  return (
    <RelativisticOpticsProvider>
      <div className="relative h-[100dvh] w-screen overflow-hidden bg-black text-slate-200" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
        <Canvas
          className="absolute inset-0 max-lg:touch-none"
          camera={{ fov: 60, near: 1e-3, far: 1e7, position: [0, 0, 0] }}
          gl={{ logarithmicDepthBuffer: true, antialias: true, alpha: false, preserveDrawingBuffer: true }}
          onCreated={({ gl }) => {
            gl.toneMapping = THREE.ACESFilmicToneMapping;
            gl.toneMappingExposure = 0.96;
            gl.outputColorSpace = THREE.SRGBColorSpace;
            gl.setClearColor(0x000000, 1);
          }}
          data-testid="rel-canvas"
        >
          <LookCamera heading={refs.heading} view={refs.view} />
          <CameraProbe probe={cameraProbe} />
          <OpticsBridge state={refs.state} heading={refs.heading} doppler={refs.doppler} restFrame={refs.restFrame} />
          {debug.hideSky || !near ? null : <FlightSky near={near} shipPc={shipPc} nearOnly={debug.nearOnly} resolved={resolved} />}
          {rings ? <TravelRings heading={headingVec} /> : null}
          <Markers heading={headingVec} markers={debug.markers} />
          <ThreeJsPostPipeline />
        </Canvas>

        {debug.hideHud ? null : (
          <aside
            ref={hudRef} id="rel-hud" data-testid="rel-hud"
            className="absolute left-3 top-3 z-20 w-80 space-y-2 rounded border border-white/10 bg-black/75 p-3 text-[12px] max-lg:inset-x-0 max-lg:top-auto max-lg:bottom-[calc(2.75rem+env(safe-area-inset-bottom))] max-lg:max-h-[min(65dvh,calc(100dvh-11rem))] max-lg:w-auto max-lg:overflow-y-auto max-lg:overscroll-contain max-lg:rounded-none max-lg:border-x-0 max-lg:p-2"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-baseline justify-between">
              <div className="text-[11px] uppercase tracking-[0.2em] text-cyan-300/70">Flight · F6</div>
              <Link href="/flight" className="text-[11px] text-cyan-300/80 hover:underline max-lg:inline-flex max-lg:min-h-10 max-lg:items-center">← 返回飞行视图</Link>
            </div>
            {/* always visible: what this is and what it is not (R6 §4, §5) */}
            <div className="space-y-0.5 rounded border border-amber-300/50 bg-amber-300/10 px-2 py-1.5 text-amber-100 max-lg:fixed max-lg:inset-x-2 max-lg:top-2 max-lg:m-0 max-lg:bg-[#201a08]" data-testid="rel-mode">
              <div className="font-semibold">{MODE_LABEL[w.mode]} 1 g（假设，模型输入）</div>
              <div>{MODEL_LABEL[w.provenance.model]}</div>
              <div>无 UTC/TDB 锚点：两个钟都从出发静止事件起算</div>
              <div>不含推进剂、质量、推力：不能由 1 g 反推</div>
              {sampling ? <div className="text-amber-100/80">采样插值误差（Codex 测）：位置 ≤ {sampling.maximumMidpointPositionErrorM.toFixed(0)} m，固有时 ≤ {(sampling.maximumMidpointProperTimeErrorS * 1e9).toFixed(1)} ns</div> : null}
            </div>
            <label className={`block ${cameraSheetClass}`} data-testid="rel-worldline">
              <span className="text-slate-300">世界线（Codex，闭式解采样）</span>
              <select value={worldlineId} onChange={(e) => setWorldlineId(e.target.value as WorldlineId)} className="mt-0.5 w-full rounded border border-white/20 bg-black px-1 py-0.5 max-lg:min-h-10" aria-label="世界线">
                {WORLDLINES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select>
            </label>
            <label className={`block ${cameraSheetClass}`} data-testid="rel-heading">
              <span className="text-slate-300">航向假设（情景设定，不是数据）：局部 +X 指向</span>
              <select value={headingId} onChange={(e) => setHeadingId(e.target.value)} className="mt-0.5 w-full rounded border border-white/20 bg-black px-1 py-0.5 max-lg:min-h-10" aria-label="航向假设">
                {HEADINGS.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
              </select>
              <span className="text-[11px] text-slate-400">J2000 赤经 {heading.raDeg.toFixed(2)}°，赤纬 {heading.decDeg.toFixed(2)}°</span>
            </label>
            <div className="space-y-0.5 border-t border-white/10 pt-2" data-testid="rel-clocks">
              <Row k="船钟 τ（固有时）" v={formatClock(state.properTimeS)} testid="rel-tau" />
              <Row k="参考钟 t（出发静止系）" v={formatClock(state.coordinateTimeS)} testid="rel-t" />
              <Row narrowHidden={hideClockDetails} k="t − τ" v={`${((state.coordinateTimeS - state.properTimeS) / 86400).toFixed(3)} 天`} testid="rel-t-minus-tau" />
              <Row narrowHidden={hideClockDetails} k="β = v/c" v={state.beta.toFixed(6)} testid="rel-beta" />
              <Row narrowHidden={hideClockDetails} k="γ" v={state.gamma.toFixed(6)} testid="rel-gamma" />
              <Row narrowHidden={hideClockDetails} k="γ − 1" v={state.gammaMinusOne.toExponential(6)} testid="rel-gamma-minus-1" />
              <Row narrowHidden={hideClockDetails} k="距出发点（出发静止系）" v={`${(state.distanceM / LIGHT_YEAR_M).toFixed(6)} 光年`} testid="rel-distance" />
              <Row narrowHidden={hideClockDetails} k="正前方多普勒 D" v={dFwd.toFixed(4)} />
            </div>
            {trip && target ? (
              <div className="space-y-0.5 border-t border-white/10 pt-2" data-testid="rel-trip">
                <div className="flex justify-between gap-3">
                  <span className="text-slate-400">航程 → {target.name}（{phase}）</span>
                  <span className="font-mono tabular-nums" data-testid="rel-trip-fraction">{(trip.fraction * 100).toFixed(2)}%</span>
                </div>
                <div className="h-1 rounded bg-white/10" aria-hidden><div className="h-1 rounded bg-cyan-300/70" style={{ width: `${Math.min(100, Math.max(0, trip.fraction * 100))}%` }} /></div>
                <Row narrowHidden={hideClockDetails} k="剩余距离（出发静止系）" v={`${(trip.remainingPc * PARSEC_M / LIGHT_YEAR_M).toFixed(4)} / ${(trip.totalPc * PARSEC_M / LIGHT_YEAR_M).toFixed(4)} 光年`} testid="rel-trip-remaining" />
                <Row narrowHidden={hideClockDetails} k="目标星 V（按距离，静止系）" v={trip.vRest.toFixed(2)} testid="rel-trip-vrest" />
                <Row narrowHidden={hideClockDetails} k="目标星 V（船上，含多普勒）" v={disc?.inside ? "—" : trip.vObserved.toFixed(2)} testid="rel-trip-vobs" />
                {disc && !disc.inside && disc.angularRadiusRad * 7200 / Math.PI >= 0.01 ? (
                  <Row k="目标星视直径" v={`${(disc.angularRadiusRad * 360 / Math.PI).toFixed(3)}°${disc.angularRadiusRad >= RESOLVED_SWITCH_RAD ? "（画成星面）" : ""}`} testid="rel-trip-disc" />
                ) : null}
                {disc?.inside ? <div className="text-[11px] leading-snug text-amber-200/80" data-testid="rel-trip-inside">已进入星体半径以内：世界线的终点设在星心，这里不再画目标星。</div> : null}
                {endsShort ? <div className="text-[11px] leading-snug text-amber-200/80">这条世界线只有加速段，止于 β = {w.samples.at(-1)!.beta.toFixed(2)}，走完全程的 {(endFraction * 100).toFixed(1)}%。完整航行请选“去比邻星”。</div> : null}
              </div>
            ) : null}
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => { if (tau >= tauEnd) setTau(0); setPlaying((p) => !p); }} className="rounded border border-white/20 px-2 py-0.5 max-lg:min-h-10 max-lg:min-w-10" data-testid="rel-play">{playing ? "暂停" : "播放"}</button>
              <input type="range" min={0} max={tauEnd} step={tauEnd / 4096} value={tau} onChange={(e) => { setPlaying(false); setTau(Number(e.target.value)); }} aria-label="船钟" className="flex-1 max-lg:h-10 max-lg:min-w-0" />
            </div>
            {tauTurn != null ? (
              <div className="flex flex-wrap gap-1 text-[11px] max-lg:[&_button]:min-h-10" data-testid="rel-jumps">
                {[{ label: "掉头点", tau: tauTurn as number | null }, ...ARRIVAL_STOPS.map((x) => ({ label: x.label, tau: tauAtRemaining(x.remainingM) })), { label: "终点", tau: tauEnd as number | null }]
                  .filter((x): x is { label: string; tau: number } => x.tau != null)
                  .map((x) => (
                    <button key={x.label} type="button" onClick={() => { setPlaying(false); setTau(x.tau); }} className={`rounded border px-2 py-0.5 ${tau === x.tau ? "border-cyan-300/70 text-cyan-200" : "border-white/20"}`}>{x.label}</button>
                  ))}
              </div>
            ) : null}
            <div className={`space-y-1 border-t border-white/10 pt-2 max-lg:[&_button]:min-h-10 max-lg:[&_button]:min-w-10 max-lg:[&_input[type=range]]:h-10 max-lg:[&_label]:min-h-10 ${cameraSheetClass}`}>
              <div className="flex gap-1">
                {VIEWS.map((v, i) => (
                  <button key={v.label} type="button" onClick={() => setView(i)} className={`rounded border px-2 py-0.5 ${viewIdx === i ? "border-cyan-300/70 text-cyan-200" : "border-white/20"}`}>{v.label}</button>
                ))}
                <span className="ml-auto self-center text-[11px] text-slate-500">拖动画面环视</span>
              </div>
              <label className="flex items-center justify-between"><span>多普勒颜色与亮度</span><input type="checkbox" checked={doppler} onChange={(e) => setDoppler(e.target.checked)} aria-label="多普勒颜色与亮度" /></label>
              <label className="flex items-center justify-between"><span>静止系角度圈（θ = 30°…150°）</span><input type="checkbox" checked={rings} onChange={(e) => setRings(e.target.checked)} aria-label="静止系角度圈" /></label>
              <ExposurePanel />
            </div>
            <div className={`border-t border-white/10 pt-2 text-[11px] leading-snug text-slate-400 ${cameraSheetClass}`} data-testid="rel-approximations">
              相机：光行差与多普勒用狭义相对论精确公式（A10）。视差（S6）：20 pc 内的恒星按三维位置（S6 正式表：Gaia DR3 加 Hipparcos 亮星，2,590 颗；比邻星与世界线同源）画出，方向和亮度随飞船位置变化。目标星张角超过 0.2° 后画成均匀亮度的星面（未计临边昏暗），总亮度不变。近似：更远的恒星和银河背景按无穷远处理；背景贴图里的近邻星被挖去（0.2–0.5° 的圆盘，盘内按周围天空插值填补）；恒星在出发静止系中不动，只有飞船在动；未计光行时间；颜色按像素拟合色温（对黑体精确）；立方体贴图分辨率有限；“船上 V”把 V 波段近似为 551 nm 单一波长。
            </div>
          </aside>
        )}
        {debug.hideHud ? null : (
          <nav aria-label="相对论航行面板" className="absolute inset-x-0 bottom-0 z-20 grid grid-cols-2 bg-black/95 pb-[env(safe-area-inset-bottom)] text-xs lg:hidden" onPointerDown={(e) => e.stopPropagation()} data-testid="rel-narrow-tabs">
            {([["clocks", "双钟详情"], ["camera", "相机与曝光"]] as const).map(([id, label]) => (
              <button
                key={id} type="button" aria-pressed={narrowSheet === id} aria-controls="rel-hud"
                data-testid={`rel-narrow-${id}`} className="min-h-11 aria-pressed:bg-white/10 aria-pressed:text-cyan-200"
                onClick={() => {
                  hudRef.current?.scrollTo({ top: 0 });
                  setNarrowSheet((current) => current === id ? null : id);
                }}
              >
                {label}
              </button>
            ))}
          </nav>
        )}
      </div>
    </RelativisticOpticsProvider>
  );
}
