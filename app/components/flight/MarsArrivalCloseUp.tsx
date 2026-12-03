"use client";

/**
 * Roadmap 美 12-a: a 3D close-up inset for the near-Mars view of /flight/mars, aimed at the capture burn.
 *
 * Its own small canvas, in kilometres, with the camera at the craft (the origin) and ICRF axes:
 * - Camera: on board, looking at the horizon straight ahead (horizonFrame in marsArrival.ts: the
 *   velocity relative to Mars with its radial part removed, tilted down to the grazing ray), raised by
 *   a fifth of the vertical field so the limb sits below the centre with the sky above it; 30° vertical
 *   field. The 2028 craft is a hypothetical design with no shape, so none is drawn.
 * - Mars: a sphere of 3389.5 km (the A11 profile's ground radius) at −r, r being the craft's position
 *   from the Mars system barycentre in Codex's playback; Mars's centre is taken to be that barycentre,
 *   an approximation of about 0.2 m (Phobos and Deimos move it by m·a/M). 512 × 256 segments, so the
 *   polygon lies within 0.07 km of the sphere at the limb. Surface: /atlas-lite/textures/planets/mars.jpg on
 *   three's standard material at roughness 1, oriented by the IAU 2009 rotation model (marsBodyBasis),
 *   with the map's longitude 0 assumed at its centre column, as for earth.jpg.
 * - Light: one directional light along the Sun direction from the craft, SUN_DISPLAY_IRRADIANCE ·
 *   (1 AU / r☉)², ACES tone mapping at the /flight exposure, no ambient term (as OrionCloseUp.tsx).
 * - Atmosphere: Codex's single-scattering shell (createAtmosphereShellMaterial in
 *   app/lib/earthAtmosphere.ts, imported unchanged) with A11's Mars profile (CO2 Rayleigh scaled from
 *   Earth by surface pressure, a 12 km exponential dust layer; a11AtmosphereReference.ts), lit by the
 *   same Sun direction and irradiance. Its stated approximations apply: single scattering, the surface
 *   is not dimmed by the path transmittance, no penumbra.
 * - Plume: none; the burn is on the caption (the craft has no model to attach it to).
 * - 美 12-b, Phobos and Deimos: triaxial ellipsoids at the positions and axes of marsMoons.ts (fitted
 *   mean elements and synchronous rotation, approximations), on three's Lambert material with albedo
 *   0.07 under the same light. In Mars's umbra (a cylinder of Mars's radius behind Mars, no penumbra,
 *   an approximation) the albedo is set to 0. The target toggle aims the camera at a moon with a
 *   vertical field of 5 × its long radius's angular size (0.05°–30°), "up" as for the horizon.
 *   Optional display compensation applies +2 EV to the selected, non-eclipsed moon's outgoing light
 *   before tone mapping; the lighting inputs, albedo and global exposure stay unchanged.
 * Dev hook: window.__marsCloseUpDebug.
 */
import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { A11_ATMOSPHERE_PROFILES } from "../../lib/a11AtmosphereReference";
import { createAtmosphereShellMaterial } from "../../lib/earthAtmosphere";
import { SUN_DISPLAY_IRRADIANCE } from "../../lib/sunPhotosphereMaterial";
import { horizonFrame, MARS_RADIUS_KM, marsBodyBasis, type Vec3 } from "./marsArrival";
import { MARS_MOONS, moonAxes, moonPositionKm, type MarsMoon } from "./marsMoons";
import { craftState, marsCentredKm, type EarthMarsPlayback, type MarsData } from "./marsMission";

const AU_KM = 149_597_870.7;
export const MARS_PROFILE = A11_ATMOSPHERE_PROFILES.find((p) => p.id === "mars")!;
const FOV_DEG = 30;
/** beyond this distance from Mars the inset shows a note instead of the scene */
const MAX_RANGE_KM = 200_000;

const v3 = (a: readonly number[]) => new THREE.Vector3(a[0], a[1], a[2]);
type Target = "horizon" | MarsMoon["id"];
const TARGETS: { id: Target; label: string }[] = [{ id: "horizon", label: "地平线" }, ...MARS_MOONS.map((m) => ({ id: m.id, label: m.label }))];

