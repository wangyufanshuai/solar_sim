"use client";
/**
 * Roadmap X1-v: the three-dimensional scenes of /fiction/hourglass. All positions come from Codex's
 * replay sampled at the page clock (sampleFictionReplay: cubic Hermite between published nodes) and
 * are drawn in the replay frame (camera up = +z, normal to the inner-binary orbit plane).
 *
 * SystemScene — 1 scene unit = 1 AU. Stars and the planet are screen-size glyphs (points of fixed
 *   pixel size, coloured by the T_eff blackbody), not to scale. Trails are the published nodes of the
 *   whole replay window, in the view's frame (barycentric, or relative to 衡 in the 衡 view).
 *   Optional osculating two-body ellipses (hourglassDisplay.osculatingEllipse) are drawing aids.
 * PlanetScene — 1 scene unit = 1000 km, planet at the origin. One directional light per star along
 *   the replay's directionFromPlanet, irradiance from hourglassDisplay.starDisplayIrradiance. Star
 *   discs at their true angular radius R★ / d in the same directions; the planet turns about the
 *   replay's spin axis by its spin angle. The moon is lit with the planet's light directions (its own
 *   differ by ≤ 384,400 km / 0.72 AU ≈ 0.2°: an approximation, labelled).
 * BenchmarkScene — 1 scene unit = 1 benchmark length; trails = published nodes up to the clock.
 */
import { Html, OrbitControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from "react";
import * as THREE from "three";
import { photosphereLinearColor } from "../../lib/stellarPhotosphere";
import type { FictionBody, FictionOrbitSample, FictionReplay } from "../../lib/fiction/sim/fictionReplayContract";
import {
  bandIndexRows, barycentre, osculatingEllipse, replayG, spinQuaternion, starDiscRadiance, starDisplayIrradiance, sub, temperatureColor,
} from "./hourglassDisplay";

type V3 = [number, number, number];
export const AU_KM = 149_597_870.7;
export const PLANET_KM_PER_UNIT = 1000;
/** star discs in the planet view sit this far away (scene units); their radius keeps the true angle */
const STAR_DISTANCE_UNITS = 1e5;
/** linear-sRGB albedo of the planet surface: a sand tint with luminance 0.35 (the Bond albedo of X0) */
const SAND_TINT: V3 = [1.0, 0.82, 0.6];
const SAND_ALBEDO = 0.35;
const MOON_ALBEDO = 0.12;
export const BENCHMARK_COLORS = ["#4f8fe0", "#e0873a", "#4fb07a"] as const;

export type Camerashot = { matrixWorld: number[]; projectionMatrixInverse: number[]; fov: number; aspect: number; position: number[] };
export type CameraCommand = { dir: V3; distance: number } | null;

/** dev hook: hands the last rendered camera to the check script */
export function CameraProbe({ probe }: { probe: MutableRefObject<THREE.PerspectiveCamera | null> }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  probe.current = camera;
  return null;
}

/** applies a one-shot camera placement (direction from target, distance) and z-up */
function CameraRig({ command, target, initial }: { command: MutableRefObject<CameraCommand>; target: V3; initial: { dir: V3; distance: number } }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  const placed = useRef(false);
  useLayoutEffect(() => { camera.up.set(0, 0, 1); }, [camera]);
  useFrame(() => {
    if (!controls) return;
    const place = (c: { dir: V3; distance: number }) => {
      const d = new THREE.Vector3(...c.dir).normalize().multiplyScalar(c.distance);
      controls.target.set(...target);
      camera.position.set(target[0] + d.x, target[1] + d.y, target[2] + d.z);
      controls.update();
    };
    if (!placed.current) { place(initial); placed.current = true; }
    if (command.current) { place(command.current); command.current = null; }
  }, -10);
  return null;
}

function starColor(body: FictionBody): THREE.Color {
  const t = body.kind === "star" ? body.effectiveTemperatureK : 5000;
  const c = photosphereLinearColor(t);
  const m = Math.max(...c);
  return new THREE.Color(c[0] / m, c[1] / m, c[2] / m);
}

function Glyphs({ positions, colors, size }: { positions: V3[]; colors: THREE.Color[]; size: number }) {
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(positions.length * 3), 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(colors.flatMap((c) => [c.r, c.g, c.b]), 3));
    return g;
  }, [positions.length, colors]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const attr = geometry.getAttribute("position") as THREE.BufferAttribute;
  positions.forEach((p, i) => attr.setXYZ(i, p[0], p[1], p[2]));
  attr.needsUpdate = true;
  geometry.computeBoundingSphere();
  return (
    <points geometry={geometry} frustumCulled={false}>
      <pointsMaterial size={size} sizeAttenuation={false} vertexColors depthTest={false} transparent />
    </points>
  );
}

