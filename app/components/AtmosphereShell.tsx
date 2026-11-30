"use client";

/**
 * A ray-marched single-scattering shell (美 5 / A11). The physics and its
 * stated approximations live in app/lib/earthAtmosphere.ts; this component only places the
 * shell and feeds the shader the camera ray, the sun direction and the scene's sun
 * irradiance, so the sky radiance is on the same scale as the Lambert-lit surface.
 *
 * The shell sphere has the atmosphere's top radius (Rt/Rg × planet radius). From outside it
 * draws front faces (depth-tested against the planet, so the in-scattered haze over the disc
 * is kept); with the camera inside the shell (launch scene) it draws back faces.
 *
 * If no `sunDirection` is given, the sun is taken to be at the scene origin (floating origin).
 */

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { ATMOSPHERE, createAtmosphereShellMaterial, type AtmosphereShellProfile } from "../lib/earthAtmosphere";
import { SUN_DISPLAY_IRRADIANCE } from "../lib/sunPhotosphereMaterial";

type Props = {
  /** planet radius in the parent's units */
  radius: number;
  sunDirection?: THREE.Vector3;
  profile?: AtmosphereShellProfile;
  name?: string;
  /** sun irradiance at normal incidence, on the scene's light-intensity scale */
  sunIrradiance?: number;
};

const _center = new THREE.Vector3();
const _scale = new THREE.Vector3();

export default function AtmosphereShell({
  radius, sunDirection, sunIrradiance = SUN_DISPLAY_IRRADIANCE, profile = ATMOSPHERE, name = "earth-atmosphere",
}: Props) {
  const meshRef = useRef<THREE.Mesh>(null);
  const material = useMemo(() => createAtmosphereShellMaterial(radius, profile, sunIrradiance), [radius, profile, sunIrradiance]);
  useEffect(() => () => material.dispose(), [material]);
  const shellRadius = radius * profile.topRadiusKm / profile.groundRadiusKm;

  useFrame(({ camera }) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    mesh.getWorldPosition(_center);
    const sun = material.uniforms.uSun.value as THREE.Vector3;
    if (sunDirection) sun.copy(sunDirection).normalize();
    else sun.copy(_center).negate().normalize();
    mesh.getWorldScale(_scale);
    const inside = camera.position.distanceTo(_center) < shellRadius * _scale.x;
    const side = inside ? THREE.BackSide : THREE.FrontSide;
    if (material.side !== side) {
      material.side = side;
      material.needsUpdate = true;
    }
  });

  return (
    // Apply the additive integral after the transparent surface textures and cloud deck.
    <mesh ref={meshRef} name={name} renderOrder={6} material={material}>
      <sphereGeometry args={[shellRadius, 128, 96]} />
    </mesh>
  );
}
