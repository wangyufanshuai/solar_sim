import { BODY_RADIUS_KM } from "../eclipseShadow";
import type { TdbTime, Vec3 } from "./contract";

export const GALILEAN_MOON_IDS = ["io", "europa", "ganymede", "callisto"] as const;
export type GalileanMoonId = typeof GALILEAN_MOON_IDS[number];

export type GalileanShadowEvent = Readonly<{
  moonId: GalileanMoonId;
  kind: "shadow-ingress" | "shadow-egress" | "umbra-ingress" | "umbra-egress" | "penumbra-ingress" | "penumbra-egress";
  tdbSecondsSinceJ2000: number;
}>;

export type GalileanShadowEphemeris = Readonly<{
  frame: "ECLIPJ2000";
  center: "jupiter";
  startTdbSeconds: number;
  stepSeconds: number;
  sampleCount: number;
  sunFromJupiterKm: readonly number[];
  moonFromJupiterKm: Readonly<Record<GalileanMoonId, readonly number[]>>;
  events: readonly GalileanShadowEvent[];
}>;

export async function loadGalileanShadowEphemeris(): Promise<GalileanShadowEphemeris> {
  const { default: ephemeris } = await import("./fixtures/galilean-shadow-ephemeris.json");
  return ephemeris as GalileanShadowEphemeris;
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Continue the ray from the Sun through the moon to its first crossing of the Jovian sphere. */
export function galileanShadowAxis(sun: Vec3, moon: Vec3) {
  const dx = moon[0] - sun[0], dy = moon[1] - sun[1], dz = moon[2] - sun[2];
  const length = Math.hypot(dx, dy, dz);
  if (length === 0) return null;
  const axis: Vec3 = [dx / length, dy / length, dz / length];
  const nearest = -dot(moon, axis);
  if (nearest <= 0) return null;
  const impact = Math.hypot(moon[0] + nearest * axis[0], moon[1] + nearest * axis[1], moon[2] + nearest * axis[2]);
  const radius = BODY_RADIUS_KM.jupiter!;
  if (impact > radius) return { gapKm: impact - radius, surfaceKm: null };
  const intersection = nearest - Math.sqrt(Math.max(0, radius * radius - impact * impact));
  const surfaceKm: Vec3 = [moon[0] + intersection * axis[0], moon[1] + intersection * axis[1], moon[2] + intersection * axis[2]];
  return { gapKm: impact - radius, surfaceKm };
}

/** Four contiguous samples on a uniform grid, with a one-sided stencil at the ends. */
export function sampleGalileanShadowVector(nodes: readonly number[], u: number): Vec3 {
  const first = Math.max(0, Math.min(nodes.length / 3 - 4, Math.floor(u) - 1));
  const t = u - first;
  const weights = [
    -(t - 1) * (t - 2) * (t - 3) / 6,
    t * (t - 2) * (t - 3) / 2,
    -t * (t - 1) * (t - 3) / 2,
    t * (t - 1) * (t - 2) / 6,
  ];
  const axis = (j: number) => weights.reduce((sum, weight, i) => sum + weight * nodes[3 * (first + i) + j]!, 0);
  return [axis(0), axis(1), axis(2)];
}

/** Geometric ECLIPJ2000 vectors in km. An epoch outside the archive has no sample. */
export function sampleGalileanShadows(ephemeris: GalileanShadowEphemeris, tdb: TdbTime) {
  const timeIndex = (tdb.secondsSinceJ2000 - ephemeris.startTdbSeconds) / ephemeris.stepSeconds;
  if (!Number.isFinite(timeIndex) || timeIndex < 0 || timeIndex > ephemeris.sampleCount - 1) return null;
  const sunFromJupiterKm = sampleGalileanShadowVector(ephemeris.sunFromJupiterKm, timeIndex);
  const moons = GALILEAN_MOON_IDS.map((moonId) => {
    const fromJupiterKm = sampleGalileanShadowVector(ephemeris.moonFromJupiterKm[moonId], timeIndex);
    const shadow = galileanShadowAxis(sunFromJupiterKm, fromJupiterKm);
    return { moonId, fromJupiterKm, shadowAxisSurfaceKm: shadow?.surfaceKm ?? null };
  });
  return { tdb, sunFromJupiterKm, moons };
}
