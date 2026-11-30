/**
 * Roadmap F6-v: reading Codex's hypothetical 1g worldline (app/lib/flight/fixtures/
 * hypothetical-1g-to-09c.json) for the dual-clock HUD and the A10 camera on /flight/relativistic.
 *
 * Data: a flat-spacetime worldline in a local inertial frame, SI units, two clocks (ship proper time τ
 * and the reference clock t of the frame in which the ship starts at rest), both zero at the departure
 * event. There is no UTC/TDB and the local axes are not ICRF (review: docs/handoff/f6-contract-review.md).
 *
 * Interpolation (the convention in the contract proposal): between two samples, position is a cubic
 * Hermite in t with derivative velMPerSec, τ is a cubic Hermite in t with derivative 1/γ; β is taken
 * from the derivative of the position Hermite and γ from β. The page is driven by τ (the ship clock),
 * so t for a given τ is found by solving the τ(t) Hermite in its interval (Newton with a bisection
 * bracket; τ(t) is monotone there because its end slopes 1/γ are positive and the samples are dense).
 * Driving by τ adds the τ-Hermite error to the position: Δx ≲ Δx_Hermite + v·γ·Δτ_Hermite (with Codex's
 * measured 6 m and 22.4 ns, ≲ 20 m at β = 0.9; 12 m measured against the closed form).
 *
 * γ − 1 is evaluated as β² / (s (1 + s)), s = √(1 − β²): forming it from γ directly loses ~1e-9 of its
 * value at the first sample (β = 3.6e-4).
 *
 * The data are checked on load with Codex's `validateLocalRelativisticTrajectory` (R6 data boundary,
 * `requireSampling` for the published fixture); the page refuses to show data that fails it.
 */
import type { LocalRelativisticTrajectory } from "../../lib/astro/contract";
import { SPEED_OF_LIGHT_M_PER_S as C, type RelativisticFlightMode, type RelativisticTrajectory } from "../../lib/flight/relativisticFlight";

/** Every mode / model literal must have a label: a new Codex mode fails the type check until labelled. */
export const MODE_LABEL: Record<RelativisticFlightMode, string> = {
  "hypothetical-constant-proper-acceleration": "假想航行：恒定固有加速度",
  "hypothetical-1g-flip": "假想航行：前半程加速、中点掉头、后半程减速，固有加速度",
};
export const MODEL_LABEL: Record<LocalRelativisticTrajectory["provenance"]["model"], string> = {
  "flat-spacetime-hyperbolic-worldline": "平直时空双曲世界线（闭式解），不含引力",
};

export const LIGHT_YEAR_M = C * 365.25 * 86400;

export type WorldlineState = {
  properTimeS: number; coordinateTimeS: number;
  /** metres along travelAxisLocal from the departure event */
  distanceM: number;
  beta: number; gamma: number; gammaMinusOne: number;
  /** index of the sample interval [i, i+1] used */
  interval: number;
};

/** cubic Hermite on [0, h] with end values y0, y1 and end slopes m0, m1: value and derivative at s */
function hermite(s: number, h: number, y0: number, y1: number, m0: number, m1: number): [number, number] {
  const u = s / h, u2 = u * u, u3 = u2 * u;
  const v = (2 * u3 - 3 * u2 + 1) * y0 + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * y1 + (u3 - u2) * h * m1;
  const d = ((6 * u2 - 6 * u) * y0 + (-6 * u2 + 6 * u) * y1) / h + (3 * u2 - 4 * u + 1) * m0 + (3 * u2 - 2 * u) * m1;
  return [v, d];
}

