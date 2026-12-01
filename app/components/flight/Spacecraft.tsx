"use client";

/**
 * Roadmap F3 / C4: the /flight spacecraft and its engine plume, in metres.
 *
 * Crew module: the NASA 3D Resources Orion capsule mesh (crewModuleModel.ts: manifest entry,
 * SHA-256 check, feet → metres, creased normals, heat shield / backshell vertex colours). Until it
 * has loaded, or when it fails, a placeholder truncated cone (Ø 5.0 m, 3.3 m) stands in.
 * Everything else is schematic, at roughly Orion + ESM proportions, not a model of the vehicle:
 * crew module adapter a frustum (Ø 4.1 → 4.4 m, 0.5 m) with the heat shield resting on it, service module a
 * cylinder (Ø 4.1 m, 4.0 m), four 7 m × 2 m solar array wings in an X (≈ 18 m span), main engine
 * bell 1.2 m.
 *
 * Model axes: +X is the nose, the main engine thrusts along +X and its plume leaves along −X. The
 * contract's nominal thrust axis (`thrustAxisBody`, default +X) may differ; `modelToBody` is the
 * fixed rotation that puts the model's +X on it (spacecraftDisplay.modelToBodyQuaternion). The
 * caller places the returned group at the craft's render-origin-relative position, sets its
 * quaternion to the scene attitude and its scale to metres → scene units (× the display
 * magnification, if on).
 *
 * Plume (exhaustPlumeMaterial.ts, a display mapping): two coaxial open cones from the nozzle exit,
 * a narrow core and a wide, fainter outer shell, both scaled along the axis to the plume length.
 * While the plume is on, the engine bell gets an emissive term ∝ the plume intensity — also a
 * display mapping (a hot nozzle extension glows during a burn), not a thermal model.
 */
import { useFrame } from "@react-three/fiber";
import { forwardRef, useEffect, useMemo, useState, type MutableRefObject } from "react";
import * as THREE from "three";
import { createExhaustPlumeMaterial } from "../../effects/exhaustPlumeMaterial";
import { loadCrewModule } from "./crewModuleModel";
import { PLUME_REF_LENGTH_M } from "./spacecraftDisplay";

/** largest extent of the model (solar array tip to tip), metres */
export const CRAFT_SPAN_M = 18.1;
export const ESM_LENGTH_M = 4.0;
const ESM_RADIUS_M = 2.05;
/**
 * crew module adapter: from the service module's top to the heat-shield bottom. Narrower than the
 * heat shield so the two surfaces never coincide (an adapter top at the shoulder's radius and
 * height z-fought with the mesh). Open-ended, so no cap coincides with the heat shield's flat
 * centre.
 */
const CMA_HEIGHT_M = 0.5;
const CMA_TOP_RADIUS_M = 2.2;
/** the heat shield's flat centre sits this far above the adapter's open top (no coincident faces) */
const CM_GAP_M = 0.02;
const NOZZLE_LENGTH_M = 1.2;
const NOZZLE_EXIT_RADIUS_M = 0.6;
/** plume shells: far-end radius growth (× reference length), length fraction, gain */
const PLUME_SHELLS = [
  { spread: 0.1, length: 0.6, gain: 1.4 },
  { spread: 0.38, length: 1.0, gain: 0.45 },
] as const;
/** bell emissive per unit plume intensity (display) */
const NOZZLE_GLOW = 0.3;

export type PlumeHandle = { group: THREE.Group | null; setIntensity: (i: number) => void };

/** propellant look of a plume (display): colour at the nozzle and at the far end, gain × the shell gains */
export type PlumeLook = { core: THREE.ColorRepresentation; tail: THREE.ColorRepresentation; gain: number };

/**
 * unit-length open cone: nozzle (uv.y = 1) at y = 0, far end (uv.y = 0) at y = −length. Radii scale
 * with the nozzle exit radius (Orion's 0.6 m gives the original cones).
 */
function plumeShellGeometry(spread: number, length: number, exitRadiusM: number) {
  const k = exitRadiusM / NOZZLE_EXIT_RADIUS_M;
  const g = new THREE.CylinderGeometry(exitRadiusM, k * (NOZZLE_EXIT_RADIUS_M + spread * PLUME_REF_LENGTH_M), length, 48, 24, true);
  g.translate(0, -length / 2, 0);
  return g;
}

/** the two plume shells for a nozzle of exit radius `exitRadiusM`; dispose with disposePlumeShells */
export function createPlumeShells(exitRadiusM = NOZZLE_EXIT_RADIUS_M, look?: PlumeLook) {
  return PLUME_SHELLS.map((s) => {
    const material = createExhaustPlumeMaterial();
    material.uniforms.uGain.value = s.gain * (look?.gain ?? 1);
    if (look) {
      material.uniforms.uCore.value.set(look.core);
      material.uniforms.uTail.value.set(look.tail);
    }
    return { geometry: plumeShellGeometry(s.spread, s.length, exitRadiusM), material };
  });
}
export type PlumeShells = ReturnType<typeof createPlumeShells>;
export const disposePlumeShells = (shells: PlumeShells) => shells.forEach((s) => { s.geometry.dispose(); s.material.dispose(); });

