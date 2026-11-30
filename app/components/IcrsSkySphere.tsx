"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { getAtlasDeliveryProfile } from "../lib/atlasDeliveryProfile";
import { isAtlasDevMode } from "../lib/atlasDevMode";
import { acquireAtlasTextureResourceV289 } from "../lib/atlasResourceLifecycle";
import { SCENE_FROM_LEGACY_SKY } from "../lib/skyFrame";
import { createIcrsSkyMaterial, type SkyMask } from "../lib/skyPhotometry";
import { configureSkyTexture, loadFirstAvailable } from "./skyTextureLoading";

/**
 * Overview sky backdrop in the true sky frame (roadmap 美 3, A9/A13).
 *
 * Texture: NASA SVS Deep Star Maps 2020 (Milky Way + Hipparcos/Tycho stars), ICRS plate
 * carrée, row 0 = δ +90°, u = 0.5 − α/360; built locally by scripts/a9/build-sky-assets.mts
 * and scripts/a9/build-sky-tiers.mts. Loaded progressively: 1k (~90 KB) → 4k (~2.9 MB) →
 * 8k (~12 MB, desktop only); each tier replaces and frees the previous one.
 *
 * Orientation: the texture coordinate is computed per fragment from the object-space
 * direction d of the sphere, which is in the legacy basis L = (cos δ cos α, sin δ, cos δ sin α):
 * u = atan2(d.z, −d.x)/2π (= 0.5 − α/360 mod 1), v = 1 − acos(d.y)/π (= 0.5 + δ/180), the
 * same layout three's SphereGeometry uses. Interpolating the geometry's own uv across the flat
 * facets of a 128×64 sphere put stars up to ~1 texel off; per-fragment u, v is exact. Mip level
 * comes from textureGrad with the derivative of whichever of u, fract(u) is continuous at this
 * fragment, so the wrap at α = 180° does not drop a column to the coarsest mip. The group applies
 * SCENE_FROM_LEGACY_SKY (skyFrame.ts), so a texel at (α, δ) lands on sceneSkyDirection(α, δ),
 * the same direction the star, constellation and label layers use. No art rotation, no
 * parallax UV offset (either would move the stars off their catalogue positions).
 *
 * Radiance (roadmap A8, sky): the JPEG stores sRGB(1 − e^(−l)), l = 0.2·L_mw/P99.5(L_mw) + 0.6·L_stars
 * (see the build scripts). Sampling with SRGBColorSpace returns s = 1 − e^(−l); the shader inverts
 * it, l = −ln(1 − s) (s clamped at 254.5/255, the last JPEG step), and multiplies by
 * SKY_SCENE_PER_DECODED_UNIT, giving physical scene radiance calibrated on catalogue stars
 * (app/lib/skyPhotometry.ts, scripts/a9/sky-photometry.mts). No display gain, tint or offset: the
 * sky is as bright as it is, and the exposure decides whether it shows (black at sunlit EV ≈ 15).
 * Approximation: the texture is filtered before the inversion, so a minified bright star texel
 * loses flux (the logarithm of a mean is not the mean of logarithms); the NASA map's bright stars
 * and Milky Way contrast are compressed/stretched as listed in skyPhotometry.ts. The radiance is
 * ~1e-7 scene units, below half-float precision, so the scene needs float render targets
 * (ThreeJsPostPipeline); on contexts without them the sky underflows to black. The material is
 * createIcrsSkyMaterial (app/lib/skyPhotometry.ts), where the GPU suite tests it.
 */
export const ICRS_SKY_TIERS = {
  preview: "/textures/sky/sky-icrs-display-1k.jpg",
  base: "/textures/sky/nasa_milkyway_2020_4k_balanced.jpg",
  quality: "/textures/sky/sky-icrs-display-8k.jpg",
} as const;

