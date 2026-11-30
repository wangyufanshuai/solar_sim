"use client";
/**
 * Roadmap X2-v: /fiction/signals.
 * Step 1 drew Codex's X2-a light-speed signal replay; step 2 reads Codex's X2-b rule civilizations
 * (loadFictionCivilizationDemo, observationsFor, rerunFictionCivilizationReplay in
 * app/lib/fiction/sim/fictionCivilizationReplay.ts). The wavefronts are drawn from that replay's
 * signalReplay, so the rule-generated replies appear next to A, B and C.
 *
 * Scene: 1 scene unit = 1 light-year, static fictional frame, z-up; every demo site is in z = 0.
 * - Sites are symbols (discs of 0.15 ly, not to scale) with HTML labels.
 *   Below 900 px the HUD and bottom panels are opaque: they cover most of the map there, and the
 *   labels (drei Html, stacked under the panels) would otherwise show through the translucent fill.
 * - Each signal's wavefront is the light sphere |x − p_emit| = t − t_emit, drawn only for
 *   t > t_emit (signalsDisplay.wavefrontRingRadius): a 1024-vertex closed polyline where the sphere
 *   meets the plane z = 0, a faint disc inside it, and in the oblique view the sphere shell itself
 *   (translucent). The polyline's chords sit at most r(1 − cos(π/1024)) ≈ 5e-6 r inside the circle.
 * - A dashed line runs from each emitter to each of its receivers, with a dot where the front is
 *   along it until arrival.
 * Civilizations (step 2):
 * - The user selects one civilization. Its panel shows resources and the current frame's action
 *   from the snapshot, and "已知信号" only from observationsFor(replay, thatCiv, t), so it can never
 *   list another civilization's receptions. Separately, an all-knowing list shows deliveries to the
 *   selected civilization that are still in flight.
 * - Power map: each site is coloured by its state (silent, active, broadcasting this frame); the
 *   timeline carries broadcasts, receptions and a silent-span lane per civilization.
 * - Seed control: "重跑" / "种子 +1" call rerunFictionCivilizationReplay in the browser and compare
 *   every frame's stateHashAfter with the fixture.
 * - One simulation time t drives wavefronts, receptions and states; the rule is written out in
 *   civilizationDisplay.ts (snapshot = latest frame with frame time ≤ t; receptions by true arrival).
 * The page decides nothing about delivery or the rules; it imports nothing from the real ephemeris
 * or flight code (X0 §6.2, checked in hourglassDisplay.test.ts).
 *
 * Hanhai 10,000 years (step 3): a dataset switch loads Codex's X2-c replay
 * (loadHanhaiCivilizationDemo: rule v2, the receiver on Hanhai's band 16, 2-year rule steps, climate
 * from hourglass-climate.json) and Codex's X4-a predictability ensemble. The bottom timeline becomes
 * HanhaiClimatePanel (temperature map, band temperature, star irradiance, resources, state lane) and
 * the HUD gains PredictabilityHorizon; the same t drives wavefronts, HUD, curves and the horizon
 * cursor. In that replay a wavefront is drawn only while its radius <= HANHAI_FRONT_MAX_LY (display
 * rule), and the camera is fitted to the fronts at t = 12 as in the 12-year replay.
 *
 * The camera starts looking straight down (signalsDisplay.fitPlanView) so radii can be measured on
 * screen; "斜视" tilts it. A dev-only window.__fictionSignals hook drives the check script
 * scripts/fiction/x2v-signals-check.mts.
 */