/** the moon relative to the craft, km, its distance, and whether its centre is in Mars's umbra cylinder */
export function moonFromCraft(m: MarsMoon, r: Vec3, sunDir: Vec3, t: number) {
  const p = moonPositionKm(m, t), rel = [p[0] - r[0], p[1] - r[1], p[2] - r[2]] as const;
  const along = p[0] * sunDir[0] + p[1] * sunDir[1] + p[2] * sunDir[2];
  const off = Math.hypot(p[0] - along * sunDir[0], p[1] - along * sunDir[1], p[2] - along * sunDir[2]);
  return { rel, dist: Math.hypot(...rel), inUmbra: along < 0 && off < MARS_RADIUS_KM };
}

/** the craft's Mars-centred position and velocity (central difference over 1 s) and its Sun direction */
export function arrivalState(pb: EarthMarsPlayback, data: MarsData, t: number) {
  const s = craftState(pb, data, t);
  const a = marsCentredKm(craftState(pb, data, t - 0.5)), b = marsCentredKm(craftState(pb, data, t + 0.5));
  const r = marsCentredKm(s), v: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const sunDist = Math.hypot(...s.helioPosKm);
  return { s, r, v, sunDir: s.helioPosKm.map((x) => -x / sunDist) as unknown as Vec3, irradiance: SUN_DISPLAY_IRRADIANCE * (AU_KM / sunDist) ** 2 };
}

function MarsSphere({ groupRef, children }: { groupRef: React.RefObject<THREE.Group | null>; children?: React.ReactNode }) {
  const map = useLoader(THREE.TextureLoader, "/atlas-lite/textures/planets/mars.jpg");
  useLayoutEffect(() => { map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4; map.needsUpdate = true; }, [map]);
  // three's sphere: pole on +y, longitude 0 (u = 0.5) on +x
  return (
    <group ref={groupRef}>
      <mesh>
        <sphereGeometry args={[MARS_RADIUS_KM, 512, 256]} />
        <meshStandardMaterial map={map} roughness={1} metalness={0} />
      </mesh>
      {children}
    </group>
  );
}

