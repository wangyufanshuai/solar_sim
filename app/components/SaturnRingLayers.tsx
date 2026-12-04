"use client";

import * as THREE from "three";
import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { SATURN_RING_INNER_RS, SATURN_RING_OUTER_RS } from "../lib/saturnRingOptics";
import { createSaturnRingMaterial } from "../lib/saturnRingMaterial";
import { SUN_DISPLAY_IRRADIANCE } from "../lib/sunPhotosphereMaterial";
import { eclipsesAreEnabled, type EclipseUniforms } from "../lib/eclipseShadow";
import { V76_CLOSEUP_VISUAL_BUDGETS } from "../lib/atlasCloseupVisualFidelity";
import type {
  AtlasCloseupRingShowcaseProfile,
  AtlasReferenceGradePlanetMaterialProfile,
  AtlasSelectedBodyColorGradeProfile,
  AtlasSelectedBodyDepthLightingProfile,
  AtlasSelectedBodyKeyLightProfile,
  AtlasSelectedBodyRingProfile,
  AtlasSelectedBodySaturnRingArtProfile,
  AtlasGlobalColorGradeProfile,
} from "../lib/simulationDiagnosticsTypes";

import { ATLAS_RENDER_STYLE } from "../lib/atlasRenderStyle";
export function AtlasSaturnRings({
  radiusScene,
  referenceGrade = false,
  v49Ring = false,
  v50Showcase = false,
  v51RingKeyFill = false,
  v52RingDepth = false,
  v53RingColor = false,
  v55RingArt = false,
  eclipseUniforms,
}: {
  radiusScene: number;
  /** Saturn globe's eclipse uniforms; the ring draws the planet's shadow from them */
  eclipseUniforms?: EclipseUniforms;
  referenceGrade?: boolean;
  v49Ring?: boolean;
  v50Showcase?: boolean;
  v51RingKeyFill?: boolean;
  v52RingDepth?: boolean;
  v53RingColor?: boolean;
  v55RingArt?: boolean;
}) {
  // The legacy art/showcase flags are accepted for API compatibility; the ring is now one
  // physically based slab (see app/lib/saturnRingOptics.ts) for every profile.
  void referenceGrade; void v49Ring; void v50Showcase; void v51RingKeyFill; void v52RingDepth; void v53RingColor; void v55RingArt;
  const sunLuminance = ATLAS_RENDER_STYLE.groups.solar.sunSurfaceLuminance;
  const material = useMemo(() => createSaturnRingMaterial(), []);
  useEffect(() => () => material.dispose(), [material]);
  const sunLightRef = useRef<THREE.PointLight | null>(null);
  const meshRef = useRef<THREE.Mesh>(null);
  useFrame((state) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const light = sunLightRef.current;
    if (!light || !light.parent) {
      sunLightRef.current = null;
      state.scene.traverse((o) => { if (!sunLightRef.current && (o as THREE.PointLight).isPointLight) sunLightRef.current = o as THREE.PointLight; });
    }
    const u = material.uniforms;
    if (sunLightRef.current) sunLightRef.current.getWorldPosition(u.uSunPos.value);
    else u.uSunPos.value.set(0, 0, 0);
    mesh.getWorldPosition(u.uCenter.value);
    // ring geometry lies in local XY; its normal is local +Z
    u.uNormal.value.set(0, 0, 1).transformDirection(mesh.matrixWorld);
    u.uR.value = radiusScene * mesh.matrixWorld.getMaxScaleOnAxis();
    u.uRLocal.value = radiusScene;
    u.uE.value = SUN_DISPLAY_IRRADIANCE * sunLuminance;
    u.uPlanetShadow.value = eclipsesAreEnabled() ? 1 : 0;
    if (eclipseUniforms) {
      u.uEclSun.value.copy(eclipseUniforms.uEclSun.value);
      u.uEclSunR.value = eclipseUniforms.uEclSunR.value;
      u.uEclBodyR.value = eclipseUniforms.uEclBodyR.value;
    } else u.uEclSunR.value = 0; // no ephemeris inputs: no planet shadow
  });
  return (
    <mesh ref={meshRef} rotation={[Math.PI / 2, 0, 0]} renderOrder={5} castShadow={false} receiveShadow={false} frustumCulled={false}>
      <ringGeometry args={[radiusScene * SATURN_RING_INNER_RS, radiusScene * SATURN_RING_OUTER_RS, 512, 1]} />
      <primitive object={material} attach="material" />
    </mesh>
  );
}

