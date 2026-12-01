"use client";

/**
 * Roadmap 美 10-b: an Orion close-up inset for the Orion as-flown replay on /flight/earth-moon.
 *
 * Its own small canvas, in metres, with Orion at the origin (so no float precision limit at
 * lunar distance) and ICRF axes:
 * - Orion: the /flight model (Spacecraft.tsx): NASA crew-module mesh, procedural European Service
 *   Module, four solar array wings, main engine bell and plume.
 * - Attitude: orionAttitude (orionBurns.ts). During a burn the nose is along the burn's estimated
 *   thrust direction; between burns along the velocity. An approximation: the archive has no attitude.
 * - Plume: on for start ≤ t < end of each main-engine burn in the replay's event list. Its intensity
 *   and length come from plumeDisplay with Codex's outbound powered flyby engine model (26.7 kN,
 *   Isp 315.1 s), used for all four burns.
 * - Light: one directional light along the DE440 Sun direction, SUN_DISPLAY_IRRADIANCE · (1 AU / r)²,
 *   ACES tone mapping at the /flight exposure, no ambient term (as FlightScene.tsx).
 * - Moon and Earth: spheres in their true direction from the camera and at their true angular radius
 *   asin(R / d), the nearer at a fixed backdrop distance and the farther at 4×, ordered by draw order (no depth test). Earth is
 *   textured and lit by the same light; the Moon uses the Hapke shader below (美 11-a) with the Sun's
 *   direction and irradiance at the Moon. The Moon's near side faces Earth with its pole on its orbit normal;
 *   Earth's pole is ICRF +z, turned by GMST (TDB used for UT1, about 0.3°). Both orientations are
 *   approximations.
 * - Camera: fixed in the body frame, 38 m out on the sunlit side, a little aft and above.
 * - Earth view (美 11-b, the caption's toggle): the same camera position; Earth's centre a quarter of
 *   the field above the view centre, the Moon's centre straight below it (so the lunar horizon is in
 *   frame near an earthrise); vertical field of view 6 × Earth's angular radius, kept within 6°–90°;
 *   the craft hidden. The earthrise / earthset times are listed in the panel (earthrise.ts).
 * - Earth's atmosphere: Codex's single-scattering shell (app/lib/earthAtmosphere.ts, imported
 *   unchanged) on the Earth backdrop, lit by the same Sun direction and irradiance. Its ground
 *   radius (6360 km) is mapped onto the drawn 6371 km sphere, a 0.17 % scale difference. Seen with
 *   the Sun behind Earth it gives the reddened ring of a lunar eclipse: single scattering along
 *   straight rays, no refraction, so the ring's colour follows the tangent-path transmittance but
 *   its brightness is not that of the refracted light that reaches the real umbra.
 * Dev hook: window.__orionCloseUpDebug.
 */
import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import * as THREE from "three";
import type { ArtemisEarthMoonPlayback } from "../../lib/flight/artemisEarthMoon";
import { ATMOSPHERE_SHELL_SCALE, createEarthAtmosphereMaterial } from "../../lib/earthAtmosphere";
import { SUN_DISPLAY_IRRADIANCE } from "../../lib/sunPhotosphereMaterial";
import artemisEngineering from "../../../docs/handoff/f7-artemis-engineering-report.json";
import { loadDe440Service } from "./flightEphemeris";
import { angle, EARTH_RADIUS_KM, limbEvents, MOON_RADIUS_KM, type LimbEvent } from "./earthrise";
import { HAPKE_GLSL } from "./moonHapke";
import { angleDeg, estimateBurns, orionAttitude, type OrionBurn, type Vec3 } from "./orionBurns";
import Spacecraft, { type PlumeHandle } from "./Spacecraft";
import { plumeDisplay } from "./spacecraftDisplay";

const AU_KM = 149_597_870.7;
/**
 * distance (m) at which the nearer backdrop sphere is drawn, the farther one at 4× that; only their
 * direction and angular size matter. Both write depth, so the farther one's atmosphere is hidden
 * behind the nearer one.
 */
