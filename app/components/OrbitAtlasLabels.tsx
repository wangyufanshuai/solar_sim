"use client";

import { PostV594CdpSoakHtml as Html } from "../lib/v594CdpSoakSurface";
import { useFrame, useThree } from "@react-three/fiber";
import { useMemo, useRef, type MutableRefObject } from "react";
import * as THREE from "three";
import { SOLAR_SYSTEM_BODIES } from "../data/planetsJ2000";
import {
  mapOrbitAtlasPositionAu,
  orbitAtlasBodyDisplayRadius,
  ORBIT_ATLAS_DEFAULT_LABEL_IDS,
  ORBIT_ATLAS_LABELS,
  type OrbitAtlasScaleMode,
} from "../lib/orbitAtlasPresentation";
import type { SolarSystemPhysicsRef } from "../lib/solarSystemRef";
import { displayPosAu } from "../lib/displayPositions";

const LABEL_OFFSET: Readonly<Record<string, [number, number]>> = {
  sun: [12, -16],
  mercury: [10, 10],
  venus: [12, -10],
  earth: [12, -14],
  mars: [12, 8],
  jupiter: [14, -14],
  saturn: [14, -10],
  uranus: [12, 10],
  neptune: [12, -12],
  pluto: [12, 10],
  ceres: [10, 8],
  eris: [10, -10],
  sedna: [10, 8],
};

const BODY_INDEX_BY_ID = new Map(
  SOLAR_SYSTEM_BODIES.map((body, index) => [body.id, index]),
);

/**
 * The clickable area is a ::before pseudo-element 6 px wider and 8 px taller on each side than the text. Below 640 px
 * (touch screens) it grows to at least 44 × 44 px, centred on the text: each inset is min(−6 px or −8 px, 50 % − 22 px),
 * where the percentage is of the button's own width (left/right) or height (top/bottom). It is absolutely positioned,
 * so getBoundingClientRect (used by AtlasLabelLayoutCoordinator for collisions) and the text position are the same
 * as for the old non-interactive label. pointer-events comes from a class because the coordinator clears the inline
 * value on every visible label; its inline "none" still wins for hidden ones.
 */
const LABEL_HIT_CLASS = "relative before:absolute before:-inset-x-1.5 before:-inset-y-2 before:content-[''] " +
  "max-sm:before:inset-x-[min(-6px,calc(50%_-_22px))] max-sm:before:inset-y-[min(-8px,calc(50%_-_22px))]";

/** A label is hidden once its body's disc is larger than this on screen (the body is then self-evident). */
const LABEL_HIDE_DISC_RADIUS_PX = 14;
const _bodyPos = new THREE.Vector3();
const _otherPos = new THREE.Vector3();
const _ndc = new THREE.Vector3();
const _otherNdc = new THREE.Vector3();

/** Projected disc radius in pixels of a sphere of radius `r` at world point `p`. */
function discRadiusPx(camera: THREE.Camera, p: THREE.Vector3, r: number, heightPx: number) {
  const d = camera.position.distanceTo(p);
  const fov = (camera as THREE.PerspectiveCamera).fov ?? 50;
  return d > r ? (r / (d * Math.tan(THREE.MathUtils.degToRad(fov) / 2))) * (heightPx / 2) : Infinity;
}

type LabelPick = (bodyIndex: number) => void;

