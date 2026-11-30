/**
 * Roadmap F2 / C1: the ephemeris /flight uses.
 *
 * Positions come from DE440s when the kernel is available, else from the provisional model:
 *
 * 1. The page first shows the provisional evaluator (`prepareProvisionalEphemeris`), so the scene
 *    opens without waiting for 32.7 MB.
 * 2. The kernel is fetched once per page load from `NEXT_PUBLIC_EPHEMERIS_URL` (production: the CDN
 *    copy; default the dev route /api/ephemeris/de440s) through Codex's `loadDe440Asset`: manifest
 *    byte length and SHA-256 are checked, then the bytes are transferred to the DE440 worker
 *    (`createDe440WorkerService`), which parses the SPK off the main thread.
 * 3. Each trajectory window is prepared in the worker (`prepareDe440Ephemeris`); the prepared
 *    Chebyshev records come back and are evaluated synchronously on the main thread every frame.
 *
 * Load progress is a shared store (`subscribeDe440Load` / `getDe440LoadState`): downloading (bytes
 * received, counted on the response stream) -> verifying (length and SHA-256) -> starting (creating
 * the worker and transferring the bytes) -> ready, or failed with the reason. The worker parses the
 * SPK after "ready", while the first window is prepared; the page shows DE440 once that window is in. On failure the page stays on the provisional evaluator
 * and says why; a later call retries.
 *
 * Orientations (C2): with DE440, the Earth's and the Moon's texture rotations come from the DE440
 * window's `bodyOrientation`, Codex's NAIF PCK00011 text model (IAU rotation elements; for the Moon
 * this includes the libration terms of that model, not the physical libration of a binary PCK; for
 * the Earth no UT1 or polar motion). `composeDe440Evaluator` falls back to the provisional
 * orientations only if a window does not publish an orientation source.
 *
 * `?ephemeris=provisional` skips DE440 (`prepareFlightEphemeris(request, null)`), for same-camera
 * comparisons.
 *
 * Mars and the outer planets: de440s has only their system barycentres, and the DE440 service
 * rejects body centres it does not cover. The window is therefore requested with the explicit
 * barycentre IDs (`mars-barycenter`, ...) and the scene IDs are mapped onto them
 * (`withBarycenterProxies`); `isBarycenterProxy` tells the view which marker positions these are.
 */
import type { EphemerisEvaluator, EphemerisService, EphemerisWindowRequest } from "../../lib/astro/contract";
import { de440Manifest, loadDe440Asset, type Sha256Subtle } from "../../lib/astro/de440Asset";
import { createDe440WorkerService } from "../../lib/astro/de440WorkerService";
import { provisionalEphemerisService } from "./provisionalEphemerisService";

export const EPHEMERIS_URL = process.env.NEXT_PUBLIC_EPHEMERIS_URL || "/api/ephemeris/de440s";

export type FlightEphemeris = {
  evaluator: EphemerisEvaluator;
  /** true when positions come from DE440 */
  de440: boolean;
  /** why DE440 is not used, when it is not */
  fallbackReason: string | null;
};

/** scene ID → the de440s target used for it (system barycentre) */
export const DE440S_BARYCENTER_PROXIES: Readonly<Record<string, string>> = {
  mars: "mars-barycenter",
  jupiter: "jupiter-barycenter",
  saturn: "saturn-barycenter",
  uranus: "uranus-barycenter",
  neptune: "neptune-barycenter",
  pluto: "pluto-barycenter",
};

const proxyId = (id: string) => DE440S_BARYCENTER_PROXIES[id] ?? id;
const proxyCenter = (c: EphemerisWindowRequest["center"]) => (c === "SSB" ? c : { bodyId: proxyId(c.bodyId) });

/** true when the de440s target for `bodyId` is its system barycentre rather than the body centre */
export function isBarycenterProxy(bodyId: string): boolean {
  return bodyId in DE440S_BARYCENTER_PROXIES;
}

/** the window request with scene IDs replaced by their de440s targets */
export function de440sRequest(request: EphemerisWindowRequest): EphemerisWindowRequest {
  return { ...request, bodyIds: request.bodyIds.map(proxyId), center: proxyCenter(request.center) };
}

