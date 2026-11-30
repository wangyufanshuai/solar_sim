import { sha256Hex } from "../astro/sha256";
import { createArtemisReplay } from "./artemisReplay";
import type { ImportedState } from "./importedEphemeris";

export const artemisReplayAssetPath = "/data/flight/artemis-i-states.bin";
export const artemisReplayRowBytes = 7 * Float64Array.BYTES_PER_ELEMENT;

/** Columns are TDB seconds from J2000, ICRF position in km and velocity in km/s. */
export function decodeArtemisReplayAsset(bytes: ArrayBuffer, metadata: { sourceReference: string; notes: readonly string[] }) {
  if (!bytes.byteLength || bytes.byteLength % artemisReplayRowBytes !== 0) {
    throw new RangeError("Orion ephemeris size does not match complete Float64 rows");
  }
  const view = new DataView(bytes);
  const states = Array.from({ length: bytes.byteLength / artemisReplayRowBytes }, (_, row): ImportedState => {
    const offset = row * artemisReplayRowBytes;
    const column = (index: number) => view.getFloat64(offset + index * Float64Array.BYTES_PER_ELEMENT, true);
    return {
      tdb: { scale: "TDB", secondsSinceJ2000: column(0) },
      posKm: [column(1), column(2), column(3)],
      velKmPerSec: [column(4), column(5), column(6)],
    };
  });
  return createArtemisReplay({
    craftId: "naif:-1023", name: "Orion", source: "Horizons", ...metadata,
    segments: [{
      frame: "ICRF", center: { bodyId: "earth" }, timeSystem: "TDB", states,
      usableStart: states[0]!.tdb, usableEnd: states.at(-1)!.tdb,
    }],
  });
}

export async function loadArtemisReplayAsset({ fetcher = fetch, signal }: {
  readonly fetcher?: typeof fetch;
  readonly signal?: AbortSignal;
} = {}) {
  const { default: metadata } = await import("./fixtures/artemis-i-browser.json");
  signal?.throwIfAborted();
  const response = await fetcher(`${artemisReplayAssetPath}?sha256=${metadata.sha256}`, { signal, cache: "force-cache" });
  if (!response.ok) throw new Error(`Orion ephemeris request failed (${response.status})`);
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== metadata.byteLength || await sha256Hex(bytes) !== metadata.sha256) {
    throw new RangeError("Orion ephemeris is incomplete or does not match the published SHA-256");
  }
  signal?.throwIfAborted();
  return decodeArtemisReplayAsset(bytes, { sourceReference: metadata.sourceReference, notes: metadata.notes });
}