import Link from "next/link";
import { Html, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import * as THREE from "three";
import {
  loadFictionCivilizationDemo, loadHanhaiCivilizationDemo, observationsFor, rerunFictionCivilizationReplay, type FictionCivilizationReplay,
} from "../../lib/fiction/sim/fictionCivilizationReplay";
import type { FictionCivilizationId, FictionSignalReplay } from "../../lib/fiction/sim/fictionSignalReplay";
import {
  ACTION_NAMES, actionIndex, civViewAt, compareFrameHashes, MODE_NAMES, silentSpans, SITE_STATE_COLORS, siteStateColor, stateOf, type CivView,
} from "./civilizationDisplay";
import FictionBadge from "./FictionBadge";
import HanhaiClimatePanel from "./HanhaiClimatePanel";
import CivilizationEnsemblePanel from "./CivilizationEnsemblePanel";
import { HANHAI_FRONT_MAX_LY, HANHAI_RATES, STAR_NAMES, type Dataset } from "./hanhaiDisplay";
import PredictabilityHorizon from "./PredictabilityHorizon";
import { loadHourglassPredictability, type HourglassPredictabilityFixture } from "../../lib/fiction/sim/hourglassPredictability";
import {
  fitPlanView, formatYears, pendingDeliveries, receiverIds, sceneBounds, SIGNAL_COLORS, signalLetter, siteName,
  unitCircle, wavefrontRadiusLy, wavefrontRingRadius, type V3,
} from "./signalsDisplay";

type View = "plan" | "oblique";
type CameraCommand = { dir: V3; distance: number; target?: V3 } | null;
type Debug = { hideHud: boolean; measure: boolean; only: string | null };
/** what the civilization layer shows: the replay on screen, and where it came from */
type Run = { replay: FictionCivilizationReplay; source: "fixture" | "rerun"; ms: number | null };

const DEFAULT_CIV = "fiction:civ/receiver" as FictionCivilizationId;

const FOV = 40;
/** screen area kept clear of the HUD (left) and the timeline (bottom) by the initial camera, px */
const INSETS_WIDE = { left: 376, top: 12, right: 12, bottom: 104 };
const INSETS_NARROW = { left: 12, top: 12, right: 12, bottom: 104 };
/** bottom inset when the Hanhai climate panel replaces the timeline, px */
const HANHAI_BOTTOM = 350;
/** the camera fit uses the fronts at this time in both replays (the 12-year window's end) */
const FIT_AT_YEARS = 12;
/** in the 10,000-year replay the HUD lists only the latest receptions */
const KNOWN_SHOWN = 5;
const PLAN_DIR: V3 = [0, -1e-4, 1];
const OBLIQUE_DIR: V3 = [0, -1, 1.1];
const RING_VERTICES = 1024;
const RATES = [
  { label: "0.5 年/秒", rate: 0.5 },
  { label: "1 年/秒", rate: 1 },
  { label: "2 年/秒", rate: 2 },
];

function Row({ k, v, testid }: { k: string; v: string; testid?: string }) {
  return <div className="flex justify-between gap-3"><span className="text-slate-400">{k}</span><span className="font-mono tabular-nums" data-testid={testid}>{v}</span></div>;
}

function colorOf(replay: FictionSignalReplay, signalId: string): string {
  const i = replay.emissions.findIndex((e) => e.id === signalId);
  return SIGNAL_COLORS[Math.max(i, 0) % SIGNAL_COLORS.length]!;
}

/** dev hook: the camera of the last rendered frame */
function CameraProbe({ probe }: { probe: MutableRefObject<THREE.PerspectiveCamera | null> }) {
  probe.current = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  return null;
}

/** places the camera once (plan fit for this viewport) and on every command */
function CameraRig({ replay, command, view, bottom }: { replay: FictionSignalReplay; command: MutableRefObject<CameraCommand>; view: View; bottom: number }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  const fit = useMemo(
    () => fitPlanView(sceneBounds(replay, Math.min(replay.window.endJulianYears, FIT_AT_YEARS)), size,
      { ...(size.width >= 900 ? INSETS_WIDE : INSETS_NARROW), bottom }, FOV),
    // fitted once per replay: resizing the window keeps the camera the user has
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [replay],
  );
  const placedView = useRef<View | null>(null);
  useLayoutEffect(() => { camera.up.set(0, 0, 1); }, [camera]);
  useFrame(() => {
    if (!controls) return;
    const place = (c: NonNullable<CameraCommand>) => {
      const target = c.target ?? fit.target;
      const d = new THREE.Vector3(...c.dir).normalize().multiplyScalar(c.distance);
      controls.target.set(...target);
      camera.position.set(target[0] + d.x, target[1] + d.y, target[2] + d.z);
      controls.update();
    };
    if (placedView.current !== view) {
      place({ dir: view === "plan" ? PLAN_DIR : OBLIQUE_DIR, distance: fit.distance * (view === "plan" ? 1 : 1.15) });
      placedView.current = view;
    }
    if (command.current) { place(command.current); command.current = null; }
  }, -10);
  return null;
}

function Grid({ replay }: { replay: FictionSignalReplay }) {
  const object = useMemo(() => {
    const b = sceneBounds(replay);
    const x0 = Math.floor(b.min[0]) - 1, x1 = Math.ceil(b.max[0]) + 1, y0 = Math.floor(b.min[1]) - 1, y1 = Math.ceil(b.max[1]) + 1;
    const minor: number[] = [], major: number[] = [];
    for (let x = x0; x <= x1; x++) (x % 5 === 0 ? major : minor).push(x, y0, 0, x, y1, 0);
    for (let y = y0; y <= y1; y++) (y % 5 === 0 ? major : minor).push(x0, y, 0, x1, y, 0);
    const group = new THREE.Group();
    for (const [pts, color] of [[minor, "#0f1a2a"], [major, "#1c2b42"]] as const) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      const seg = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, toneMapped: false, depthTest: false }));
      seg.renderOrder = 0;
      group.add(seg);
    }
    return group;
  }, [replay]);
  return <primitive object={object} />;
}

function Wavefront({
  center, ringRadius, sphereRadius, color, shell,
}: { center: readonly number[]; ringRadius: number; sphereRadius: number; color: string; shell: boolean }) {
  const objects = useMemo(() => {
    const ringGeometry = new THREE.BufferGeometry();
    ringGeometry.setAttribute("position", new THREE.Float32BufferAttribute(unitCircle(RING_VERTICES), 3));
    const ring = new THREE.LineLoop(ringGeometry, new THREE.LineBasicMaterial({ color, toneMapped: false, depthTest: false }));
    ring.renderOrder = 3;
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(1, 256),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.06, depthTest: false, depthWrite: false, toneMapped: false }),
    );
    disc.renderOrder = 1;
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(1, 64, 32),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.05, side: THREE.DoubleSide, depthTest: false, depthWrite: false, toneMapped: false }),
    );
    sphere.renderOrder = 2;
    return { ring, disc, sphere };
  }, [color]);
  const [x, y, z] = center as V3;
  return (
    <group>
      <primitive object={objects.disc} position={[x, y, 0]} scale={[ringRadius, ringRadius, 1]} />
      <primitive object={objects.ring} position={[x, y, 0]} scale={[ringRadius, ringRadius, 1]} />
      {shell ? <primitive object={objects.sphere} position={[x, y, z]} scale={[sphereRadius, sphereRadius, sphereRadius]} /> : null}
    </group>
  );
}