/** state at ship proper time τ (clamped to the data); interpolation as in the file header */
export function worldlineAtProperTime(w: RelativisticTrajectory, properTimeS: number): WorldlineState {
  const s = w.samples, n = s.length;
  const tau = Math.min(Math.max(properTimeS, 0), s[n - 1]!.properTimeS);
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (s[mid]!.properTimeS <= tau) lo = mid; else hi = mid; }
  const a = s[lo]!, b = s[hi]!, h = b.coordinateTimeS - a.coordinateTimeS;
  const tauAt = (x: number) => hermite(x, h, a.properTimeS, b.properTimeS, 1 / a.gamma, 1 / b.gamma);
  // solve τ(t_a + x) = τ for x in [0, h]
  let x0 = 0, x1 = h, x = ((tau - a.properTimeS) / (b.properTimeS - a.properTimeS)) * h;
  for (let k = 0; k < 60; k++) {
    const [v, d] = tauAt(x), r = v - tau;
    if (r > 0) x1 = x; else x0 = x;
    if (Math.abs(r) <= 1e-15 * Math.max(1, tau)) break;
    let next = x - r / d;
    if (!(next > x0 && next < x1)) next = 0.5 * (x0 + x1);
    if (next === x) break;
    x = next;
  }
  // on a sample the state is the sample itself (|v|/c of the stored velocity can differ from the
  // stored β in the last bit; the stored β is the data value)
  const at = x === 0 ? a : x === h ? b : null;
  if (at) {
    return { properTimeS: at.properTimeS, coordinateTimeS: at.coordinateTimeS, distanceM: Math.hypot(at.posM[0], at.posM[1], at.posM[2]), beta: at.beta, gamma: at.gamma, gammaMinusOne: (at.beta * at.beta) / (Math.sqrt(1 - at.beta * at.beta) * (1 + Math.sqrt(1 - at.beta * at.beta))), interval: lo };
  }
  const ax = w.travelAxisLocal;
  const along = (v: readonly number[]) => v[0]! * ax[0] + v[1]! * ax[1] + v[2]! * ax[2];
  const [pos, vel] = hermite(x, h, along(a.posM), along(b.posM), along(a.velMPerSec), along(b.velMPerSec));
  const beta = Math.min(Math.abs(vel) / C, 1 - Number.EPSILON);
  const sq = Math.sqrt(1 - beta * beta);
  return {
    properTimeS: tau, coordinateTimeS: a.coordinateTimeS + x, distanceM: pos,
    beta, gamma: 1 / sq, gammaMinusOne: (beta * beta) / (sq * (1 + sq)), interval: lo,
  };
}

/**
 * S6: ship proper time at which the ship is `distanceM` from the departure event, by bisection on
 * worldlineAtProperTime (distance grows monotonically: the velocity is forward on both legs).
 */
export function properTimeAtDistance(w: RelativisticTrajectory, distanceM: number): number {
  let lo = 0, hi = w.samples.at(-1)!.properTimeS;
  for (let k = 0; k < 100 && hi - lo > 1e-9 * hi; k++) {
    const mid = 0.5 * (lo + hi);
    if (worldlineAtProperTime(w, mid).distanceM < distanceM) lo = mid; else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * S6: proper time of the turnaround of a flip worldline: the shared middle sample (Codex stores the
 * two legs with one common midpoint, so it is sample (n − 1)/2). null for the one-leg worldline.
 */
export function turnaroundProperTime(w: RelativisticTrajectory): number | null {
  if (w.mode !== "hypothetical-1g-flip") return null;
  return w.samples[(w.samples.length - 1) / 2]!.properTimeS;
}

/** "123.456 天（0.338 年）" */
export function formatClock(seconds: number): string {
  const d = seconds / 86400;
  return `${d.toFixed(3)} 天（${(d / 365.25).toFixed(4)} 年）`;
}

/**
 * Display anchor (R6 §3): the direction in the scene sky that local +X is assumed to point to. A
 * scenario assumption, not data — it decides which stars crowd forward and blue-shift, so the page
 * always shows it. `targetStar` (S6) names the near-star table row the heading points at, for the
 * trip readout; the heading is that star's direction from the Sun, so the ship flies straight at it.
 */
export type HeadingAssumption = {
  id: string; label: string; raDeg: number; decDeg: number; targetStar?: string;
  /** photospheric radius of the target star (m), for drawing it as a disc once resolved */
  targetRadiusM?: number;
};
export const R_SUN_M = 6.957e8;
export const HEADINGS: HeadingAssumption[] = [
  // direction of Codex's worldline target (docs/handoff/s6-proxima-worldline.md, J2000); radius
  // 0.1542 R☉ (Kervella et al. 2017, interferometric)
  { id: "proxima", label: "比邻星（半人马座 α C）", raDeg: 217.42894222, decDeg: -62.67949019, targetStar: "Proxima Centauri", targetRadiusM: 0.1542 * R_SUN_M },
  { id: "alpha-cen", label: "半人马座 α（南门二）", raDeg: 219.9021, decDeg: -60.8340, targetStar: "Alpha Centauri A" },
  { id: "galactic-centre", label: "银河系中心（人马座 A*）", raDeg: 266.40499, decDeg: -28.93617 },
  { id: "polaris", label: "北极星（小熊座 α）", raDeg: 37.9546, decDeg: 89.2641 },
];
