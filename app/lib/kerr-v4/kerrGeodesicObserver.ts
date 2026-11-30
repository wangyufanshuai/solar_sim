/**
 * Roadmap S7 step 3: a camera on a general timelike geodesic (any E, L, Carter Q) in Kerr, with
 * a parallel-transported (gyroscope) tetrad. Everything is float64 in Cartesian Kerr–Schild
 * coordinates (kerrMetricKS.ts), the same chart the tracers use.
 *
 * Worldline: Hamilton's equations for H = ½ g^{μν} p_μ p_ν (photonRhs, valid for any rest mass),
 * with proper time τ as parameter (H = −½), integrated by classical RK4 with step h = hScale·r.
 * p_t = −E is held fixed (the metric is stationary). The coordinate time t is integrated alongside
 * from dt/dτ = u^t.
 *
 * Tetrad: three spacelike legs e_(i) are parallel-transported along the worldline,
 *   de^μ/dτ = −Γ^μ_{αβ} u^α e^β,
 * in the same RK4 step as the geodesic. With g = η + f L⊗L (L_μ = (1, l)), every metric derivative
 * is analytic (ksGeometry gives ∂_i f and ∂_i l_j):
 *   ∂_c g_{μν} = ∂_c f L_μ L_ν + f (∂_c L_μ L_ν + L_μ ∂_c L_ν),   ∂_t g = 0,
 *   Γ_{ναβ} u^α e^β = ½ [(u·∂)g_{νβ} e^β + (e·∂)g_{να} u^α − ∂_ν g_{αβ} u^α e^β],
 *   Γ^μ = g^{μν} Γ_ν,  g^{μν} = η^{μν} − f l^μ l^ν,  l^μ = (−1, l).
 * The transported legs stay orthonormal and orthogonal to u up to the integration error; nothing
 * re-orthonormalises them, so the drift is a direct measure of that error (kerrGeodesicObserver.test.ts).
 *
 * Initial state from Carter's first integrals in Boyer–Lindquist coordinates (μ = 1):
 *   P = E(r² + a²) − aL,  R = P² − Δ(r² + (L − aE)² + Q),  Θ = Q − cos²θ (a²(1 − E²) + L²/sin²θ),
 *   Σ dr/dτ = ±√R,  Σ dθ/dτ = ±√Θ,  Σ dφ/dτ = −(aE − L/sin²θ) + aP/Δ,
 *   Σ dt/dτ = −a(aE sin²θ − L) + (r² + a²)P/Δ,
 * then to KS (dt_KS = dt_BL + 2r/Δ dr, dφ_KS = dφ_BL + a/Δ dr) and to Cartesian by differentiating
 * x + iy = (r + ia) sin θ e^{iφ}, z = r cos θ. The start must lie outside the horizon (Δ > 0).
 */
import { buildCameraFrame, ksPosition, type KerrCameraInput } from "./kerrCameraV4";
import { dot4, ksGeometry, ksMetricLower, ksRadius, lower4, outerHorizon, photonRhs, type Vec3 } from "./kerrMetricKS";

export type GeodesicConstants = { energy: number; angularMomentum: number; carterQ: number };

export type GeodesicStart = GeodesicConstants & {
  /** BL radius, polar angle and KS azimuth of the starting event */
  r: number;
  theta: number;
  phi: number;
  /** sign of dr/dτ and dθ/dτ at the start (ignored where the root vanishes) */
  radialSign: 1 | -1;
  polarSign: 1 | -1;
};