function PathLine({ from, to, color }: { from: readonly number[]; to: readonly number[]; color: string }) {
  const line = useMemo(() => {
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...from), new THREE.Vector3(...to)]);
    const l = new THREE.Line(g, new THREE.LineDashedMaterial({ color, dashSize: 0.3, gapSize: 0.25, transparent: true, opacity: 0.55, toneMapped: false, depthTest: false }));
    l.computeLineDistances();
    l.renderOrder = 2;
    return l;
  }, [from, to, color]);
  return <primitive object={line} />;
}

function Dot({ at, radius, color, order = 4 }: { at: readonly number[]; radius: number; color: string; order?: number }) {
  return (
    <mesh position={[at[0]!, at[1]!, at[2]!]} renderOrder={order}>
      <circleGeometry args={[radius, 48]} />
      <meshBasicMaterial color={color} toneMapped={false} depthTest={false} />
    </mesh>
  );
}

/** flat ring (annulus) in the site plane, for the selection and broadcast markers */
function RingMark({ at, inner, outer, color, opacity = 1 }: { at: readonly number[]; inner: number; outer: number; color: string; opacity?: number }) {
  return (
    <mesh position={[at[0]!, at[1]!, at[2]!]} renderOrder={4}>
      <ringGeometry args={[inner, outer, 64]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} toneMapped={false} depthTest={false} depthWrite={false} />
    </mesh>
  );
}

function SignalsScene({
  replay, receivers, civViews, selected, t, view, debug, command, cameraProbe, frontMaxLy, bottom,
}: {
  replay: FictionSignalReplay; receivers: ReadonlySet<string>; civViews: ReadonlyMap<string, CivView>; selected: FictionCivilizationId;
  t: number; view: View; debug: Debug; frontMaxLy: number | null; bottom: number;
  command: MutableRefObject<CameraCommand>; cameraProbe: MutableRefObject<THREE.PerspectiveCamera | null>;
}) {
  const sites = new Map(replay.sites.map((s) => [s.id, s.positionLy]));
  const decor = !debug.measure;
  return (
    <>
      <CameraProbe probe={cameraProbe} />
      <CameraRig replay={replay} command={command} view={view} bottom={bottom} />
      <OrbitControls makeDefault enableDamping dampingFactor={0.12} minDistance={2} maxDistance={2000} />
      {decor ? <Grid replay={replay} /> : null}
      {replay.emissions.map((e) => {
        if (debug.only && debug.only !== e.id) return null;
        const color = colorOf(replay, e.id);
        const ring = wavefrontRingRadius(e, t), sphere = wavefrontRadiusLy(e, t);
        return (
          <group key={e.id}>
            {decor ? e.receiverIds.map((rid) => {
              const to = sites.get(rid)!;
              const d = Math.hypot(to[0] - e.positionLy[0], to[1] - e.positionLy[1], to[2] - e.positionLy[2]);
              const s = sphere === null ? null : Math.min(sphere / d, 1);
              return (
                <group key={rid}>
                  <PathLine from={e.positionLy} to={to} color={color} />
                  {s !== null && s < 1 ? <Dot at={e.positionLy.map((p, i) => p + s * (to[i]! - p))} radius={0.09} color={color} order={5} /> : null}
                </group>
              );
            }) : null}
            {ring !== null && sphere !== null && (frontMaxLy === null || sphere <= frontMaxLy) ? (
              <Wavefront center={e.positionLy} ringRadius={ring} sphereRadius={sphere} color={color} shell={view === "oblique" && decor} />
            ) : null}
          </group>
        );
      })}
      {/* power map: each site coloured by its civilization's state in the current frame */}
      {decor ? replay.sites.map((s) => {
        const v = civViews.get(s.id);
        const color = v ? siteStateColor(v) : "#cbd5e1";
        return (
          <group key={s.id}>
            {v?.action === "broadcast" ? <RingMark at={s.positionLy} inner={0.3} outer={0.42} color={SITE_STATE_COLORS.broadcast} opacity={0.7} /> : null}
            {s.id === selected ? <RingMark at={s.positionLy} inner={0.2} outer={0.25} color="#67e8f9" /> : null}
            <Dot at={s.positionLy} radius={0.15} color={color} />
            {receivers.has(s.id) ? <Dot at={s.positionLy} radius={0.07} color="#020617" order={6} /> : null}
            <Html position={[s.positionLy[0], s.positionLy[1], s.positionLy[2]]} zIndexRange={[10, 0]} style={{ pointerEvents: "none" }}>
              <div className="ml-2.5 -mt-2 whitespace-nowrap text-[11px] text-slate-200" data-testid={`signals-site-label-${s.id.split("/").at(-1)}`}
                data-mode={v?.mode} data-action={v?.action ?? ""}>
                {siteName(s.id)}
                {v ? <span style={{ color }}>{v.action === "broadcast" ? " · 广播" : v.mode === "silent" ? " · 静默" : ""}</span> : null}
              </div>
            </Html>
          </group>
        );
      }) : null}
    </>
  );
}

/** the timeline shows planned arrivals this far past the window; later ones are listed at the right edge */
const AXIS_OVERRUN_YEARS = 2.5;

