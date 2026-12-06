"use client";

import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { bodyPoleQuaternion } from "../lib/bodyPoles";
import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import CelestialBody from "./CelestialBody";
import { createEclipseUniforms, ECLIPSE_OCCLUDERS, updateEclipseUniforms, type EclipseUniforms } from "../lib/eclipseShadow";
import { inGalileanShadowWindow, JOVIAN_SHADOW_BODY_IDS, requestGalileanShadowEphemeris } from "../lib/galileanShadowSource";
import { displayPosAu, displayTdbSeconds, jovianDisplayKm, registerDisplayClock } from "../lib/displayPositions";
import OrbitTrail, { type OrbitTrailHandle } from "./OrbitTrail";
import {
  EARTH_MOON_VIEW_MESH_SCALE,
  MAJOR_BODY_LABEL_IDS,
  MAJOR_PLANET_IDS,
  SOLAR_SYSTEM_BODIES,
  orbitTrailParams,
  type SolarSystemBodyDef,
} from "../data/planetsJ2000";
import type { SimulationViewSettings } from "../lib/simulationViewSettings";
import { planetMaterialPreset } from "../lib/planetMaterialPresets";
import {
  hdTextureManifestEntryForBodyId,
  textureManifestEntryForBodyId,
  v49TextureManifestEntryForBodyId,
} from "../data/planetTextureManifest";
import { useOptionalDataTexture, useOptionalTexture } from "../lib/useOptionalTexture";
import type { SolarSystemPhysicsRef } from "../lib/solarSystemRef";
import type { AtlasSceneModeV2 } from "../lib/atlasRuntimeStore";
import {
  bodyVisualBandForDef,
  labelParamsForBand,
  TRAIL_ALWAYS_VISIBLE_IDS,
} from "../lib/bodyVisualTier";
import OsculatingOrbitEllipse from "./OsculatingOrbitEllipse";
import type { FloatingOriginState } from "../lib/floatingOrigin";
import { applyFloatingOffsetScene } from "../lib/floatingOrigin";
import { siderealSpinRadPerSimDayForBodyId } from "../lib/planetSiderealSpin";
import {
  mapOrbitAtlasPositionAu,
  orbitAtlasBodyDisplayRadius,
  orbitAtlasBodyVisualProfile,
  type OrbitAtlasScaleMode,
  type SolarPresentationMode,
} from "../lib/orbitAtlasPresentation";
import type {
  AtlasCloseupCompositionProfile,
  AtlasCloseupRingShowcaseProfile,
  AtlasReferenceGradePlanetMaterialProfile,
  AtlasSelectedBodyAtmosphereDepthProfile,
  AtlasSelectedBodyColorGradeProfile,
  AtlasSelectedBodyDepthLightingProfile,
  AtlasSelectedBodyKeyLightProfile,
  AtlasSelectedBodyLightingProfile,
  AtlasSelectedBodyMaterialProfile,
  AtlasSelectedBodyRingProfile,
  AtlasSelectedBodyTerminatorProfile,
  AtlasSelectedBodyGasGiantArtProfile,
  AtlasSelectedBodySaturnRingArtProfile,
  AtlasSelectedBodyEarthCloudNightProfile,
  AtlasSelectedBodySolarSurfaceProfile,
  AtlasGlobalColorGradeProfile,
} from "../lib/simulationDiagnosticsTypes";

import { SaturnRings } from "./SaturnRingLayers";

type BodyRefs = {
  group: THREE.Group | null;
  visual: THREE.Group | null;
  trail: OrbitTrailHandle | null;
  isPlanet: boolean;
  spinRadPerSimDay: number;
  spinAngleRef: MutableRefObject<number> | null;
  /** A11: eclipse/moon-shadow uniforms (km, physical frame) for bodies that can be shadowed */
  eclipse: EclipseUniforms | null;
};