/** Contravariant KS Cartesian 4-velocity at the starting event (see file header). */
export function geodesicStartVelocity(spin: number, s: GeodesicStart): { position: Vec3; u: number[] } {
  const a = spin, { r, theta, phi } = s;
  const E = s.energy, L = s.angularMomentum, Q = s.carterQ;
  const ct = Math.cos(theta), st = Math.sin(theta), st2 = st * st;
  const sigma = r * r + a * a * ct * ct;
  const delta = r * r - 2 * r + a * a;
  if (!(delta > 0)) throw new Error("the geodesic must start outside the horizon");
  const P = E * (r * r + a * a) - a * L;
  const R = P * P - delta * (r * r + (L - a * E) ** 2 + Q);
  const Th = Q - ct * ct * (a * a * (1 - E * E) + (L * L) / st2);
  // a turning point gives a tiny negative root from rounding; a clearly negative one is a forbidden start
  const tol = 1e-12 * Math.max(1, P * P);
  if (R < -tol || Th < -1e-12 * Math.max(1, Q)) throw new Error("no geodesic with these constants passes through the start (R < 0 or Θ < 0)");
  const rDot = (s.radialSign * Math.sqrt(Math.max(R, 0))) / sigma;
  const thDot = (s.polarSign * Math.sqrt(Math.max(Th, 0))) / sigma;
  const phDotBL = (-(a * E - L / st2) + (a * P) / delta) / sigma;
  const tDotBL = (-a * (a * E * st2 - L) + ((r * r + a * a) * P) / delta) / sigma;
  const tDot = tDotBL + ((2 * r) / delta) * rDot;
  const phDot = phDotBL + (a / delta) * rDot;
  const c = Math.cos(phi), sn = Math.sin(phi);
  const X = r * c - a * sn, Y = r * sn + a * c;
  return {
    position: ksPosition(a, r, theta, phi),
    u: [
      tDot,
      ct * thDot * X + st * (rDot * c - Y * phDot),
      ct * thDot * Y + st * (rDot * sn + X * phDot),
      rDot * ct - r * st * thDot,
    ],
  };
}

/** Γ^μ_{αβ} u^α e^β at KS Cartesian position x (see file header). */
export function christoffelContract(spin: number, x: Vec3, u: number[], e: number[]): number[] {
  const G = ksGeometry(spin, x[0], x[1], x[2]);
  const L = [1, G.l[0], G.l[1], G.l[2]];
  // directional derivatives along a contravariant vector v: (v·∂)f and (v·∂)L_μ (spatial part of v only)
  const dirF = (v: number[]) => v[1] * G.df[0] + v[2] * G.df[1] + v[3] * G.df[2];
  const dirL = (v: number[]) => [0, 0, 1, 2].map((j, m) => (m === 0 ? 0 : v[1] * G.dl[0][j] + v[2] * G.dl[1][j] + v[3] * G.dl[2][j]));
  const Lu = L[0] * u[0] + L[1] * u[1] + L[2] * u[2] + L[3] * u[3];
  const Le = L[0] * e[0] + L[1] * e[1] + L[2] * e[2] + L[3] * e[3];
  const fu = dirF(u), fe = dirF(e), Lu_ = dirL(u), Le_ = dirL(e);
  const dLu_e = Lu_[1] * e[1] + Lu_[2] * e[2] + Lu_[3] * e[3]; // ((u·∂)L)·e
  const dLe_u = Le_[1] * u[1] + Le_[2] * u[2] + Le_[3] * u[3]; // ((e·∂)L)·u
  const T = [0, 0, 0, 0];
  for (let n = 0; n < 4; n++) {
    // (u·∂)g_{nβ} e^β and (e·∂)g_{nα} u^α
    const A = fu * L[n] * Le + G.f * (Lu_[n] * Le + L[n] * dLu_e);
    const B = fe * L[n] * Lu + G.f * (Le_[n] * Lu + L[n] * dLe_u);
    // ∂_n g_{αβ} u^α e^β (zero for n = t)
    let C = 0;
    if (n > 0) {
      const c = n - 1;
      const dLc = [0, G.dl[c][0], G.dl[c][1], G.dl[c][2]];
      const dLcu = dLc[1] * u[1] + dLc[2] * u[2] + dLc[3] * u[3];
      const dLce = dLc[1] * e[1] + dLc[2] * e[2] + dLc[3] * e[3];
      C = G.df[c] * Lu * Le + G.f * (dLcu * Le + Lu * dLce);
    }
    T[n] = 0.5 * (A + B - C);
  }
  // raise with g^{μν} = η^{μν} − f l^μ l^ν, l^μ = (−1, l)
  const lUp = [-1, G.l[0], G.l[1], G.l[2]];
  const lT = lUp[0] * T[0] + lUp[1] * T[1] + lUp[2] * T[2] + lUp[3] * T[3];
  return [-T[0] - G.f * lUp[0] * lT, T[1] - G.f * lUp[1] * lT, T[2] - G.f * lUp[2] * lT, T[3] - G.f * lUp[3] * lT];
}

