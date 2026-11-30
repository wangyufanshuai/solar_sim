/**
 * Optically thin equatorial emission for the 230 GHz images of Sgr A* and M87* (roadmap A12).
 *
 * Model (approximations are labelled):
 * - Emission comes from a geometrically thin, optically thin layer in the equatorial plane,
 *   from the outer horizon out to rOut. This is a thin-disk stand-in for a radiatively
 *   inefficient accretion flow (RIAF); it is not GRMHD and has no vertical structure.
 * - Gas velocity: prograde Keplerian circular orbits outside the ISCO; inside, the Cunningham
 *   plunge (geodesics that keep the ISCO energy and angular momentum and fall inward).
 * - Observed specific intensity: I_obs = Σ_n g_n³ J(r_n) over all crossings n of the backward
 *   ray, g = ν_obs / ν_em. Approximations: flat emitted spectrum near 230 GHz (no extra power
 *   of g), no path-length factor through the layer, no absorption. Same convention as
 *   Gralla, Lupsasca & Marrone 2020 (PRD 102, 124004).
 * - J(r) is an assumed radial profile (power law r^-p here); the ring diameter depends on it,
 *   so results are quoted for a range of p.
 */
import { circularOrbit, dot4, iscoRadius, ksGeometry, ksMetricLower, outerHorizon } from "./kerrMetricKS";
import { buildCameraFrame, initialMomentum, pixelScreen, type KerrCameraInput } from "./kerrCameraV4";
import { traceRayAllCrossings, type EquatorialCrossing, type TraceOptions } from "./kerrReferenceTracer";

/**
 * Plunging four-velocity (contravariant, KS Cartesian) at equatorial (x, y) inside the ISCO,
 * with the ISCO's E and L. Solved directly in KS Cartesian components: u_t = −E, u·∂_φ = L
 * (∂_φ = −y∂_x + x∂_y, the axial Killing vector), u^z = 0, u·u = −1, and the root with
 * dr/dτ < 0. No Boyer–Lindquist transformation is used.
 */
export function plungeVelocity(a: number, x: number, y: number): number[] {
  const { energy: E, angularMomentum: L } = circularOrbit(a, iscoRadius(a));
  const g = ksMetricLower(a, x, y, 0);
  const rho = Math.hypot(x, y);
  const et = [1, 0, 0, 0], er = [0, x / rho, y / rho, 0], ep = [0, -y / rho, x / rho, 0];
  const G = (p: number[], q: number[]) => dot4(g, p, q);
  // linear in (T, B) for given A: [Gtt Gtp; Gpt Gpp] (T, B) = (−E − Gtr A, L/ρ − Gpr A)
  const m11 = G(et, et), m12 = G(et, ep), m21 = G(ep, et), m22 = G(ep, ep);
  const det = m11 * m22 - m12 * m21;
  const solve = (A: number) => {
    const r1 = -E - G(et, er) * A, r2 = L / rho - G(ep, er) * A;
    return { T: (r1 * m22 - m12 * r2) / det, B: (m11 * r2 - m21 * r1) / det };
  };
  const vec = (A: number) => {
    const { T, B } = solve(A);
    return [0, 1, 2, 3].map((i) => T * et[i] + A * er[i] + B * ep[i]);
  };
  const N = (A: number) => { const v = vec(A); return G(v, v); };
  // u·u is exactly quadratic in A
  const c0 = N(0), c1 = (N(1) - N(-1)) / 2, c2 = (N(1) + N(-1)) / 2 - c0;
  const disc = Math.max(0, c1 * c1 - 4 * c2 * (c0 + 1));
  const dr = ksGeometry(a, x, y, 0).dr;
  const roots = [(-c1 + Math.sqrt(disc)) / (2 * c2), (-c1 - Math.sqrt(disc)) / (2 * c2)].map(vec);
  const rdot = (v: number[]) => dr[0] * v[1] + dr[1] * v[2];
  return rdot(roots[0]) <= rdot(roots[1]) ? roots[0] : roots[1];
}

/** Keplerian outside the ISCO, plunging inside (contravariant, KS Cartesian). */
export function thinDiskVelocity(a: number, x: number, y: number, r: number): number[] {
  if (r >= iscoRadius(a)) {
    const { omega } = circularOrbit(a, r);
    const v = [1, -omega * y, omega * x, 0];
    const n = -dot4(ksMetricLower(a, x, y, 0), v, v);
    return v.map((c) => c / Math.sqrt(n));
  }
  return plungeVelocity(a, x, y);
}

/** Redshift factor g = ν_obs/ν_em at a crossing (camera normalised to k·u_obs = 1). */
export function crossingRedshift(a: number, c: EquatorialCrossing): number {
  const u = thinDiskVelocity(a, c.x, c.y, c.r);
  return 1 / (c.kt * u[0] + c.k[0] * u[1] + c.k[1] * u[2] + c.k[2] * u[3]);
}

/** Per-pixel crossing lists: for pixel p, entries offset[p] … offset[p+1]−1 of r, g, order. */
export type ThinDiskCrossings = {
  width: number;
  height: number;
  offset: Int32Array;
  r: Float64Array;
  g: Float64Array;
  order: Int32Array;
};