function Polyline({ points, color, opacity = 1, drawCount }: { points: Float32Array; color: string | THREE.Color; opacity?: number; drawCount?: number }) {
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(points, 3));
    return g;
  }, [points]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  geometry.setDrawRange(0, drawCount ?? points.length / 3);
  return (
    <line>
      <primitive object={geometry} attach="geometry" />
      <lineBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
    </line>
  );
}

function Label({ at, text, className }: { at: V3; text: string; className?: string }) {
  return (
    <Html position={at} style={{ pointerEvents: "none" }} zIndexRange={[10, 0]}>
      <div className={`whitespace-nowrap pl-2 text-[11px] ${className ?? "text-slate-200/90"}`} data-fiction-label>{text}</div>
    </Html>
  );
}

/** state position of a body in a sample */
export function posOf(sample: FictionOrbitSample, id: string): V3 {
  const s = sample.states.find((x) => x.id === id);
  if (!s) throw new RangeError(`no state for ${id}`);
  return [s.posAu[0], s.posAu[1], s.posAu[2]];
}

// ---------------------------------------------------------------------------------------------
// system view

export type SystemFrame = "barycentre" | "heng";

export function SystemScene({
  replay, sample, frame, showOrbits, command,
}: {
  replay: FictionReplay; sample: FictionOrbitSample; frame: SystemFrame; showOrbits: boolean; command: MutableRefObject<CameraCommand>;
}) {
  const { stars, planet } = useMemo(() => ({
    stars: replay.bodies.filter((b) => b.kind === "star"),
    planet: replay.bodies.find((b) => b.kind === "planet"),
  }), [replay]);
  const primary = stars[0]!;
  const origin: V3 = frame === "heng" ? posOf(sample, primary.id) : [0, 0, 0];
  const rel = (p: V3): V3 => sub(p, origin);

  // trails: every published node, in this view's frame (float64 subtraction, then float32)
  const trails = useMemo(() => {
    const ids = [...stars, ...(planet ? [planet] : [])].map((b) => b.id);
    return ids.map((id) => {
      const out = new Float32Array(replay.samples.length * 3);
      replay.samples.forEach((s, k) => {
        const p = posOf(s, id), o = frame === "heng" ? posOf(s, primary.id) : [0, 0, 0];
        for (let j = 0; j < 3; j++) out[3 * k + j] = p[j]! - o[j]!;
      });
      return { id, points: out };
    });
  }, [replay, frame, stars, planet, primary.id]);

  const G = replayG(replay);
  const ellipses = useMemo(() => {
    if (!showOrbits || stars.length < 3) return [];
    const list: { key: string; centre: V3; pts: Float64Array }[] = [];
    const mass = (id: string) => replay.bodies.find((b) => b.id === id)!.massSolar;
    const st = (id: string) => sample.states.find((s) => s.id === id)!;
    const [a, b, c] = stars as [FictionBody, FictionBody, FictionBody];
    const sa = st(a.id), sb = st(b.id);
    const ab = osculatingEllipse(sub(sb.posAu, sa.posAu), sub(sb.velAuPerJulianYear, sa.velAuPerJulianYear), G * (mass(a.id) + mass(b.id)));
    if (ab) list.push({ key: "ab", centre: [...sa.posAu] as V3, pts: ab });
    const inner = barycentre(replay.bodies, sample.states, [a.id, b.id]), sc = st(c.id);
    const cOrbit = osculatingEllipse(sub(sc.posAu, inner.pos), sub(sc.velAuPerJulianYear, inner.vel), G * (inner.mass + mass(c.id)));
    if (cOrbit) list.push({ key: "c", centre: inner.pos, pts: cOrbit });
    if (planet) {
      const local = replay.bodies.filter((x) => x.id === planet.id || (x.kind === "moon" && x.primaryId === planet.id)).map((x) => x.id);
      const pl = barycentre(replay.bodies, sample.states, local);
      const p = osculatingEllipse(sub(pl.pos, sa.posAu), sub(pl.vel, sa.velAuPerJulianYear), G * (mass(a.id) + pl.mass));
      if (p) list.push({ key: "planet", centre: [...sa.posAu] as V3, pts: p });
    }
    return list;
  }, [showOrbits, stars, replay, sample, G, planet]);

  const glyphs = [...stars.map((s) => rel(posOf(sample, s.id)))];
  const colors = useMemo(() => stars.map(starColor), [stars]);
  const planetPos = planet ? rel(posOf(sample, planet.id)) : null;
  const planetColor = useMemo(() => [new THREE.Color(0.95, 0.78, 0.55)], []);
  const initial = frame === "heng" ? { dir: [0.35, -0.6, 0.72] as V3, distance: 3.2 } : { dir: [0.25, -0.75, 0.62] as V3, distance: 190 };

  return (
    <>
      <CameraRig command={command} target={[0, 0, 0]} initial={initial} key={frame} />
      <OrbitControls makeDefault enableDamping dampingFactor={0.12} minDistance={frame === "heng" ? 0.05 : 2} maxDistance={frame === "heng" ? 200 : 5000} />
      {trails.map((t, i) => <Polyline key={t.id + frame} points={t.points} color={i < stars.length ? colors[i]! : "#d9b98a"} opacity={0.55} />)}
      {ellipses.map((e) => {
        const pts = new Float32Array(e.pts.length);
        for (let k = 0; k < e.pts.length; k += 3) for (let j = 0; j < 3; j++) pts[k + j] = e.pts[k + j]! + e.centre[j]! - origin[j]!;
        return <Polyline key={e.key} points={pts} color="#8aa0b8" opacity={0.35} />;
      })}
      <Glyphs positions={glyphs} colors={colors} size={9} />
      {planetPos ? <Glyphs positions={[planetPos]} colors={planetColor} size={5} /> : null}
      {stars.map((s, i) => <Label key={s.id} at={glyphs[i]!} text={s.name} />)}
      {planetPos && planet ? <Label at={planetPos} text={planet.name} className="text-amber-100/90" /> : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// planet view

function useTemperatureTexture(latitudes: number, temperatureK: readonly number[] | null) {
  const rows = 256;
  const map = useMemo(() => bandIndexRows(Math.max(1, latitudes), rows), [latitudes]);
  const texture = useMemo(() => {
    const t = new THREE.DataTexture(new Uint8Array(rows * 4), 1, rows, THREE.RGBAFormat);
    t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    return t;
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  if (temperatureK) {
    const data = texture.image.data as Uint8Array;
    for (let r = 0; r < rows; r++) {
      const c = temperatureColor(temperatureK[map[r]!]!);
      data.set([c[0], c[1], c[2], 255], 4 * r);
    }
    texture.needsUpdate = true;
  }
  return texture;
}

function Graticule({ radius, gain = 1 }: { radius: number; gain?: number }) {
  const geometry = useMemo(() => {
    const pts: number[] = [];
    const ring = (f: (a: number) => V3) => { for (let k = 0; k < 128; k++) pts.push(...f((2 * Math.PI * k) / 128), ...f((2 * Math.PI * (k + 1)) / 128)); };
    // mesh-local frame: +Y is the spin axis (see spinQuaternion)
    for (let lat = -60; lat <= 60; lat += 30) {
      const p = (lat * Math.PI) / 180;
      ring((a) => [radius * Math.cos(p) * Math.cos(a), radius * Math.sin(p), radius * Math.cos(p) * Math.sin(a)]);
    }
    for (let lon = 0; lon < 180; lon += 30) {
      const l = (lon * Math.PI) / 180;
      ring((a) => [radius * Math.cos(a) * Math.cos(l), radius * Math.sin(a), radius * Math.cos(a) * Math.sin(l)]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [radius]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <lineSegments geometry={geometry}>
      <lineBasicMaterial color={new THREE.Color(0.02 * gain, 0.02 * gain, 0.025 * gain)} transparent opacity={0.6} depthWrite={false} />
    </lineSegments>
  );
}

export type PlanetDebug = { lightsOn: boolean[]; graticule: boolean; starDiscs: boolean };

export function PlanetScene({
  replay, sample, temperatureOverlay, debug, command, lightProbe, overlayGain = 1,
}: {
  /** scales the graticule's scene radiance so it keeps its on-screen brightness under a manual exposure
   *  (2^(EV − default EV)); the planet and stars are not scaled */
  overlayGain?: number;
  replay: FictionReplay; sample: FictionOrbitSample; temperatureOverlay: boolean; debug: PlanetDebug;
  command: MutableRefObject<CameraCommand>; lightProbe: MutableRefObject<THREE.DirectionalLight[]>;
}) {
  const env = sample.planetEnvironment!;
  const planet = replay.bodies.find((b) => b.id === env.planetId)!;
  const moon = replay.bodies.find((b) => b.kind === "moon" && b.primaryId === env.planetId);
  const radius = (planet.kind === "planet" ? planet.radiusM : 6.371e6) / 1e3 / PLANET_KM_PER_UNIT;
  const planetPos = posOf(sample, planet.id);
  const moonRel = moon ? sub(posOf(sample, moon.id), planetPos).map((x) => (x * AU_KM) / PLANET_KM_PER_UNIT) as V3 : null;
  const moonRadius = moon && moon.kind === "moon" ? moon.radiusM / 1e3 / PLANET_KM_PER_UNIT : 0;
  const q = spinQuaternion(env.spinAxis, env.spinAngleRad);
  const texture = useTemperatureTexture(replay.latitudeDeg.length, temperatureOverlay ? env.temperatureK : null);
  const sand = useMemo(() => {
    const y = 0.2126 * SAND_TINT[0] + 0.7152 * SAND_TINT[1] + 0.0722 * SAND_TINT[2];
    return new THREE.Color(...(SAND_TINT.map((c) => (c * SAND_ALBEDO) / y) as V3));
  }, []);
  const lightRefs = useRef<(THREE.DirectionalLight | null)[]>([]);
  useEffect(() => { lightProbe.current = lightRefs.current.filter(Boolean) as THREE.DirectionalLight[]; });

  const lights = env.lights.map((l, i) => {
    const star = replay.bodies.find((b) => b.id === l.starId)!;
    const teff = star.kind === "star" ? star.effectiveTemperatureK : 5772;
    const c = photosphereLinearColor(teff);
    const E = starDisplayIrradiance(l.irradianceWm2, teff);
    const d = Math.hypot(...sub(posOf(sample, l.starId), planetPos)) * AU_KM;
    const theta = (star.kind === "star" ? star.radiusM / 1e3 : 7e5) / d;
    return { key: l.starId, name: star.name, dir: l.directionFromPlanet, E, color: new THREE.Color(c[0], c[1], c[2]), theta, on: debug.lightsOn[i] !== false };
  });

  // initial camera: phase angle ≈ 60° from the brightest star, so the terminator is in view
  const initial = useMemo(() => {
    const L = new THREE.Vector3(...env.lights[0]!.directionFromPlanet);
    const P = new THREE.Vector3(...env.spinAxis).cross(L).normalize();
    return { dir: L.multiplyScalar(0.5).addScaledVector(P, 0.866).toArray() as V3, distance: radius * 4.2 };
    // the camera is placed once per mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <CameraRig command={command} target={[0, 0, 0]} initial={initial} />
      <OrbitControls makeDefault enableDamping dampingFactor={0.12} minDistance={radius * 1.2} maxDistance={radius * 200} />
      {lights.map((l, i) => (
        <directionalLight
          key={l.key}
          ref={(el) => { lightRefs.current[i] = el; }}
          position={[l.dir[0] * 100, l.dir[1] * 100, l.dir[2] * 100]}
          intensity={l.on ? l.E : 0}
          color={l.color}
        />
      ))}
      <group quaternion={q}>
        <mesh>
          <sphereGeometry args={[radius, 192, 96]} />
          {temperatureOverlay
            ? <meshBasicMaterial map={texture} />
            : <meshStandardMaterial color={sand} roughness={1} metalness={0} />}
        </mesh>
        {debug.graticule ? <Graticule radius={radius * 1.002} gain={overlayGain} /> : null}
      </group>
      {moonRel ? (
        <mesh position={moonRel}>
          <sphereGeometry args={[moonRadius, 48, 24]} />
          <meshStandardMaterial color={new THREE.Color(MOON_ALBEDO, MOON_ALBEDO, MOON_ALBEDO)} roughness={1} metalness={0} />
        </mesh>
      ) : null}
      {debug.starDiscs ? lights.map((l) => {
        const L = starDiscRadiance(l.E, l.theta);
        const at = [l.dir[0] * STAR_DISTANCE_UNITS, l.dir[1] * STAR_DISTANCE_UNITS, l.dir[2] * STAR_DISTANCE_UNITS] as V3;
        return (
          <group key={l.key}>
            <mesh position={at}>
              <sphereGeometry args={[STAR_DISTANCE_UNITS * Math.tan(l.theta), 32, 16]} />
              <meshBasicMaterial color={new THREE.Color(l.color.r * L, l.color.g * L, l.color.b * L)} />
            </mesh>
            <Label at={at} text={l.name} />
          </group>
        );
      }) : null}
      {moonRel && moon ? <Label at={moonRel} text={moon.name} className="text-slate-300/80" /> : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// benchmark view

export function BenchmarkScene({
  replay, sample, autoFit, command,
}: { replay: FictionReplay; sample: FictionOrbitSample; autoFit: boolean; command: MutableRefObject<CameraCommand> }) {
  const ids = useMemo(() => replay.bodies.map((b) => b.id), [replay]);
  const trails = useMemo(() => ids.map((id) => {
    const out = new Float32Array(replay.samples.length * 3);
    replay.samples.forEach((s, k) => { const p = posOf(s, id); out.set(p, 3 * k); });
    return out;
  }), [replay, ids]);
  // nodes at or before the clock (binary search), then the interpolated point is the glyph
  let lo = 0, hi = replay.samples.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (replay.samples[m]!.elapsedJulianYears <= sample.elapsedJulianYears) lo = m + 1; else hi = m; }
  const drawn = lo;
  const pos = ids.map((id) => posOf(sample, id));
  const colors = useMemo(() => BENCHMARK_COLORS.map((c) => new THREE.Color(c)), []);
  const { camera } = useThree();
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  useFrame(() => {
    if (!autoFit || !controls) return;
    // frame every body: centre on the mean position, distance from the largest offset (smoothed)
    const c = pos.reduce((s, p) => [s[0] + p[0] / pos.length, s[1] + p[1] / pos.length, 0], [0, 0, 0]);
    const ext = Math.max(0.6, ...pos.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1])));
    const want = ext * 2.6, cam = camera.position.clone().sub(controls.target);
    const dist = cam.length() + (want - cam.length()) * 0.08;
    controls.target.set(c[0], c[1], 0);
    camera.position.copy(controls.target).add(cam.normalize().multiplyScalar(dist));
    controls.update();
  });
  return (
    <>
      <CameraRig command={command} target={[0, 0, 0]} initial={{ dir: [0, -0.0001, 1], distance: 12 }} />
      <OrbitControls makeDefault enableDamping dampingFactor={0.12} minDistance={0.01} maxDistance={2000} />
      {trails.map((t, i) => <Polyline key={ids[i]} points={t} color={BENCHMARK_COLORS[i % 3]!} opacity={0.75} drawCount={drawn} />)}
      <Glyphs positions={pos} colors={colors} size={8} />
      {replay.bodies.map((b, i) => <Label key={b.id} at={pos[i]!} text={b.name} />)}
    </>
  );
}
