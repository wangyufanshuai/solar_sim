"use client";

import type { ThreeEvent } from "@react-three/fiber";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import BodyLabel from "./BodyLabel";
import AtmosphereShell from "./AtmosphereShell";
import { A11_ATMOSPHERE_PROFILES } from "../lib/a11AtmosphereReference";
import { eclipseOnBeforeCompile, eclipseOverlayOnBeforeCompile } from "../lib/eclipseShadow";
import { photometricOnBeforeCompile, photometricTables } from "../lib/planetPhotometry";
import EarthAtmosphereGlow from "./EarthAtmosphereGlow";
import { useOptionalBloomSceneActions } from "../context/BloomSceneContext";
import { useOptionalLabelOcclusion } from "../context/LabelOcclusionContext";
import {
  DEFAULT_SPHERE_SEGMENTS,
  getSharedPlanetGlowTexture,
  MIN_PLANET_ICON_PX,
  SPRITE_LOD_ENTER_PX,
  SPRITE_LOD_EXIT_PX,
} from "../lib/celestialTextures";
import { V76_CLOSEUP_VISUAL_BUDGETS } from "../lib/atlasCloseupVisualFidelity";
import { SCIENTIFIC_VISUAL_FIDELITY_V152_BUDGETS } from "../lib/scientificVisualFidelityV152";
import { createAtlasVisualTokenSignatureV300, useAtlasVisualRuntimeConsumerV300 } from "../lib/atlasVisualRuntimeConsumptionV300";
import { usePlanetPresentationMaterials } from "./usePlanetPresentationMaterials";
import { moonHapkeOnBeforeCompile, useMoonHapkeAssets } from "./moonHapkeSurface";

const _nightLayerWorldPos = new THREE.Vector3();
// A real albedo map already carries the body's colour, so a textured surface is lit with a white
// base colour; the placeholder body colour (baseColorStore) tints only the procedural map and the
// LOD sprite. Before A5/A6 the body colour multiplied every textured planet (Earth #6b93c8,
// luminance ≈ 0.28), which made the overview planets about 2.5× too dark and tinted.
const TEXTURED_SURFACE_BASE = new THREE.Color(1, 1, 1);
const SMOOTH_SURFACE_BODY_IDS = new Set(["earth", "venus", "jupiter", "saturn", "uranus", "neptune"]);

import type { PlanetBodyProps } from "./PlanetBodyProps";
import { ATLAS_RENDER_STYLE } from "../lib/atlasRenderStyle";
export type { PlanetBodyProps } from "./PlanetBodyProps";

// Close-up A11 shells. Venus is left out: its "venus-cloud-top" profile is the optically thick
// cloud itself, drawn additively with single scattering only. Over the calibrated opaque deck it
// would count the cloud twice, and on its own it leaves out the multiple scattering that makes the
// deck bright at small phase angles. The Venus close-up uses the deck instead (see below); the
// profile stays as A11 reference data.
const CLOSEUP_ATMOSPHERES = new Map<string, (typeof A11_ATMOSPHERE_PROFILES)[number]>(A11_ATMOSPHERE_PROFILES
  .filter(profile => profile.id !== "earth" && profile.id !== "venus-cloud-top")
  .map(profile => [profile.id, profile]));

// Bodies whose visible disc is an opaque uniform layer (cloud or haze) over a surface map that the eye
// cannot see; SolarSystemBodies.tsx passes the layer's 1×1 colour map as `clouds`. Radius factors:
// - Venus: 1.008 R, as the overview deck has always been drawn.
// - Titan: the base of the A11 haze profile (80 km), so the close-up shell's aerosol starts where
//   the layer ends. The layer stands in for the optically thick haze below that base; the shell
//   draws the haze above it.
const TITAN_PROFILE = A11_ATMOSPHERE_PROFILES.find(profile => profile.id === "titan")!;
const OPAQUE_DECK_RADIUS: Record<string, number> = {
  venus: 1.008,
  titan: 1 + (TITAN_PROFILE.mieBaseAltitudeKm ?? 0) / TITAN_PROFILE.groundRadiusKm,
};

const NO_SHADER_PATCH = () => {};