function Timeline({ replay, civ, t, onJump }: { replay: FictionSignalReplay; civ: FictionCivilizationReplay; t: number; onJump: (t: number) => void }) {
  const { startJulianYears: t0, endJulianYears: t1 } = replay.window;
  // the axis runs past the window far enough to show deliveries planned shortly after it; that part
  // is shaded and cannot be selected
  const shownArrivals = replay.deliveries.map((d) => d.arrivesAtJulianYears).filter((x) => x <= t1 + AXIS_OVERRUN_YEARS);
  const lastArrival = Math.max(t1, ...shownArrivals);
  const axisEnd = lastArrival > t1 ? Math.ceil(lastArrival + 0.5) : t1;
  const at = (x: number) => `${((x - t0) / (axisEnd - t0)) * 100}%`;
  const years = Array.from({ length: Math.floor(axisEnd - t0) + 1 }, (_, i) => t0 + i);
  const group = (items: [number, string][]) => {
    const m = new Map<number, string[]>();
    for (const [time, id] of items) m.set(time, [...(m.get(time) ?? []), id]);
    return [...m.entries()];
  };
  // broadcasts: the initial emissions and every rule broadcast (all are in signalReplay.emissions)
  const emissions = group(replay.emissions.map((e) => [e.emittedAtJulianYears, e.id]));
  // receptions inside the window are the replay's signal-received events; after the window only the
  // all-knowing plan exists
  const received = group(civ.events.filter((e) => e.kind === "signal-received").map((e) => [e.timeJulianYears, e.signalId!]));
  const planned = group(replay.deliveries.filter((d) => d.arrivesAtJulianYears > t1 && d.arrivesAtJulianYears <= axisEnd).map((d) => [d.arrivesAtJulianYears, d.signalId]));
  const beyond = replay.deliveries.filter((d) => d.arrivesAtJulianYears > axisEnd);
  const broadcastActions = civ.events.filter((e) => e.kind === "action" && e.action === "broadcast");
  const letters = (ids: string[]) => ids.map((id) => <span key={id} style={{ color: colorOf(replay, id) }}>{signalLetter(id)}</span>);
  return (
    <div className="absolute bottom-3 left-3 right-3 z-20 rounded border border-white/10 bg-black/75 px-5 pb-1.5 pt-1 text-[11px] min-[900px]:left-[23.5rem] max-[899px]:bg-black" data-testid="signals-timeline">
      <div className="relative h-[5.35rem] cursor-pointer" onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onJump(t0 + ((e.clientX - r.left) / r.width) * (axisEnd - t0));
      }}>
        {axisEnd > t1 ? (
          <div className="absolute bottom-0 right-0 top-0 bg-white/[0.06]" style={{ left: at(t1) }}>
            <div className="pl-1 text-[10px] text-slate-500">窗口外</div>
          </div>
        ) : null}
        {emissions.map(([time, ids]) => (
          <div key={time} className="absolute top-0 -translate-x-1/2 whitespace-nowrap text-center leading-tight" style={{ left: at(time) }} data-testid={`signals-emit-tick-${ids.map(signalLetter).join("")}`}>
            <div>{letters(ids)} 发出</div><div className="text-slate-300">▼</div>
          </div>
        ))}
        <div className="absolute left-0 right-0 top-[1.85rem] h-px bg-slate-500" />
        {years.map((y) => (
          <div key={y} className="absolute top-[1.85rem] -translate-x-1/2 text-slate-500" style={{ left: at(y) }}>
            <div className="mx-auto h-1.5 w-px bg-slate-500" /><div className="text-[10px]">{y}</div>
          </div>
        ))}
        {received.map(([time, ids]) => (
          <div key={`r${time}`} className="absolute top-[2.9rem] -translate-x-1/2 whitespace-nowrap leading-tight" style={{ left: at(time) }}
            data-testid={`signals-arrival-tick-${formatYears(time)}`}>
            ▲ {letters(ids)} <span className="text-slate-400">{formatYears(time)} 年收到</span>
          </div>
        ))}
        {planned.map(([time, ids]) => (
          <div key={`p${time}`} className="absolute top-[2.9rem] -translate-x-1/2 whitespace-nowrap leading-tight opacity-70" style={{ left: at(time) }}
            data-testid={`signals-arrival-tick-${formatYears(time)}`}>
            △{letters(ids)} <span className="text-slate-500">{formatYears(time)}</span>
          </div>
        ))}
        {beyond.length > 0 ? (
          <div className="absolute right-0 top-[3.85rem] whitespace-nowrap text-[10px] text-slate-500" data-testid="signals-arrivals-beyond">
            轴外：{beyond.map((d) => <span key={d.id} className="ml-1">{letters([d.signalId])} {formatYears(d.arrivesAtJulianYears)} 年</span>)}
          </div>
        ) : null}
        {/* one lane per civilization: grey = silent frames, yellow tick = broadcast action */}
        {civ.agents.map((agent, i) => (
          <div key={agent.id} className="absolute h-[4px]" style={{ top: `${4.05 + i * 0.45}rem`, left: 0, width: at(t1) }} data-testid={`signals-lane-${agent.id.split("/").at(-1)}`}>
            <div className="absolute -left-4 -top-[3px] text-[9px] leading-none text-slate-500">{siteName(agent.id).replace("发送站 ", "").replace("接收站", "收")}</div>
            <div className="absolute inset-0 bg-slate-700/40" />
            {silentSpans(civ, agent.id).map(([a, b]) => (
              <div key={a} className="absolute bottom-0 top-0" style={{ left: `${((a - t0) / (t1 - t0)) * 100}%`, width: `${((b - a) / (t1 - t0)) * 100}%`, background: SITE_STATE_COLORS.silent }} />
            ))}
            {broadcastActions.filter((e) => e.civilizationId === agent.id).map((e) => (
              <div key={e.id} className="absolute -bottom-px -top-px w-[3px] -translate-x-1/2" style={{ left: `${((e.timeJulianYears - t0) / (t1 - t0)) * 100}%`, background: SITE_STATE_COLORS.broadcast }} />
            ))}
          </div>
        ))}
        <div className="pointer-events-none absolute bottom-0 top-0 w-px bg-fuchsia-300/80" style={{ left: at(t) }} data-testid="signals-cursor" />
      </div>
    </div>
  );
}