/** Contravariant u^μ from the covariant momentum (p_t, k): u^t = −p_t + f L, u^i = k_i − f L l_i, L = −p_t + l·k. */
export function raiseMomentum(spin: number, x: Vec3, pt: number, k: Vec3): number[] {
  const G = ksGeometry(spin, x[0], x[1], x[2]);
  const L = -pt + G.l[0] * k[0] + G.l[1] * k[1] + G.l[2] * k[2];
  return [-pt + G.f * L, k[0] - G.f * L * G.l[0], k[1] - G.f * L * G.l[1], k[2] - G.f * L * G.l[2]];
}

export type ObserverSample = {
  tau: number;
  /** KS coordinate time */
  t: number;
  x: Vec3;
  /** covariant spatial momentum (p_t = −E is fixed) */
  k: Vec3;
  u: number[];
  /** transported legs: forward, right, up (contravariant) */
  e: [number[], number[], number[]];
};

export type ObserverWorldline = {
  spin: number;
  pt: number;
  hScale: number;
  samples: ObserverSample[];
  /** why the integration stopped */
  end: "horizon" | "escape" | "tau" | "steps";
};

type Deriv = { dt: number; dx: Vec3; dk: Vec3; de: number[][] };

function derivative(spin: number, pt: number, x: Vec3, k: Vec3, e: number[][]): Deriv {
  const [dx, dk] = photonRhs(spin, pt, x, k);
  const u = raiseMomentum(spin, x, pt, k);
  return { dt: u[0], dx, dk, de: e.map((v) => christoffelContract(spin, x, u, v).map((c) => -c)) };
}

/** One classical RK4 step of length h for (t, x, k, e). */
export function stepObserver(spin: number, pt: number, s: ObserverSample, h: number): ObserverSample {
  const ax = (v: Vec3, d: Vec3, c: number): Vec3 => [v[0] + c * d[0], v[1] + c * d[1], v[2] + c * d[2]];
  const ae = (v: number[][], d: number[][], c: number) => v.map((w, i) => w.map((wc, m) => wc + c * d[i][m]));
  const e0 = [s.e[0], s.e[1], s.e[2]];
  const d1 = derivative(spin, pt, s.x, s.k, e0);
  const d2 = derivative(spin, pt, ax(s.x, d1.dx, h / 2), ax(s.k, d1.dk, h / 2), ae(e0, d1.de, h / 2));
  const d3 = derivative(spin, pt, ax(s.x, d2.dx, h / 2), ax(s.k, d2.dk, h / 2), ae(e0, d2.de, h / 2));
  const d4 = derivative(spin, pt, ax(s.x, d3.dx, h), ax(s.k, d3.dk, h), ae(e0, d3.de, h));
  const comb = (a: number, b: number, c: number, d: number) => (h / 6) * (a + 2 * b + 2 * c + d);
  const x = [0, 1, 2].map((i) => s.x[i] + comb(d1.dx[i], d2.dx[i], d3.dx[i], d4.dx[i])) as Vec3;
  const k = [0, 1, 2].map((i) => s.k[i] + comb(d1.dk[i], d2.dk[i], d3.dk[i], d4.dk[i])) as Vec3;
  const e = e0.map((v, j) => v.map((c, m) => c + comb(d1.de[j][m], d2.de[j][m], d3.de[j][m], d4.de[j][m]))) as [number[], number[], number[]];
  return { tau: s.tau + h, t: s.t + comb(d1.dt, d2.dt, d3.dt, d4.dt), x, k, u: raiseMomentum(spin, x, pt, k), e };
}

