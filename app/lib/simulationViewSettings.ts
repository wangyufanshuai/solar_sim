/**
 * View toggles aligned with a Universe Sandbox–style “Graphics / View” panel.
 */
export type SimulationViewSettings = {
  showBodyLabels: boolean;
  showOrbitTrails: boolean;
  showOsculatingOrbits: boolean;
  showReferenceOrbits: boolean;
  showKerrBlackHole: boolean;
  /** CR3BP L1–L5、有效势能等高线；地月视角为地月系，否则为日心系。 */
  showLagrangePoints: boolean;
  /**
   * A10 relativistic camera: observer speed β = v/c along the view direction (0 = off). Exact
   * special-relativistic aberration + Doppler colour/brightness of the rendered scene.
   */
  relativisticCameraBeta: number;
  /** A10: apply the Doppler colour/brightness shift (off = aberration only). */
  relativisticCameraDoppler: boolean;
  /** A8: metered auto exposure (app/lib/exposure.ts); off = manual EV100. */
  exposureAuto: boolean;
  /** A8: manual EV100; null = the scene's default exposure. */
  exposureEv100: number | null;
  /** A8: auto-exposure compensation in EV (+1 = twice as bright). */
  exposureCompensation: number;
  /** Constellation figure lines and their anchor stars. */
  showConstellationLines: boolean;
  /** IAU boundary of the selected constellation (A4: switchable separately from the lines). */
  showConstellationBoundaries: boolean;
  showDeepSkyObjects: boolean;
  showCatalogLabels: boolean;
};

export const DEFAULT_SIMULATION_VIEW_SETTINGS: SimulationViewSettings = {
  showBodyLabels: true,
  /** Energy-tail trails: short fading tails behind each body. */
  showOrbitTrails: true,
  /** Closed Kepler ellipses OFF — eliminates ring clutter. */
  showOsculatingOrbits: true,
  /** Static reference orbit rings OFF by default — only comet-tail trails shown. */
  showReferenceOrbits: true,
  showKerrBlackHole: false,
  showLagrangePoints: false,
  relativisticCameraBeta: 0,
  relativisticCameraDoppler: true,
  exposureAuto: false,
  exposureEv100: null,
  exposureCompensation: 0,
  showConstellationLines: true,
  showConstellationBoundaries: true,
  showDeepSkyObjects: true,
  showCatalogLabels: false,
};