const BACKDROP_M = 2e4;
export type CloseUpView = "craft" | "earth";
/**
 * camera offset in the body frame (x nose, y sunward, z = x × y), metres, and the aim point on the
 * axis: ahead of the nose on the sunlit side, 42° off the axis, so the X of solar wings (which lie
 * across the axis) is seen at an angle rather than edge-on and the plume points away
 */
const CAMERA_OFFSET_M: Vec3 = [18, 17, 11];
const AIM_X_M = -3;
const ENGINE = { thrustN: artemisEngineering.poweredFlyby.burn.thrustN, ispS: artemisEngineering.poweredFlyby.burn.ispS };
const PLUME = plumeDisplay({ thrustN: ENGINE.thrustN, ispS: ENGINE.ispS, massFlowKgS: null, source: "trajectory" });
/** Codex's calibrated outbound powered flyby thrust direction (ICRF), the reference for our estimate */
const OPF_REFERENCE = artemisEngineering.poweredFlyby.burn.directionIcrf as Vec3;

type BodyState = { posKm: readonly number[]; velKmPerSec: readonly number[] };
export type OrionCloseUpData = {
  burns: OrionBurn[];
  craftAt: (tdbS: number) => BodyState | null;
  bodyAt: (id: "moon" | "sun", tdbS: number) => BodyState;
  /** estimated OPF direction minus Codex's calibrated one, degrees */
  opfAngleDeg: number | null;
  /** earthrise / earthset and Earth-shadow passages seen from Orion (美 11-b) */
  limbEvents: LimbEvent[];
};

/** DE440 Moon and Sun (Earth-centred ICRF) over the replay, and the estimated burns */
export function useOrionCloseUpData(replay: ArtemisEarthMoonPlayback | null) {
  const [data, setData] = useState<OrionCloseUpData | null>(null);
  useEffect(() => {
    if (!replay) return;
    let live = true;
    void (async () => {
      const service = await loadDe440Service();
      const epoch = (s: number) => ({ scale: "TDB" as const, secondsSinceJ2000: s });
      const window = await service.prepareWindow({
        start: epoch(replay.startS), end: epoch(replay.endS), bodyIds: ["earth", "moon", "sun"], center: { bodyId: "earth" }, frame: "ICRF",
      });
      const bodyAt = (id: "moon" | "sun", t: number) => window.bodyState(id, epoch(t), "ICRF", { bodyId: "earth" });
      const pb = replay.playback;
      const craftAt = (t: number) => pb.stateAt(t);
      const burns = estimateBurns({
        nodes: pb.archive.trajectory.samples.map((s) => s.tdb.secondsSinceJ2000),
        craftAt, moonAt: (t) => bodyAt("moon", t).posKm, sunAt: (t) => bodyAt("sun", t).posKm,
      }, pb.events.map(({ timeS, source }) => ({ id: source.id, label: source.label, kind: source.kind, timeS })));
      const opf = burns.find((b) => b.id === "outbound-powered-flyby");
      const events = limbEvents({ craftAt, moonAt: (t) => bodyAt("moon", t).posKm, sunAt: (t) => bodyAt("sun", t).posKm }, replay.startS, replay.endS);
      if (live) setData({ burns, craftAt, bodyAt, opfAngleDeg: opf ? angleDeg(opf.directionIcrf, OPF_REFERENCE) : null, limbEvents: events });
    })().catch(() => { /* the inset stays empty; the main view reports ephemeris failures */ });
    return () => { live = false; };
  }, [replay]);
  return data;
}