export default function Planet({
  bodyId = "body",
  radius = 1,
  position = [0, 0, 0],
  map = null,
  normalMap = null,
  roughnessMap = null,
  color,
  emissive,
  emissiveIntensity = 0,
  roughness = 0.82,
  metalness = 0.04,
  envMapIntensity = 0,
  sphereSegments = DEFAULT_SPHERE_SEGMENTS,
  label,
  labelFadeNear,
  labelFadeFar,
  labelDistanceFactor,
  labelFontSizePx,
  labelBodyIndex,
  labelSurfaceFadeNear,
  labelSurfaceFadeFar,
  labelLodDiscWorldRadius,
  onBodyPointerDown,
  onBodyDoubleClick,
  selected = false,
  showAtmosphere = false,
  atmosphereColor = "#4488ff",
  eclipseUniforms,
  clouds = null,
  cloudAlphaMap = null,
  overviewCloudOpacity = 0.34,
  nightMap = null,
  nightMaskMap = null,
  bandMask = null,
  spinAngleRef,
  forceSurface = false,
  atlasVisualProfile,
  cinematicLightingProfile = "overview",
  referenceGradePlanetMaterialProfile = "overview-local-hd",
  selectedBodyMaterialProfile = "overview-local-material",
  selectedBodyAtmosphereDepthProfile = "overview-atmosphere",
  selectedBodyTerminatorProfile = "overview-terminator",
  selectedBodyKeyLightProfile = "overview-natural-phase",
  selectedBodyDepthLightingProfile = "overview-no-depth-lighting",
  selectedBodyColorGradeProfile = "overview-neutral-color",
  selectedBodyGasGiantArtProfile = "overview-no-gas-giant-art",
  selectedBodyEarthCloudNightProfile = "overview-no-earth-cloud-night-art",
  globalColorGradeProfile = "overview-neutral-grade",
  closeupCompositionProfile = "overview-no-closeup-director",
}: PlanetBodyProps) {
  const [wSeg, hSeg] = sphereSegments;
  const visualRef = useRef<THREE.Mesh>(null);
  const cloudsRef = useRef<THREE.Mesh>(null);
  const selectedFillRef = useRef<THREE.Mesh>(null);
  const bandMaskRef = useRef<THREE.Mesh>(null);
  const spriteRef = useRef<THREE.Sprite>(null);
  const lastPointerDownMs = useRef(0);
  const bloomActions = useOptionalBloomSceneActions();
  const labelOcclusion = useOptionalLabelOcclusion();
  const { camera, size } = useThree();
  const visualRendererProfile = ATLAS_RENDER_STYLE;
  useAtlasVisualRuntimeConsumerV300({
    profile: visualRendererProfile.id,
    group: "solar",
    consumer: "Planet",
    tokenSignature: createAtlasVisualTokenSignatureV300(visualRendererProfile.groups.solar),
  });
  const worldPos = useMemo(() => new THREE.Vector3(), []);
  const baseColorStore = useRef(new THREE.Color());
  const baseEmissiveStore = useRef(0);
  const spriteLodRef = useRef(false);
  const [spriteTex, setSpriteTex] = useState<THREE.CanvasTexture | null>(null);
  const closeQualityRef = useRef(false);
  const closeLightRef = useRef(0);
  const nightLayerRef = useRef<THREE.Mesh>(null);

  useLayoutEffect(() => {
    setSpriteTex(getSharedPlanetGlowTexture());
  }, []);

  // Track which bloom targets are currently registered (imperative, no React re-render).
  const bloomMeshRegistered = useRef(false);
  const bloomSpriteRegistered = useRef(false);

  // Register initial bloom target (mesh mode) and clean up on unmount.
  useLayoutEffect(() => {
    const mesh = visualRef.current;
    const sprite = spriteRef.current;
    if (!bloomActions || !mesh) return;
    if (!spriteLodRef.current) {
      bloomActions.registerBloomTarget(mesh);
      bloomMeshRegistered.current = true;
    }
    return () => {
      if (bloomMeshRegistered.current) {
        bloomActions.unregisterBloomTarget(mesh);
        bloomMeshRegistered.current = false;
      }
      if (sprite && bloomSpriteRegistered.current) {
        bloomActions.unregisterBloomTarget(sprite);
        bloomSpriteRegistered.current = false;
      }
    };
  }, [bloomActions]);

  useFrame((_, dt) => {
    const mesh = visualRef.current;
    if (!mesh) return;
    // the body group carries the physical pole orientation; no extra presentation tilt
    const gasCloseupTiltX = 0;
    const gasCloseupTiltZ = 0;
    const spinY = spinAngleRef ? spinAngleRef.current : mesh.rotation.y;
    if (spinAngleRef) {
      mesh.rotation.y = spinY;
      if (cloudsRef.current) cloudsRef.current.rotation.y = spinY * 1.018;
    }
    mesh.rotation.x = gasCloseupTiltX;
    mesh.rotation.z = gasCloseupTiltZ;
    if (selectedFillRef.current) selectedFillRef.current.rotation.set(gasCloseupTiltX, spinY, gasCloseupTiltZ);
    if (bandMaskRef.current) bandMaskRef.current.rotation.set(gasCloseupTiltX, spinY, gasCloseupTiltZ);
    if (nightLayerRef.current && v55GasArt) nightLayerRef.current.rotation.set(gasCloseupTiltX, spinY, gasCloseupTiltZ);
    if (cloudsRef.current && v55GasArt) cloudsRef.current.rotation.set(gasCloseupTiltX, spinY * 1.018, gasCloseupTiltZ);
    mesh.getWorldPosition(worldPos);
    const dist = worldPos.distanceTo(camera.position);
    const persp = camera as THREE.PerspectiveCamera;
    if (!persp.isPerspectiveCamera || dist < 1e-8) return;
    const vFov = (persp.fov * Math.PI) / 180;
    const frustumH = 2 * Math.tan(vFov / 2) * dist;
    const diameterPx = ((2 * radius) / frustumH) * size.height;

  const wasSprite = spriteLodRef.current;
    let next = wasSprite;
    closeQualityRef.current = selected || diameterPx > 92;
    if (forceSurface || closeQualityRef.current) {
      next = false;
    } else if (!wasSprite && diameterPx < SPRITE_LOD_ENTER_PX) next = true;
    if (wasSprite && diameterPx > SPRITE_LOD_EXIT_PX) next = false;
    if (next !== wasSprite) {
      spriteLodRef.current = next;
      // Imperative visibility toggle: no React setState, no re-render flicker.
      mesh.visible = !next;
      const sp = spriteRef.current;
      if (sp) sp.visible = next;
      // Handle bloom registration imperatively.
      if (bloomActions) {
        if (next) {
          // Switching to sprite: unregister mesh, register sprite.
          if (bloomMeshRegistered.current) {
            bloomActions.unregisterBloomTarget(mesh);
            bloomMeshRegistered.current = false;
          }
          if (sp && !bloomSpriteRegistered.current) {
            bloomActions.registerBloomTarget(sp);
            bloomSpriteRegistered.current = true;
          }
        } else {
          // Switching to mesh: unregister sprite, register mesh.
          if (sp && bloomSpriteRegistered.current) {
            bloomActions.unregisterBloomTarget(sp);
            bloomSpriteRegistered.current = false;
          }
          if (!bloomMeshRegistered.current) {
            bloomActions.registerBloomTarget(mesh);
            bloomMeshRegistered.current = true;
          }
        }
      }
    }

    if (next && spriteRef.current && frustumH > 1e-8) {
      const targetPx = Math.max(atlasBodyStyle?.spriteMinPx ?? MIN_PLANET_ICON_PX, diameterPx);
      const world = (targetPx / size.height) * frustumH;
      spriteRef.current.scale.setScalar(world);
    }

    const mat = mesh?.material as THREE.MeshPhysicalMaterial | undefined;
    const closeLight = closeQualityRef.current ? 1 : 0;
    closeLightRef.current = THREE.MathUtils.lerp(
      closeLightRef.current,
      closeLight,
      1 - Math.pow(0.0015, Math.max(0.001, dt))
    );
    const textureFill = atlasTextureFillRuntime !== undefined
      ? atlasTextureFillRuntime
      : map
        ? closeLightRef.current * (selected ? 0.105 : showAtmosphere ? 0.055 : 0.04)
        : closeLightRef.current * 0.045;
    if (nightSideMaterial) {
      const nightMesh = nightLayerRef.current;
      if (nightMesh) {
        nightMesh.getWorldPosition(_nightLayerWorldPos);
        _nightLayerWorldPos.negate().normalize();
        nightSideMaterial.uniforms.uSunDirection.value.copy(_nightLayerWorldPos);
        depthLightingMaterial.uniforms.uSunDirection.value.copy(_nightLayerWorldPos);
        colorGradeMaterial.uniforms.uSunDirection.value.copy(_nightLayerWorldPos);
      }
        nightSideMaterial.uniforms.uOpacity.value = (selected
        ? v55EarthCloudNight ? V76_CLOSEUP_VISUAL_BUDGETS.earth.nightLayerOpacity : cinematicEarth ? referenceCloseupMaterial ? 0.52 : 0.64 : 0.68
        : 0.42) * visualRendererProfile.groups.solar.nightSideExposure;
    }
    const surfaceBase = map ? TEXTURED_SURFACE_BASE : baseColorStore.current;
    const spMat = spriteRef.current?.material as THREE.SpriteMaterial | undefined;
    if (mat) {
      mat.color.copy(surfaceBase);
      mat.emissiveIntensity = Math.max(baseEmissiveStore.current, textureFill);
    }
    if (spMat) spMat.color.copy(baseColorStore.current);
  });

  const pickRadius = useMemo(
    () => Math.max(radius * 10, 0.72),
    [radius]
  );

  useLayoutEffect(() => {
    const mesh = visualRef.current;
    if (!mesh || labelBodyIndex === undefined || !labelOcclusion) return;
    labelOcclusion.registerOccluder(mesh, labelBodyIndex);
    return () => labelOcclusion.unregisterOccluder(mesh);
  }, [labelOcclusion, labelBodyIndex, radius]);

  const {
    atlasBodyStyle, atlasBumpScale, atlasEmissiveIntensity,
    atlasGasGiant,
    atlasSpriteBlending, atlasSpriteColor, atlasSpriteOpacity,
    atlasSurface, atlasTerrestrial, atlasTextureFillRuntime,
    cinematicCloseup, cinematicEarth, cinematicGasGiant,
    colorGradeMaterial, depthLightingMaterial, hasRealTexture,
    keyLightFillMaterial, limbMaterial, materialColor,
    materialEnvMapIntensity, materialRoughness, nightSideMaterial,
    normalScale, referenceCloseupMaterial, referenceGasGiantMaterial,
    selectedSurfaceFillColor, selectedSurfaceFillOpacity, surfaceMap,
    textureEmissiveColor, v152EarthInspect, v152JupiterInspect,
    v49AtmosphereDepth, v49EarthMaterial, v49GasMaterial,
    v50GasPortrait, v51GasKeyFill,
    v51SaturnKeyFill, v52GasDepth,
    v52SaturnDepth, v53EarthColor, v55EarthCloudNight,
    v55GasArt, v55GlobalColor, v55SaturnGasArt,
  } = usePlanetPresentationMaterials({
    bodyId, radius, map,
    color, emissive, emissiveIntensity,
    roughness, envMapIntensity, selected,
    terminatorSoftness: visualRendererProfile.groups.solar.terminatorSoftness,
    showAtmosphere, nightMap, nightMaskMap,
    atlasVisualProfile, cinematicLightingProfile, referenceGradePlanetMaterialProfile,
    selectedBodyMaterialProfile, selectedBodyAtmosphereDepthProfile, selectedBodyTerminatorProfile,
    selectedBodyKeyLightProfile, selectedBodyDepthLightingProfile, selectedBodyColorGradeProfile,
    selectedBodyGasGiantArtProfile, selectedBodyEarthCloudNightProfile, globalColorGradeProfile,
    closeupCompositionProfile, baseColorStore, baseEmissiveStore,
  });

  const handlePickPointerDown = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      onBodyPointerDown?.(e);
      const now = performance.now();
      if (now - lastPointerDownMs.current < 420) {
        lastPointerDownMs.current = 0;
        onBodyDoubleClick?.(e);
      } else {
        lastPointerDownMs.current = now;
      }
    },
    [onBodyPointerDown, onBodyDoubleClick]
  );

  const colorGradeLayerActive = selected && hasRealTexture && (
    selectedBodyColorGradeProfile !== "overview-neutral-color" ||
    v55EarthCloudNight ||
    v55GlobalColor
  );
  const depthLightingLayerActive = selected && hasRealTexture && !v55GasArt &&
    selectedBodyDepthLightingProfile !== "overview-no-depth-lighting" &&
    !colorGradeLayerActive;

  // A11: umbra/penumbra from moons and parent planet on the sunlit surface and clouds
  const eclipsePatch = useMemo(() => (eclipseUniforms ? eclipseOnBeforeCompile(eclipseUniforms) : NO_SHADER_PATCH), [eclipseUniforms]);
  // ...and on the presentation overlays that add or replace light over the lit surface
  const eclipseOverlayPatch = useMemo(() => (eclipseUniforms ? eclipseOverlayOnBeforeCompile(eclipseUniforms) : NO_SHADER_PATCH), [eclipseUniforms]);
  useEffect(() => {
    for (const m of [keyLightFillMaterial, depthLightingMaterial, colorGradeMaterial, limbMaterial]) {
      if (m.onBeforeCompile === eclipseOverlayPatch) continue;
      m.onBeforeCompile = eclipseOverlayPatch;
      m.needsUpdate = true;
    }
  }, [eclipseOverlayPatch, keyLightFillMaterial, depthLightingMaterial, colorGradeMaterial, limbMaterial]);

  // 美 9: disc-integrated brightness follows the measured V-band phase curve (planetPhotometry.ts).
  // Bodies with a reference and a real map get gain(α) on the Sun's direct diffuse light; in the
  // overview their surface is then a plain diffuse reflector (no emissive fill, clearcoat, sheen,
  // metalness, specular, environment light, Sun-independent rim or atmosphere halo), because the
  // measured curve already contains everything the disc reflects. Selected close-ups keep their
  // presentation layers.
  // Venus and Earth are calibrated only with their overview cloud layers (SolarSystemBodies.tsx):
  // Venus' opaque uniform deck carries the gain; Earth's surface and white cloud layer share it, and
  // its single-scattering shell stays as drawn (its share is taken out of the gain table).
  // The Venus close-up keeps the same calibrated deck (SolarSystemBodies.tsx passes the deck map
  // when Venus is selected too): in visible light the clouds hide the surface completely, so the
  // radar surface map under it is covered. Titan gets the same kind of opaque layer (its haze),
  // Lambert-lit with no measured phase curve.
  const overviewLayerBody = bodyId === "venus" || bodyId === "earth";
  const deckRadius = clouds ? OPAQUE_DECK_RADIUS[bodyId] : undefined;
  const opaqueDeck = deckRadius !== undefined;
  const overviewLayerCalibrated = overviewLayerBody && hasRealTexture && Boolean(clouds) &&
    (bodyId === "venus" || (!selected && Boolean(cloudAlphaMap)));
  const photometry = useMemo(
    () => (overviewLayerBody ? (overviewLayerCalibrated ? photometricTables(bodyId) : null) : hasRealTexture ? photometricTables(bodyId) : null),
    [bodyId, hasRealTexture, overviewLayerBody, overviewLayerCalibrated],
  );
  const surfacePhotometry = bodyId === "venus" ? null : photometry;
  const cloudPhotometry = overviewLayerBody ? photometry : null;
  // 美 11: the selected Moon is lit with the LROC Hapke model of the Orion close-up
  // (moonHapkeSurface.ts) once its maps have loaded; until then, and when not selected, it stays
  // on the 美 9 surface. Like the 美 9 overview it is then a plain reflector without overlays.
  const hapkeAssets = useMoonHapkeAssets(bodyId === "moon" && selected && hasRealTexture);
  const hapkeMoon = bodyId === "moon" && selected && hasRealTexture && hapkeAssets !== null;
  const surfacePatch = useMemo(
    () => (hapkeMoon && hapkeAssets ? moonHapkeOnBeforeCompile(hapkeAssets, eclipseUniforms ? eclipsePatch : undefined)
      : surfacePhotometry ? photometricOnBeforeCompile(surfacePhotometry, eclipseUniforms ? eclipsePatch : undefined) : eclipsePatch),
    [hapkeMoon, hapkeAssets, surfacePhotometry, eclipsePatch, eclipseUniforms],
  );
  const surfaceProgramKey = useMemo(
    () => () => `planet-surface:${hapkeMoon ? "hapke" : surfacePhotometry ? "photometric" : "plain"}:${eclipseUniforms ? "eclipse" : "none"}`,
    [hapkeMoon, surfacePhotometry, eclipseUniforms],
  );
  const cloudPatch = useMemo(
    () => (cloudPhotometry ? photometricOnBeforeCompile(cloudPhotometry, eclipseUniforms ? eclipsePatch : undefined) : eclipsePatch),
    [cloudPhotometry, eclipsePatch, eclipseUniforms],
  );
  const cloudProgramKey = useMemo(
    () => () => `planet-clouds:${cloudPhotometry ? "photometric" : "plain"}:${eclipseUniforms ? "eclipse" : "none"}`,
    [cloudPhotometry, eclipseUniforms],
  );
  const plainReflector = (Boolean(photometry) && !selected) || hapkeMoon;
  // a new patch needs a new program; three only re-evaluates the program when the material version changes
  useEffect(() => {
    const m = visualRef.current?.material as THREE.Material | undefined;
    if (m) m.needsUpdate = true;
  }, [surfacePatch]);
  const closeupAtmosphere = selected ? CLOSEUP_ATMOSPHERES.get(bodyId) : undefined;

  return (
    <group position={position} frustumCulled={false} name={`atlas-body:${bodyId}`} userData={{ displayRadius: radius, eclipse: eclipseUniforms }}>
      <mesh renderOrder={3} onPointerDown={handlePickPointerDown}>
        <sphereGeometry args={[pickRadius, Math.max(20, wSeg / 6), Math.max(20, hSeg / 6)]} />
        <meshBasicMaterial
          transparent
          opacity={0}
          depthWrite={false}
          depthTest
          side={THREE.DoubleSide}
          wireframe={false}
        />
      </mesh>
      <mesh
        ref={visualRef}
        name={hapkeMoon ? "moon-hapke-surface" : undefined}
        renderOrder={2}
        visible={true}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <sphereGeometry args={[radius, wSeg, hSeg]} />
        <meshPhysicalMaterial
          color={materialColor}
          map={surfaceMap}
          normalMap={normalMap ?? undefined}
          normalScale={normalMap ? normalScale : undefined}
          // albedo-as-height only for solid surfaces; on gas giants and Earth (oceans,
          // clouds) it turns bright bands and clouds into fake relief
          bumpMap={!normalMap && !SMOOTH_SURFACE_BODY_IDS.has(bodyId) ? surfaceMap : undefined}
          bumpScale={!normalMap && !SMOOTH_SURFACE_BODY_IDS.has(bodyId) ? atlasBumpScale ?? radius * (hasRealTexture ? 0.026 : 0.011) : 0}
          roughnessMap={roughnessMap ?? undefined}
          roughness={Math.max(
            visualRendererProfile.planetRoughnessMinimum,
            materialRoughness * visualRendererProfile.planetRoughnessMultiplier,
          )}
          metalness={plainReflector ? 0 : metalness}
          specularIntensity={plainReflector ? 0 : 1}
          emissive={textureEmissiveColor}
          emissiveMap={hasRealTexture && selected ? surfaceMap : undefined}
          emissiveIntensity={
            plainReflector ? 0 : atlasSurface
              ? Math.max(atlasTextureFillRuntime ?? (v55GasArt ? 0.036 : 0.055), v152EarthInspect ? SCIENTIFIC_VISUAL_FIDELITY_V152_BUDGETS.earth.minimumTextureEmissive : v55GasArt ? Math.min(atlasEmissiveIntensity ?? 0, 0.045) : atlasEmissiveIntensity ?? 0)
              : Math.max(
                  emissiveIntensity * (selected ? (v55GasArt || v55EarthCloudNight ? 0.13 : 0.22) : 0.28),
                  selected ? (hasRealTexture ? (v55GasArt ? 0.058 : v55EarthCloudNight ? 0.048 : 0.105) : 0.08) : 0,
                )
          }
          envMapIntensity={plainReflector ? 0 : Math.min(
            visualRendererProfile.planetEnvironmentMaximum,
            materialEnvMapIntensity + visualRendererProfile.planetEnvironmentOffset,
          )}
          clearcoat={plainReflector ? 0 : atlasSurface ? (atlasTerrestrial ? (v55EarthCloudNight ? 0.035 : v49EarthMaterial ? 0.045 : 0.08) : v55GasArt ? 0.018 : 0.035) : selected ? (v55GasArt ? 0.04 : v55EarthCloudNight ? 0.085 : v49EarthMaterial ? 0.11 : 0.18) : showAtmosphere ? 0.14 : 0.035}
          clearcoatRoughness={showAtmosphere ? (cinematicCloseup ? (v55EarthCloudNight ? 0.68 : v49EarthMaterial ? 0.62 : 0.5) : 0.42) : v55GasArt ? 0.96 : 0.82}
          sheen={plainReflector ? 0 : showAtmosphere ? (cinematicCloseup ? (v55EarthCloudNight ? 0.055 : v49AtmosphereDepth ? 0.075 : 0.1) : 0.13) : v55GasArt ? 0.014 : 0.026}
          sheenRoughness={0.72}
          wireframe={false}
          onBeforeCompile={surfacePatch}
          customProgramCacheKey={surfaceProgramKey}
        />
      </mesh>
      {selected && hasRealTexture && selectedSurfaceFillOpacity > 0 && !hapkeMoon ? (
        <mesh ref={selectedFillRef} renderOrder={2.66} frustumCulled={false}>
          <sphereGeometry args={[radius * 1.0016, wSeg, hSeg]} />
          <meshBasicMaterial
            map={surfaceMap}
            color={selectedSurfaceFillColor}
            transparent
            opacity={selectedSurfaceFillOpacity}
            depthWrite={false}
            depthTest
            toneMapped={false}
            blending={v152EarthInspect ? THREE.AdditiveBlending : THREE.NormalBlending}
            onBeforeCompile={eclipseOverlayPatch}
          />
        </mesh>
      ) : null}
      {selected && hasRealTexture && (v51GasKeyFill || v55GasArt) ? (
        <mesh renderOrder={2.72} frustumCulled={false}>
          <sphereGeometry args={[radius * 1.0025, wSeg, hSeg]} />
          <primitive object={keyLightFillMaterial} attach="material" />
        </mesh>
      ) : null}
      {depthLightingLayerActive && !hapkeMoon ? (
        <mesh renderOrder={2.86} frustumCulled={false}>
          <sphereGeometry args={[radius * 1.0032, wSeg, hSeg]} />
          <primitive object={depthLightingMaterial} attach="material" />
        </mesh>
      ) : null}
      {colorGradeLayerActive && !hapkeMoon ? (
        <mesh renderOrder={2.9} frustumCulled={false}>
          <sphereGeometry args={[radius * 1.0038, wSeg, hSeg]} />
          <primitive object={colorGradeMaterial} attach="material" />
        </mesh>
      ) : null}
      {!showAtmosphere && !plainReflector && !closeupAtmosphere && !opaqueDeck ? (
        <mesh renderOrder={3} frustumCulled={false}>
          <sphereGeometry args={[radius * 1.01, wSeg, hSeg]} />
          <primitive object={limbMaterial} attach="material" />
        </mesh>
      ) : null}
      {spriteTex ? (
        <sprite ref={spriteRef} visible={false} renderOrder={2}>
          <spriteMaterial
            map={spriteTex}
            color={atlasSpriteColor}
            transparent
            opacity={atlasSpriteOpacity}
            toneMapped={false}
            depthTest
            depthWrite={false}
            blending={atlasSpriteBlending}
          />
        </sprite>
      ) : null}
      {showAtmosphere && bodyId === "earth" ? (
        // single-scattering shell at the scene's sun irradiance (美 5, app/lib/earthAtmosphere.ts)
        <AtmosphereShell radius={radius} />
      ) : closeupAtmosphere ? (
        <AtmosphereShell radius={radius} profile={closeupAtmosphere} name={bodyId + "-atmosphere"}
          sunDirection={eclipseUniforms?.uEclSun.value} />
      ) : showAtmosphere && !plainReflector && !opaqueDeck ? (
        <EarthAtmosphereGlow
          radius={radius}
          atmosphereColor={atmosphereColor}
          atmospherePower={selected ? 3.85 : 3.25}
          atmosphereIntensity={
            v49GasMaterial || cinematicGasGiant || atlasGasGiant || v55GasArt
                ? selected ? v55GasArt ? 0.115 : v52GasDepth ? 0.155 : v51GasKeyFill ? 0.205 : v50GasPortrait ? 0.17 : v49GasMaterial ? 0.13 : referenceGasGiantMaterial ? 0.16 : 0.2 : 0.12
                : selected ? (v49AtmosphereDepth ? 0.14 : 0.26) : 0.18
          }
        />
      ) : null}
      {clouds ? (
        <mesh ref={cloudsRef} name={opaqueDeck ? bodyId + "-opaque-deck" : ""} renderOrder={4} frustumCulled={false}>
          <sphereGeometry args={[radius * (deckRadius ?? (v55EarthCloudNight ? 1.006 : 1.008)), wSeg, hSeg]} />
          <meshStandardMaterial
            // a new material when the patch changes: the cloud map is often a constant 1×1 texture,
            // so nothing else makes three.js recompile when the photometry tables arrive
            key={cloudPhotometry ? "photometric" : "plain"}
            // an opaque deck stays opaque under every renderer profile (the profiles thin real cloud cover)
            map={clouds}
            alphaMap={cloudAlphaMap ?? undefined}
            transparent
            opacity={opaqueDeck ? 1 : (selected ? (v55EarthCloudNight ? V76_CLOSEUP_VISUAL_BUDGETS.earth.cloudOpacity : v53EarthColor ? 0.36 : v49EarthMaterial ? 0.38 : cinematicEarth ? referenceCloseupMaterial ? 0.5 : 0.44 : 0.54) : overviewCloudOpacity) * visualRendererProfile.groups.solar.cloudOpacity}
            depthWrite={false}
            depthTest
            metalness={0}
            roughness={1}
            onBeforeCompile={cloudPatch}
            customProgramCacheKey={cloudProgramKey}
            blending={THREE.NormalBlending}
          />
        </mesh>
      ) : null}
      {bandMask && selected && (v49GasMaterial || v51GasKeyFill || v52GasDepth || v55GasArt) ? (
        <mesh ref={bandMaskRef} renderOrder={3.25} frustumCulled={false}>
          <sphereGeometry args={[radius * 1.002, wSeg, hSeg]} />
          <meshBasicMaterial
            map={bandMask}
          color={v55GasArt ? (v55SaturnGasArt ? "#d1b982" : "#f0bf86") : v51SaturnKeyFill ? "#dfc38b" : "#d8c4a4"}
          transparent
            opacity={v152JupiterInspect ? SCIENTIFIC_VISUAL_FIDELITY_V152_BUDGETS.jupiter.bandMaskOpacity : v55GasArt ? (v55SaturnGasArt ? 0.2 : V76_CLOSEUP_VISUAL_BUDGETS.jupiter.bandMaskOpacity) : v52GasDepth ? (v52SaturnDepth ? 0.12 : 0.14) : v51GasKeyFill ? (v51SaturnKeyFill ? 0.085 : 0.105) : v50GasPortrait ? 0.18 : 0.105}
            blending={v55GasArt ? THREE.AdditiveBlending : v51GasKeyFill ? THREE.AdditiveBlending : THREE.MultiplyBlending}
            onBeforeCompile={v55GasArt || v51GasKeyFill ? eclipseOverlayPatch : NO_SHADER_PATCH}
            depthWrite={false}
            depthTest
            toneMapped={false}
          />
        </mesh>
      ) : null}
      {nightMap ? (
        <mesh ref={nightLayerRef} name={bodyId + "-night-lights"} renderOrder={4} frustumCulled={false}>
          <sphereGeometry args={[radius * 1.004, wSeg, hSeg]} />
          <primitive object={nightSideMaterial} attach="material" />
        </mesh>
      ) : null}
      {label ? (
        <BodyLabel
          text={label}
          position={[0, radius * 1.32, 0]}
          fadeNear={labelFadeNear}
          fadeFar={labelFadeFar}
          distanceFactor={labelDistanceFactor}
          fontSizePx={labelFontSizePx}
          bodyIndex={labelBodyIndex}
          surfaceFadeNear={labelSurfaceFadeNear}
          surfaceFadeFar={labelSurfaceFadeFar}
          lodDiscWorldRadius={labelLodDiscWorldRadius ?? radius}
        />
      ) : null}
    </group>
  );
}
