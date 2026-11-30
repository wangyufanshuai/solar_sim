"use client";

import * as THREE from "three";
import { useEffect, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import { BRIGHT_STARS_TIER1, BRIGHT_STARS_TIER2 } from "../data/brightStarCatalog";
import { sceneSkyDirection } from "../lib/skyFrame";
import {
  STAR_PSF_SIGMA_PX,
  createStarPointMaterial,
  starSceneIlluminance,
  unitLuminance,
  updateStarPixelSolidAngle,
} from "../lib/skyPhotometry";

const SPHERE_RADIUS = 8000;

function raDecToXYZ(raHours: number, decDeg: number, radius: number): [number, number, number] {
  const [x, y, z] = sceneSkyDirection(raHours * 15, decDeg);
  return [x * radius, y * radius, z * radius];
}

/**
 * Roadmap A8 (sky): catalogue stars as physical point sources. Each star carries its illuminance
 * E_v(V) in scene units and a colour of unit luminance (the catalogue's sRGB B−V colour, decoded to
 * linear Rec.709); createStarPointMaterial spreads that flux over a Gaussian PSF so the frame holds
 * exactly the star's illuminance (model and approximations in app/lib/skyPhotometry.ts). Whether a
 * star is visible is then decided by the exposure alone: none at sunlit EV ≈ 15, all at night
 * exposures. These stars are also present, compressed and ≈ 1.6 mag+ too faint, in the backdrop
 * texture, so their total is overcounted by at most ≈ 0.24× (an approximation, left in).
 */
export default function BrightStarCatalog({ tier2Loaded = false, excludeIds }: { tier2Loaded?: boolean; /** star ids another layer draws (S6 near stars); keep the set stable */ excludeIds?: ReadonlySet<string> }) {
  const { size } = useThree();
  const dpr = size.width > 0 ? Math.min(window.devicePixelRatio, 2) : 1;

  const stars = useMemo(
    () => (tier2Loaded ? [...BRIGHT_STARS_TIER1, ...BRIGHT_STARS_TIER2] : BRIGHT_STARS_TIER1).filter((s) => !excludeIds?.has(s.id)),
    [tier2Loaded, excludeIds],
  );

  const { geometry, material } = useMemo(() => {
    const count = stars.length;
    const pos = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const flux = new Float32Array(count);
    const linear = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const star = stars[i]!;
      const [x, y, z] = raDecToXYZ(star.raHours, star.decDeg, SPHERE_RADIUS);
      pos.set([x, y, z], i * 3);
      linear.setRGB(star.r, star.g, star.b, THREE.SRGBColorSpace);
      colors.set(unitLuminance(linear.r, linear.g, linear.b), i * 3);
      flux[i] = starSceneIlluminance(star.magV);
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geom.setAttribute("aStarColor", new THREE.BufferAttribute(colors, 3));
    geom.setAttribute("aFlux", new THREE.BufferAttribute(flux, 1));
    return { geometry: geom, material: createStarPointMaterial(STAR_PSF_SIGMA_PX * dpr) };
  }, [dpr, stars]);

  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);

  return (
    <points
      frustumCulled={false}
      renderOrder={-502}
      name="bright-star-catalog"
      onBeforeRender={(renderer, _scene, camera) => updateStarPixelSolidAngle(material, renderer, camera)}
    >
      <primitive object={geometry} attach="geometry" />
      <primitive object={material} attach="material" />
    </points>
  );
}