const LRO = "/textures/moon-lro/";
const MOON_VERTEX = /* glsl */ `
varying vec3 vObj; varying vec3 vWorld; varying vec2 vUv;
void main() {
  vObj = position; vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
/**
 * Moon radiance = E · r_Hapke(i, e, g; w, b, c, Bs0, hs at this point) · detail (moonHapke.ts).
 * - Hapke parameters: Sato et al. (2014) 1° maps, bilinear between tile centres; beyond ±70° the
 *   edge row is held (an approximation: the product has no polar tiles).
 * - detail = LROC colour (linear) / the colour map's 1° mean luminance: the map's sub-degree contrast
 *   and tint, an approximation that assumes the fine albedo ratio does not depend on geometry.
 * - normal: LOLA slopes from lola-normal-2k.webp in the local east-north-up frame; the limb is still
 *   the smooth sphere.
 * - longitude = atan2(−z, x), latitude = asin(y) in the sphere's frame (three's u = 0.5 is +x).
 * uDetail / uNormalMap = 0 switch the last two off (the brightness check compares that against
 * hapkeReflectance on the CPU).
 */
const MOON_FRAGMENT = /* glsl */ `
uniform sampler2D uColor; uniform sampler2D uNormal; uniform sampler2D uParams; uniform sampler2D uHs; uniform sampler2D uMean;
uniform vec3 uSunDir; uniform float uIrradiance; uniform mat3 uRot; uniform float uDetail; uniform float uNormalMap;
varying vec3 vObj; varying vec3 vWorld; varying vec2 vUv;
${HAPKE_GLSL}
// bilinear between texel centres (x wraps, y clamps); xy in texels, centre of texel i at i + 0.5
vec4 bilinear(sampler2D t, ivec2 size, vec2 xy) {
  vec2 f = xy - 0.5, b = floor(f), a = f - b;
  int x0 = int(b.x), y0 = int(b.y);
  x0 = x0 < 0 ? x0 + size.x : x0;
  int x1 = x0 + 1 >= size.x ? 0 : x0 + 1;
  int ya = clamp(y0, 0, size.y - 1), yb = clamp(y0 + 1, 0, size.y - 1);
  return mix(mix(texelFetch(t, ivec2(x0, ya), 0), texelFetch(t, ivec2(x1, ya), 0), a.x),
             mix(texelFetch(t, ivec2(x0, yb), 0), texelFetch(t, ivec2(x1, yb), 0), a.x), a.y);
}
void main() {
  vec3 up = normalize(vObj);
  float latDeg = degrees(asin(clamp(up.y, -1.0, 1.0)));
  float lonDeg = degrees(atan(-up.z, up.x));
  lonDeg = lonDeg < 0.0 ? lonDeg + 360.0 : lonDeg;
  vec3 n = up;
  if (uNormalMap > 0.5) {
    vec3 e = vec3(up.z, 0.0, -up.x);
    vec3 east = length(e) > 1e-6 ? normalize(e) : vec3(1.0, 0.0, 0.0), north = cross(up, east);
    vec3 t = texture2D(uNormal, vUv).xyz * 2.0 - 1.0;
    n = normalize(east * t.x + north * t.y + up * t.z);
  }
  vec3 nw = normalize(uRot * n), v = normalize(cameraPosition - vWorld);
  // near the limb a mapped slope can face away from the camera (cos e ≤ 0, r = 0, a black speck);
  // the real pixel would show terrain facing the viewer, so the normal is bent toward the view
  // until cos e ≈ 0.05 (an approximation; the geometric normal is never changed)
  float ce = dot(nw, v);
  if (ce < 0.05) nw = normalize(nw + (0.05 - ce) * v);
  vec4 p = bilinear(uParams, ivec2(360, 140), vec2(lonDeg, latDeg + 70.0));
  float hs = bilinear(uHs, ivec2(360, 140), vec2(lonDeg, latDeg + 70.0)).x;
  float r = hapkeReflectance(dot(nw, uSunDir), dot(nw, v), dot(uSunDir, v), p, hs);
  vec3 detail = vec3(1.0);
  if (uDetail > 0.5) detail = texture2D(uColor, vUv).rgb / max(bilinear(uMean, ivec2(360, 180), vec2(lonDeg, latDeg + 90.0)).x, 1e-3);
  gl_FragColor = vec4(uIrradiance * r * detail, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** the Moon backdrop with the Hapke shader; maps built by scripts/flight/build-moon-lro-maps.mts */
function HapkeMoon({ groupRef, materialRef }: { groupRef: MutableRefObject<THREE.Group | null>; materialRef: MutableRefObject<THREE.ShaderMaterial | null> }) {
  const [color, normal] = useLoader(THREE.TextureLoader, [`${LRO}lroc-color-4k.webp`, `${LRO}lola-normal-2k.webp`]);
  const bin = useLoader(THREE.FileLoader, `${LRO}moon-hapke-643nm.bin`, (l) => { (l as THREE.FileLoader).setResponseType("arraybuffer"); }) as unknown as ArrayBuffer;
  const material = useMemo(() => {
    color.colorSpace = THREE.SRGBColorSpace; normal.colorSpace = THREE.NoColorSpace;
    for (const t of [color, normal]) { t.anisotropy = 4; t.needsUpdate = true; }
    // float32: [w, b, c, Bs0] 360×140, hs 360×140, mean luminance 360×180 (rows south to north)
    const f = new Float32Array(bin), N = 360 * 140;
    const data = (a: Float32Array<ArrayBuffer>, h: number, fmt: THREE.PixelFormat) => {
      const t = new THREE.DataTexture(a, 360, h, fmt, THREE.FloatType); t.needsUpdate = true; return t;
    };
    return new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: color }, uNormal: { value: normal },
        uParams: { value: data(f.subarray(0, 4 * N), 140, THREE.RGBAFormat) },
        uHs: { value: data(f.subarray(4 * N, 5 * N), 140, THREE.RedFormat) },
        uMean: { value: data(f.subarray(5 * N, 5 * N + 360 * 180), 180, THREE.RedFormat) },
        uSunDir: { value: new THREE.Vector3(1, 0, 0) }, uIrradiance: { value: 0 }, uRot: { value: new THREE.Matrix3() },
        uDetail: { value: 1 }, uNormalMap: { value: 1 },
      },
      vertexShader: MOON_VERTEX, fragmentShader: MOON_FRAGMENT, depthTest: false, depthWrite: true,
    });
  }, [color, normal, bin]);
  useEffect(() => {
    materialRef.current = material;
    return () => { for (const k of ["uParams", "uHs", "uMean"]) (material.uniforms[k]!.value as THREE.Texture).dispose(); material.dispose(); };
  }, [material, materialRef]);
  return (
    <group ref={groupRef}>
      <mesh renderOrder={-2} material={material}>
        <sphereGeometry args={[1, 128, 64]} />
      </mesh>
    </group>
  );
}