/**
 * Orion crew module, adapter, service module and main engine bell in the +Y-built frame: service
 * module from y = −4 to 0, crew module above, engine bell exit at y = −5.2. The four solar array
 * wings are optional (folded inside the fairing on the launch stack).
 */
export function OrionBody({ nozzleMaterial, wings = true }: { nozzleMaterial?: THREE.Material; wings?: boolean }) {
  const [crewGeometry, setCrewGeometry] = useState<THREE.BufferGeometry | null>(null);
  useEffect(() => {
    let live = true;
    void loadCrewModule().then((g) => { if (live) setCrewGeometry(g); });
    return () => { live = false; };
  }, []);
  const wingAngles = useMemo(() => [45, 135, 225, 315].map((deg) => (deg * Math.PI) / 180), []);

  return (
    <>
      {crewGeometry ? (
        // crew module mesh: its heat-shield bottom (y = 0) on top of the adapter
        <mesh geometry={crewGeometry} position={[0, CMA_HEIGHT_M + CM_GAP_M, 0]}>
          <meshStandardMaterial vertexColors roughness={0.5} metalness={0.2} />
        </mesh>
      ) : (
        // placeholder crew module: base on the adapter, nose 3.3 m above it
        <mesh position={[0, CMA_HEIGHT_M + 1.65, 0]}>
          <cylinderGeometry args={[0.9, 2.5, 3.3, 48]} />
          <meshStandardMaterial color="#d9dde2" roughness={0.55} metalness={0.15} />
        </mesh>
      )}
      {/* crew module adapter */}
      <mesh position={[0, CMA_HEIGHT_M / 2, 0]}>
        <cylinderGeometry args={[CMA_TOP_RADIUS_M, ESM_RADIUS_M, CMA_HEIGHT_M, 48, 1, true]} />
        <meshStandardMaterial color="#a9aeb6" roughness={0.6} metalness={0.3} />
      </mesh>
      {/* service module */}
      <mesh position={[0, -ESM_LENGTH_M / 2, 0]}>
        <cylinderGeometry args={[ESM_RADIUS_M, ESM_RADIUS_M, ESM_LENGTH_M, 48]} />
        <meshStandardMaterial color="#b9bec6" roughness={0.6} metalness={0.3} />
      </mesh>
      {/* engine bell */}
      <mesh position={[0, -ESM_LENGTH_M - NOZZLE_LENGTH_M / 2, 0]} material={nozzleMaterial}>
        <cylinderGeometry args={[0.3, NOZZLE_EXIT_RADIUS_M, NOZZLE_LENGTH_M, 32, 1, true]} />
        {nozzleMaterial ? null : <meshStandardMaterial color="#55585e" roughness={0.4} metalness={0.7} side={THREE.DoubleSide} />}
      </mesh>
      {/* solar array wings at the service module's mid-length */}
      {wings ? wingAngles.map((a) => (
        <group key={a} position={[0, -ESM_LENGTH_M / 2, 0]} rotation={[0, a, 0]}>
          <mesh position={[ESM_RADIUS_M + 3.5, 0, 0]}>
            <boxGeometry args={[7, 0.05, 2]} />
            <meshStandardMaterial color="#1d2b55" roughness={0.35} metalness={0.5} />
          </mesh>
        </group>
      )) : null}
    </>
  );
}

/**
 * The model is built along +Y (three's cylinder axis) inside a group rotated −90° about Z, which
 * maps +Y onto body +X.
 */
const Spacecraft = forwardRef<
  THREE.Group,
  { plumeRef: MutableRefObject<PlumeHandle | null>; modelToBody?: readonly [number, number, number, number] }
>(function Spacecraft({ plumeRef, modelToBody = [0, 0, 0, 1] }, ref) {
  const shells = useMemo(() => createPlumeShells(), []);
  const nozzleMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#55585e", roughness: 0.4, metalness: 0.7, side: THREE.DoubleSide, emissive: new THREE.Color("#e2541f"), emissiveIntensity: 0 }),
    [],
  );
  useEffect(() => () => {
    disposePlumeShells(shells);
    nozzleMaterial.dispose();
  }, [shells, nozzleMaterial]);

  useFrame((state) => {
    for (const s of shells) s.material.uniforms.uTime.value = state.clock.elapsedTime;
  });

  return (
    <group ref={ref}>
      <group quaternion={modelToBody as [number, number, number, number]}>
      <group rotation={[0, 0, -Math.PI / 2]}>
        <OrionBody nozzleMaterial={nozzleMaterial} />
        <group
          position={[0, -ESM_LENGTH_M - NOZZLE_LENGTH_M, 0]}
          ref={(g) => {
            plumeRef.current = {
              group: g,
              setIntensity: (i) => {
                for (const s of shells) s.material.uniforms.uIntensity.value = i;
                nozzleMaterial.emissiveIntensity = NOZZLE_GLOW * i;
              },
            };
          }}
          visible={false}
        >
          {shells.map((s, i) => <mesh key={i} geometry={s.geometry} material={s.material} renderOrder={8 + i} />)}
        </group>
      </group>
      </group>
    </group>
  );
});

export default Spacecraft;
