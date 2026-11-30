import type { EphemerisService, TdbTime, Vec3 } from "../astro/contract";
import { loadArtemisPlayback, type createArtemisPlayback } from "./flightPlayback";
import { cross, dot, norm, subtract, unit } from "./planetaryConics";

export type ArtemisEarthMoonFrame = "rotating" | "inertial";
type ArtemisPlayback = ReturnType<typeof createArtemisPlayback>;
type Axes = readonly [Vec3, Vec3, Vec3];
const earth = { bodyId: "earth" } as const;
const epoch = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });

function lunarAxes(position: Vec3, velocity: Vec3): Axes {
  const x = unit(position);
  const z = unit(cross(position, velocity));
  return [x, cross(z, x), z];
}

function project(vector: Vec3, axes: Axes): Vec3 {
  return [dot(axes[0], vector), dot(axes[1], vector), dot(axes[2], vector)];
}

/** Earth-centred positions. Both the lunar basis and the Moon's distance come from the same DE440 epoch. */
export async function prepareArtemisEarthMoonPlayback(
  playback: ArtemisPlayback,
  service: Pick<EphemerisService, "prepareWindow">,
) {
  const startS = Math.min(playback.startS, playback.events[0]?.timeS ?? playback.startS);
  const endS = Math.max(playback.endS, playback.events.at(-1)?.timeS ?? playback.endS);
  const window = await service.prepareWindow({
    start: epoch(startS), end: epoch(endS), bodyIds: ["earth", "moon"], center: earth, frame: "ICRF",
  });
  if (window.window.source !== "DE440") throw new RangeError("Orion replay requires a DE440 lunar ephemeris");
  const lunarState = (timeS: number) => window.bodyState("moon", epoch(timeS), "ICRF", earth);
  const first = lunarState(playback.startS);
  const inertial = lunarAxes(first.posKm, first.velKmPerSec);
  function projectSample(timeS: number, position: Vec3, frame: ArtemisEarthMoonFrame): Vec3 {
    if (frame === "inertial") return project(position, inertial);
    const moon = lunarState(timeS);
    return project(position, lunarAxes(moon.posKm, moon.velKmPerSec));
  }
  return {
    playback, startS, endS, ephemerisRevision: window.window.revision, projectSample,
    stateAt(timeS: number, frame: ArtemisEarthMoonFrame) {
      if (!Number.isFinite(timeS) || timeS < startS || timeS > endS) return null;
      const moon = lunarState(timeS);
      const axes = frame === "inertial" ? inertial : lunarAxes(moon.posKm, moon.velKmPerSec);
      const craft = playback.stateAt(timeS);
      return {
        timeS, moonKm: project(moon.posKm, axes),
        craftKm: craft ? project(craft.posKm, axes) : null,
        earthDistanceKm: craft ? norm(craft.posKm) : null,
        moonDistanceKm: craft ? norm(subtract(craft.posKm, moon.posKm)) : null,
        inertialSpeedKmPerSec: craft ? norm(craft.velKmPerSec) : null,
      };
    },
  };
}

export type ArtemisEarthMoonPlayback = Awaited<ReturnType<typeof prepareArtemisEarthMoonPlayback>>;

export async function loadArtemisEarthMoonPlayback(
  service: () => Promise<Pick<EphemerisService, "prepareWindow">>,
  signal?: AbortSignal,
): Promise<ArtemisEarthMoonPlayback> {
  const [archive, ephemeris] = await Promise.all([loadArtemisPlayback({ signal }), service()]);
  signal?.throwIfAborted();
  const result = await prepareArtemisEarthMoonPlayback(archive, ephemeris);
  signal?.throwIfAborted();
  return result;
}
