import { describe, expect, it } from "vitest";
import { buildCameraFrame, infallVelocity, ksPosition } from "./kerrCameraV4";
import {
  christoffelContract,
  geodesicInvariants,
  geodesicStartVelocity,
  integrateObserver,
  observerAt,
  observerAtPacked,
  packedSample,
  packWorldline,
  raiseMomentum,
  stepObserver,
  type GeodesicStart,
  type ObserverSample,
} from "./kerrGeodesicObserver";
import { dot4, ksMetricLower, ksRadius, lower4, outerHorizon, type Vec3 } from "./kerrMetricKS";

const metricAt = (a: number, x: Vec3) => ksMetricLower(a, x[0], x[1], x[2]);

/** largest |g(e_i, e_j) − δ_ij| and |g(u, e_i)| over the tetrad of a sample */
function tetradError(a: number, s: ObserverSample): number {
  const g = metricAt(a, s.x);
  let err = Math.abs(dot4(g, s.u, s.u) + 1);
  for (let i = 0; i < 3; i++) {
    err = Math.max(err, Math.abs(dot4(g, s.u, s.e[i])));
    for (let j = i; j < 3; j++) err = Math.max(err, Math.abs(dot4(g, s.e[i], s.e[j]) - (i === j ? 1 : 0)));
  }
  return err;
}

