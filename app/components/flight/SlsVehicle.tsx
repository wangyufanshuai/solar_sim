"use client";

/**
 * Roadmap 美 10-a: the SLS Block 1 launch stack for the /flight SLS ascent replay, in metres.
 *
 * Procedural cylinders and cones at the stations in slsStack.ts (rounded public dimensions, a
 * schematic and not a model of the hardware). From the bottom:
 * - two five-segment boosters with nozzles, aft skirts and nose cones;
 * - the core stage with four RS-25 bells;
 * - the launch vehicle stage adapter (LVSA) tapering to the ICPS;
 * - the ICPS with its RL10 bell, partly inside the LVSA;
 * - the Orion stage adapter;
 * - Orion (Spacecraft.tsx OrionBody, solar arrays folded) behind the spacecraft adapter fairing
 *   panels and the launch abort system's ogive fairing, abort motor and nose.
 * Same axis convention as Spacecraft.tsx: built along +Y (the thrust axis, nose up), inside a group
 * rotated −90° about Z so +Y is body +X, then `modelToBody`. y = 0 is the booster nozzle exit plane;
 * the whole stack is shifted down so the attached stack's lowest nozzle exit is at the trajectory
 * point (slsAnchorM).
 *
 * Staging and plumes follow slsStackState (slsStack.ts): a part is hidden from its separation event
 * on, and each engine's plume shows while that engine burns, intensity ∝ its share of the archived
 * thrust. Plume colours are a display choice by propellant:
 * - boosters (solid, aluminised): bright yellow-white;
 * - RS-25 and RL10 (hydrogen/oxygen): faint blue.
 * Not modelled:
 * - the motion of separated parts (no trajectory for them);
 * - Orion's solar array deployment (not in the event table);
 * - gimballing (every plume is drawn along the trajectory's thrust direction).
 */
import { useFrame } from "@react-three/fiber";
import { forwardRef, useEffect, useMemo, useRef, type MutableRefObject } from "react";
import * as THREE from "three";
import { ESM_LENGTH_M, OrionBody, createPlumeShells, disposePlumeShells, type PlumeLook, type PlumeShells } from "./Spacecraft";
import { SLS, slsAnchorM, type SlsPlume, type SlsStackState } from "./slsStack";

export type SlsHandle = {
  /** staging and plumes for `state`; `exhaust` is the exhaust direction in the +Y-built frame (null: −Y) */
  update: (state: SlsStackState, exhaust: THREE.Vector3 | null) => void;
};

const SOLID_PLUME: PlumeLook = { core: new THREE.Color(1.0, 0.93, 0.72), tail: new THREE.Color(1.0, 0.55, 0.22), gain: 1.6 };
const HYDROLOX_PLUME: PlumeLook = { core: new THREE.Color(0.78, 0.84, 1.0), tail: new THREE.Color(0.4, 0.45, 0.95), gain: 0.55 };
const REST_AXIS = new THREE.Vector3(0, -1, 0);
const OFF: SlsPlume = { intensity: 0, lengthM: 1 };

const CORE_ORANGE = "#c46a2c";
const WHITE = "#e8e8e4";
const GREY = "#9aa0a8";
const DARK = "#3a3d42";

function Engine({ shells, position, plumeRef }: { shells: PlumeShells; position: [number, number, number]; plumeRef: (g: THREE.Group | null) => void }) {
  return (
    <group position={position} ref={plumeRef} visible={false}>
      {shells.map((s, i) => <mesh key={i} geometry={s.geometry} material={s.material} renderOrder={8 + i} />)}
    </group>
  );
}

/** a frustum (or cylinder) from y0 (radius r0) to y1 (radius r1); `open` leaves the ends off */
function Frustum({ y0, y1, r0, r1, color, open = false, x = 0, z = 0, metal = 0.2 }: {
  y0: number; y1: number; r0: number; r1: number; color: string; open?: boolean; x?: number; z?: number; metal?: number;
}) {
  return (
    <mesh position={[x, (y0 + y1) / 2, z]}>
      <cylinderGeometry args={[r1, r0, y1 - y0, 48, 1, open]} />
      <meshStandardMaterial color={color} roughness={0.6} metalness={metal} side={open ? THREE.DoubleSide : THREE.FrontSide} />
    </mesh>
  );
}

type PartKey = "boosters" | "fairing" | "las" | "core" | "icps";

const SlsVehicle = forwardRef<
  THREE.Group,
  { vehicleRef: MutableRefObject<SlsHandle | null>; modelToBody?: readonly [number, number, number, number] }
