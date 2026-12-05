import { SOLAR_SYSTEM_BODIES } from "../../data/planetsJ2000";
import { AU_METERS, DAY_SECONDS } from "../physicalConstants";
import type { EphemerisEvaluator, EphemerisWindowRequest, TdbTime, Vec3 } from "./contract";
import { DE440S_METADATA, de440Manifest, loadDe440Asset } from "./de440Asset";
import { createDe440WorkerService } from "./de440WorkerService";
import { parseInitialEpoch } from "./initialEpoch";

export const INITIAL_EPOCH_TARGETS = {
  sun: "sun", mercury: "mercury", venus: "venus", earth: "earth", moon: "moon",
  mars: "mars-barycenter", jupiter: "jupiter-barycenter", saturn: "saturn-barycenter",
  uranus: "uranus-barycenter", neptune: "neptune-barycenter", pluto: "pluto-barycenter",
} as const;
const center = { bodyId: "sun" } as const;
const KM_PER_AU = AU_METERS / 1_000;

export type PhysicsInitialState = Readonly<{
  simDays: number;
  posAu: readonly number[];
  velAuPerDay: readonly number[];
}>;

export function initialEpochWindow(tdb: TdbTime): EphemerisWindowRequest {
  const seconds = tdb.secondsSinceJ2000;
  if (!Number.isFinite(seconds) || seconds < DE440S_METADATA.coverageStartTdbSeconds ||
      seconds > DE440S_METADATA.coverageEndTdbSeconds) {
    throw new RangeError("Initial epoch is outside DE440s coverage");
  }
  return { start: tdb, end: tdb, bodyIds: Object.values(INITIAL_EPOCH_TARGETS), frame: "ECLIPJ2000", center };
}

/**
 * Seed physical centres where available. For each outer system, shift its planet and J2000
 * satellite state together so their mass-weighted centre matches the DE440s system barycentre.
 * The satellite phases are illustrative. Asteroids/other unsupported heliocentric states stay
 * on the original fixture. This seed is intended for fixed-epoch checks and short previews.
 */
export function buildInitialEpochState(evaluator: EphemerisEvaluator, tdb: TdbTime): PhysicsInitialState {
  if (evaluator.window.source !== "DE440") throw new RangeError("Initial epoch requires DE440s");
  const posAu = SOLAR_SYSTEM_BODIES.flatMap((body) => body.positionAu);
  const velAuPerDay = SOLAR_SYSTEM_BODIES.flatMap((body) => body.velocityAuPerDay);
  for (const [bodyId, targetId] of Object.entries(INITIAL_EPOCH_TARGETS)) {
    const anchor = SOLAR_SYSTEM_BODIES.findIndex((body) => body.id === bodyId);
    const members = [anchor];
    if (targetId.endsWith("-barycenter")) {
      SOLAR_SYSTEM_BODIES.forEach((body, index) => {
        if (body.osculatingCentralBodyIndex === anchor) members.push(index);
      });
    }
    const state = evaluator.bodyState(targetId, tdb, "ECLIPJ2000", center);
    const totalMass = members.reduce((total, index) => total + SOLAR_SYSTEM_BODIES[index]!.massKg, 0);
    const align = (buffer: number[], vector: Vec3, toRuntimeUnits: number) => {
      for (let axis = 0; axis < 3; axis++) {
        const origin = buffer[anchor * 3 + axis]!;
        const offset = members.reduce((total, index) =>
          total + (buffer[index * 3 + axis]! - origin) * (SOLAR_SYSTEM_BODIES[index]!.massKg / totalMass), 0);
        const target = vector[axis]! * toRuntimeUnits;
        for (const index of members) {
          const component = index * 3 + axis;
          buffer[component] = target + ((buffer[component]! - origin) - offset);
        }
      }
    };
    align(posAu, state.posKm, 1 / KM_PER_AU);
    align(velAuPerDay, state.velKmPerSec, DAY_SECONDS / KM_PER_AU);
  }

  return { simDays: tdb.secondsSinceJ2000 / DAY_SECONDS, posAu, velAuPerDay };
}

export async function loadInitialEpochState(value: string, signal: AbortSignal): Promise<PhysicsInitialState> {
  const epoch = parseInitialEpoch(value);
  if (!epoch) throw new RangeError("Expected J2000, a UTC date, or a UTC timestamp ending in Z");
  const request = initialEpochWindow(epoch.tdb);
  const manifest = de440Manifest(process.env.NEXT_PUBLIC_EPHEMERIS_URL || "/api/ephemeris/de440s");
  const bytes = await loadDe440Asset(manifest, (url, init) => fetch(url, { ...init, signal }));
  signal.throwIfAborted();
  const service = createDe440WorkerService(bytes, manifest.revision);
  const dispose = () => service.dispose(new Error("Initial epoch load aborted", { cause: signal.reason }));
  signal.addEventListener("abort", dispose, { once: true });
  try {
    return buildInitialEpochState(await service.prepareWindow(request), epoch.tdb);
  } finally {
    signal.removeEventListener("abort", dispose);
    dispose();
  }
}