/** an evaluator over a `de440sRequest` window, addressed with scene IDs */
export function withBarycenterProxies(inner: EphemerisEvaluator, sceneBodyIds: readonly string[]): EphemerisEvaluator {
  return {
    window: { ...inner.window, bodyIds: sceneBodyIds },
    bodyState: (id, tdb, frame, center) => inner.bodyState(proxyId(id), tdb, frame, proxyCenter(center)),
    bodyStates: (ids, tdb, frame, center) => inner.bodyStates(ids.map(proxyId), tdb, frame, proxyCenter(center)),
    bodyOrientation: (id, tdb) => inner.bodyOrientation(id, tdb),
  };
}

/** positions from `positions`, orientations from `orientations`; window description from `positions` */
export function withOrientationsFrom(positions: EphemerisEvaluator, orientations: EphemerisEvaluator): EphemerisEvaluator {
  return {
    window: positions.window,
    bodyState: (id, tdb, frame, center) => positions.bodyState(id, tdb, frame, center),
    bodyStates: (ids, tdb, frame, center) => positions.bodyStates(ids, tdb, frame, center),
    bodyOrientation: (id, tdb) => orientations.bodyOrientation(id, tdb),
  };
}

export type De440LoadState =
  | { phase: "idle" }
  | { phase: "downloading"; loadedBytes: number; totalBytes: number }
  | { phase: "verifying" }
  | { phase: "starting" }
  | { phase: "ready" }
  | { phase: "failed"; reason: string };

let loadState: De440LoadState = { phase: "idle" };
const listeners = new Set<() => void>();
let servicePromise: Promise<EphemerisService> | null = null;

function setLoadState(next: De440LoadState) {
  loadState = next;
  for (const l of listeners) l();
}

/** current DE440 load state (useSyncExternalStore snapshot; the object changes only on updates) */
export function getDe440LoadState(): De440LoadState {
  return loadState;
}

export function subscribeDe440Load(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export type De440LoadDeps = {
  fetcher?: typeof fetch;
  subtle?: Sha256Subtle;
  /** builds the service from verified bytes; default the module worker */
  createService?: (bytes: ArrayBuffer, revision: string) => EphemerisService;
};

/**
 * `fetch` that reports bytes received: the body is piped through a counting stream, and the state
 * moves to "verifying" when the last chunk has arrived. Error responses keep the dev route's JSON
 * `error` text in statusText (printable ASCII only), so the reason reaches the banner.
 */
function progressFetcher(base: typeof fetch, totalBytes: number): typeof fetch {
  return async (input, init) => {
    const res = await base(input, init);
    if (!res.ok) {
      let detail = res.statusText;
      try {
        const body = (await res.json()) as { error?: string };
        if (body.error && /^[\x20-\x7e]*$/.test(body.error)) detail = body.error;
      } catch { /* not JSON */ }
      return new Response(null, { status: res.status, statusText: detail });
    }
    if (!res.body) return res;
    let loadedBytes = 0;
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctl) {
        loadedBytes += chunk.byteLength;
        setLoadState({ phase: "downloading", loadedBytes, totalBytes });
        ctl.enqueue(chunk);
      },
      flush() { setLoadState({ phase: "verifying" }); },
    });
    return new Response(res.body.pipeThrough(counter), { status: res.status, statusText: res.statusText, headers: res.headers });
  };
}

/**
 * The DE440 service, loaded once from `url` and shared by every window; a failed load is forgotten
 * so a later call retries. `deps` replaces fetch / SHA-256 / the worker in tests.
 */