>(function SlsVehicle({ vehicleRef, modelToBody = [0, 0, 0, 1] }, ref) {
  const plumes = useMemo(() => ({
    booster: createPlumeShells(SLS.booster.nozzleExitRadius, SOLID_PLUME),
    rs25: createPlumeShells(SLS.rs25.exitRadius, HYDROLOX_PLUME),
    rl10: createPlumeShells(SLS.icps.nozzleExitRadius, HYDROLOX_PLUME),
  }), []);
  useEffect(() => () => { Object.values(plumes).forEach(disposePlumeShells); }, [plumes]);

  const parts = useRef<Record<PartKey, THREE.Group | null>>({ boosters: null, fairing: null, las: null, core: null, icps: null });
  const anchor = useRef<THREE.Group | null>(null);
  const engines = useRef<{ booster: THREE.Group[]; rs25: THREE.Group[]; rl10: THREE.Group[] }>({ booster: [], rs25: [], rl10: [] });

  useEffect(() => {
    const q = new THREE.Quaternion();
    const show = (groups: THREE.Group[], shells: PlumeShells, p: SlsPlume) => {
      for (const s of shells) s.material.uniforms.uIntensity.value = p.intensity;
      for (const g of groups) {
        g.visible = p.intensity > 0;
        g.scale.set(1, p.lengthM, 1);
        g.quaternion.copy(q);
      }
    };
    vehicleRef.current = {
      update: (state, exhaust) => {
        for (const key of ["boosters", "fairing", "las", "core", "icps"] as const) {
          const g = parts.current[key];
          if (g) g.visible = state.attached[key];
        }
        anchor.current?.position.set(0, -slsAnchorM(state.attached), 0);
        if (exhaust) q.setFromUnitVectors(REST_AXIS, exhaust); else q.identity();
        show(engines.current.booster, plumes.booster, state.attached.boosters ? state.booster : OFF);
        show(engines.current.rs25, plumes.rs25, state.attached.core ? state.rs25 : OFF);
        show(engines.current.rl10, plumes.rl10, state.attached.icps ? state.rl10 : OFF);
      },
    };
    return () => { vehicleRef.current = null; };
  }, [vehicleRef, plumes]);

  useFrame((s) => {
    for (const shells of Object.values(plumes)) for (const sh of shells) sh.material.uniforms.uTime.value = s.clock.elapsedTime;
  });

  const collect = (list: THREE.Group[], i: number) => (g: THREE.Group | null) => { if (g) list[i] = g; };
  const part = (key: PartKey) => (g: THREE.Group | null) => { parts.current[key] = g; };
  const b = SLS.booster, c = SLS.core, r = SLS.rs25, l = SLS.lvsa, ic = SLS.icps, o = SLS.osa, f = SLS.fairing, las = SLS.las;
  const rs25At: [number, number][] = [[r.offset, r.offset], [-r.offset, r.offset], [r.offset, -r.offset], [-r.offset, -r.offset]];

  return (
    <group ref={ref}>
      <group quaternion={modelToBody as [number, number, number, number]}>
      <group rotation={[0, 0, -Math.PI / 2]}>
      <group ref={anchor}>
        {/* boosters at ±X: nozzle, aft skirt, case, nose cone */}
        <group ref={part("boosters")}>
          {[b.axisOffset, -b.axisOffset].map((x, i) => (
            <group key={x}>
              <Frustum x={x} y0={0} y1={b.nozzleTop} r0={b.nozzleExitRadius} r1={0.6} color={DARK} open metal={0.6} />
              <Frustum x={x} y0={b.nozzleTop} y1={b.skirtTop} r0={b.skirtRadius} r1={b.radius} color={WHITE} />
              <Frustum x={x} y0={b.skirtTop} y1={b.caseTop} r0={b.radius} r1={b.radius} color={WHITE} />
              <Frustum x={x} y0={b.caseTop} y1={b.tip} r0={b.radius} r1={0.25} color={WHITE} />
              <Engine shells={plumes.booster} position={[x, 0, 0]} plumeRef={collect(engines.current.booster, i)} />
            </group>
          ))}
        </group>
        {/* core stage, RS-25 bells and the LVSA (which stays with the core stage) */}
        <group ref={part("core")}>
          <Frustum y0={c.bottom} y1={c.top} r0={c.radius} r1={c.radius} color={CORE_ORANGE} metal={0.05} />
          {rs25At.map(([x, z], i) => (
            <group key={i}>
              <Frustum x={x} z={z} y0={0} y1={r.length} r0={r.exitRadius} r1={0.45} color={DARK} open metal={0.6} />
              <Engine shells={plumes.rs25} position={[x, 0, z]} plumeRef={collect(engines.current.rs25, i)} />
            </group>
          ))}
          <Frustum y0={l.bottom} y1={l.top} r0={c.radius} r1={l.topRadius} color={WHITE} />
        </group>
        {/* ICPS, its RL10 bell and the Orion stage adapter */}
        <group ref={part("icps")}>
          <Frustum y0={ic.nozzleBottom} y1={ic.bottom} r0={ic.nozzleExitRadius} r1={0.35} color={DARK} open metal={0.6} />
          <Frustum y0={ic.bottom} y1={ic.top} r0={ic.radius} r1={ic.radius} color={WHITE} />
          <Frustum y0={o.bottom} y1={o.top} r0={ic.radius} r1={o.topRadius} color={GREY} />
          <Engine shells={plumes.rl10} position={[0, ic.nozzleBottom, 0]} plumeRef={collect(engines.current.rl10, 0)} />
        </group>
        {/* Orion: service module bottom on the stage adapter */}
        <group position={[0, SLS.orionServiceModuleBottom + ESM_LENGTH_M, 0]}>
          <OrionBody wings={false} />
        </group>
        <group ref={part("fairing")}>
          <Frustum y0={f.bottom} y1={f.top} r0={f.radius} r1={f.radius} color={WHITE} />
        </group>
        <group ref={part("las")}>
          <Frustum y0={las.fairingBottom} y1={las.fairingTop} r0={f.radius} r1={las.motorRadius} color={WHITE} />
          <Frustum y0={las.fairingTop} y1={las.motorTop} r0={las.motorRadius} r1={las.motorRadius} color={WHITE} />
          <Frustum y0={las.motorTop} y1={las.tip} r0={las.motorRadius} r1={0.12} color={DARK} />
        </group>
      </group>
      </group>
      </group>
    </group>
  );
});

export default SlsVehicle;
