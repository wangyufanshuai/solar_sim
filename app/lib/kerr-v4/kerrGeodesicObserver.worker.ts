/// <reference lib="webworker" />
/**
 * Integrates a geodesic-observer worldline (kerrGeodesicObserver.ts) off the main thread for
 * KerrRendererV4. One job at a time; the host sends the next job only after this one answers
 * (latest pose wins, nothing queues up here). The worldline comes back packed into one
 * Float64Array (packWorldline), whose buffer is transferred, not copied.
 */
import { integrateObserver, packWorldline, type GeodesicStart, type PackedWorldline } from "./kerrGeodesicObserver";

export type GeodesicJob = { key: string; spin: number; start: GeodesicStart; rMax: number };
export type GeodesicJobResult =
  | { key: string; ms: number; worldline: PackedWorldline }
  | { key: string; ms: number; error: string };

self.onmessage = (event: MessageEvent<GeodesicJob>) => {
  const { key, spin, start, rMax } = event.data;
  const t0 = performance.now();
  try {
    const worldline = packWorldline(integrateObserver(spin, start, { rMax }));
    const out: GeodesicJobResult = { key, ms: performance.now() - t0, worldline };
    self.postMessage(out, [worldline.data.buffer]);
  } catch (e) {
    const out: GeodesicJobResult = { key, ms: performance.now() - t0, error: e instanceof Error ? e.message : String(e) };
    self.postMessage(out);
  }
};