export default function SignalsView() {
  const [fixture, setFixture] = useState<FictionCivilizationReplay | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rateIdx, setRateIdx] = useState(1);
  const [view, setView] = useState<View>("plan");
  const [selected, setSelected] = useState<FictionCivilizationId>(DEFAULT_CIV);
  const [debug, setDebug] = useState<Debug>({ hideHud: false, measure: false, only: null });
  const [dataset, setDataset] = useState<Dataset>("x2b");
  const [horizon, setHorizon] = useState<HourglassPredictabilityFixture | null>(null);
  /** loaded replays per dataset, so switching back does not recompute */
  const cache = useRef<Partial<Record<Dataset, FictionCivilizationReplay>>>({});
  const command = useRef<CameraCommand>(null);
  const cameraProbe = useRef<THREE.PerspectiveCamera | null>(null);

  useEffect(() => {
    let live = true;
    const show = (r: FictionCivilizationReplay) => {
      cache.current[dataset] = r;
      setFixture(r); setRun({ replay: r, source: "fixture", ms: null });
      // t is kept across a switch when the other replay covers it
      setT((x) => Math.min(Math.max(x, r.window.startJulianYears), r.window.endJulianYears));
    };
    setPlaying(false);
    const hit = cache.current[dataset];
    if (hit) show(hit);
    else {
      setFixture(null); setRun(null);
      (dataset === "hanhai" ? loadHanhaiCivilizationDemo() : loadFictionCivilizationDemo()).then(
        (r) => { if (live) show(r); },
        (e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); },
      );
    }
    if (dataset === "hanhai") {
      loadHourglassPredictability().then((h) => { if (live) setHorizon(h); }, (e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    }
    return () => { live = false; };
  }, [dataset]);

  const civ = run?.replay ?? null;
  const replay = civ?.signalReplay ?? null;
  const t0 = replay?.window.startJulianYears ?? 0, t1 = replay?.window.endJulianYears ?? 0;
  const hanhai = dataset === "hanhai" && Boolean(civ?.climateSeries);
  const rates = dataset === "hanhai" ? HANHAI_RATES : RATES;
  const rate = rates[rateIdx]!.rate;
  const frontMaxLy = hanhai ? HANHAI_FRONT_MAX_LY : null;
  const bottom = hanhai ? HANHAI_BOTTOM : INSETS_WIDE.bottom;
  const jump = useCallback((x: number) => { setPlaying(false); setT(Math.min(Math.max(x, t0), t1)); }, [t0, t1]);

  /** re-runs the rules in this browser from the fixture's initial signals and agents; t is kept */
  const rerun = useCallback((seed: number) => {
    if (!fixture) return;
    const start = performance.now();
    const r = rerunFictionCivilizationReplay(fixture, seed);
    setRun({ replay: r, source: "rerun", ms: performance.now() - start });
  }, [fixture]);

  useEffect(() => {
    if (!playing || !replay) return;
    let raf = 0, last = performance.now();
    const step = (now: number) => {
      const dt = (now - last) / 1000; last = now;
      setT((x) => { const n = x + dt * rate; if (n >= t1) { setPlaying(false); return t1; } return n; });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, replay, rate, t1]);

  // Everything below derives from the one simulation time t (rule in civilizationDisplay.ts):
  // - civilization state and action: the snapshot of the latest frame with frame time ≤ t;
  // - receptions ("已知信号", the delivered list): observationsFor(civ, selected, t), by true
  //   light arrival time even between frames;
  // - wavefront radii (scene and HUD): t − t_emit.
  const tc = Math.min(Math.max(t, t0), t1);
  const actions = useMemo(() => (civ ? actionIndex(civ) : new Map()), [civ]);
  const civViews = useMemo(
    () => new Map(civ ? civ.agents.map((a) => [a.id as string, civViewAt(civ, a.id, tc, actions)] as const) : []),
    [civ, tc, actions],
  );
  const observations = useMemo(() => (civ ? observationsFor(civ, selected, tc) : []), [civ, selected, tc]);
  const pending = useMemo(() => (replay ? pendingDeliveries(replay, selected, t) : []), [replay, selected, t]);
  // the step-1 receiver marker: sites that receive one of the initial signals
  const receivers = useMemo(() => new Set<string>(civ ? receiverIds({ ...civ.signalReplay, emissions: civ.initialEmissions }) : []), [civ]);
  const compare = useMemo(() => (fixture && run?.source === "rerun" ? compareFrameHashes(fixture, run.replay) : null), [fixture, run]);
  const selectedView = civViews.get(selected) ?? null;
  const selectedState = hanhai && civ && selectedView ? stateOf(civ.snapshots[selectedView.frameIndex]!, selected) : null;
  const selectedClimate = selectedState?.climate ?? null;
  const listedEmissions = useMemo(() => (replay ? replay.emissions.filter((e) => {
    if (!hanhai) return true;
    const r = wavefrontRadiusLy(e, t);
    return r !== null && r <= HANHAI_FRONT_MAX_LY;
  }) : []), [replay, hanhai, t]);

  // dev-only hook for scripts/fiction/x2v-signals-check.mts
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const w = window as unknown as { __fictionSignals?: unknown };
    w.__fictionSignals = {
      ready: () => Boolean(replay && cameraProbe.current),
      setT: jump, setPlaying, setView, setSelected, setDataset,
      setDebug: (d: Partial<Debug>) => setDebug((o) => ({ ...o, ...d })),
      setCamera: (c: NonNullable<CameraCommand>) => { command.current = c; },
      state: () => {
        const c = cameraProbe.current;
        return {
          t, view, debug, window: replay?.window ?? null,
          dataset, ready: Boolean(replay && cameraProbe.current && (dataset !== "hanhai" || (hanhai && horizon))),
          selected,
          delivered: observations.map((o) => o.signalId),
          pending: pending.map((d) => ({ signalId: d.signalId, arrivesAtJulianYears: d.arrivesAtJulianYears })),
          fronts: replay?.emissions.map((e) => ({ signalId: e.id, center: e.positionLy, emittedAt: e.emittedAtJulianYears, ringRadiusLy: wavefrontRingRadius(e, t) })) ?? [],
          civ: civ ? {
            seed: civ.seed, source: run?.source ?? null, ms: run?.ms ?? null,
            frameHashes: civ.snapshots.map((x) => x.stateHashAfter), compare,
            views: Object.fromEntries(civViews),
          } : null,
          camera: c ? {
            matrixWorldInverse: [...c.matrixWorldInverse.elements], projectionMatrix: [...c.projectionMatrix.elements],
            position: c.position.toArray(), fov: c.fov, aspect: c.aspect,
          } : null,
        };
      },
    };
    return () => { delete w.__fictionSignals; };
  }, [replay, civ, run, compare, civViews, selected, t, view, debug, observations, pending, jump, dataset, hanhai, horizon]);

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-black text-slate-200">
      {replay && civ ? (
        <Canvas
          className="absolute inset-0"
          camera={{ fov: FOV, near: 0.01, far: 1e4, position: [0, -1, 40] }}
          gl={{ antialias: true, alpha: false, preserveDrawingBuffer: true }}
          onCreated={({ gl }) => { gl.outputColorSpace = THREE.SRGBColorSpace; gl.setClearColor(0x000000, 1); }}
          data-testid="signals-canvas"
        >
          <SignalsScene key={dataset} replay={replay} receivers={receivers} civViews={civViews} selected={selected} t={t} view={view} debug={debug} command={command} cameraProbe={cameraProbe} frontMaxLy={frontMaxLy} bottom={bottom} />
        </Canvas>
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-slate-400">{error ? <span className="text-red-300">信号回放加载失败：{error}</span> : dataset === "hanhai" ? "在浏览器里计算旱海万年回放（约 2 秒）…" : "加载虚构文明回放…"}</div>
      )}

      {/* always on screen, no control hides it (X0 §6) */}
      <FictionBadge note={dataset === "hanhai" ? "气候、文明与信号是示范参数，不是真实观测" : "信号与站点是接口假数据，不是真实观测"} />

      {debug.hideHud || !replay || !civ || !fixture || !run ? null : (
        <>
          <aside className={[
            "absolute left-3 top-3 z-20 max-h-[calc(100dvh-1.5rem)] w-[22rem] space-y-2 overflow-y-auto rounded border border-white/10 bg-black/75 p-3 text-[12px] max-[899px]:bg-black",
            hanhai && "max-[899px]:top-[4.5rem] max-[899px]:max-h-[calc(62dvh-5.75rem)] max-[899px]:max-w-[calc(100vw-1.5rem)] max-[899px]:overscroll-contain",
          ].filter(Boolean).join(" ")} data-testid="signals-hud">
            <div className="flex items-baseline justify-between">
              <div className="text-[11px] uppercase tracking-[0.2em] text-fuchsia-300/70">Fiction · X2</div>
              <div className="flex gap-3 text-[11px]">
                <Link href="/fiction/hourglass" className="text-cyan-300/80 hover:underline">沙漏系 →</Link>
                <Link href="/flight" className="text-cyan-300/80 hover:underline">飞行视图 →</Link>
                <Link href="/fiction/agents" prefetch={false} className="text-cyan-300/80 hover:underline">决策回放 →</Link>
              </div>
            </div>
            <div className="flex gap-1" role="group" aria-label="回放">
              {([["x2b", "12 年示范（X2-b）"], ["hanhai", "旱海万年（X2-c）"]] as const).map(([id, label]) => (
                <button key={id} type="button" aria-pressed={dataset === id} onClick={() => setDataset(id)} data-testid={`dataset-${id}`}
                  className={`rounded border px-2 py-0.5 ${dataset === id ? "border-cyan-300/70 text-cyan-100" : "border-white/20"}`}>{label}</button>
              ))}
            </div>
            <div className="text-[11px] text-slate-400" data-testid="signals-provenance">{hanhai
              ? <>Codex X2-c 回放（规则 {civ.ruleVersion}，步长 {civ.stepJulianYears} 年）：接收站在旱海上，资源随纬带气候增加；静止参考系，单位光年和儒略年</>
              : <>接口假数据（Codex X2-b 夹具，规则 {civ.ruleVersion}）：静止参考系，单位光年和儒略年，光一年走一光年</>}</div>
            <div className="flex gap-1" role="group" aria-label="视图">
              {([["plan", "俯视"], ["oblique", "斜视（画出球壳）"]] as const).map(([id, label]) => (
                <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}
                  className={`rounded border px-2 py-0.5 ${view === id ? "border-cyan-300/70 text-cyan-100" : "border-white/20"}`}>{label}</button>
              ))}
            </div>

            <div className="space-y-0.5 border-t border-white/10 pt-2" data-testid="signals-clock">
              <Row k="时间" v={`旱海纪年 ${t.toFixed(3)} 年`} testid="signals-t" />
              <div className="flex items-center gap-2 pt-1">
                <button type="button" onClick={() => { if (t >= t1) setT(t0); setPlaying((p) => !p); }} className="rounded border border-white/20 px-2 py-0.5" data-testid="signals-play">{playing ? "暂停" : "播放"}</button>
                <input type="range" min={t0} max={t1} step="any" value={t} onChange={(e) => jump(Number(e.target.value))} aria-label="时间" className="flex-1" />
              </div>
              <div className="flex flex-wrap gap-1">
                {rates.map((r, i) => (
                  <button key={r.label} type="button" aria-pressed={rateIdx === i} onClick={() => setRateIdx(i)}
                    className={`rounded border px-1.5 py-0.5 text-[11px] ${rateIdx === i ? "border-cyan-300/70 text-cyan-100" : "border-white/15 text-slate-300"}`}>{r.label}</button>
                ))}
              </div>
            </div>

            {hanhai && horizon ? <PredictabilityHorizon fixture={horizon} t={t} replayEnd={t1} /> : null}

            <div className="space-y-1 border-t border-white/10 pt-2" data-testid="signals-list">
              <div className="text-slate-300">信号{hanhai ? `（传播中、半径 ≤ ${HANHAI_FRONT_MAX_LY} ly 的 ${listedEmissions.length} 条，共 ${replay.emissions.length} 条）` : ""}</div>
              {listedEmissions.map((e) => {
                const r = wavefrontRadiusLy(e, t);
                return (
                  <div key={e.id} className="flex items-center justify-between gap-2" data-testid={`signals-front-${signalLetter(e.id)}`}>
                    <span><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: colorOf(replay, e.id) }} />{signalLetter(e.id)} · {siteName(e.senderId)} → {e.receiverIds.map(siteName).join("、")} · {formatYears(e.emittedAtJulianYears)} 年发出</span>
                    <span className="font-mono tabular-nums">{r === null ? "未发出" : `r = ${r.toFixed(3)} ly`}</span>
                  </div>
                );
              })}
            </div>

            <div className="space-y-1 border-t border-white/10 pt-2" data-testid="civ-panel" data-civ={selected}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-300">文明</span>
                <div className="flex gap-1" role="group" aria-label="文明">
                  {civ.agents.map((a) => (
                    <button key={a.id} type="button" aria-pressed={selected === a.id} onClick={() => setSelected(a.id)} data-testid={`civ-select-${a.id.split("/").at(-1)}`}
                      className={`rounded border px-1.5 py-0.5 text-[11px] ${selected === a.id ? "border-cyan-300/70 text-cyan-100" : "border-white/15 text-slate-300"}`}>{siteName(a.id)}</button>
                  ))}
                </div>
              </div>
              {selectedView ? (
                <div className="space-y-0.5" data-testid="civ-state" data-frame-tick={selectedView.frameTick} data-frame-time={selectedView.frameTime}
                  data-energy={selectedView.energy} data-water={selectedView.water} data-mode={selectedView.mode} data-action={selectedView.action ?? ""}>
                  <Row k="快照" v={`第 ${selectedView.frameTick} 帧（${formatYears(selectedView.frameTime)} 年）`} />
                  <Row k="能量" v={selectedView.energy.toFixed(2)} testid="civ-energy" />
                  <Row k="水" v={selectedView.water.toFixed(2)} testid="civ-water" />
                  <Row k="状态" v={MODE_NAMES[selectedView.mode]} testid="civ-mode" />
                  <Row k="本帧动作" testid="civ-action" v={selectedView.action === null ? "—（起始帧）"
                    : selectedView.action === "broadcast" ? `广播 → ${selectedView.actionRecipients.map(siteName).join("、")}` : ACTION_NAMES[selectedView.action]} />
                  {hanhai && selectedState ? (selectedClimate && civ.climateSeries && selectedState.latitudeBandIndex != null ? (
                    <div className="space-y-0.5" data-testid="civ-climate" data-node={selectedClimate.nodeIndex} data-temperature={selectedClimate.temperatureK}>
                      <Row k="纬带" v={`第 ${selectedState.latitudeBandIndex} 带（${civ.climateSeries.latitudeDeg[selectedState.latitudeBandIndex]!.toFixed(2)}°）`} />
                      <Row k="纬带温度" v={`${selectedClimate.temperatureK.toFixed(2)} K（${formatYears(selectedClimate.nodeJulianYears)} 年节点）`} testid="civ-temperature" />
                      <Row k="辐照 W/m²" v={civ.climateSeries.starIds.map((id, k) => `${STAR_NAMES[id]} ${selectedClimate.irradianceWm2ByStar[k]!.toPrecision(4)}`).join(" · ")} />
                    </div>
                  ) : <div className="text-[11px] text-slate-500">外部文明，不在旱海上，没有旱海气候</div>) : null}
                </div>
              ) : null}
              {hanhai ? <CivilizationEnsemblePanel selected={selected} t={tc} /> : null}
              <div className="pt-1 text-slate-300">已知信号（只含已送达本文明的）{hanhai && observations.length > KNOWN_SHOWN ? `：最近 ${KNOWN_SHOWN} 条，共 ${observations.length} 条` : ""}</div>
              <div data-testid="signals-delivered" data-count={observations.length}>
                {observations.length === 0 ? <div className="text-slate-500" data-testid="signals-delivered-empty">还没有收到信号</div> : (hanhai ? observations.slice(-KNOWN_SHOWN) : observations).map((o) => {
                  const e = replay.emissions.find((x) => x.id === o.signalId);
                  return (
                    <div key={o.id} className="flex justify-between gap-2" data-testid="signals-delivered-item" data-signal-id={o.signalId}>
                      <span><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: colorOf(replay, o.signalId!) }} />{signalLetter(o.signalId!)} · 来自{e ? siteName(e.senderId) : "?"}</span>
                      <span className="font-mono tabular-nums">{formatYears(o.timeJulianYears)} 年送达</span>
                    </div>
                  );
                })}
              </div>
              {selectedView && selectedView.sentSignalIds.length > 0 ? (
                <div className="flex flex-wrap gap-x-1 gap-y-0.5 text-[11px] text-slate-400" data-testid="civ-sent">
                  <span>已发出</span>
                  {selectedView.sentSignalIds.map((id) => <span key={id} style={{ color: colorOf(replay, id) }}>{signalLetter(id)}</span>)}
                </div>
              ) : null}
            </div>

            <div className="space-y-1 border-t border-white/10 pt-2" data-testid="signals-pending">
              <div className="text-slate-300">全知视角：尚未送达（{siteName(selected)}不知道）</div>
              {pending.length === 0 ? <div className="text-slate-500">无</div> : pending.map((d) => {
                const e = replay.emissions.find((x) => x.id === d.signalId)!;
                return (
                  <div key={d.id} className="flex justify-between gap-2" data-testid="signals-pending-item" data-signal-id={d.signalId}>
                    <span><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: colorOf(replay, d.signalId) }} />{signalLetter(d.signalId)} · {wavefrontRadiusLy(e, t) === null ? `${formatYears(e.emittedAtJulianYears)} 年发出` : "传播中"}</span>
                    <span className="font-mono tabular-nums">待送达（{formatYears(d.arrivesAtJulianYears)} 年）</span>
                  </div>
                );
              })}
            </div>

            <div className="space-y-1 border-t border-white/10 pt-2" data-testid="civ-seed">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-300">种子 <span className="font-mono tabular-nums" data-testid="civ-seed-value">{civ.seed}</span></span>
                <div className="flex gap-1">
                  <button type="button" onClick={() => rerun(civ.seed)} className="rounded border border-white/20 px-1.5 py-0.5 text-[11px]" data-testid="civ-rerun">重跑</button>
                  <button type="button" onClick={() => rerun(civ.seed + 1)} className="rounded border border-white/20 px-1.5 py-0.5 text-[11px]" data-testid="civ-seed-plus">种子 +1</button>
                  <button type="button" onClick={() => rerun(fixture.seed)} className="rounded border border-white/20 px-1.5 py-0.5 text-[11px]" data-testid="civ-seed-default">默认种子</button>
                </div>
              </div>
              <Row k="来源" testid="civ-run-source" v={run.source === "fixture" ? "夹具（未重跑）" : `浏览器内重跑（${run.ms!.toFixed(0)} ms）`} />
              <Row k="末帧哈希" v={civ.snapshots.at(-1)!.stateHashAfter} testid="civ-final-hash" />
              <div className="flex justify-between gap-3" data-testid="civ-compare" data-all-match={compare ? String(compare.allMatch) : ""}>
                <span className="text-slate-400">逐帧对照夹具</span>
                <span className={`font-mono tabular-nums ${compare ? (compare.allMatch ? "text-emerald-300" : "text-amber-300") : "text-slate-500"}`}>
                  {compare ? `${compare.matching}/${compare.frames} 帧一致${compare.firstMismatch === null ? "" : `，首个不同：第 ${compare.firstMismatch} 帧`}` : "尚未重跑"}
                </span>
              </div>
            </div>

            <div className="border-t border-white/10 pt-2 text-[11px] leading-snug text-slate-400" data-testid="signals-approximations">
              画面只读回放，不判断送达，也不执行规则（规则在 Codex 的 X2-b 里）：静止欧氏参考系，光行时 = 距离 / 光速，不考虑站点运动、相对论效应、介质和衰减。波前画成光球与站点平面（z = 0）的交线，斜视里另画半透明球壳。站点是示意符号，不按比例，颜色是本帧状态（白 = 活跃、灰 = 静默、黄 = 本帧广播），时间轴下方三条细带是各文明的同一状态；网格间距 1 光年。状态取不晚于 t 的最近一帧，接收按实际到达时刻。
            </div>
          </aside>
          {hanhai && civ.climateSeries
            ? <HanhaiClimatePanel civ={civ} series={civ.climateSeries} selected={selected} t={tc} onJump={jump} />
            : <Timeline replay={replay} civ={civ} t={t} onJump={jump} />}
        </>
      )}
    </div>
  );
}