const SKY_TRANSFORM = (() => {
  const m = SCENE_FROM_LEGACY_SKY;
  const matrix = new THREE.Matrix4().set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  matrix.decompose(position, quaternion, scale); // det −1 → one negative scale component
  return { quaternion, scale };
})();

export default function IcrsSkySphere({ onTextureState, masks }: { onTextureState?: (ready: boolean) => void; /** discs of the texture to black out (createIcrsSkyMaterial); keep the array stable */ masks?: readonly SkyMask[] }) {
  const { gl, camera, size } = useThree();
  const rootRef = useRef<THREE.Group>(null);
  const localCamera = useRef(new THREE.Vector3());
  const onTextureStateRef = useRef(onTextureState);
  onTextureStateRef.current = onTextureState;
  const [ready, setReady] = useState(false);
  const desktopQuality = size.width >= 768 && getAtlasDeliveryProfile() !== "vercel-lite";

  const material = useMemo(() => createIcrsSkyMaterial(masks), [masks]);
  useEffect(() => () => material.dispose(), [material]);

  useEffect(() => {
    let cancelled = false;
    let current: { texture: THREE.Texture; release: () => void } | null = null;
    const loader = new THREE.TextureLoader();
    const tiers = desktopQuality
      ? [ICRS_SKY_TIERS.preview, ICRS_SKY_TIERS.base, ICRS_SKY_TIERS.quality]
      : [ICRS_SKY_TIERS.preview, ICRS_SKY_TIERS.base];
    const show = (texture: THREE.Texture, tier: number) => {
      if (cancelled) { texture.dispose(); return; }
      configureSkyTexture(texture, gl);
      const previous = current;
      current = { texture, release: acquireAtlasTextureResourceV289(texture, "atlas", `icrs-sky-tier-${tier}`, "sky-backdrop") };
      material.uniforms.uMap.value = texture;
      if (previous) { previous.release(); previous.texture.dispose(); }
      setReady(true);
      onTextureStateRef.current?.(true);
      if (isAtlasDevMode()) {
        // measurement hook for scripts/a9-sky-check.mts (time to first non-black sky)
        const w = window as unknown as { __atlasSkyTiersV1?: Array<{ tier: number; width: number; atMs: number }> };
        (w.__atlasSkyTiersV1 ??= []).push({ tier, width: (texture.image as { width?: number } | undefined)?.width ?? 0, atMs: performance.now() });
      }
    };
    // The preview tier is requested first and the larger tiers after it lands, so the first
    // non-black sky does not wait behind megabytes of JPEG on a slow link.
    const loadFrom = (tier: number) => {
      if (tier >= tiers.length || cancelled) return;
      loadFirstAvailable(loader, [tiers[tier]], (texture) => {
        if (cancelled) { texture.dispose(); return; }
        show(texture, tier);
        loadFrom(tier + 1);
      }, () => {
        if (tier === 0) onTextureStateRef.current?.(false);
        loadFrom(tier + 1);
      });
    };
    loadFrom(0);
    return () => {
      cancelled = true;
      material.uniforms.uMap.value = null;
      if (current) { current.release(); current.texture.dispose(); }
      current = null;
      setReady(false);
    };
  }, [desktopQuality, gl, material]);

  useFrame(() => {
    const root = rootRef.current;
    if (!root) return;
    // keep the sphere centred on the camera (the parent may itself follow the camera)
    localCamera.current.copy(camera.position);
    root.parent?.worldToLocal(localCamera.current);
    root.position.copy(localCamera.current);
  }, -1000);

  return (
    <group ref={rootRef} quaternion={SKY_TRANSFORM.quaternion} scale={SKY_TRANSFORM.scale} frustumCulled={false} visible={ready} name="icrs-sky">
      <mesh frustumCulled={false} renderOrder={-10000} scale={900000}>
        <sphereGeometry args={[1, 128, 64]} />
        <primitive object={material} attach="material" />
      </mesh>
    </group>
  );
}
