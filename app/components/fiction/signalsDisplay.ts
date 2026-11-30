/**
 * Roadmap X2-v: display helpers for /fiction/signals, without React or three.js.
 *
 * Codex's X2-a replay (app/lib/fiction/sim/fictionSignalReplay.ts) is a static fictional frame in
 * light-years, with times in Julian years since 旱海纪年 0. Light covers one light-year per Julian
 * year, so a signal emitted at t_emit from p has its wavefront on the sphere |x − p| = t − t_emit
 * for t > t_emit. The page draws that sphere's intersection with the plane z = 0 that holds every
 * demo site (a circle of the same radius about p; for a site off that plane the circle would be
 * smaller, so the page asserts the plane — see wavefrontRingRadius).
 *
 * The receiver's list comes from Codex's deliveredSignalsAt; nothing here decides delivery. The
 * "pending" list is the all-knowing view: deliveries of the full plan that arrive after t.
 */
import type {
  FictionCivilizationId, FictionSignalDelivery, FictionSignalEmission, FictionSignalReplay,
} from "../../lib/fiction/sim/fictionSignalReplay";

export type V3 = [number, number, number];

export const SIGNAL_COLORS = ["#38bdf8", "#f59e0b", "#c084fc", "#4ade80", "#f472b6"] as const;

/**
 * "fiction:signal/a" → "A" (the last path segment, upper-cased). X2-b rule replies are
 * "fiction:signal/reply/<sender>/<tick>/<URI-encoded signal replied to>" → "↩A", a reply to that
 * reply → "↩↩A"; from three levels on the chain is written with its depth, "↩5·A" (in the
 * 10,000-year X2-c replay chains reach ~25 levels).
 */
export function signalLetter(id: string): string {
  let depth = 0;
  for (let m; (m = /^fiction:signal\/reply\/[^/]+\/\d+\/([^/]+)$/.exec(id)); depth++) id = decodeURIComponent(m[1]!);
  const root = (id.split("/").at(-1) ?? id).toUpperCase();
  return depth === 0 ? root : depth <= 2 ? `${"↩".repeat(depth)}${root}` : `↩${depth}·${root}`;
}

const SITE_NAMES: Record<string, string> = { "source-a": "发送站 A", "source-b": "发送站 B", receiver: "接收站" };
export function siteName(id: FictionCivilizationId): string {
  const key = id.split("/").at(-1) ?? id;
  return SITE_NAMES[key] ?? key;
}

/** radius in light-years of the light sphere at time t, or null before (and at) emission */
export function wavefrontRadiusLy(emission: FictionSignalEmission, t: number): number | null {
  const r = t - emission.emittedAtJulianYears;
  return r > 0 ? r : null;
}

/**
 * Radius of the circle where the wavefront sphere meets the plane z = 0: sqrt(r² − z₀²) for an
 * emitter at height z₀ (null when the sphere has not reached the plane). For the demo z₀ = 0, so
 * it equals the sphere radius.
 */
export function wavefrontRingRadius(emission: FictionSignalEmission, t: number): number | null {
  const r = wavefrontRadiusLy(emission, t);
  const z0 = emission.positionLy[2];
  if (r === null || r <= Math.abs(z0)) return null;
  return Math.sqrt(r * r - z0 * z0);
}

/** deliveries of the full plan for this receiver that arrive after t (the all-knowing view) */
export function pendingDeliveries(replay: FictionSignalReplay, receiverId: FictionCivilizationId, t: number): FictionSignalDelivery[] {
  return replay.deliveries.filter((d) => d.receiverId === receiverId && d.arrivesAtJulianYears > t);
}

/** sites that some emission names as a receiver, in site order */
export function receiverIds(replay: FictionSignalReplay): FictionCivilizationId[] {
  const named = new Set(replay.emissions.flatMap((e) => e.receiverIds));
  return replay.sites.map((s) => s.id).filter((id) => named.has(id));
}

/** "13.3" — one decimal unless more are needed to tell the value apart (up to 3) */
export function formatYears(x: number): string {
  for (let d = 1; d <= 3; d++) if (Math.abs(Number(x.toFixed(d)) - x) < 1e-9) return x.toFixed(d);
  return x.toFixed(3);
}

/** x-y extent of every site and of every wavefront circle at time `at` (default: the end of the window) */
export function sceneBounds(replay: FictionSignalReplay, at = replay.window.endJulianYears): { min: [number, number]; max: [number, number] } {
  const min: [number, number] = [Infinity, Infinity], max: [number, number] = [-Infinity, -Infinity];
  const grow = (x: number, y: number, r = 0) => {
    min[0] = Math.min(min[0], x - r); min[1] = Math.min(min[1], y - r);
    max[0] = Math.max(max[0], x + r); max[1] = Math.max(max[1], y + r);
  };
  for (const s of replay.sites) grow(s.positionLy[0], s.positionLy[1]);
  for (const e of replay.emissions) grow(e.positionLy[0], e.positionLy[1], wavefrontRingRadius(e, at) ?? 0);
  return { min, max };
}

/**
 * Camera placement that shows `bounds` (in the plane z = 0) inside the free part of the viewport,
 * for a camera looking straight down the −z axis with screen-up = +y. At distance d a perspective
 * camera of vertical field fov maps the plane at k = (H/2) / (d tan(fov/2)) pixels per light-year;
 * k is the largest that fits the bounds (times 1 − margin) into the free rectangle, and the target
 * is shifted so that the bounds' centre lands on the free rectangle's centre. The page tilts the
 * camera by 1e-4 rad (OrbitControls with z-up cannot look exactly along −z); the shift that causes
 * is far below a pixel and the check script projects with the real matrices anyway.
 */
export function fitPlanView(
  bounds: { min: [number, number]; max: [number, number] },
  viewport: { width: number; height: number },
  insets: { left: number; top: number; right: number; bottom: number },
  fovDeg: number,
  margin = 0.04,
): { target: V3; distance: number; pixelsPerLy: number } {
  const freeW = viewport.width - insets.left - insets.right, freeH = viewport.height - insets.top - insets.bottom;
  const bw = Math.max(bounds.max[0] - bounds.min[0], 1e-6), bh = Math.max(bounds.max[1] - bounds.min[1], 1e-6);
  const k = Math.min(freeW / bw, freeH / bh) * (1 - margin);
  const distance = viewport.height / 2 / (k * Math.tan((fovDeg * Math.PI) / 360));
  const cx = (bounds.min[0] + bounds.max[0]) / 2, cy = (bounds.min[1] + bounds.max[1]) / 2;
  const fx = insets.left + freeW / 2, fy = insets.top + freeH / 2;
  return { target: [cx - (fx - viewport.width / 2) / k, cy + (fy - viewport.height / 2) / k, 0], distance, pixelsPerLy: k };
}

/** unit circle in the x-y plane as a closed polyline of n vertices (x, y, 0 triples) */
export function unitCircle(n: number): Float32Array {
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    out[3 * i] = Math.cos(a);
    out[3 * i + 1] = Math.sin(a);
  }
  return out;
}