function Backdrop({ url, groupRef, children }: { url: string; groupRef: MutableRefObject<THREE.Group | null>; children?: ReactNode }) {
  const map = useLoader(THREE.TextureLoader, url);
  useLayoutEffect(() => { map.colorSpace = THREE.SRGBColorSpace; map.needsUpdate = true; }, [map]);
  // unit sphere; three's sphere has its pole on +y and longitude 0 (texture u = 0.5) on +x
  return (
    <group ref={groupRef}>
      <mesh renderOrder={-2}>
        <sphereGeometry args={[1, 96, 48]} />
        <meshStandardMaterial map={map} roughness={1} metalness={0} depthTest={false} depthWrite />
      </mesh>
      {children}
    </group>
  );
}

const v3 = (a: readonly number[]) => new THREE.Vector3(a[0], a[1], a[2]);

function CloseUpScene({ data, timeSAt, view }: { data: OrionCloseUpData; timeSAt: () => number; view: CloseUpView }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const gl = useThree((s) => s.gl);
  const craft = useRef<THREE.Group | null>(null);
  const plume = useRef<PlumeHandle | null>(null);
  const light = useRef<THREE.DirectionalLight | null>(null);
  const moon = useRef<THREE.Group | null>(null);
  const earth = useRef<THREE.Group | null>(null);
  const moonMat = useRef<THREE.ShaderMaterial | null>(null);
  const last = useRef<Record<string, unknown>>({});
  const visible = useRef({ craft: true, backdrop: true, atmosphere: true, eclipse: false, zoom: null as null | [number, number] });
  const viewRef = useRef(view);
  viewRef.current = view;
  const atmosphere = useRef<THREE.Mesh | null>(null);
  const atmosphereMat = useMemo(() => createEarthAtmosphereMaterial(1), []);
  useEffect(() => () => atmosphereMat.dispose(), [atmosphereMat]);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), cam: new THREE.Vector3(), aim: new THREE.Vector3() }), []);

  /** put a unit backdrop sphere at its true direction and angular radius from the camera, in `basis` */
  const place = (g: THREE.Group | null, relKm: readonly number[], radiusKm: number, basis: THREE.Matrix4, far: boolean) => {
    if (!g) return;
    const d = v3(relKm).multiplyScalar(1000).sub(tmp.cam);
    const distM = d.length(), at = BACKDROP_M * (far ? 4 : 1);
    g.position.copy(tmp.cam).addScaledVector(d.normalize(), at);
    g.quaternion.setFromRotationMatrix(basis);
    const r = (radiusKm * 1000 * at) / distM;
    g.scale.setScalar(r);
    g.visible = visible.current.backdrop;
  };

  useFrame(() => {
    const t = timeSAt();
    const s = data.craftAt(t);
    if (!s || !craft.current) { if (craft.current) craft.current.visible = false; return; }
    const sun = data.bodyAt("sun", t).posKm, mo = data.bodyAt("moon", t);
    const sunRel = [sun[0]! - s.posKm[0]!, sun[1]! - s.posKm[1]!, sun[2]! - s.posKm[2]!];
    const att = orionAttitude(t, s.velKmPerSec, sunRel, data.burns);
    const X = v3(att.x), Y = v3(att.y), Z = v3(att.z);
    const earthView = viewRef.current === "earth";
    craft.current.visible = visible.current.craft && !earthView;
    craft.current.quaternion.setFromRotationMatrix(tmp.m.makeBasis(X, Y, Z));
    tmp.cam.set(0, 0, 0).addScaledVector(X, CAMERA_OFFSET_M[0]).addScaledVector(Y, CAMERA_OFFSET_M[1]).addScaledVector(Z, CAMERA_OFFSET_M[2]);
    camera.position.copy(tmp.cam);
    const moonRel = [mo.posKm[0]! - s.posKm[0]!, mo.posKm[1]! - s.posKm[1]!, mo.posKm[2]! - s.posKm[2]!];
    const earthDist = Math.hypot(s.posKm[0]!, s.posKm[1]!, s.posKm[2]!), earthAngRadius = Math.asin(Math.min(1, EARTH_RADIUS_KM / earthDist));
    const toEarth = v3(s.posKm).negate().normalize();
    let fov = 40;
    if (earthView) {
      // 美 11-b: look at Earth's centre with the Moon's centre below (up is away from it, across the view)
      const toMoon = v3(moonRel).normalize(), up = toMoon.addScaledVector(toEarth, -toMoon.dot(toEarth)).negate();
      camera.up.copy(up.lengthSq() > 1e-12 ? up.normalize() : Z);
      // aim a quarter of the field below Earth's centre, toward the Moon, so its horizon is in frame;
      // a debug zoom [offset rad toward up, fov deg] replaces both for the limb check
      const z = visible.current.zoom;
      fov = z?.[1] ?? Math.min(90, Math.max(6, 6 * THREE.MathUtils.radToDeg(earthAngRadius)));
      const tilt = z?.[0] ?? -THREE.MathUtils.degToRad(fov / 4);
      camera.lookAt(tmp.aim.copy(tmp.cam).addScaledVector(toEarth, Math.cos(tilt)).addScaledVector(camera.up, Math.sin(tilt)));
    } else {
      camera.up.copy(Z);
      camera.lookAt(tmp.aim.copy(X).multiplyScalar(AIM_X_M));
    }
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();

    const sunDist = Math.hypot(sunRel[0]!, sunRel[1]!, sunRel[2]!), irradiance = SUN_DISPLAY_IRRADIANCE * (AU_KM / sunDist) ** 2;
    // debug only: the Sun exactly behind Earth's centre, a synthetic eclipse the replay never reaches
    const sunDir = visible.current.eclipse ? toEarth.clone() : v3(sunRel).divideScalar(sunDist);
    if (light.current) {
      light.current.position.copy(sunDir).multiplyScalar(100);
      light.current.intensity = irradiance;
    }
    (atmosphereMat.uniforms.uSun!.value as THREE.Vector3).copy(sunDir);
    atmosphereMat.uniforms.uE!.value = irradiance;
    if (atmosphere.current) atmosphere.current.visible = visible.current.atmosphere;
    if (plume.current?.group) {
      plume.current.group.visible = att.burn !== null;
      plume.current.group.scale.set(1, PLUME.lengthM, 1);
      plume.current.setIntensity(att.burn ? PLUME.intensity : 0);
    }

    // Moon: longitude 0 (sphere +x) toward Earth, pole (sphere +y) on the orbit normal
    const mx = v3(mo.posKm).negate().normalize();
    const mn = v3(mo.posKm).cross(v3(mo.velKmPerSec)).normalize();
    const moonBasis = new THREE.Matrix4().makeBasis(mx, mn, new THREE.Vector3().crossVectors(mx, mn));
    // Earth: pole (sphere +y) on ICRF +z, longitude 0 turned by GMST from ICRF +x
    const gmst = THREE.MathUtils.degToRad(280.46061837 + 360.98564736629 * (t / 86400));
    const ex = new THREE.Vector3(Math.cos(gmst), Math.sin(gmst), 0);
    const earthBasis = new THREE.Matrix4().makeBasis(ex, new THREE.Vector3(0, 0, 1), new THREE.Vector3().crossVectors(ex, new THREE.Vector3(0, 0, 1)));
    const moonDist = Math.hypot(...moonRel), nearMoon = moonDist < earthDist;
    place(moon.current, moonRel, MOON_RADIUS_KM, moonBasis, !nearMoon);
    if (moonMat.current) {
      const u = moonMat.current.uniforms, ms = [sun[0]! - mo.posKm[0]!, sun[1]! - mo.posKm[1]!, sun[2]! - mo.posKm[2]!], msd = Math.hypot(...ms);
      (u.uSunDir!.value as THREE.Vector3).set(ms[0]! / msd, ms[1]! / msd, ms[2]! / msd);
      u.uIrradiance!.value = SUN_DISPLAY_IRRADIANCE * (AU_KM / msd) ** 2;
      (u.uRot!.value as THREE.Matrix3).setFromMatrix4(moonBasis);
    }
    place(earth.current, s.posKm.map((x) => -x), EARTH_RADIUS_KM, earthBasis, nearMoon);
    // the nearer body is drawn last so it covers the farther one
    const moonMesh = moon.current?.children[0], earthMesh = earth.current?.children[0];
    if (moonMesh) moonMesh.renderOrder = nearMoon ? -1 : -2;
    if (earthMesh) earthMesh.renderOrder = nearMoon ? -2 : -1;

    last.current = {
      tdbS: t, burn: att.burn?.id ?? null, plumeOn: att.burn !== null, view: viewRef.current, earthDistKm: earthDist, earthAngRadius,
      moonLimb: angle(toEarth.toArray(), moonRel) - Math.asin(Math.min(1, MOON_RADIUS_KM / moonDist)),
    };
  });

  /**
   * window.__orionCloseUpDebug for scripts/flight/orion-close-up-check.mts: state(); setCraftVisible;
   * setBackground(null = Moon and Earth on black, a colour = backdrop off, cleared to it);
   * craftScreenBox() = CSS-px [minX, minY, maxX, maxY] of the drawn model's projected vertices, plume excluded;
   * moon(detail, normalMap) switches the shader's colour detail and LOLA normals and returns what
   * moon-hapke-check.mts needs to ray-trace the Moon; earth(atmosphere, eclipse) does the same for
   * earthrise-check.mts (eclipse = the synthetic Sun-behind-Earth geometry)
   */
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__orionCloseUpDebug = {
      state: () => last.current,
      setCraftVisible: (v: boolean) => { visible.current.craft = v; },
      setBackground: (hex: number | null) => { visible.current.backdrop = hex === null; gl.setClearColor(hex ?? 0, 1); },
      craftScreenBox: () => {
        const box = [Infinity, Infinity, -Infinity, -Infinity], p = new THREE.Vector3(), plumeGroup = plume.current?.group;
        // world matrices are those of the last rendered frame
        craft.current?.traverseVisible((o) => {
          if (!(o instanceof THREE.Mesh) || o.parent === plumeGroup) return;
          const pos = o.geometry.getAttribute("position");
          for (let i = 0; i < pos.count; i++) {
            p.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).project(camera);
            const x = ((p.x + 1) / 2) * size.width, y = ((1 - p.y) / 2) * size.height;
            box[0] = Math.min(box[0]!, x); box[1] = Math.min(box[1]!, y); box[2] = Math.max(box[2]!, x); box[3] = Math.max(box[3]!, y);
          }
        });
        return box;
      },
      moon: (detail = true, normalMap = true) => moon.current && moonMat.current && Object.assign(moonMat.current.uniforms.uDetail!, { value: +detail })
        && Object.assign(moonMat.current.uniforms.uNormalMap!, { value: +normalMap }) && ({
        group: moon.current.matrixWorld.toArray(), camera: camera.matrixWorld.toArray(), projectionInverse: camera.projectionMatrixInverse.toArray(),
        sunDir: (moonMat.current.uniforms.uSunDir!.value as THREE.Vector3).toArray(), irradiance: moonMat.current.uniforms.uIrradiance!.value as number, exposure: gl.toneMappingExposure,
      }),
      earth: (atmosphereOn = true, eclipse = false, zoom: [number, number] | null = null) => { Object.assign(visible.current, { atmosphere: atmosphereOn, eclipse, zoom }); return earth.current && {
        group: earth.current.matrixWorld.toArray(), camera: camera.matrixWorld.toArray(), projectionInverse: camera.projectionMatrixInverse.toArray(),
        fov: camera.fov, sunDir: (atmosphereMat.uniforms.uSun!.value as THREE.Vector3).toArray(), irradiance: atmosphereMat.uniforms.uE!.value as number, exposure: gl.toneMappingExposure,
      }; },
    };
    return () => { delete (window as unknown as Record<string, unknown>).__orionCloseUpDebug; };
  }, [camera, size, gl, atmosphereMat]);

  return (
    <>
      <directionalLight ref={light} />
      <Suspense fallback={null}>
        <HapkeMoon groupRef={moon} materialRef={moonMat} />
        <Backdrop url="/textures/planets/earth.jpg" groupRef={earth}>
          <mesh ref={atmosphere} renderOrder={6} material={atmosphereMat}>
            <sphereGeometry args={[ATMOSPHERE_SHELL_SCALE, 128, 96]} />
          </mesh>
        </Backdrop>
      </Suspense>
      <Spacecraft ref={craft} plumeRef={plume} />
    </>
  );
}