export type IntegrateOptions = {
  /** initial look direction and up (Euclidean KS Cartesian); default: towards the hole, +z up */
  forward?: Vec3;
  up?: Vec3;
  /** step h = hScale · r (proper time, units of M); default 1e-3 */
  hScale?: number;
  /** stop at BL r below this; default r₊ + 0.1 (rays are captured at r₊ + 0.02 in the tracers) */
  rMin?: number;
  /** stop beyond this BL radius; default 1e4 */
  rMax?: number;
  /** stop after this much proper time; default 1e6 */
  tauMax?: number;
  /** stop after this many steps (a bound orbit never reaches rMin or rMax); default 2e5 */
  maxSteps?: number;
};

/**
 * Integrates the observer from `start` and stores every RK4 step. The initial tetrad is the camera
 * tetrad of buildCameraFrame (metric Gram–Schmidt of forward and up against u), after which it is
 * only transported.
 */
export function integrateObserver(spin: number, start: GeodesicStart, opts: IntegrateOptions = {}): ObserverWorldline {
  const { position, u } = geodesicStartVelocity(spin, start);
  const f0 = buildCameraFrame({
    spin,
    position,
    forward: opts.forward ?? [-position[0], -position[1], -position[2]],
    up: opts.up ?? [0, 0, 1],
    fovY: 1,
    aspect: 1,
    observer: "geodesic",
    velocity: u,
  });
  const p = lower4(ksMetricLower(spin, ...position), u);
  const pt = p[0];
  const hScale = opts.hScale ?? 1e-3;
  const rMin = opts.rMin ?? outerHorizon(spin) + 0.1;
  const rMax = opts.rMax ?? 1e4;
  const tauMax = opts.tauMax ?? 1e6;
  const maxSteps = opts.maxSteps ?? 2e5;
  let s: ObserverSample = { tau: 0, t: 0, x: position, k: [p[1], p[2], p[3]], u, e: [f0.eForward, f0.eRight, f0.eUp] };
  const samples = [s];
  let end: ObserverWorldline["end"] = "tau";
  for (;;) {
    const r = ksRadius(spin, ...s.x);
    if (r < rMin) { end = "horizon"; break; }
    if (r > rMax) { end = "escape"; break; }
    if (s.tau >= tauMax) break;
    if (samples.length > maxSteps) { end = "steps"; break; }
    s = stepObserver(spin, pt, s, Math.min(hScale * r, tauMax - s.tau));
    samples.push(s);
  }
  return { spin, pt, hScale, samples, end };
}

/** Floats per sample in a packed worldline: τ, t, x (3), k (3), u (4), e_forward, e_right, e_up (4 each). */
export const OBSERVER_SAMPLE_STRIDE = 24;

/** The same worldline as ObserverWorldline, packed into one Float64Array (transferable from a Worker). */
export type PackedWorldline = {
  spin: number;
  pt: number;
  hScale: number;
  end: ObserverWorldline["end"];
  count: number;
  data: Float64Array;
};

export function packWorldline(w: ObserverWorldline): PackedWorldline {
  const n = w.samples.length;
  const data = new Float64Array(n * OBSERVER_SAMPLE_STRIDE);
  w.samples.forEach((s, i) => {
    let o = i * OBSERVER_SAMPLE_STRIDE;
    data[o++] = s.tau;
    data[o++] = s.t;
    for (const v of [s.x, s.k, s.u, s.e[0], s.e[1], s.e[2]]) for (const c of v) data[o++] = c;
  });
  return { spin: w.spin, pt: w.pt, hScale: w.hScale, end: w.end, count: n, data };
}