function Scene({ pb, data, timeSAt, targetAt, displayCompensationAt, setTarget }: { pb: EarthMarsPlayback; data: MarsData; timeSAt: () => number; targetAt: () => Target; displayCompensationAt: () => boolean; setTarget: (t: Target) => void }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const gl = useThree((s) => s.gl);
  const mars = useRef<THREE.Group | null>(null);
  const shell = useRef<THREE.Mesh | null>(null);
  const light = useRef<THREE.DirectionalLight | null>(null);
  const last = useRef<Record<string, unknown>>({});
  const atmosphereOn = useRef(true);
  const moonsOn = useRef(true);
  const moonMeshes = useRef<(THREE.Mesh | null)[]>([]);
  const moonDisplayGains = useMemo(() => MARS_MOONS.map(() => ({ value: 1 })), []);
  const moonMaterials = useMemo(() => MARS_MOONS.map((_, i) => {
    const moonMaterial = new THREE.MeshLambertMaterial();
    moonMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uMoonDisplayGain = moonDisplayGains[i]!;
      shader.fragmentShader = `uniform float uMoonDisplayGain;\n${shader.fragmentShader}`;
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        "outgoingLight *= uMoonDisplayGain;\n#include <opaque_fragment>",
      );
    };
    moonMaterial.customProgramCacheKey = () => "mars-moon-display-compensation";
    return moonMaterial;
  }), [moonDisplayGains]);
  useEffect(() => () => moonMaterials.forEach((m) => m.dispose()), [moonMaterials]);
  const material = useMemo(() => createAtmosphereShellMaterial(MARS_RADIUS_KM, MARS_PROFILE), []);
  useEffect(() => () => material.dispose(), [material]);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), aim: new THREE.Vector3() }), []);

  useFrame(() => {
    const t = timeSAt();
    const { s, r, v, sunDir, irradiance } = arrivalState(pb, data, t);
    const f = horizonFrame(r, v);
    const moons = MARS_MOONS.map((m) => moonFromCraft(m, r, sunDir, t));
    const target = targetAt(), compensate = displayCompensationAt();
    MARS_MOONS.forEach((m, i) => {
      moonDisplayGains[i]!.value = compensate && m.id === target && !moons[i]!.inUmbra ? 4 : 1;
      const mesh = moonMeshes.current[i];
      if (!mesh) return;
      const { long, mid, short } = moonAxes(m, t);
      mesh.position.copy(v3(moons[i]!.rel));
      mesh.quaternion.setFromRotationMatrix(tmp.m.makeBasis(v3(long), v3(mid), v3(short)));
      mesh.scale.set(...m.radiiKm);
      mesh.visible = moonsOn.current;
      moonMaterials[i]!.color.setScalar(moons[i]!.inUmbra ? 0 : m.albedo);
    });
    camera.position.set(0, 0, 0);
    camera.up.copy(v3(f.up));
    const k = MARS_MOONS.findIndex((m) => m.id === target);
    let fov = FOV_DEG;
    if (k >= 0) {
      camera.lookAt(v3(moons[k]!.rel));
      fov = Math.min(30, Math.max(0.05, 5 * THREE.MathUtils.radToDeg(Math.asin(MARS_MOONS[k]!.radiiKm[0] / moons[k]!.dist))));
    } else {
      const tilt = THREE.MathUtils.degToRad(FOV_DEG / 5);
      camera.lookAt(tmp.aim.copy(v3(f.tangent)).multiplyScalar(Math.cos(tilt)).addScaledVector(v3(f.up), Math.sin(tilt)));
    }
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
    if (mars.current) {
      mars.current.position.set(-r[0], -r[1], -r[2]);
      const { pole, primeMeridian } = marsBodyBasis(t);
      const x = v3(primeMeridian), y = v3(pole);
      mars.current.quaternion.setFromRotationMatrix(tmp.m.makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)));
    }
    if (light.current) { light.current.position.copy(v3(sunDir)).multiplyScalar(1e4); light.current.intensity = irradiance; }
    (material.uniforms.uSun!.value as THREE.Vector3).copy(v3(sunDir));
    material.uniforms.uE!.value = irradiance;
    if (shell.current) shell.current.visible = atmosphereOn.current;
    const rn = Math.hypot(...r);
    last.current = {
      tdbS: t, legId: s.legId, thrustN: s.thrustN, altitudeKm: rn - MARS_RADIUS_KM, distanceKm: rn, angularRadius: f.angularRadius,
      sunZenithDeg: THREE.MathUtils.radToDeg(Math.acos(Math.max(-1, Math.min(1, -v3(f.nadir).dot(v3(sunDir)))))),
      target: targetAt(), moons: MARS_MOONS.map((m, i) => ({ id: m.id, distKm: moons[i]!.dist, inUmbra: moons[i]!.inUmbra })),
    };
  });

  /**
   * window.__marsCloseUpDebug for scripts/flight/mars-limb-check.mts: state(); mars(atmosphereOn)
   * switches the shell and returns the matrices, the Sun direction and irradiance of the last frame;
   * moons(on) shows or hides the moons; target(t) aims the camera
   */
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__marsCloseUpDebug = {
      state: () => last.current,
      moons: (on = true) => { moonsOn.current = on; },
      target: (t: Target) => setTarget(t),
      mars: (on = true) => {
        atmosphereOn.current = on;
        return mars.current && {
          group: mars.current.matrixWorld.toArray(), camera: camera.matrixWorld.toArray(), projectionInverse: camera.projectionMatrixInverse.toArray(),
          fov: camera.fov, sunDir: (material.uniforms.uSun!.value as THREE.Vector3).toArray(), irradiance: material.uniforms.uE!.value as number,
          exposure: gl.toneMappingExposure,
        };
      },
    };
    return () => { delete (window as unknown as Record<string, unknown>).__marsCloseUpDebug; };
  }, [camera, gl, material, setTarget]);

  return (
    <>
      <directionalLight ref={light} />
      <Suspense fallback={null}>
        <MarsSphere groupRef={mars}>
          <mesh ref={shell} renderOrder={6} material={material}>
            <sphereGeometry args={[(MARS_RADIUS_KM * MARS_PROFILE.topRadiusKm) / MARS_PROFILE.groundRadiusKm, 256, 128]} />
          </mesh>
        </MarsSphere>
      </Suspense>
      {MARS_MOONS.map((m, i) => (
        <mesh key={m.id} ref={(el) => { moonMeshes.current[i] = el; }} material={moonMaterials[i]}>
          <sphereGeometry args={[1, 96, 48]} />
        </mesh>
      ))}
    </>
  );
}

