/**
 * UI-side settings for the general geodesic observer (roadmap S7, kerrGeodesicObserver.ts): the
 * orbit presets shared by the demo and the app, the view settings the studio panel passes to the
 * renderer, and a small store through which the renderer reports where on the worldline the
 * camera is (the panel shows it; the worldline itself only exists inside the renderer).
 */
import type { GeodesicConstants } from "./kerrGeodesicObserver";

/**
 * E = 1 orbits, so they start from any distance. "rain" is the closed-form infall observer,
 * integrated; "spin" (L = 2, Q = 3) and "polar" (L = 0, Q = 10) plunge for every spin; "whirl"
 * (L = 3.4, Q = 1) plunges for a ≤ 0 and turns back for prograde spin. Θ ≥ 0 at the start needs
 * |cot θ| ≤ √(Q / L²) for E = 1: θ within 41° of the disk plane for "spin", 16° for "whirl".
 */
export const GEODESIC_ORBITS = {
  rain: { energy: 1, angularMomentum: 0, carterQ: 0 },
  spin: { energy: 1, angularMomentum: 2, carterQ: 3 },
  polar: { energy: 1, angularMomentum: 0, carterQ: 10 },
  whirl: { energy: 1, angularMomentum: 3.4, carterQ: 1 },
} satisfies Record<string, GeodesicConstants>;

export type GeodesicOrbitId = keyof typeof GEODESIC_ORBITS;

export type KerrGeodesicView = {
  orbit: GeodesicOrbitId;
  /** position along the integrated worldline, ‰ of its proper time (0 = the start, 1000 = its end) */
  tauPermille: number;
  /** "gyroscope": parallel-transported camera axes; "hole": aimed at the hole's coordinate direction */
  look: "gyroscope" | "hole";
};

export const DEFAULT_KERR_GEODESIC_VIEW: KerrGeodesicView = { orbit: "spin", tauPermille: 0, look: "gyroscope" };

let readout = "";
const listeners = new Set<() => void>();

export function setKerrGeodesicReadout(text: string): void {
  if (text === readout) return;
  readout = text;
  for (const l of listeners) l();
}

export const kerrGeodesicReadout = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  get: () => readout,
};