export function SaturnRings({
  radiusScene,
  orbitAtlas = false,
  referenceGradePlanetMaterialProfile = "overview-local-hd",
  selectedBodyRingProfile = "no-ring-profile",
  selectedBodyKeyLightProfile = "overview-natural-phase",
  selectedBodyDepthLightingProfile = "overview-no-depth-lighting",
  selectedBodyColorGradeProfile = "overview-neutral-color",
  selectedBodySaturnRingArtProfile = "no-ring-art-profile",
  globalColorGradeProfile = "overview-neutral-grade",
  closeupRingShowcaseProfile = "no-ring-showcase",
  ringColorMap = null,
  ringAlphaMap = null,
  eclipseUniforms,
}: {
  radiusScene: number;
  orbitAtlas?: boolean;
  eclipseUniforms?: EclipseUniforms;
  referenceGradePlanetMaterialProfile?: AtlasReferenceGradePlanetMaterialProfile;
  selectedBodyRingProfile?: AtlasSelectedBodyRingProfile;
  selectedBodyKeyLightProfile?: AtlasSelectedBodyKeyLightProfile;
  selectedBodyDepthLightingProfile?: AtlasSelectedBodyDepthLightingProfile;
  selectedBodyColorGradeProfile?: AtlasSelectedBodyColorGradeProfile;
  selectedBodySaturnRingArtProfile?: AtlasSelectedBodySaturnRingArtProfile;
  globalColorGradeProfile?: AtlasGlobalColorGradeProfile;
  closeupRingShowcaseProfile?: AtlasCloseupRingShowcaseProfile;
  ringColorMap?: THREE.Texture | null;
  ringAlphaMap?: THREE.Texture | null;
}) {
  const visualRendererProfile = ATLAS_RENDER_STYLE;
  const referenceGrade = referenceGradePlanetMaterialProfile === "gas-giant-ring-readability";
  const v49Ring = selectedBodyRingProfile === "saturn-cassini-layered-ring";
  const v51RingKeyFill = selectedBodyKeyLightProfile === "saturn-ring-key-fill";
  const v52RingDepth = selectedBodyDepthLightingProfile === "saturn-ring-shadow-depth";
  const v53RingColor = selectedBodyColorGradeProfile === "saturn-ring-occlusion-color-grade";
  const v55RingArt = selectedBodySaturnRingArtProfile === "saturn-cassini-backlit-ring-art";
  const v55GlobalGrade = globalColorGradeProfile === "filmic-cool-space-warm-planet-protection";
  const v50Showcase = closeupRingShowcaseProfile === "saturn-wide-tilted-ring-showcase";
  if (orbitAtlas) return <AtlasSaturnRings radiusScene={radiusScene} referenceGrade={referenceGrade} v49Ring={v49Ring} v50Showcase={v50Showcase} v51RingKeyFill={v51RingKeyFill} v52RingDepth={v52RingDepth} v53RingColor={v53RingColor} v55RingArt={v55RingArt} eclipseUniforms={eclipseUniforms} />;
  const opacityMul = (v50Showcase ? (v55RingArt ? V76_CLOSEUP_VISUAL_BUDGETS.saturnRing.showcaseOpacityMultiplier : v53RingColor ? 1.72 : v51RingKeyFill ? 1.64 : 1.86) : v55RingArt ? V76_CLOSEUP_VISUAL_BUDGETS.saturnRing.artOpacityMultiplier : v49Ring ? 1.52 : referenceGrade ? 1.18 : orbitAtlas ? 0.72 : 1) * visualRendererProfile.groups.solar.ringOpticalDepth;
  const mainRingColor = v55RingArt ? "#dbc08a" : v53RingColor ? "#d9c08f" : v52RingDepth ? "#dcc79b" : v51RingKeyFill ? "#e6cea0" : v50Showcase ? "#e0c990" : v49Ring ? "#d8c59a" : orbitAtlas ? "#b7aa8e" : "#d4c4a4";
  return (
    <group>
      {/* D Ring 鈥?faint inner ring */}
      <mesh
        rotation={[Math.PI / 2, 0, 0]}
        renderOrder={5}
        castShadow={false}
        receiveShadow={false}
      >
        <ringGeometry args={[radiusScene * 1.11, radiusScene * 1.24, 96]} />
        <meshStandardMaterial
          color="#9a8e78"
          transparent
          opacity={0.15 * opacityMul}
          side={THREE.DoubleSide}
          depthWrite={false}
          metalness={0.0}
          roughness={1}
        />
      </mesh>
      {/* C Ring 鈥?semi-transparent */}
      <mesh
        rotation={[Math.PI / 2, 0, 0]}
        renderOrder={5}
        castShadow={false}
        receiveShadow={false}
      >
        <ringGeometry args={[radiusScene * 1.24, radiusScene * 1.53, 96]} />
        <meshStandardMaterial
          color="#b8a888"
          emissive={v55RingArt ? "#7e6a48" : v51RingKeyFill ? "#b89d6b" : v50Showcase ? "#9a875d" : "#000000"}
          emissiveIntensity={v55RingArt ? 0.08 : v51RingKeyFill ? 0.2 : v50Showcase ? 0.16 : 0}
          transparent
          opacity={0.28 * opacityMul}
          side={THREE.DoubleSide}
          depthWrite={false}
          metalness={0.0}
          roughness={0.95}
        />
      </mesh>
      {/* B Ring 鈥?brightest, main ring */}
      <mesh
        rotation={[Math.PI / 2, 0, 0]}
        renderOrder={5}
        castShadow={false}
        receiveShadow={false}
      >
        <ringGeometry args={[radiusScene * 1.53, radiusScene * (v50Showcase ? 2.12 : v49Ring ? 2.02 : 1.95), 160]} />
        <meshStandardMaterial
          color={mainRingColor}
          map={ringColorMap ?? undefined}
          alphaMap={ringAlphaMap ?? undefined}
          emissive={v51RingKeyFill ? mainRingColor : v50Showcase ? mainRingColor : "#000000"}
          emissiveIntensity={v51RingKeyFill ? 0.25 : v50Showcase ? 0.22 : 0}
          transparent
          opacity={(v55RingArt ? V76_CLOSEUP_VISUAL_BUDGETS.saturnRing.mainRingOpacity : v50Showcase ? 0.68 : v52RingDepth ? 0.66 : 0.62) * opacityMul}
          side={THREE.DoubleSide}
          depthWrite={false}
          metalness={0.02}
          roughness={0.92}
        />
      </mesh>
      {/* Cassini Division gap 鈥?dark ring */}
      <mesh
        rotation={[Math.PI / 2, 0, 0]}
        renderOrder={5}
        castShadow={false}
        receiveShadow={false}
      >
        <ringGeometry args={[radiusScene * 1.98, radiusScene * 2.06, 128]} />
        <meshStandardMaterial
          color={v55RingArt ? "#211d18" : "#3a352e"}
          transparent
          opacity={v55RingArt ? V76_CLOSEUP_VISUAL_BUDGETS.saturnRing.cassiniGapOpacity : v50Showcase ? 0.08 : v49Ring ? 0.18 : orbitAtlas ? 0.2 : 0.12}
          side={THREE.DoubleSide}
          depthWrite={false}
          metalness={0.0}
          roughness={1}

        />
      </mesh>
      {/* A Ring 鈥?second brightest */}
      <mesh
        rotation={[Math.PI / 2, 0, 0]}
        renderOrder={5}
        castShadow={false}
        receiveShadow={false}
      >
        <ringGeometry args={[radiusScene * 2.06, radiusScene * (v50Showcase ? 2.58 : v55RingArt ? 2.52 : v49Ring ? 2.42 : 2.27), 160]} />
        <meshStandardMaterial
          color={v55RingArt ? "#cab58d" : "#c8b898"}
          emissive={v55RingArt ? "#8c7550" : v51RingKeyFill ? "#d7c49a" : v50Showcase ? "#c8b898" : "#000000"}
          emissiveIntensity={v55RingArt ? 0.06 : v51RingKeyFill ? 0.21 : v50Showcase ? 0.18 : 0}
          transparent
          opacity={(v55RingArt ? 0.44 : v50Showcase ? 0.56 : 0.5) * opacityMul}
          side={THREE.DoubleSide}
          depthWrite={false}
          metalness={0.02}
          roughness={0.94}
        />
      </mesh>
      {/* Encke Gap + F Ring 鈥?faint outer */}
      <mesh
        rotation={[Math.PI / 2, 0, 0]}
        renderOrder={5}
        castShadow={false}
        receiveShadow={false}
      >
        <ringGeometry args={[radiusScene * 2.43, radiusScene * (v50Showcase ? 3.05 : v55RingArt ? 2.92 : v49Ring ? 2.72 : 2.42), 160]} />
        <meshStandardMaterial
          color={v55RingArt ? "#ad9871" : "#a89878"}
          emissive={v55RingArt ? "#715d3e" : v50Showcase ? "#a89878" : "#000000"}
          emissiveIntensity={v55RingArt ? 0.045 : v50Showcase ? 0.1 : 0}
          transparent
          opacity={(v55GlobalGrade ? V76_CLOSEUP_VISUAL_BUDGETS.saturnRing.outerRingOpacity : 0.18) * opacityMul}
          side={THREE.DoubleSide}
          depthWrite={false}
          metalness={0.0}
          roughness={0.98}
        />
      </mesh>
    </group>
  );
}

/** Per-body refs needed for position updates, stored in a flat array. */
