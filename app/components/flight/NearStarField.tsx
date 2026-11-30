"use client";
/**
 * Roadmap S6 (parallax layer): the stars within 20 pc drawn as physical point sources at their
 * direction and magnitude seen from the ship (nearStars.ts), in the departure rest frame. The A10
 * camera then aberrates and Doppler-shifts them with the rest of the sky.
 *
 * Photometry as BrightStarCatalog (A8): flux = starSceneIlluminance(V), colour = the blackbody of
 * T_eff at unit luminance (Doppler table, relativisticCamera.ts), spread over the Gaussian PSF of
 * createStarPointMaterial. The geometry is rewritten only when the ship position changes.
 * S6 arrival: the `resolved` star (the target, whose radius is known) is left out of the point layer
 * once it is resolved and drawn by ResolvedStarDisc as a uniform disc of the same illuminance
 * (nearStars.ts starDisc); nothing is drawn for it while the ship is inside its radius.
 */
import * as THREE from "three";
import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { ECLIPTIC_FROM_ICRS, mul, type Vec3 } from "../../lib/skyFrame";
import { blackbodyFromTable } from "../../lib/relativisticCamera";
import { STAR_PSF_SIGMA_PX, createStarPointMaterial, starSceneIlluminance, unitLuminance, updateStarPixelSolidAngle } from "../../lib/skyPhotometry";
import { drawnAsDisc, nearStarDrawn, nearStarView, starDisc, type NearStar } from "./nearStars";

const SPHERE_RADIUS = 8000;
/** distance of the resolved disc's sphere from the camera (scene units; in front of the sky layers) */
const DISC_DISTANCE = 1000;

export type ResolvedStar = { name: string; radiusPc: number };

export default function NearStarField({ stars, shipPc, resolved }: { stars: readonly NearStar[]; shipPc: MutableRefObject<Vec3>; resolved?: ResolvedStar | null }) {
  const { size } = useThree();
  const dpr = size.width > 0 ? Math.min(window.devicePixelRatio, 2) : 1;
  const last = useRef<Vec3 | null>(null);

  const { geometry, material } = useMemo(() => {
    const n = stars.length;
    const colors = new Float32Array(n * 3);
    stars.forEach((s, i) => colors.set(unitLuminance(...blackbodyFromTable(s.teffK).rgb), i * 3));
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geom.setAttribute("aStarColor", new THREE.BufferAttribute(colors, 3));
    geom.setAttribute("aFlux", new THREE.BufferAttribute(new Float32Array(n), 1));
    return { geometry: geom, material: createStarPointMaterial(STAR_PSF_SIGMA_PX * dpr) };
  }, [dpr, stars]);
  useEffect(() => { last.current = null; return () => { geometry.dispose(); material.dispose(); }; }, [geometry, material]);

  useFrame(() => {
    const s = shipPc.current, l = last.current;
    if (l && l[0] === s[0] && l[1] === s[1] && l[2] === s[2]) return;
    last.current = [s[0], s[1], s[2]];
    const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
    const flux = geometry.getAttribute("aFlux") as THREE.BufferAttribute;
    stars.forEach((star, i) => {
      const v = nearStarView(star, s);
      const d = mul(ECLIPTIC_FROM_ICRS, v.dir);
      pos.setXYZ(i, d[0] * SPHERE_RADIUS, d[1] * SPHERE_RADIUS, d[2] * SPHERE_RADIUS);
      const asDisc = resolved && star.name === resolved.name && drawnAsDisc(starDisc(v.distancePc, resolved.radiusPc));
      flux.setX(i, nearStarDrawn(v) && !asDisc ? starSceneIlluminance(v.vMag) : 0);
    });
    pos.needsUpdate = true;
    flux.needsUpdate = true;
  }, -998);
  useEffect(() => { last.current = null; }, [resolved]);

  return (
    <points
      frustumCulled={false}
      renderOrder={-501}
      name="near-star-field"
      onBeforeRender={(renderer, _scene, camera) => updateStarPixelSolidAngle(material, renderer, camera)}
    >
      <primitive object={geometry} attach="geometry" />
      <primitive object={material} attach="material" />
    </points>
  );
}

/**
 * The resolved star as a uniform disc: a sphere of radius DISC_DISTANCE·sin θ centred DISC_DISTANCE
 * along the star's rest-frame direction subtends exactly θ = asin(R / r). Linear radiance
 * E / Ω times the star's unit-luminance blackbody colour, so the disc's illuminance is E.
 */
export function ResolvedStarDisc({ star, radiusPc, shipPc }: { star: NearStar; radiusPc: number; shipPc: MutableRefObject<Vec3> }) {
  const mesh = useRef<THREE.Mesh>(null);
  const color = useMemo(() => unitLuminance(...blackbodyFromTable(star.teffK).rgb), [star.teffK]);
  // in three's transparent list (opacity 1, so it still replaces what is behind it): the sky sphere is
  // transparent with depthTest off, and an opaque disc would be drawn before it and painted over
  const material = useMemo(() => new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, opacity: 1, depthWrite: false }), []);
  const geometry = useMemo(() => new THREE.SphereGeometry(1, 96, 48), []);
  useEffect(() => () => { material.dispose(); geometry.dispose(); }, [geometry, material]);
  useFrame(() => {
    const m = mesh.current;
    if (!m) return;
    const v = nearStarView(star, shipPc.current), disc = starDisc(v.distancePc, radiusPc);
    m.visible = !disc.inside && drawnAsDisc(disc);
    if (!m.visible) return;
    const d = mul(ECLIPTIC_FROM_ICRS, v.dir);
    m.position.set(d[0] * DISC_DISTANCE, d[1] * DISC_DISTANCE, d[2] * DISC_DISTANCE);
    m.scale.setScalar(DISC_DISTANCE * Math.sin(disc.angularRadiusRad));
    const L = starSceneIlluminance(v.vMag) / disc.solidAngleSr;
    material.color.setRGB(color[0] * L, color[1] * L, color[2] * L);
  }, -998);
  return <mesh ref={mesh} name="resolved-star-disc" geometry={geometry} material={material} renderOrder={-400} frustumCulled={false} visible={false} />;
}