function AtlasBodyLabel({
  bodyId,
  physicsRef,
  scaleMode,
  onPick,
  onOpen,
}: {
  bodyId: string;
  physicsRef: MutableRefObject<SolarSystemPhysicsRef | null>;
  scaleMode: OrbitAtlasScaleMode;
  /** Same as a single click on the body: inspect it. */
  onPick?: LabelPick;
  /** Same as a double click on the body: open its close-up. */
  onOpen?: LabelPick;
}) {
  const rootRef = useRef<THREE.Group>(null);
  const spanRef = useRef<HTMLButtonElement>(null);
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const bodyIndex = BODY_INDEX_BY_ID.get(bodyId) ?? -1;
  const offset = LABEL_OFFSET[bodyId] ?? [10, -10];

  useFrame(() => {
    const root = rootRef.current;
    const physics = physicsRef.current;
    if (!root || !physics || bodyIndex < 0 || bodyIndex >= physics.n) {
      if (root) root.visible = false;
      return;
    }
    const pos = displayPosAu(physics); // 美 7-c: where the globe is drawn
    mapOrbitAtlasPositionAu(
      pos[bodyIndex * 3]!,
      pos[bodyIndex * 3 + 1]!,
      pos[bodyIndex * 3 + 2]!,
      scaleMode,
      root.position,
    );
    // hide when the body itself fills the view, or when a nearer body's disc covers it
    const own = SOLAR_SYSTEM_BODIES[bodyIndex]!;
    _bodyPos.copy(root.position);
    let visible = discRadiusPx(camera, _bodyPos, orbitAtlasBodyDisplayRadius(own.id, own.radiusScene, false, own.showRings), size.height) < LABEL_HIDE_DISC_RADIUS_PX;
    if (visible) {
      const myDist = camera.position.distanceTo(_bodyPos);
      _ndc.copy(_bodyPos).project(camera);
      for (let j = 0; j < physics.n && j < SOLAR_SYSTEM_BODIES.length && visible; j++) {
        if (j === bodyIndex) continue;
        const other = SOLAR_SYSTEM_BODIES[j]!;
        mapOrbitAtlasPositionAu(pos[j * 3]!, pos[j * 3 + 1]!, pos[j * 3 + 2]!, scaleMode, _otherPos);
        if (camera.position.distanceTo(_otherPos) >= myDist) continue;
        const rPx = discRadiusPx(camera, _otherPos, orbitAtlasBodyDisplayRadius(other.id, other.radiusScene, false, other.showRings), size.height);
        if (rPx < 4) continue;
        _otherNdc.copy(_otherPos).project(camera);
        const dx = (_ndc.x - _otherNdc.x) * size.width / 2, dy = (_ndc.y - _otherNdc.y) * size.height / 2;
        if (dx * dx + dy * dy < rPx * rPx) visible = false;
      }
    }
    root.visible = visible;
    // drei Html does not follow group visibility, so toggle the DOM label directly
    const span = spanRef.current;
    if (span && span.style.visibility !== (visible ? "visible" : "hidden")) span.style.visibility = visible ? "visible" : "hidden";
  });

  if (bodyIndex < 0) return null;

  return (
    <group ref={rootRef} frustumCulled={false}>
      <Html center={false} style={{ pointerEvents: "none" }} zIndexRange={[8, 0]}>
        {/* A hidden label (visibility: hidden) receives no clicks, so only visible names can be picked. */}
        <button
          type="button"
          ref={spanRef}
          data-orbit-atlas-label={bodyId}
          aria-label={`聚焦${ORBIT_ATLAS_LABELS[bodyId]}`}
          disabled={!onPick}
          // The Html root sits inside R3F's event source; without stopPropagation the same click reaches the canvas
          // handlers, which raycast empty space ("pointer missed") and clear the pick.
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          onClick={(event) => { event.stopPropagation(); onPick?.(bodyIndex); }}
          onDoubleClick={(event) => { event.stopPropagation(); onOpen?.(bodyIndex); }}
          className={`whitespace-nowrap rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#accfdf] ${
            onPick ? `pointer-events-auto cursor-pointer ${LABEL_HIT_CLASS}` : "pointer-events-none"}`}
          style={{
            display: "block",
            background: "transparent",
            border: 0,
            padding: 0,
            transform: `translate(${offset[0]}px, ${offset[1]}px)`,
            fontFamily: "var(--font-body)",
            fontSize: bodyId === "sun" ? 12 : 10.5,
            fontWeight: bodyId === "sun" ? 520 : 430,
            letterSpacing: "0.01em",
            color: bodyId === "sun" ? "rgba(231,199,130,0.86)" : "rgba(239,232,214,0.64)",
            textShadow: "0 1px 4px rgba(0,0,0,1), 0 0 12px rgba(0,0,0,0.94)",
          }}
        >
          {ORBIT_ATLAS_LABELS[bodyId]}
        </button>
      </Html>
    </group>
  );
}

export default function OrbitAtlasLabels({
  physicsRef,
  scaleMode,
  onPick,
  onOpen,
}: {
  physicsRef: MutableRefObject<SolarSystemPhysicsRef | null>;
  scaleMode: OrbitAtlasScaleMode;
  onPick?: LabelPick;
  onOpen?: LabelPick;
}) {
  const { size } = useThree();
  const labelLimit = size.width < 640 ? 7 : 10;
  const visibleIds = useMemo(
    () => ORBIT_ATLAS_DEFAULT_LABEL_IDS.filter((id) => BODY_INDEX_BY_ID.has(id)).slice(0, labelLimit),
    [labelLimit],
  );
  return (
    <>
      {visibleIds.map((bodyId) => (
        <AtlasBodyLabel key={bodyId} bodyId={bodyId} physicsRef={physicsRef} scaleMode={scaleMode} onPick={onPick} onOpen={onOpen} />
      ))}
    </>
  );
}
