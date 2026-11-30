"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useRef } from "react";
import * as THREE from "three";
import IcrsSkySphere from "./IcrsSkySphere";
import BrightStarCatalog from "./BrightStarCatalog";
import type { FloatingOriginState } from "../lib/floatingOrigin";
import type { MutableRefObject } from "react";
import type { SolarPresentationMode } from "../lib/orbitAtlasPresentation";
import type {
  AtlasCinematicCameraProfile,
  AtlasBackgroundArtGradeProfile,
  AtlasSparseDeepSpaceNegativeSpaceProfile,
  AtlasSparseDeepSpaceStarfieldProfile,
} from "../lib/simulationDiagnosticsTypes";

export default function ScienceBackdrop({
  brightStarTier2 = false,
  presentationMode = "sandbox",
  closeupActive = false,
  cinematicCameraProfile = "overview-atlas",
  onSkyReady,
}: {
  floatingOriginRef?: MutableRefObject<FloatingOriginState>;
  brightStarTier2?: boolean;
  presentationMode?: SolarPresentationMode;
  closeupActive?: boolean;
  cinematicCameraProfile?: AtlasCinematicCameraProfile;
  backgroundArtGradeProfile?: AtlasBackgroundArtGradeProfile;
  sparseDeepSpaceStarfieldProfile?: AtlasSparseDeepSpaceStarfieldProfile;
  sparseDeepSpaceNegativeSpaceProfile?: AtlasSparseDeepSpaceNegativeSpaceProfile;
  onSkyReady?: (ready: boolean) => void;
}) {
  const rootRef = useRef<THREE.Group>(null);
  const camera = useThree((s) => s.camera);
  // A8 (sky): stars and Milky Way are physical radiance; no per-profile opacity or display gain.
  // The close-up and cinematic profiles only decide whether the tier-2 stars are loaded.
  useFrame(() => {
    const root = rootRef.current;
    if (!root) return;
    root.position.copy(camera.position);
  }, -999);

  return (
    <group ref={rootRef} renderOrder={-500}>
      <IcrsSkySphere onTextureState={onSkyReady} />
      <BrightStarCatalog
        tier2Loaded={
          presentationMode === "orbit-atlas" ||
          closeupActive ||
          cinematicCameraProfile === "selected-body-cinematic"
            ? false
            : brightStarTier2
        }
      />
    </group>
  );
}
