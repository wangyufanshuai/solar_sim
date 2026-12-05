/**
 * 美 7-c: shadow geometry for Jupiter and the four Galilean moons from Codex's frozen ephemeris
 * (app/lib/astro/galileanShadowEphemeris.ts) instead of the page's N-body positions.
 *
 * The ephemeris holds the Sun and the four moons relative to Jupiter's centre, ECLIPJ2000 km,
 * geometric, on 15-minute TDB nodes from Horizons (JD TDB 2451545–2451575); a time between nodes is
 * a cubic Lagrange interpolation (Codex's sampleGalileanShadowVector). For a time inside that window
 * galileanShadowPositionsKm returns those vectors with Jupiter at the origin, and the eclipse
 * uniforms of Jupiter and the four moons are built from them (updateEclipseUniforms' override).
 * Outside the window, before the fixture has loaded, or with the dev switch off it returns null and
 * the N-body positions are used as before.
 *
 * Only the shadows change: the moons' globes are still drawn at the N-body positions. With the clock
 * run from J2000 those differ from the ephemeris by 24–127 km on the shadow axis in the first 15 days
 * (measured, scripts/a11/galilean-ephemeris-check.mts; under 0.5 px in the focus view; approximation,
 * stated). With the dev start epoch (`?epoch=`) the N-body moon phases are approximate, so a globe
 * can sit far from its ephemeris shadow there.
 *
 * The fixture is about 0.5 MB, so it and Codex's sampler module are fetched on the first
 * requestGalileanShadowEphemeris() call (SolarSystemBodies calls it once the clock is inside the
 * window and a Jovian body is selected), not with the first page bundle; only this file is static.
 */
import type { GalileanShadowEphemeris } from "./astro/galileanShadowEphemeris";

type Sampler = typeof import("./astro/galileanShadowEphemeris");
const MOON_IDS = ["io", "europa", "ganymede", "callisto"] as const; // = GALILEAN_MOON_IDS, kept static

/** Window covered by the archive, TDB seconds since J2000 (Codex m7-galilean-shadow-ephemeris.md). */
export const GALILEAN_SHADOW_WINDOW_TDB_S = { start: 0, end: 30 * 86400 } as const;
export const JOVIAN_SHADOW_BODY_IDS: ReadonlySet<string> = new Set(["jupiter", ...MOON_IDS]);

let ephemeris: GalileanShadowEphemeris | null = null;
let sampler: Sampler | null = null;
let loading: Promise<void> | null = null;
let enabled = true;

export function requestGalileanShadowEphemeris(): void {
  if (ephemeris || loading) return;
  loading = import("./astro/galileanShadowEphemeris")
    .then(async (module) => { const e = await module.loadGalileanShadowEphemeris(); sampler = module; ephemeris = e; })
    .catch((error) => { console.warn("[eclipse] Galilean shadow ephemeris unavailable; using N-body positions.", error); });
}

/** Dev switch for same-instant before/after shots (false = N-body positions as before 美 7-c). */
export function setGalileanShadowEphemerisEnabled(on: boolean) { enabled = on; }
export function galileanShadowEphemerisState() {
  return { loaded: ephemeris !== null, enabled };
}

export function inGalileanShadowWindow(tdbSeconds: number) {
  return tdbSeconds >= GALILEAN_SHADOW_WINDOW_TDB_S.start && tdbSeconds <= GALILEAN_SHADOW_WINDOW_TDB_S.end;
}

let cacheT = NaN;
let cache: Record<string, readonly [number, number, number]> | null = null;

/** Sun, Jupiter (origin) and the four moons in km, or null when the ephemeris does not apply. */
export function galileanShadowPositionsKm(tdbSeconds: number): Readonly<Record<string, readonly [number, number, number]>> | null {
  if (!enabled || !ephemeris || !sampler || !Number.isFinite(tdbSeconds)) return null;
  if (tdbSeconds === cacheT) return cache;
  cacheT = tdbSeconds;
  const u = (tdbSeconds - ephemeris.startTdbSeconds) / ephemeris.stepSeconds;
  if (u < 0 || u > ephemeris.sampleCount - 1) return (cache = null);
  const out: Record<string, readonly [number, number, number]> = {
    jupiter: [0, 0, 0],
    sun: sampler.sampleGalileanShadowVector(ephemeris.sunFromJupiterKm, u),
  };
  for (const id of sampler.GALILEAN_MOON_IDS) out[id] = sampler.sampleGalileanShadowVector(ephemeris.moonFromJupiterKm[id], u);
  return (cache = out);
}