/** the inset: canvas plus a one-line caption with the burn state */
export default function OrionCloseUp({ data, timeSAt, tdbS, view, onViewChange }: {
  data: OrionCloseUpData | null; timeSAt: () => number; tdbS: number; view: CloseUpView; onViewChange: (v: CloseUpView) => void;
}) {
  const burn = data?.burns.find((b) => tdbS >= b.startS && tdbS < b.endS) ?? null;
  return (
    <div className="absolute right-3 top-3 z-20 w-[380px] overflow-hidden rounded border border-white/10 bg-black max-lg:bottom-24 max-lg:top-auto max-lg:w-[min(46vw,260px)]"
      data-testid="orion-close-up">
      <div className="aspect-[3/2] w-full">
        {data ? (
          <Canvas
            camera={{ fov: 40, near: 0.5, far: 1e5 }}
            gl={{ antialias: true, alpha: false, preserveDrawingBuffer: true }}
            onCreated={({ gl }) => { gl.setClearColor(0x000000, 1); gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 0.96; }}
            data-testid="orion-close-up-canvas"
          >
            <CloseUpScene data={data} timeSAt={timeSAt} view={view} />
          </Canvas>
        ) : <div className="p-2 text-[11px] text-slate-400">正在准备 Orion 近景…</div>}
      </div>
      <div className="flex items-center gap-2 border-t border-white/10 px-2 py-1 text-[11px] text-slate-300" data-testid="orion-close-up-caption" data-burn={burn?.id ?? ""} data-view={view}>
        <span className="flex-1">
          {view === "earth" ? "从 Orion 看地球 · 视场按地球角径缩放" : `Orion 近景 · ${burn ? `主发动机点火：${burn.label}` : "主发动机未点火"} · 姿态为近似`}
        </span>
        <button type="button" className="rounded border border-white/20 px-1.5 hover:bg-white/10" data-testid="orion-close-up-view"
          onClick={() => onViewChange(view === "craft" ? "earth" : "craft")}>
          {view === "craft" ? "看地球" : "看飞船"}
        </button>
      </div>
    </div>
  );
}

