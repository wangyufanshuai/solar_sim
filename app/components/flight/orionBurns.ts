/**
 * Roadmap 美 10-b: the main-engine burns of the Orion as-flown replay on /flight/earth-moon, and the
 * thrust direction of each, for the close-up's plume and attitude.
 *
 * Burn intervals: the replay's `burn-start` events (NASA engine record: ignition UTC and duration)
 * and the `-end` events the replay adds at ignition + duration. The plume is on for
 * start ≤ t < end. TLI has no duration in the record (it is the ICPS's burn, before Orion separates)
 * and is not an Orion main-engine burn.
 *
 * Thrust direction. The Horizons archive has positions and velocities every 120 s, no attitude and
 * no thrust. The velocity the engine added over a burn is
 *   Δv_thrust = v(t_b) − v(t_a) − ∫ g dt,  t_a = last node ≤ ignition, t_b = first node ≥ cutoff,
 * with g the Earth-centred ICRF gravity of Earth, Moon and Sun point masses (DE440 GMs; the Moon and
 * Sun terms include the indirect term, Earth's own acceleration toward them). The integral is
 * Simpson's rule at ≤ 1 s steps along the replay's interpolated positions, which do not know about
 * the burn, so they are an approximation inside it (a few hundred metres for these burns). The
 * thrust is taken as fixed in inertial space over the burn, along Δv_thrust. Approximations: no
 * Earth J2, no solar pressure, no steering during the burn.
 */
import { DE440_GM } from "../../lib/astro/de440Constants";

export type Vec3 = [number, number, number];

/** DE440 GMs in km³/s² */
const GM_EARTH = DE440_GM[399]! / 1e9;
const GM_MOON = DE440_GM[301]! / 1e9;
const GM_SUN = DE440_GM[10]! / 1e9;

const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const len = (a: readonly number[]) => Math.hypot(a[0]!, a[1]!, a[2]!);
const scale = (a: readonly number[], k: number): Vec3 => [a[0]! * k, a[1]! * k, a[2]! * k];

/** point-mass acceleration toward a body at `body` from `r`, plus the indirect term (Earth-centred frame) */
function thirdBody(r: readonly number[], body: readonly number[], gm: number): Vec3 {
  const d = sub(body, r);
  const dn = len(d), bn = len(body);
  const k1 = gm / (dn * dn * dn), k2 = gm / (bn * bn * bn);
  return [d[0] * k1 - body[0]! * k2, d[1] * k1 - body[1]! * k2, d[2] * k1 - body[2]! * k2];
}

/** Earth-centred ICRF gravity at `r` (km) given the Moon and Sun positions relative to Earth (km), km/s² */
export function gravityKmS2(r: readonly number[], moon: readonly number[], sun: readonly number[] | null): Vec3 {
  const rn = len(r);
  const g = scale(r, -GM_EARTH / (rn * rn * rn));
  const m = thirdBody(r, moon, GM_MOON);
  const s = sun ? thirdBody(r, sun, GM_SUN) : [0, 0, 0];
  return [g[0] + m[0] + s[0]!, g[1] + m[1] + s[1]!, g[2] + m[2] + s[2]!];
}

export type BurnSources = {
  /** archive node epochs (TDB s), ascending */
  nodes: readonly number[];
  /** interpolated craft state, Earth-centred ICRF km and km/s */
  craftAt: (tdbS: number) => { posKm: readonly number[]; velKmPerSec: readonly number[] } | null;
  moonAt: (tdbS: number) => readonly number[];
  sunAt?: (tdbS: number) => readonly number[];
};

export type OrionBurn = {
  id: string;
  label: string;
  startS: number;
  endS: number;
  /** archive nodes bracketing the burn */
  nodeA: number;
  nodeB: number;
  deltaVMPerSec: number;
  /** unit thrust direction, ICRF */
  directionIcrf: Vec3;
};