/** Trace a W×H image (bottom row first) with the transparent disk, keeping every crossing. */
export function traceThinDiskImage(camera: KerrCameraInput, width: number, height: number, opts: TraceOptions, rOut = opts.rOut): ThinDiskCrossings {
  const frame = buildCameraFrame(camera);
  const rh = outerHorizon(camera.spin);
  const offset = new Int32Array(width * height + 1);
  const r: number[] = [], g: number[] = [], order: number[] = [];
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const [sx, sy] = pixelScreen(frame, i, j, width, height);
      traceRayAllCrossings(camera.spin, camera.position, initialMomentum(frame, sx, sy), opts, (c, n) => {
        if (c.r <= rh || c.r > rOut) return;
        r.push(c.r);
        g.push(crossingRedshift(camera.spin, c));
        order.push(n);
      });
      offset[j * width + i + 1] = r.length;
    }
  }
  return { width, height, offset, r: Float64Array.from(r), g: Float64Array.from(g), order: Int32Array.from(order) };
}

/** I_obs = Σ g³ J(r) per pixel; `maxOrder` drops higher photon-ring orders (for diagnostics). */
export function thinDiskIntensity(c: ThinDiskCrossings, J: (r: number) => number, maxOrder = Infinity): Float64Array {
  const out = new Float64Array(c.width * c.height);
  for (let p = 0; p < out.length; p++) {
    let s = 0;
    for (let k = c.offset[p]; k < c.offset[p + 1]; k++) if (c.order[k] <= maxOrder) s += c.g[k] ** 3 * J(c.r[k]);
    out[p] = s;
  }
  return out;
}

/** Separable Gaussian blur, σ in pixels (zero padding at the border). */
export function gaussianBlur(img: Float64Array, W: number, H: number, sigmaPx: number): Float64Array {
  const rad = Math.ceil(4 * sigmaPx);
  const k = Array.from({ length: 2 * rad + 1 }, (_, i) => Math.exp(-((i - rad) ** 2) / (2 * sigmaPx * sigmaPx)));
  const ks = k.reduce((a, b) => a + b, 0);
  const tmp = new Float64Array(W * H), out = new Float64Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    let s = 0;
    for (let t = -rad; t <= rad; t++) { const ii = i + t; if (ii >= 0 && ii < W) s += k[t + rad] * img[j * W + ii]; }
    tmp[j * W + i] = s / ks;
  }
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    let s = 0;
    for (let t = -rad; t <= rad; t++) { const jj = j + t; if (jj >= 0 && jj < H) s += k[t + rad] * tmp[jj * W + i]; }
    out[j * W + i] = s / ks;
  }
  return out;
}

export type RingFit = {
  diameter: number;
  center: [number, number];
  radiusSpread: number;
  widthFwhm: number;
  /** central brightness depression f_C = I(centre) / mean peak brightness (EHT Paper IV); a ring needs f_C < 0.5 */
  fc: number;
};

/**
 * Ring diameter from an image, following the EHT image-domain feature extraction (REx, EHT
 * M87* Paper IV / Sgr A* Paper IV): for a trial centre, take the radius of peak brightness along
 * 360 position angles; the centre is the one that minimises the spread of those radii, and
 * d = 2 × mean peak radius. Coordinates are pixel units, pixel (i, j) centred at (i + ½, j + ½).
 */
export function fitRing(img: Float64Array, W: number, H: number): RingFit {
  const sample = (x: number, y: number) => {
    const fx = x - 0.5, fy = y - 0.5;
    const i = Math.floor(fx), j = Math.floor(fy);
    if (i < 0 || j < 0 || i + 1 >= W || j + 1 >= H) return 0;
    const u = fx - i, v = fy - j;
    return (1 - u) * (1 - v) * img[j * W + i] + u * (1 - v) * img[j * W + i + 1] + (1 - u) * v * img[(j + 1) * W + i] + u * v * img[(j + 1) * W + i + 1];
  };
  const rMax = 0.5 * Math.min(W, H) - 2, dr = 0.05, nA = 360;
  const peaks = (cx: number, cy: number) => {
    const out: number[] = [];
    const widths: number[] = [];
    let peakSum = 0;
    for (let t = 0; t < nA; t++) {
      const ca = Math.cos((2 * Math.PI * t) / nA), sa = Math.sin((2 * Math.PI * t) / nA);
      let best = -1, bestR = 0;
      const prof: number[] = [];
      for (let rr = 0; rr <= rMax; rr += dr) {
        const v = sample(cx + rr * ca, cy + rr * sa);
        prof.push(v);
        if (v > best) { best = v; bestR = rr; }
      }
      // sub-step peak by a parabola through the three samples around the maximum
      const k = Math.round(bestR / dr);
      if (k > 0 && k < prof.length - 1) {
        const den = prof[k - 1] - 2 * prof[k] + prof[k + 1];
        if (den < 0) bestR += (dr * 0.5 * (prof[k - 1] - prof[k + 1])) / den;
      }
      out.push(bestR);
      peakSum += best;
      let lo = k, hi = k;
      while (lo > 0 && prof[lo] > best / 2) lo--;
      while (hi < prof.length - 1 && prof[hi] > best / 2) hi++;
      widths.push((hi - lo) * dr);
    }
    const mean = out.reduce((a, b) => a + b, 0) / nA;
    const sd = Math.sqrt(out.reduce((a, b) => a + (b - mean) ** 2, 0) / nA);
    return { mean, sd, width: widths.reduce((a, b) => a + b, 0) / nA, peak: peakSum / nA };
  };
  let cx = W / 2, cy = H / 2;
  for (const step of [1, 0.25, 0.05]) {
    let best = { cx, cy, sd: peaks(cx, cy).sd };
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx * step, y = cy + dy * step;
      const sd = peaks(x, y).sd;
      if (sd < best.sd) best = { cx: x, cy: y, sd };
    }
    cx = best.cx; cy = best.cy;
  }
  const f = peaks(cx, cy);
  return { diameter: 2 * f.mean, center: [cx, cy], radiusSpread: f.sd, widthFwhm: f.width, fc: sample(cx, cy) / f.peak };
}