describe("S7 general geodesic observer", () => {
  it("the E = 1, L = Q = 0 start velocity is the closed-form infall velocity", () => {
    for (const a of [0, 0.6, 0.94, -0.8]) {
      for (const [r, th, ph] of [[20, 1.1, 0.3], [5, 0.4, 2.2], [outerHorizon(a) + 0.2, 1.5, -1]]) {
        const { position, u } = geodesicStartVelocity(a, { energy: 1, angularMomentum: 0, carterQ: 0, r, theta: th, phi: ph, radialSign: -1, polarSign: 1 });
        const ref = infallVelocity(a, position);
        for (let m = 0; m < 4; m++) expect(Math.abs(u[m] - ref[m])).toBeLessThan(1e-12 * Math.max(1, Math.abs(ref[m])));
      }
    }
  });

  it("Γ(u, u) from the analytic Christoffel contraction equals −du/dτ from Hamilton's equations", () => {
    const a = 0.9;
    const start: GeodesicStart = { energy: 0.97, angularMomentum: 2.5, carterQ: 4, r: 6, theta: 1.0, phi: 0.7, radialSign: -1, polarSign: 1 };
    const w = integrateObserver(a, start, { tauMax: 0 });
    const s = w.samples[0];
    const h = 1e-4;
    const up = stepObserver(a, w.pt, s, h).u, dn = stepObserver(a, w.pt, s, -h).u;
    const G = christoffelContract(a, s.x, s.u, s.u);
    for (let m = 0; m < 4; m++) expect(Math.abs((up[m] - dn[m]) / (2 * h) + G[m])).toBeLessThan(1e-8);
  });

  it("a generic (E, L, Q) plunge (a = 0.9, E = 0.97, L = 2, Q = 3, r = 20 → r₊ + 0.1) keeps E, L, Carter K, H and the transported tetrad to < 1e-10", () => {
    const a = 0.9;
    // bound (E < 1) but no radial turning point between r = 20 and the horizon: R(r) > 0 there
    const start: GeodesicStart = { energy: 0.97, angularMomentum: 2, carterQ: 3, r: 20, theta: Math.PI / 3, phi: 0.2, radialSign: -1, polarSign: 1 };
    const w = integrateObserver(a, start);
    const S = w.samples;
    const first = S[0], last = S[S.length - 1];
    const i0 = geodesicInvariants(a, w.pt, first.x, first.k);
    expect(Math.abs(i0.E - 0.97)).toBeLessThan(1e-13);
    expect(Math.abs(i0.L - 2)).toBeLessThan(1e-12);
    expect(Math.abs(i0.Q - 3)).toBeLessThan(1e-11);
    let drift = 0, tet = 0;
    for (let n = 0; n < S.length; n += 25) {
      const iv = geodesicInvariants(a, w.pt, S[n].x, S[n].k);
      drift = Math.max(drift, Math.abs(iv.L - i0.L), Math.abs(iv.K - i0.K), Math.abs(iv.H + 0.5));
      tet = Math.max(tet, tetradError(a, S[n]));
    }
    const il = geodesicInvariants(a, w.pt, last.x, last.k);
    drift = Math.max(drift, Math.abs(il.L - i0.L), Math.abs(il.K - i0.K), Math.abs(il.H + 0.5));
    tet = Math.max(tet, tetradError(a, last));
    expect(w.end).toBe("horizon");
    if (process.env.KERR_GEODESIC_REPORT) console.log(`generic plunge: steps=${S.length - 1} τ=${last.tau} invariant drift=${drift} tetrad=${tet}`);
    expect(drift).toBeLessThan(1e-10);
    expect(tet).toBeLessThan(1e-10);
    // observerAt reproduces a stored sample when asked for its τ, and interpolates by one RK4 step otherwise
    const mid = S[Math.floor(S.length / 2)];
    expect(observerAt(w, mid.tau).x).toEqual(mid.x);
    const between = observerAt(w, (mid.tau + S[Math.floor(S.length / 2) + 1].tau) / 2);
    expect(tetradError(a, between)).toBeLessThan(1e-10);
    // the packed form the app's Worker sends back holds the same floats and interpolates identically
    const p = packWorldline(w);
    expect(p.count).toBe(S.length);
    expect(packedSample(p, S.length - 1)).toEqual(last);
    for (const t of [0, mid.tau, (mid.tau + S[Math.floor(S.length / 2) + 1].tau) / 2, last.tau * 0.37, last.tau]) {
      expect(observerAtPacked(p, t)).toEqual(observerAt(w, t));
    }
  });

  it("the integrated E = 1, L = Q = 0 worldline stays on the closed-form infall velocity field", () => {
    const a = 0.94;
    const w = integrateObserver(a, { energy: 1, angularMomentum: 0, carterQ: 0, r: 25, theta: 1.2, phi: 0.5, radialSign: -1, polarSign: 1 });
    let err = 0;
    for (let n = 0; n < w.samples.length; n += 20) {
      const s = w.samples[n];
      const ref = infallVelocity(a, s.x);
      for (let m = 0; m < 4; m++) err = Math.max(err, Math.abs(s.u[m] - ref[m]) / Math.max(1, Math.abs(ref[m])));
    }
    expect(err).toBeLessThan(1e-9);
  });

  it("radial Schwarzschild infall: the gyroscope frame stays on the comoving radial / polar / azimuthal legs", () => {
    const w = integrateObserver(0, { energy: 1, angularMomentum: 0, carterQ: 0, r: 30, theta: 1.0, phi: 0.4, radialSign: -1, polarSign: 1 });
    let err = 0;
    for (let n = 0; n < w.samples.length; n += 10) {
      const s = w.samples[n];
      const g = metricAt(0, s.x);
      const [x, y, z] = s.x;
      const rho = Math.hypot(x, y);
      // coordinate ∂_θ and ∂_φ directions (orthogonal to the t–r plane in Schwarzschild)
      const vTh = [0, (x * z) / rho, (y * z) / rho, -rho];
      const vPh = [0, -y, x, 0];
      const nTh = Math.sqrt(dot4(g, vTh, vTh)), nPh = Math.sqrt(dot4(g, vPh, vPh));
      err = Math.max(err, Math.abs(dot4(g, s.e[0], vTh)) / nTh, Math.abs(dot4(g, s.e[0], vPh)) / nPh, Math.abs(dot4(g, s.e[2], vPh)) / nPh);
    }
    expect(err).toBeLessThan(1e-10);
  });

  // Independent reference: geodetic (de Sitter) precession on a circular Schwarzschild orbit.
  // Relative to the comoving radial direction the gyroscope turns by −√(1 − 3M/r) per radian of
  // orbital angle φ, so after one orbit it is ahead of its starting direction by 2π(1 − √(1 − 3M/r))
  // (e.g. Hartle, Gravity, §14.4).
  for (const r of [8, 10, 30]) {
    it(`circular Schwarzschild orbit at r = ${r}: geodetic precession 2π(1 − √(1 − 3/r)) per orbit`, () => {
      const k = Math.sqrt(1 - 3 / r);
      const E = (1 - 2 / r) / k, L = Math.sqrt(r) / k;
      const T = 2 * Math.PI * r ** 1.5 * k; // proper-time period, dφ/dτ = L/r²
      const w = integrateObserver(0, { energy: E, angularMomentum: L, carterQ: 0, r, theta: Math.PI / 2, phi: 0, radialSign: 1, polarSign: 1 }, { tauMax: T });
      // in-plane comoving basis: the radial and azimuthal coordinate directions, made orthonormal to u by
      // the same Gram–Schmidt rule at every point (a fixed rotation of the boosted static legs, by symmetry)
      const angle = (s: ObserverSample) => {
        const g = metricAt(0, s.x);
        const proj = (v: number[], basis: number[][]) => {
          let q = v.map((c, i) => c + dot4(g, v, s.u) * s.u[i]);
          for (const b of basis) { const d = dot4(g, q, b); q = q.map((c, i) => c - d * b[i]); }
          const nq = Math.sqrt(dot4(g, q, q));
          return q.map((c) => c / nq);
        };
        const [x, y] = s.x, rho = Math.hypot(x, y);
        const nR = proj([0, x / rho, y / rho, 0], []);
        const nP = proj([0, -y / rho, x / rho, 0], [nR]);
        return Math.atan2(dot4(g, s.e[0], nP), dot4(g, s.e[0], nR));
      };
      const unwrap = (d: number) => d - 2 * Math.PI * Math.round(d / (2 * Math.PI));
      let psi = 0, phi = 0, maxErr = 0;
      const S = w.samples;
      let prevA = angle(S[0]), prevP = Math.atan2(S[0].x[1], S[0].x[0]);
      for (let n = 1; n < S.length; n++) {
        const A = angle(S[n]), P = Math.atan2(S[n].x[1], S[n].x[0]);
        psi += unwrap(A - prevA); phi += unwrap(P - prevP);
        prevA = A; prevP = P;
        maxErr = Math.max(maxErr, Math.abs(psi + k * phi));
      }
      expect(Math.abs(S[S.length - 1].tau - T)).toBeLessThan(1e-9);
      expect(Math.abs(phi - 2 * Math.PI)).toBeLessThan(1e-7);
      expect(Math.abs(ksRadius(0, ...S[S.length - 1].x) - r) / r).toBeLessThan(1e-7);
      expect(maxErr).toBeLessThan(1e-7);
      // per-orbit precession relative to the starting direction (same position, same basis)
      const perOrbit = unwrap(angle(S[S.length - 1]) - angle(S[0]));
      if (process.env.KERR_GEODESIC_REPORT) console.log(`r=${r} steps=${S.length - 1} precession=${perOrbit} ref=${2 * Math.PI * (1 - k)} err=${perOrbit - 2 * Math.PI * (1 - k)} maxErr(ψ+kφ)=${maxErr}`);
      expect(Math.abs(perOrbit - unwrap(2 * Math.PI * (1 - k)))).toBeLessThan(1e-7);
    });
  }

  it("a geodesic camera with the infall velocity builds the same frame as the infall camera; with a tetrad it uses it as given", () => {
    const a = 0.94;
    const position = ksPosition(a, 3.1, 1.2, 0.4);
    const common = { spin: a, position, forward: [-1, 0.2, -0.3] as Vec3, up: [0, 0, 1] as Vec3, fovY: 1, aspect: 1.5 };
    const fi = buildCameraFrame({ ...common, observer: "infall" });
    const fg = buildCameraFrame({ ...common, observer: "geodesic", velocity: infallVelocity(a, position) });
    expect(fg.eForward).toEqual(fi.eForward);
    expect(fg.eRight).toEqual(fi.eRight);
    expect(fg.eUp).toEqual(fi.eUp);
    expect(fg.skyRef).toBe(1);
    const ft = buildCameraFrame({ ...common, observer: "geodesic", velocity: fi.u, tetrad: { eForward: fi.eUp, eRight: fi.eRight, eUp: fi.eForward } });
    expect(ft.eForward).toBe(fi.eUp);
    expect(() => buildCameraFrame({ ...common, observer: "geodesic" })).toThrow();
    // covariant momentum round trip used by the integrator
    const p = lower4(ksMetricLower(a, ...position), fi.u);
    const back = raiseMomentum(a, position, p[0], [p[1], p[2], p[3]]);
    for (let m = 0; m < 4; m++) expect(Math.abs(back[m] - fi.u[m])).toBeLessThan(1e-13);
  });
});