const LIMB_LABEL = { earthrise: "地出", earthset: "地落", "shadow-entry": "进入地影", "shadow-exit": "离开地影" } as const;
/** UTC ≈ TDB − 69.184 s (TT − TAI = 32.184 s, 37 leap seconds; TDB − TT, under 2 ms, ignored) */
const utcLabel = (tdbS: number) => new Date(Date.UTC(2000, 0, 1, 12) + (tdbS - 69.184) * 1000).toISOString().slice(5, 16).replace("T", " ");

/** the panel's burn list: interval and the estimated Δv of each main-engine burn */
export function OrionBurnList({ data, onSeek }: { data: OrionCloseUpData | null; onSeek: (tdbS: number) => void }) {
  if (!data) return null;
  return (
    <div className="space-y-0.5" data-testid="orion-burns">
      <div className="text-slate-300">主发动机点火（近景显示尾焰的区间）</div>
      {data.burns.map((b) => (
        <div key={b.id} className="font-mono text-[11px]" data-burn-id={b.id} data-start-s={b.startS} data-end-s={b.endS}>
          {b.label} {(b.endS - b.startS).toFixed(1)} s · Δv {b.deltaVMPerSec.toFixed(1)} m/s
        </div>
      ))}
      <div className="pt-1 text-slate-300">从 Orion 看地球（点一项：跳到地落前或地出后 2 分钟，近景切到看地球）</div>
      {data.limbEvents.map((e) => (
        <button key={`${e.kind}-${e.tdbS}`} type="button" className="block font-mono text-[11px] hover:text-white" data-limb-event={e.kind} data-tdb-s={e.tdbS}
          onClick={() => onSeek(e.tdbS + (e.kind === "earthrise" || e.kind === "shadow-exit" ? 120 : -120))}>
          {LIMB_LABEL[e.kind]} {utcLabel(e.tdbS)} UTC
        </button>
      ))}
      <div className="text-[11px] text-slate-400">
        时长按 NASA 发动机记录。Δv 和推力方向是估计值：Horizons 档案点火前后两个节点的速度差，减去这段时间内地、月、日的引力积分。
        {data.opfAngleDeg !== null ? ` 去程近月点火的估计方向与 Codex 标定的方向相差 ${data.opfAngleDeg.toFixed(3)}°。` : ""}
        近景姿态：点火时机头沿估计的推力方向，其余时间沿速度方向；绕轴转角让太阳在机体 x–y 平面内。这些都是近似，档案里没有姿态。
      </div>
    </div>
  );
}