function BodyShell({
  def,
  bodyIndex,
  bodyRefs,
  onSelectBody,
  onBodyCanvasPick,
  isSelected,
  earthMoonView,
  showOrbitTrails,
  showBodyLabels,
  globalSelectedBodyIndex,
  physicsRef,
  presentationMode,
  atlasScaleMode,
  closeupOrbitBudgetActive,
  selectedBodyLightingProfile,
  referenceGradePlanetMaterialProfile,
  selectedBodyMaterialProfile,
  selectedBodyAtmosphereDepthProfile,
  selectedBodyTerminatorProfile,
  selectedBodyRingProfile,
  selectedBodyKeyLightProfile,
  selectedBodyDepthLightingProfile,
  selectedBodyColorGradeProfile,
  selectedBodyGasGiantArtProfile,
  selectedBodySaturnRingArtProfile,
  selectedBodyEarthCloudNightProfile,
  selectedBodySolarSurfaceProfile,
  globalColorGradeProfile,
  closeupCompositionProfile,
  closeupRingShowcaseProfile,
  resourceSceneMode,
}: {
  def: SolarSystemBodyDef;
  bodyIndex: number;
  bodyRefs: BodyRefs;
  onSelectBody: (bodyIndex: number) => void;
  onBodyCanvasPick: (bodyIndex: number) => void;
  isSelected: boolean;
  earthMoonView: boolean;
  showOrbitTrails: boolean;
  showBodyLabels: boolean;
  globalSelectedBodyIndex: number | null;
  physicsRef: MutableRefObject<SolarSystemPhysicsRef | null>;
  presentationMode: SolarPresentationMode;
  atlasScaleMode: OrbitAtlasScaleMode;
  closeupOrbitBudgetActive?: boolean;
  selectedBodyLightingProfile: AtlasSelectedBodyLightingProfile;
  referenceGradePlanetMaterialProfile: AtlasReferenceGradePlanetMaterialProfile;
  selectedBodyMaterialProfile: AtlasSelectedBodyMaterialProfile;
  selectedBodyAtmosphereDepthProfile: AtlasSelectedBodyAtmosphereDepthProfile;
  selectedBodyTerminatorProfile: AtlasSelectedBodyTerminatorProfile;
  selectedBodyRingProfile: AtlasSelectedBodyRingProfile;
  selectedBodyKeyLightProfile: AtlasSelectedBodyKeyLightProfile;
  selectedBodyDepthLightingProfile: AtlasSelectedBodyDepthLightingProfile;
  selectedBodyColorGradeProfile: AtlasSelectedBodyColorGradeProfile;
  selectedBodyGasGiantArtProfile: AtlasSelectedBodyGasGiantArtProfile;
  selectedBodySaturnRingArtProfile: AtlasSelectedBodySaturnRingArtProfile;
  selectedBodyEarthCloudNightProfile: AtlasSelectedBodyEarthCloudNightProfile;
  selectedBodySolarSurfaceProfile: AtlasSelectedBodySolarSurfaceProfile;
  globalColorGradeProfile: AtlasGlobalColorGradeProfile;
  closeupCompositionProfile: AtlasCloseupCompositionProfile;
  closeupRingShowcaseProfile: AtlasCloseupRingShowcaseProfile;
  resourceSceneMode: AtlasSceneModeV2;
}) {
  const atlasCompressed = presentationMode === "orbit-atlas" && atlasScaleMode === "compressed";
  const selectedPlanetDetailTextures = isSelected && def.variant === "planet";
  const useHdTexture = selectedPlanetDetailTextures;
  const useV49Material = selectedPlanetDetailTextures;
  const manifest = useMemo(() => textureManifestEntryForBodyId(def.id), [def.id]);
  const hdManifest = useMemo(() => hdTextureManifestEntryForBodyId(def.id), [def.id]);
  const v49Manifest = useMemo(() => v49TextureManifestEntryForBodyId(def.id), [def.id]);
  // The overview albedos are renderer-persistent atlas resources. A body that
  // was previously inspected can remain mounted while another body becomes
  // selected; loading its base texture during that handoff must not stamp the
  // atlas baseline resource with the transient inspect owner.
  const bodyTextureResourceMode: AtlasSceneModeV2 = useV49Material
    ? resourceSceneMode
    : "atlas";
  const diffuseMap = useOptionalTexture(
    useV49Material
      ? v49Manifest.albedo ?? hdManifest.albedo ?? def.textureMap
      : useHdTexture
        ? hdManifest.albedo ?? def.textureMap
        : def.textureMap,
    bodyTextureResourceMode,
  );
  const normalMap = useOptionalDataTexture(def.normalMap, "atlas");
  // Only Earth's v49 roughness map is used: it separates ocean (0, specular sun glint) from land
  // (0.92). The Moon, Mars and Saturn maps are contrast-stretched albedo images (lunar maria and
  // dark Martian terrain decode to ~0, Saturn's dark bands too), which turned dark regolith and
  // cloud bands into mirrors and put a glint at the sub-viewer point. Those bodies keep the
  // uniform scalar roughness they rendered with before the KTX2 transcoder fallback.
  const roughnessMap = useOptionalDataTexture(
    useV49Material && def.id === "earth" ? v49Manifest.roughness : undefined,
    resourceSceneMode,
  );
  // Earth's cloud layer is drawn in the overview too (A5/A6): without it the
  // disc is ocean-and-land albedo only, far darker than Earth seen from space.
  // The overview uses the same cloud colour + alpha pair as the close-up, so
  // cloud-free areas stay fully transparent instead of being greyed over.
  const cloudMap = useOptionalTexture(
    v49Manifest.clouds ?? hdManifest.clouds ?? manifest.clouds,
    bodyTextureResourceMode,
  );
  // Overview cloud layers (A5/A6 photometry), uniform-colour 1×1 maps:
  // - Venus in visible light is an almost featureless cloud deck (the pale-yellow sulphuric acid
  //   clouds; its UV markings are invisible to the eye), while its albedo map is a radar map of
  //   the surface below. The deck is drawn as an opaque uniform layer. Colour is an approximation:
  //   linear reflectance ≈ (0.96, 0.88, 0.71), luminance ≈ 0.88, i.e. a Lambert geometric albedo of
  //   2/3 × 0.88 ≈ 0.59 against Venus's measured V-band 0.69 (Mallama et al. 2017).
  // - Earth's cloud colour map is the greyscale cloud image itself (≈ 0.24 linear where cloudy),
  //   so it greys the surface over. The overview instead uses white cloud tops of reflectance 0.8
  //   (an approximation for optically thick cloud) with the cloud alpha map as coverage.
  // - Titan in visible light is its orange haze; its albedo map is the Cassini near-infrared surface
  //   mosaic seen through the haze. The haze is drawn as an opaque uniform layer (Planet.tsx puts it
  //   at the A11 haze base). Colour is an approximation: Lambert reflectance ≈ (0.40, 0.30, 0.15)
  //   linear, read off Titan's red / V / blue geometric albedos (≈ 0.27 / 0.21 / 0.10) as 3/2 p, so
  //   the luminance 0.31 gives a Lambert geometric albedo of 0.21. The A11 shell adds the haze
  //   above the base on top of this, so the disc comes out somewhat brighter than that.
  const overviewCloudColour = useMemo(() => {
    const srgb = def.id === "venus" ? [250, 241, 219] : def.id === "titan" ? [170, 149, 108]
      : def.id === "earth" ? [231, 231, 231] : null;
    if (!srgb) return null;
    const t = new THREE.DataTexture(new Uint8Array([...srgb, 255]), 1, 1);
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  }, [def.id]);
  useEffect(() => () => overviewCloudColour?.dispose(), [overviewCloudColour]);
  const cloudAlphaMap = useOptionalDataTexture(
    v49Manifest.cloudAlpha,
    useV49Material ? resourceSceneMode : "atlas",
  );
  const nightMap = useOptionalTexture(
    useV49Material
      ? v49Manifest.night ?? hdManifest.night ?? manifest.night
      : useHdTexture
        ? hdManifest.night ?? manifest.night
        : manifest.night,
    bodyTextureResourceMode,
  );
  const nightMaskMap = useOptionalDataTexture(
    useV49Material ? v49Manifest.nightMask : undefined,
    resourceSceneMode,
  );
  const bandMaskMap = useOptionalDataTexture(
    useV49Material ? v49Manifest.bandMask : undefined,
    resourceSceneMode,
  );
  const ringColorMap = useOptionalTexture(
    useV49Material ? v49Manifest.ringColorMap : undefined,
    resourceSceneMode,
  );
  const ringAlphaMap = useOptionalDataTexture(
    useV49Material ? v49Manifest.ringAlphaMap : undefined,
    resourceSceneMode,
  );
  const groupRef = useRef<THREE.Group>(null);
  const visualRef = useRef<THREE.Group>(null);
  // spin axis (mesh +Y) along the IAU pole in the ecliptic scene frame
  const poleQuaternion = useMemo(() => bodyPoleQuaternion(def.id), [def.id]);
  const spinAngleRef = useRef(0);
  const trailCfg = orbitTrailParams(def);
  const spinRadPerSimDay = useMemo(
    () => siderealSpinRadPerSimDayForBodyId(def.id) ?? 0,
    [def.id],
  );

  // Wire up refs for centralized position updates
  bodyRefs.group = groupRef.current;
  bodyRefs.visual = visualRef.current;
  bodyRefs.trail = null; // set via ref callback below
  bodyRefs.spinRadPerSimDay = spinRadPerSimDay;
  bodyRefs.spinAngleRef = spinAngleRef;
  // A11: ring plane ⟂ spin axis (mesh +Y after the pole rotation); the group is never rotated
  if (bodyRefs.eclipse && def.showRings) {
    const nrm = new THREE.Vector3(0, 1, 0).applyQuaternion(poleQuaternion);
    bodyRefs.eclipse.uEclRing.value.set(nrm.x, nrm.y, nrm.z, 1);
  }

  /** Smart LOD: decide whether this body should show its orbit trail. */
  const shouldShowTrail = (() => {
    if (trailCfg.maxPoints === 0) return false;
    if (presentationMode === "orbit-atlas" && closeupOrbitBudgetActive) return false;
    if (MAJOR_PLANET_IDS.has(def.id)) return true;
    if (def.variant === "sun") return false;
    if (TRAIL_ALWAYS_VISIBLE_IDS.has(def.id)) return true;
    if (def.osculatingCentralBodyIndex !== null) {
      return globalSelectedBodyIndex === def.osculatingCentralBodyIndex;
    }
    return isSelected;
  })();

  const band = bodyVisualBandForDef(def);
  const labelTier = labelParamsForBand(band);

  // Reduced segments: major planets 64, small bodies 24-32
  const isMajor = def.variant === "sun" || MAJOR_PLANET_IDS.has(def.id);
  const sphereSegments: [number, number] = isSelected
    ? (def.variant === "sun" ? [128, 96] : [128, 96])
    : isMajor
    ? (def.variant === "sun" ? [80, 56] : [72, 48])
    : def.radiusScene < 0.05
      ? [16, 16]
      : [32, 32];

  const preset =
    def.variant === "planet" ? planetMaterialPreset(def.id) : null;
  const planetRoughness = preset?.roughness ?? 0.82;
  const planetMetalness = preset?.metalness ?? 0.04;
  const baseEmissive = preset?.emissiveIntensity ?? 0.1;
  const planetEmissiveIntensity =
    def.radiusScene < 0.026 ? baseEmissive * 1.5 : baseEmissive;

  const earthMoonMesh =
    earthMoonView && (def.id === "earth" || def.id === "moon");
  const atlasBodyProfile = atlasCompressed
    ? orbitAtlasBodyVisualProfile(def.id, def.showRings)
    : undefined;
  const visualRadius = atlasCompressed
    ? orbitAtlasBodyDisplayRadius(def.id, def.radiusScene, isSelected, def.showRings)
    : earthMoonView && def.id === "earth"
      ? def.radiusScene * EARTH_MOON_VIEW_MESH_SCALE.earth
      : earthMoonView && def.id === "moon"
        ? def.radiusScene * EARTH_MOON_VIEW_MESH_SCALE.moon
        : def.radiusScene;
  const surfaceVisualRadius =
    atlasCompressed && def.showRings
      ? visualRadius * (isSelected ? 0.58 : 0.62)
      : visualRadius;
  const bodyLightingProfile = isSelected ? selectedBodyLightingProfile : "overview";
  const bodyKeyLightProfile = isSelected ? selectedBodyKeyLightProfile : "overview-natural-phase";
  const bodyDepthLightingProfile = isSelected ? selectedBodyDepthLightingProfile : "overview-no-depth-lighting";
  const bodyColorGradeProfile = isSelected ? selectedBodyColorGradeProfile : "overview-neutral-color";
  const bodyGasGiantArtProfile = isSelected ? selectedBodyGasGiantArtProfile : "overview-no-gas-giant-art";
  const bodySaturnRingArtProfile = isSelected ? selectedBodySaturnRingArtProfile : "no-ring-art-profile";
  const bodyEarthCloudNightProfile = isSelected ? selectedBodyEarthCloudNightProfile : "overview-no-earth-cloud-night-art";
  const bodySolarSurfaceProfile = isSelected ? selectedBodySolarSurfaceProfile : "overview-no-solar-surface-art";

  const labelText =
    presentationMode !== "orbit-atlas" && showBodyLabels && MAJOR_BODY_LABEL_IDS.has(def.id) ? def.name : undefined;

  if (def.variant === "sun") {
    const sunVisualRadius = atlasCompressed ? visualRadius : def.radiusScene * 0.62;
    return (
      <group ref={groupRef} frustumCulled={false}>
        <group ref={visualRef} quaternion={poleQuaternion} frustumCulled={false}>
          <CelestialBody
            variant="sun"
            radius={sunVisualRadius}
            position={[0, 0, 0]}
            map={diffuseMap}
            sphereSegments={sphereSegments}
            label={labelText}
            labelBodyIndex={bodyIndex}
            labelFadeNear={labelTier.fadeNear}
            labelFadeFar={labelTier.fadeFar}
            labelDistanceFactor={labelTier.distanceFactor}
            labelFontSizePx={labelTier.fontSizePx}
            labelLodDiscWorldRadius={sunVisualRadius}
            labelSurfaceFadeNear={sunVisualRadius * 4}
            labelSurfaceFadeFar={sunVisualRadius * 8}
            // 5772 K blackbody chromaticity, peak channel 1 (stellarPhotosphere.ts)
            pointLightColor="#fff1ea"
            selected={isSelected}
            onBodyPointerDown={() => onBodyCanvasPick(bodyIndex)}
            onBodyDoubleClick={() => onSelectBody(bodyIndex)}
            detailShadowBodyIndex={globalSelectedBodyIndex ?? undefined}
            detailShadowPhysicsRef={physicsRef}
            spinAngleRef={spinAngleRef}
            atlasVisualProfile={atlasBodyProfile}
            forceSurface={atlasCompressed}
            cinematicLightingProfile={bodyLightingProfile}
            referenceGradePlanetMaterialProfile={isSelected ? referenceGradePlanetMaterialProfile : "overview-local-hd"}
            selectedBodyMaterialProfile={isSelected ? selectedBodyMaterialProfile : "overview-local-material"}
            selectedBodyAtmosphereDepthProfile={isSelected ? selectedBodyAtmosphereDepthProfile : "overview-atmosphere"}
            selectedBodyTerminatorProfile={isSelected ? selectedBodyTerminatorProfile : "overview-terminator"}
            selectedBodyKeyLightProfile={bodyKeyLightProfile}
            selectedBodyDepthLightingProfile={bodyDepthLightingProfile}
            selectedBodyColorGradeProfile={bodyColorGradeProfile}
            selectedBodySolarSurfaceProfile={bodySolarSurfaceProfile}
            globalColorGradeProfile={globalColorGradeProfile}
          />
        </group>
      </group>
    );
  }

  return (
    <group ref={(g) => { (groupRef as React.MutableRefObject<THREE.Group | null>).current = g; bodyRefs.group = g; }} frustumCulled={false}>
      {showOrbitTrails && shouldShowTrail ? (
        <OrbitTrail
          ref={(r) => { bodyRefs.trail = r; }}
          bodyIndex={bodyIndex}
          bodyId={def.id}
          lodWorldRadius={visualRadius}
          maxPoints={trailCfg.maxPoints}
          minVertexDistance={trailCfg.minVertexDistance}
          selected={isSelected}
          renderOrder={-40}
        />
      ) : null}
      <group ref={visualRef} quaternion={poleQuaternion} frustumCulled={false}>
        {def.showRings ? <SaturnRings radiusScene={surfaceVisualRadius} orbitAtlas={atlasCompressed} eclipseUniforms={bodyRefs.eclipse ?? undefined} referenceGradePlanetMaterialProfile={referenceGradePlanetMaterialProfile} selectedBodyRingProfile={isSelected ? selectedBodyRingProfile : "no-ring-profile"} selectedBodyKeyLightProfile={bodyKeyLightProfile} selectedBodyDepthLightingProfile={bodyDepthLightingProfile} selectedBodyColorGradeProfile={bodyColorGradeProfile} selectedBodySaturnRingArtProfile={bodySaturnRingArtProfile} globalColorGradeProfile={globalColorGradeProfile} closeupRingShowcaseProfile={isSelected ? closeupRingShowcaseProfile : "no-ring-showcase"} ringColorMap={ringColorMap} ringAlphaMap={ringAlphaMap} /> : null}
        <CelestialBody
          variant="planet"
          eclipseUniforms={bodyRefs.eclipse ?? undefined}

          bodyId={def.id}
          radius={surfaceVisualRadius}
          position={[0, 0, 0]}
          color={def.color}
          map={diffuseMap}
          normalMap={normalMap}
          roughnessMap={roughnessMap}
          emissive={def.color}
          emissiveIntensity={planetEmissiveIntensity}
          envMapIntensity={0.56}
          roughness={planetRoughness}
          metalness={planetMetalness}
          sunCastPointLight={false}
          sphereSegments={sphereSegments}
          label={labelText}
          labelBodyIndex={bodyIndex}
          labelFadeNear={earthMoonMesh ? 400 : labelTier.fadeNear}
          labelFadeFar={earthMoonMesh ? 52000 : labelTier.fadeFar}
          labelSurfaceFadeNear={surfaceVisualRadius * 4}
          labelSurfaceFadeFar={surfaceVisualRadius * 8}
          labelDistanceFactor={
            earthMoonMesh && def.id === "moon"
              ? 172_000
              : earthMoonMesh && def.id === "earth"
                ? 162_000
                : labelTier.distanceFactor
          }
          labelFontSizePx={earthMoonMesh ? 560_000 : labelTier.fontSizePx}
          labelLodDiscWorldRadius={surfaceVisualRadius}
          selected={isSelected}
          onBodyPointerDown={() => onBodyCanvasPick(bodyIndex)}
          onBodyDoubleClick={() => onSelectBody(bodyIndex)}
          showAtmosphere={!!def.atmosphereColor}
          atmosphereColor={def.atmosphereColor}
          // Venus and Titan keep their opaque layer in the close-up as well (Planet.tsx, opaqueDeck)
          clouds={overviewCloudColour && (!isSelected || def.id !== "earth")
            ? def.id === "earth" && !cloudAlphaMap ? null : overviewCloudColour
            : cloudMap}
          cloudAlphaMap={cloudAlphaMap}
          overviewCloudOpacity={overviewCloudColour ? 1 : undefined}
          nightMap={nightMap}
          nightMaskMap={nightMaskMap}
          bandMask={bandMaskMap}
          spinAngleRef={spinAngleRef}
          atlasVisualProfile={atlasBodyProfile}
          forceSurface={atlasCompressed && (isMajor || isSelected)}
          cinematicLightingProfile={bodyLightingProfile}
          referenceGradePlanetMaterialProfile={isSelected ? referenceGradePlanetMaterialProfile : "overview-local-hd"}
          selectedBodyMaterialProfile={isSelected ? selectedBodyMaterialProfile : "overview-local-material"}
          selectedBodyAtmosphereDepthProfile={isSelected ? selectedBodyAtmosphereDepthProfile : "overview-atmosphere"}
          selectedBodyTerminatorProfile={isSelected ? selectedBodyTerminatorProfile : "overview-terminator"}
          selectedBodyKeyLightProfile={bodyKeyLightProfile}
          selectedBodyDepthLightingProfile={bodyDepthLightingProfile}
          selectedBodyColorGradeProfile={bodyColorGradeProfile}
          selectedBodyGasGiantArtProfile={bodyGasGiantArtProfile}
          selectedBodyEarthCloudNightProfile={bodyEarthCloudNightProfile}
          globalColorGradeProfile={globalColorGradeProfile}
          closeupCompositionProfile={isSelected ? closeupCompositionProfile : "overview-no-closeup-director"}
        />
      </group>
    </group>
  );
}