export function loadDe440Service(url: string = EPHEMERIS_URL, deps: De440LoadDeps = {}): Promise<EphemerisService> {
  if (servicePromise) return servicePromise;
  const create = deps.createService ?? createDe440WorkerService;
  const p = (async () => {
    const manifest = de440Manifest(url);
    setLoadState({ phase: "downloading", loadedBytes: 0, totalBytes: manifest.byteLength });
    const bytes = await loadDe440Asset(manifest, progressFetcher(deps.fetcher ?? fetch, manifest.byteLength), deps.subtle);
    setLoadState({ phase: "starting" });
    return create(bytes, manifest.revision);
  })();
  servicePromise = p;
  p.then(
    () => setLoadState({ phase: "ready" }),
    (e: unknown) => {
      if (servicePromise === p) servicePromise = null;
      setLoadState({ phase: "failed", reason: e instanceof Error ? e.message : String(e) });
    },
  );
  return p;
}

/** forget the shared service and state (tests only) */
export function resetDe440LoadForTests(): void {
  servicePromise = null;
  setLoadState({ phase: "idle" });
}

/**
 * Chinese summary of a DE440 load / window failure; the loader's own (English) message is kept in
 * the banner's tooltip. Matches the messages of de440Asset.loadDe440Asset and fetch.
 */
export function de440FailureText(reason: string): string {
  const http = /request failed: (\d+)\s*(.*)$/.exec(reason);
  if (http) return `服务器返回 HTTP ${http[1]}${http[2] ? `（${http[2]}）` : ""}`;
  if (/SHA-256 mismatch/.test(reason)) return "文件内容与清单不符（SHA-256 校验失败），可能是文件损坏或版本不对";
  if (/Content-Length|asset size/.test(reason)) return "文件大小与清单不符（应为 32,726,016 字节）";
  if (/Failed to fetch|NetworkError|fetch failed/i.test(reason)) return "网络请求失败（地址不可达或跨域被拒）";
  if (/Worker|worker/.test(reason)) return `后台线程出错：${reason}`;
  if (/cover|outside|range/i.test(reason)) return `星历不覆盖本轨迹的时间窗口：${reason}`;
  return reason;
}

export const PROVISIONAL_BY_REQUEST = "页面参数 ?ephemeris=provisional";

/** the provisional evaluator, shown first and kept when DE440 is skipped or fails */
export async function prepareProvisionalEphemeris(request: EphemerisWindowRequest, reason: string | null): Promise<FlightEphemeris> {
  return { evaluator: await provisionalEphemerisService.prepareWindow(request), de440: false, fallbackReason: reason };
}

/**
 * The /flight evaluator over a DE440 window prepared for `de440sRequest(...)`: positions addressed
 * with scene IDs (barycentre proxies), orientations from the window when it publishes their source
 * (PCK00011), else from `provisional`.
 */
export function composeDe440Evaluator(de440: EphemerisEvaluator, provisional: EphemerisEvaluator, sceneBodyIds: readonly string[]): EphemerisEvaluator {
  const positions = withBarycenterProxies(de440, sceneBodyIds);
  return de440.window.orientationSource ? positions : withOrientationsFrom(positions, provisional);
}

/**
 * The DE440 evaluator for `request` (`composeDe440Evaluator` over the worker window). Throws when
 * the kernel cannot be loaded or does not cover the window.
 */
export async function prepareDe440Ephemeris(request: EphemerisWindowRequest, url: string = EPHEMERIS_URL, deps?: De440LoadDeps): Promise<FlightEphemeris> {
  const [service, provisional] = await Promise.all([loadDe440Service(url, deps), provisionalEphemerisService.prepareWindow(request)]);
  const de440 = await service.prepareWindow(de440sRequest(request));
  return { evaluator: composeDe440Evaluator(de440, provisional, request.bodyIds), de440: true, fallbackReason: null };
}

/** DE440 when it loads, else the provisional evaluator with the reason; `url = null` skips DE440 */
export async function prepareFlightEphemeris(
  request: EphemerisWindowRequest,
  url: string | null = EPHEMERIS_URL,
  deps?: De440LoadDeps,
): Promise<FlightEphemeris> {
  if (url === null) return prepareProvisionalEphemeris(request, PROVISIONAL_BY_REQUEST);
  try {
    return await prepareDe440Ephemeris(request, url, deps);
  } catch (e) {
    return prepareProvisionalEphemeris(request, e instanceof Error ? e.message : String(e));
  }
}