/** Sample i of a packed worldline (exact copy of the stored floats). */
export function packedSample(p: PackedWorldline, i: number): ObserverSample {
  const o = i * OBSERVER_SAMPLE_STRIDE, d = p.data;
  const at = (a: number, n: number) => Array.from(d.subarray(o + a, o + a + n));
  return { tau: d[o], t: d[o + 1], x: at(2, 3) as Vec3, k: at(5, 3) as Vec3, u: at(8, 4), e: [at(12, 4), at(16, 4), at(20, 4)] };
}

/** The stored step at or before τ (binary search on τ), advanced by one RK4 step to τ. */
function observerAtIndexed(spin: number, pt: number, count: number, tauOf: (i: number) => number, sampleOf: (i: number) => ObserverSample, tau: number): ObserverSample {
  if (tau <= tauOf(0)) return sampleOf(0);
  if (tau >= tauOf(count - 1)) return sampleOf(count - 1);
  let lo = 0, hi = count - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (tauOf(mid) <= tau) lo = mid; else hi = mid;
  }
  const s = sampleOf(lo);
  const h = tau - s.tau;
  return h > 0 ? stepObserver(spin, pt, s, h) : s;
}

/** The observer at proper time τ: the stored step at or before τ, advanced by one RK4 step to τ. */
export function observerAt(w: ObserverWorldline, tau: number): ObserverSample {
  return observerAtIndexed(w.spin, w.pt, w.samples.length, (i) => w.samples[i].tau, (i) => w.samples[i], tau);
}

/** observerAt for a packed worldline. */
export function observerAtPacked(p: PackedWorldline, tau: number): ObserverSample {
  return observerAtIndexed(p.spin, p.pt, p.count, (i) => p.data[i * OBSERVER_SAMPLE_STRIDE], (i) => packedSample(p, i), tau);
}

/**
 * Camera input for a worldline sample. look = "gyroscope": the transported tetrad (the view a
 * non-rotating observer sees; it turns only through geodetic and frame-dragging precession).
 * look = "hole": the same u, aimed at the coordinate direction of the hole by Gram–Schmidt, like
 * the static and closed-form infalling cameras.
 */
export function geodesicCamera(spin: number, s: ObserverSample, look: "gyroscope" | "hole", fovY: number, aspect: number): KerrCameraInput {
  const base: KerrCameraInput = { spin, position: s.x, forward: [-s.x[0], -s.x[1], -s.x[2]], up: [0, 0, 1], fovY, aspect, observer: "geodesic", velocity: s.u };
  return look === "gyroscope" ? { ...base, tetrad: { eForward: s.e[0], eRight: s.e[1], eUp: s.e[2] } } : base;
}

/** E, L and Carter's K = Q + (L − aE)² from a KS Cartesian position and covariant momentum. */
export function geodesicInvariants(spin: number, pt: number, x: Vec3, k: Vec3): { E: number; L: number; K: number; Q: number; H: number } {
  const a = spin;
  const r = ksRadius(a, x[0], x[1], x[2]);
  const ct = x[2] / r, st2 = Math.max(0, 1 - ct * ct);
  const phi = Math.atan2(x[1], x[0]) - Math.atan2(a, r);
  // ∂x/∂θ at fixed (r, φ_KS); p_θ is the same in BL and KS
  const dTh = [(r * Math.cos(phi) - a * Math.sin(phi)) * ct, (r * Math.sin(phi) + a * Math.cos(phi)) * ct, -r * Math.sqrt(st2)];
  const pTh = k[0] * dTh[0] + k[1] * dTh[1] + k[2] * dTh[2];
  const E = -pt, L = x[0] * k[1] - x[1] * k[0];
  const Q = pTh * pTh + ct * ct * (a * a * (1 - E * E) + (L * L) / st2);
  const g = ksMetricLower(a, x[0], x[1], x[2]);
  const u = raiseMomentum(a, x, pt, k);
  return { E, L, Q, K: Q + (L - a * E) ** 2, H: 0.5 * dot4(g, u, u) };
}
