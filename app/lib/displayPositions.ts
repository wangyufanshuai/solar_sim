/**
 * 美 7-c: one display-position layer for the main Atlas scene, so the Galilean moons' globes,
 * labels, focus camera, probe and distance read-outs sit where their shadows are computed.
 *
 * displayPosAu(p) is `p.posAu` (the N-body state, same array object, so bit-for-bit identical)
 * except when Codex's Galilean shadow ephemeris applies (galileanShadowSource.ts: loaded, enabled,
 * time inside TDB 0–30 days). Then it is a copy in which Io, Europa, Ganymede and Callisto are
 * moved to Jupiter's N-body position + their ephemeris vector from Jupiter (ECLIPJ2000 km / AU_KM,
 * the frame of posAu). Everything else in the copy is posAu unchanged.
 *
 * Window edges: within EDGE_SECONDS (1 day) of either end the moon offset from Jupiter is blended
 * N-body → ephemeris with weight w = smoothstep(distance to the start) · smoothstep(distance to the end),
 * so the globes do not jump when the clock crosses the window boundary. Inside, w = 1 and
 * the ephemeris vector is used as is. With the clock run from J2000 the two differ by 24–127 km
 * (well under a pixel in the focus view); with the dev start epoch (`?epoch=`) the N-body moon
 * phases are approximate and a moon can visibly slide during the blend (approximation, stated).
 *
 * jovianDisplayKm(p) is the same geometry in the form updateEclipseUniforms' override takes (km,
 * Jupiter at the origin, the Sun from the ephemeris), so a moon's shadow axis starts at the centre
 * of the globe that is drawn.
 *
 * Not moved: osculating ellipses and orbit trails, which describe the N-body orbit itself (its
 * velocity and history); inside the window they differ from the drawn moon by the same ~100 km.
 *
 * Time of the positions: worker physics publishes its calendar with each step (getSimDays()); a
 * main-thread engine advances posAu and the page clock in the same useFrame, so its clock ref is
 * registered here (registerDisplayClock) by the component that owns it.
 */
import { SOLAR_SYSTEM_BODIES } from "../data/planetsJ2000";
import { galileanShadowPositionsKm, GALILEAN_SHADOW_WINDOW_TDB_S } from "./galileanShadowSource";
import { isPhysicsRuntime } from "./physicsRuntime";
import type { SolarSystemPhysicsRef } from "./solarSystemRef";

const AU_KM = 149597870.7;
const DAY_S = 86400;
export const GALILEAN_DISPLAY_EDGE_SECONDS = DAY_S;
const MOONS = ["io", "europa", "ganymede", "callisto"] as const;
const indexOf = (id: string) => SOLAR_SYSTEM_BODIES.findIndex((d) => d.id === id);
const JUPITER = indexOf("jupiter");
const MOON_INDEX = MOONS.map(indexOf);

const clocks = new WeakMap<object, { current: number }>();

/** Main-thread physics: the ref holding the sim-day clock that is advanced together with posAu. */
export function registerDisplayClock(p: SolarSystemPhysicsRef, simDaysRef: { current: number }) {
  if (clocks.get(p) !== simDaysRef) clocks.set(p, simDaysRef);
}

/** TDB seconds since J2000 of the positions currently in p.posAu (NaN if unknown). */
export function displayTdbSeconds(p: SolarSystemPhysicsRef): number {
  if (isPhysicsRuntime(p)) return p.getSimDays() * DAY_S;
  const c = clocks.get(p);
  return c ? c.current * DAY_S : NaN;
}

const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** Blend weight of the ephemeris (1 inside the window, smoothstep to 0 over the last day at each end). */
export function galileanDisplayWeight(tdbSeconds: number): number {
  const { start, end } = GALILEAN_SHADOW_WINDOW_TDB_S;
  return smooth((tdbSeconds - start) / GALILEAN_DISPLAY_EDGE_SECONDS) * smooth((end - tdbSeconds) / GALILEAN_DISPLAY_EDGE_SECONDS);
}

let scratch = new Float64Array(0);
let cacheP: object | null = null;
let cacheT = NaN;
const cacheIn = new Float64Array(15); // Jupiter + 4 moons as last read from posAu
let cacheKm: Record<string, readonly [number, number, number]> | null = null;

function inputsUnchanged(pos: ArrayLike<number>) {
  const ids = [JUPITER, ...MOON_INDEX];
  for (let b = 0; b < 5; b++) for (let c = 0; c < 3; c++) if (cacheIn[b * 3 + c] !== pos[ids[b]! * 3 + c]) return false;
  return true;
}

/** Fills the cache for p's current state; returns false when the ephemeris does not apply. */
function update(p: SolarSystemPhysicsRef): boolean {
  if (JUPITER < 0 || MOON_INDEX.some((i) => i < 0 || i >= p.n)) return false;
  const t = displayTdbSeconds(p);
  const eph = galileanShadowPositionsKm(t);
  const w = eph ? galileanDisplayWeight(t) : 0;
  if (!eph || w <= 0) { cacheP = null; return false; }
  const pos = p.posAu;
  if (cacheP === p && cacheT === t && scratch.length === pos.length && inputsUnchanged(pos)) return true;
  if (scratch.length !== pos.length) scratch = new Float64Array(pos.length);
  scratch.set(pos);
  const j = JUPITER * 3;
  const km: Record<string, readonly [number, number, number]> = { sun: eph.sun!, jupiter: [0, 0, 0] };
  MOONS.forEach((id, m) => {
    const i = MOON_INDEX[m]! * 3;
    const e = eph[id]!;
    const v = [0, 1, 2].map((c) => {
      if (w === 1) return e[c]!;
      const nb = (pos[i + c]! - pos[j + c]!) * AU_KM;
      return nb + w * (e[c]! - nb);
    }) as [number, number, number];
    km[id] = v;
    for (let c = 0; c < 3; c++) scratch[i + c] = pos[j + c]! + v[c] / AU_KM;
  });
  const ids = [JUPITER, ...MOON_INDEX];
  for (let b = 0; b < 5; b++) for (let c = 0; c < 3; c++) cacheIn[b * 3 + c] = pos[ids[b]! * 3 + c]!;
  cacheP = p; cacheT = t; cacheKm = km;
  return true;
}

/** Positions to draw, AU, same layout as posAu (posAu itself when the ephemeris does not apply). */
export function displayPosAu(p: SolarSystemPhysicsRef): Float64Array {
  return update(p) ? scratch : p.posAu;
}

/** Jovian eclipse override (km, Jupiter at the origin) matching displayPosAu, or null. */
export function jovianDisplayKm(p: SolarSystemPhysicsRef): Readonly<Record<string, readonly [number, number, number]>> | null {
  return update(p) ? cacheKm : null;
}