const _tmpPos = new THREE.Vector3();
const BODY_INDEX_BY_ID = new Map(SOLAR_SYSTEM_BODIES.map((d, i) => [d.id, i] as const));
const bodyIndexOfId = (id: string) => BODY_INDEX_BY_ID.get(id) ?? -1;

/**
 * Sun + planets + Moon: positions driven by `SolarSystemPhysics` (N-body + optional 1PN).
 * Uses a single centralized useFrame for all 102 bodies instead of per-body useFrame hooks.
 */
export default function SolarSystemBodies({
  physicsRef,
  floatingOriginRef,
  onSelectBody,
  onBodyCanvasPick,
  selectedBodyIndex,
  earthMoonView,
  viewSettings,
  simDaysRef,
  presentationMode,
  atlasScaleMode,
  closeupOrbitBudgetActive = false,
  selectedBodyLightingProfile = "overview",
  referenceGradePlanetMaterialProfile = "overview-local-hd",
  selectedBodyMaterialProfile = "overview-local-material",
  selectedBodyAtmosphereDepthProfile = "overview-atmosphere",
  selectedBodyTerminatorProfile = "overview-terminator",
  selectedBodyRingProfile = "no-ring-profile",
  selectedBodyKeyLightProfile = "overview-natural-phase",
  selectedBodyDepthLightingProfile = "overview-no-depth-lighting",
  selectedBodyColorGradeProfile = "overview-neutral-color",
  selectedBodyGasGiantArtProfile = "overview-no-gas-giant-art",
  selectedBodySaturnRingArtProfile = "no-ring-art-profile",
  selectedBodyEarthCloudNightProfile = "overview-no-earth-cloud-night-art",
  selectedBodySolarSurfaceProfile = "overview-no-solar-surface-art",
  globalColorGradeProfile = "overview-neutral-grade",
  closeupCompositionProfile = "overview-no-closeup-director",
  closeupRingShowcaseProfile = "no-ring-showcase",
  resourceSceneMode,
  onReady,
}: {
  physicsRef: MutableRefObject<SolarSystemPhysicsRef | null>;
  floatingOriginRef: MutableRefObject<FloatingOriginState>;
  onSelectBody: (bodyIndex: number) => void;
  onBodyCanvasPick: (bodyIndex: number) => void;
  selectedBodyIndex: number | null;
  earthMoonView: boolean;
  viewSettings: SimulationViewSettings;
  simDaysRef: MutableRefObject<number>;
  presentationMode: SolarPresentationMode;
  atlasScaleMode: OrbitAtlasScaleMode;
  closeupOrbitBudgetActive?: boolean;
  selectedBodyLightingProfile?: AtlasSelectedBodyLightingProfile;
  referenceGradePlanetMaterialProfile?: AtlasReferenceGradePlanetMaterialProfile;
  selectedBodyMaterialProfile?: AtlasSelectedBodyMaterialProfile;
  selectedBodyAtmosphereDepthProfile?: AtlasSelectedBodyAtmosphereDepthProfile;
  selectedBodyTerminatorProfile?: AtlasSelectedBodyTerminatorProfile;
  selectedBodyRingProfile?: AtlasSelectedBodyRingProfile;
  selectedBodyKeyLightProfile?: AtlasSelectedBodyKeyLightProfile;
  selectedBodyDepthLightingProfile?: AtlasSelectedBodyDepthLightingProfile;
  selectedBodyColorGradeProfile?: AtlasSelectedBodyColorGradeProfile;
  selectedBodyGasGiantArtProfile?: AtlasSelectedBodyGasGiantArtProfile;
  selectedBodySaturnRingArtProfile?: AtlasSelectedBodySaturnRingArtProfile;
  selectedBodyEarthCloudNightProfile?: AtlasSelectedBodyEarthCloudNightProfile;
  selectedBodySolarSurfaceProfile?: AtlasSelectedBodySolarSurfaceProfile;
  globalColorGradeProfile?: AtlasGlobalColorGradeProfile;
  closeupCompositionProfile?: AtlasCloseupCompositionProfile;
  closeupRingShowcaseProfile?: AtlasCloseupRingShowcaseProfile;
  resourceSceneMode: AtlasSceneModeV2;
  onReady?: () => void;
}) {
  // Pre-allocate refs array 鈥?one entry per body, persists across renders
  const refsArray = useRef<BodyRefs[]>(
    SOLAR_SYSTEM_BODIES.map((def) => ({
      group: null,
      visual: null,
      trail: null,
      isPlanet: def.variant === "planet",
      spinRadPerSimDay: siderealSpinRadPerSimDayForBodyId(def.id) ?? 0,
      spinAngleRef: null,
      eclipse: ECLIPSE_OCCLUDERS[def.id] ? createEclipseUniforms(def.id) : null,
    }))
  );

  useEffect(() => {
    onReady?.();
  }, [onReady]);

  // Single useFrame updates ALL body positions 鈥?replaces 102 individual useFrame hooks
  useFrame(() => {
    const p = physicsRef.current;
    if (!p) return;
    const origin = floatingOriginRef.current;
    const refs = refsArray.current;
    const n = SOLAR_SYSTEM_BODIES.length;
    // 美 7-c: globes at the display positions (posAu, or the Galilean ephemeris inside its window)
    registerDisplayClock(p, simDaysRef);
    const pos = displayPosAu(p);

    for (let i = 0; i < n; i++) {
      const r = refs[i]!;
      const g = r.group;
      if (!g) continue;

      const k = i * 3;
      if (presentationMode === "orbit-atlas") {
        mapOrbitAtlasPositionAu(
          pos[k]!,
          pos[k + 1]!,
          pos[k + 2]!,
          atlasScaleMode,
          _tmpPos,
        );
      } else {
        const [sx, sy, sz] = applyFloatingOffsetScene(
          pos[k]!,
          pos[k + 1]!,
          pos[k + 2]!,
          origin
        );
        _tmpPos.set(sx, sy, sz);
      }
      g.position.copy(_tmpPos);

      if (r.isPlanet && r.trail) {
        const vx = p.velM[k]!;
        const vy = p.velM[k + 1]!;
        const vz = p.velM[k + 2]!;
        const speedKmS = Math.hypot(vx, vy, vz) / 1000;
        r.trail.updatePosition(_tmpPos, speedKmS);
      }

      if (r.spinAngleRef && r.spinRadPerSimDay !== 0) {
        r.spinAngleRef.current = r.spinRadPerSimDay * simDaysRef.current;
      }
    }
    // 美 7-c: Jovian shadows from the same display geometry as the globes (displayPositions.ts), at the
    // time the positions belong to (worker physics: its completed step; main thread: the clock).
    // The Galilean ephemeris is fetched once a Jovian body is selected.
    const tdbSeconds = displayTdbSeconds(p);
    const selectedId = selectedBodyIndex === null ? null : SOLAR_SYSTEM_BODIES[selectedBodyIndex]?.id;
    if (selectedId && JOVIAN_SHADOW_BODY_IDS.has(selectedId) && inGalileanShadowWindow(tdbSeconds)) requestGalileanShadowEphemeris();
    const jovianKm = jovianDisplayKm(p);
    for (let i = 0; i < n; i++) {
      const e = refs[i]!.eclipse;
      if (e) updateEclipseUniforms(e, SOLAR_SYSTEM_BODIES[i]!.id, pos, bodyIndexOfId, jovianKm);
    }
  });

  return (
    <>
      {SOLAR_SYSTEM_BODIES.map((def, bodyIndex) => (
        <BodyShell
          key={def.id}
          def={def}
          bodyIndex={bodyIndex}
          bodyRefs={refsArray.current[bodyIndex]!}
          onSelectBody={onSelectBody}
          onBodyCanvasPick={onBodyCanvasPick}
          isSelected={selectedBodyIndex === bodyIndex}
          earthMoonView={earthMoonView}
          showOrbitTrails={viewSettings.showOrbitTrails}
          showBodyLabels={viewSettings.showBodyLabels}
          globalSelectedBodyIndex={selectedBodyIndex}
          physicsRef={physicsRef}
          presentationMode={presentationMode}
          atlasScaleMode={atlasScaleMode}
          closeupOrbitBudgetActive={closeupOrbitBudgetActive}
          selectedBodyLightingProfile={selectedBodyLightingProfile}
          referenceGradePlanetMaterialProfile={referenceGradePlanetMaterialProfile}
          selectedBodyMaterialProfile={selectedBodyMaterialProfile}
          selectedBodyAtmosphereDepthProfile={selectedBodyAtmosphereDepthProfile}
          selectedBodyTerminatorProfile={selectedBodyTerminatorProfile}
          selectedBodyRingProfile={selectedBodyRingProfile}
          selectedBodyKeyLightProfile={selectedBodyKeyLightProfile}
          selectedBodyDepthLightingProfile={selectedBodyDepthLightingProfile}
          selectedBodyColorGradeProfile={selectedBodyColorGradeProfile}
          selectedBodyGasGiantArtProfile={selectedBodyGasGiantArtProfile}
          selectedBodySaturnRingArtProfile={selectedBodySaturnRingArtProfile}
          selectedBodyEarthCloudNightProfile={selectedBodyEarthCloudNightProfile}
          selectedBodySolarSurfaceProfile={selectedBodySolarSurfaceProfile}
          globalColorGradeProfile={globalColorGradeProfile}
          closeupCompositionProfile={closeupCompositionProfile}
          closeupRingShowcaseProfile={closeupRingShowcaseProfile}
          resourceSceneMode={resourceSceneMode}
        />
      ))}
      {SOLAR_SYSTEM_BODIES.map((def, bodyIndex) => {
        if (presentationMode === "orbit-atlas" || def.variant !== "planet" || !viewSettings.showOsculatingOrbits) {
          return null;
        }
        const atlasProminentOrbit = MAJOR_PLANET_IDS.has(def.id);
        if (!atlasProminentOrbit && selectedBodyIndex !== bodyIndex) {
          return null;
        }
        const central =
          def.osculatingCentralBodyIndex ??
          (def.heliocentricOsculatingOrbit === false ? null : 0);
        if (central === null) return null;
        return (
          <OsculatingOrbitEllipse
            key={`osc-${def.id}`}
            bodyIndex={bodyIndex}
            bodyId={def.id}
            centralBodyIndex={central}
            physicsRef={physicsRef}
            lodWorldRadius={def.radiusScene}
            selected={selectedBodyIndex === bodyIndex}
          />
        );
      })}
    </>
  );
}
