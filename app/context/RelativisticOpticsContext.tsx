"use client";

import {
  createContext,
  useContext,
  useRef,
  type MutableRefObject,
  type ReactNode,
} from "react";

export type RelativisticOpticsFrameState = {
  /** A10 relativistic camera: β along the view direction (0 = off) and Doppler on/off. */
  cameraBeta: number;
  cameraDoppler: boolean;
  /**
   * Unit velocity direction of the observer in world (scene) axes; null = along the view direction.
   * Set by F6 hypothetical flight, where the camera may look away from the direction of travel.
   */
  cameraVelocityDirection: readonly [number, number, number] | null;
  /** A8 exposure: auto (metered) or manual EV100; null = the scene's default exposure */
  exposureAuto: boolean;
  exposureEv100: number | null;
  exposureCompensation: number;
};

function createState(): RelativisticOpticsFrameState {
  return { cameraBeta: 0, cameraDoppler: true, cameraVelocityDirection: null, exposureAuto: false, exposureEv100: null, exposureCompensation: 0 };
}

const RelativisticOpticsContext =
  createContext<MutableRefObject<RelativisticOpticsFrameState> | null>(null);

export function RelativisticOpticsProvider({ children }: { children: ReactNode }) {
  const ref = useRef<RelativisticOpticsFrameState>(createState());
  return (
    <RelativisticOpticsContext.Provider value={ref}>
      {children}
    </RelativisticOpticsContext.Provider>
  );
}

export function useRelativisticOpticsStateRef(): MutableRefObject<RelativisticOpticsFrameState> | null {
  return useContext(RelativisticOpticsContext);
}