/** the inset: canvas and a caption with the burn state and altitude */
export default function MarsArrivalCloseUp({ pb, data, timeS }: { pb: EarthMarsPlayback; data: MarsData; timeS: number }) {
  const clock = useRef(timeS);
  clock.current = timeS;
  const [target, setTarget] = useState<Target>("horizon");
  const targetRef = useRef(target);
  targetRef.current = target;
  const [displayCompensation, setDisplayCompensation] = useState(false);
  const displayCompensationRef = useRef(displayCompensation);
  displayCompensationRef.current = displayCompensation;
  const st = arrivalState(pb, data, timeS);
  const moon = MARS_MOONS.find((m) => m.id === target);
  const moonView = moon ? moonFromCraft(moon, st.r, st.sunDir, timeS) : null;
  const rn = Math.hypot(...st.r), burning = st.s.legId === "mars-capture" && st.s.thrustN > 0;
  return (
    <div className="mt-2 w-[420px] overflow-hidden rounded border border-white/10 bg-black max-lg:w-full" data-testid="mars-close-up">
      <div className="aspect-[3/2] w-full">
        {rn < MAX_RANGE_KM ? (
          <Canvas
            camera={{ fov: FOV_DEG, near: 1, far: 1e5 }}
            gl={{ antialias: true, alpha: false, preserveDrawingBuffer: true }}
            onCreated={({ gl }) => { gl.setClearColor(0x000000, 1); gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 0.96; }}
            data-testid="mars-close-up-canvas"
          >
            <Scene pb={pb} data={data} timeSAt={() => clock.current} targetAt={() => targetRef.current} displayCompensationAt={() => displayCompensationRef.current} setTarget={setTarget} />
          </Canvas>
        ) : (
          <div className="p-2 text-[11px] text-slate-400">航天器距火星 {Math.round(rn).toLocaleString("en-US")} km，近景在 {MAX_RANGE_KM.toLocaleString("en-US")} km 以内显示</div>
        )}
      </div>
      <div className="border-t border-white/10 px-2 py-1 text-[11px] text-slate-300" data-testid="mars-close-up-caption" data-burn={burning ? "capture" : ""}>
        <div className="mb-1 inline-grid grid-flow-col gap-1" role="group" aria-label="近景对准">
          {TARGETS.map((o) => (
            <button key={o.id} type="button" aria-pressed={target === o.id} onClick={() => setTarget(o.id)} data-close-up-target={o.id}
              className={`rounded border px-1.5 text-[11px] ${target === o.id ? "border-cyan-300/70 bg-cyan-300/15 text-cyan-100" : "border-white/15 text-slate-300 hover:border-white/30"}`}>
              {o.label}
            </button>
          ))}
        </div>
        <label className={`ml-2 inline-flex items-center gap-1 ${target === "horizon" ? "text-slate-500" : "text-slate-300"}`}>
          <input type="checkbox" checked={displayCompensation} disabled={target === "horizon"}
            onChange={(e) => setDisplayCompensation(e.target.checked)} data-testid="moon-display-compensation" />
          显示补偿
        </label>
        <div>
          机载视角，{moon && moonView ? `对准${moon.label}（距 ${Math.round(moonView.dist).toLocaleString("en-US")} km${moonView.inUmbra ? "，在火星本影中" : ""}）` : "看正前方地平线"} · {burning ? "捕获点火中" : "主发动机未点火"} · 高度 {Math.round(rn - MARS_RADIUS_KM).toLocaleString("en-US")} km
        </div>
        <div className="text-slate-400">大气为 A11 火星参数的单次散射（CO₂ 加尘埃层，近似）；地表贴图朝向按 IAU 2009 自转模型；假想航天器没有外形，不画。火卫一、火卫二为 IAU 尺寸的三轴椭球，位置用拟合平均根数（近似，捕获窗口内对 Horizons 误差 ≤ 6.2 km），同步自转，无表面细节。</div>
      </div>
    </div>
  );
}