/** Δv the engine added between the nodes bracketing [startS, endS] (km/s, ICRF) */
export function thrustDeltaV(src: BurnSources, startS: number, endS: number) {
  const { nodes } = src;
  let ia = 0;
  while (ia + 1 < nodes.length && nodes[ia + 1]! <= startS) ia++;
  let ib = ia;
  while (ib < nodes.length - 1 && nodes[ib]! < endS) ib++;
  const ta = nodes[ia]!, tb = nodes[ib]!;
  const a = src.craftAt(ta), b = src.craftAt(tb);
  if (!a || !b) throw new RangeError("burn outside the archive");
  const n = 2 * Math.ceil((tb - ta) / 2);
  const h = (tb - ta) / n;
  const integral: Vec3 = [0, 0, 0];
  for (let i = 0; i <= n; i++) {
    const t = ta + i * h;
    const s = src.craftAt(t)!;
    const g = gravityKmS2(s.posKm, src.moonAt(t), src.sunAt ? src.sunAt(t) : null);
    const w = (i === 0 || i === n ? 1 : i % 2 ? 4 : 2) * h / 3;
    integral[0] += g[0] * w; integral[1] += g[1] * w; integral[2] += g[2] * w;
  }
  const dv = sub(sub(b.velKmPerSec, a.velKmPerSec), integral);
  return { nodeA: ta, nodeB: tb, deltaVKmPerSec: dv };
}

export function estimateBurns(src: BurnSources, events: readonly { id: string; label: string; kind?: string; timeS: number }[]): OrionBurn[] {
  // TLI is the ICPS's burn: the record gives no duration, so the replay has no end event for it
  return events.filter((e) => e.kind === "burn-start" && events.some((x) => x.id === `${e.id}-end`)).map((start) => {
    const end = events.find((e) => e.id === `${start.id}-end`)!;
    const { nodeA, nodeB, deltaVKmPerSec } = thrustDeltaV(src, start.timeS, end.timeS);
    const m = len(deltaVKmPerSec);
    return {
      id: start.id, label: start.label, startS: start.timeS, endS: end.timeS, nodeA, nodeB,
      deltaVMPerSec: m * 1000, directionIcrf: scale(deltaVKmPerSec, 1 / m),
    };
  });
}

/** the burn in progress at `tdbS` (start ≤ t < end), if any */
export const burnAt = (burns: readonly OrionBurn[], tdbS: number) => burns.find((b) => tdbS >= b.startS && tdbS < b.endS) ?? null;

/** angle between two directions, degrees */
export function angleDeg(a: readonly number[], b: readonly number[]) {
  const c = (a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!) / (len(a) * len(b));
  return (Math.acos(Math.min(1, Math.max(-1, c))) * 180) / Math.PI;
}

const unit = (a: readonly number[]): Vec3 => scale(a, 1 / len(a));
const cross = (a: readonly number[], b: readonly number[]): Vec3 =>
  [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];

export type OrionAttitude = {
  /** body axes in ICRF: x the nose (main engine thrust axis), y toward the Sun across the axis, z = x × y */
  x: Vec3; y: Vec3; z: Vec3;
  burn: OrionBurn | null;
};

/**
 * Drawn attitude (an approximation; the archive has none). During a burn the nose is along that
 * burn's estimated thrust direction; between burns along the Earth-centred inertial velocity. Roll
 * puts the Sun in the body x–y plane on the +y side (falls back to ICRF +z when the Sun is within
 * 0.1° of the axis).
 */
export function orionAttitude(tdbS: number, velKmPerSec: readonly number[], sunFromCraftKm: readonly number[], burns: readonly OrionBurn[]): OrionAttitude {
  const burn = burnAt(burns, tdbS);
  const x = burn ? burn.directionIcrf : unit(velKmPerSec);
  const s = unit(sunFromCraftKm);
  const k = s[0] * x[0] + s[1] * x[1] + s[2] * x[2];
  let yRaw: Vec3 = [s[0] - k * x[0], s[1] - k * x[1], s[2] - k * x[2]];
  if (len(yRaw) < 1.7e-3) {
    const zf: Vec3 = [-x[2] * x[0], -x[2] * x[1], 1 - x[2] * x[2]];
    yRaw = cross(zf, x);
  }
  const y = unit(yRaw);
  return { x, y, z: cross(x, y), burn };
}
