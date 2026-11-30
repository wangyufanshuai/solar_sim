import { describe, expect, it } from "vitest";
import {
  circularOrbit,
  iscoRadius,
  ksGeometry,
  ksMetricLower,
  ksRadius,
  outerHorizon,
  photonHamiltonian,
  photonRhs,
  photonOrbitLambda,
  photonOrbitRadii,
  type Vec3,
} from "./kerrMetricKS";
import { buildCameraFrame, circularOrbitCamera, clampKsRadius, equatorialPose, infallVelocity, initialMomentum, ksPosition, orbitCamera, skyDoppler } from "./kerrCameraV4";
import { dot4, lower4 } from "./kerrMetricKS";
import { defaultTraceOptions, traceRay, traceScreenPoint } from "./kerrReferenceTracer";
import { blackbodyLinearSRGB, pageThorneFluxTable, sampleFlux } from "./kerrDiskModel";
import { fitRing, gaussianBlur, plungeVelocity, thinDiskIntensity, thinDiskVelocity, traceThinDiskImage } from "./kerrThinDisk";

describe("Kerr–Schild geometry", () => {
  it("analytic derivatives of r, f and l match central differences", () => {
    const pts: Array<[number, number, number, number]> = [
      [0.9, 3.1, -1.7, 0.8],
      [0.5, -5.2, 2.4, -3.3],
      [-0.7, 1.9, 2.2, 0.05],
      [0.99 * 0.999, 12, 7, 9],
    ];
    const h = 1e-6;
    for (const [a, x, y, z] of pts) {
      const G = ksGeometry(a, x, y, z);
      for (let i = 0; i < 3; i++) {
        const p = [x, y, z];
        const m = [x, y, z];
        p[i] += h;
        m[i] -= h;
        const Gp = ksGeometry(a, p[0], p[1], p[2]);
        const Gm = ksGeometry(a, m[0], m[1], m[2]);
        expect(Math.abs((Gp.r - Gm.r) / (2 * h) - G.dr[i])).toBeLessThan(1e-7);
        expect(Math.abs((Gp.f - Gm.f) / (2 * h) - G.df[i])).toBeLessThan(1e-7);
        for (let j = 0; j < 3; j++) expect(Math.abs((Gp.l[j] - Gm.l[j]) / (2 * h) - G.dl[i][j])).toBeLessThan(1e-7);
      }
    }
  });

  it("r satisfies the Kerr–Schild quartic", () => {
    const a = 0.8;
    const [x, y, z] = [2.3, -0.4, 1.1];
    const r = ksRadius(a, x, y, z);
    const R2 = x * x + y * y + z * z;
    expect(Math.abs(r ** 4 - (R2 - a * a) * r * r - a * a * z * z)).toBeLessThan(1e-12);
  });

  it("ISCO and photon orbits match closed forms", () => {
    expect(iscoRadius(0)).toBeCloseTo(6, 12);
    expect(iscoRadius(0.9)).toBeCloseTo(2.3208830, 6);
    expect(iscoRadius(-0.9)).toBeCloseTo(8.71735, 4);
    expect(photonOrbitRadii(0).prograde).toBeCloseTo(3, 12);
    expect(photonOrbitRadii(0.9).prograde).toBeCloseTo(1.5578546, 6);
  });
});

describe("float64 reference tracer", () => {
  it("initial rays are null and the Hamiltonian stays below 1e-9 along a strongly bent ray", () => {
    const cam = orbitCamera(0.9, 30, (75 * Math.PI) / 180, 0, (35 * Math.PI) / 180, 1);
    const frame = buildCameraFrame(cam);
    const k = initialMomentum(frame, 0.3, 0.05);
    expect(Math.abs(photonHamiltonian(0.9, k[0], { x: cam.position, k: [k[1], k[2], k[3]] }))).toBeLessThan(1e-14);
    const res = traceRay(0.9, cam.position, k, { ...defaultTraceOptions(30), rOut: 0 });
    expect(res.status).toBe("escaped");
    expect(res.maxHamiltonian).toBeLessThan(1e-9);
  });

  it("Schwarzschild shadow angular radius matches sin α = 3√3 √(1−2/D) / D", () => {
    const D = 1000;
    const cam = orbitCamera(0, D, Math.PI / 3, 0, 0.1, 1);
    const opts = { ...defaultTraceOptions(D), rOut: 0 };
    let lo = 0.004; // captured
    let hi = 0.007; // escapes
    for (let it = 0; it < 40; it++) {
      const mid = 0.5 * (lo + hi);
      if (traceScreenPoint(cam, mid, 0, opts).status === "captured") lo = mid;
      else hi = mid;
    }
    const sinAlpha = Math.sin(Math.atan(0.5 * (lo + hi)));
    const expected = (3 * Math.sqrt(3) * Math.sqrt(1 - 2 / D)) / D;
    expect(Math.abs(sinAlpha / expected - 1)).toBeLessThan(1e-6);
  });

  it("Kerr a=0.9 edge-on shadow edges sit at α = −λ(r_ph) with the prograde side on the left", () => {
    const D = 2000;
    const a = 0.9;
    const cam = orbitCamera(a, D, Math.PI / 2, 0, 0.1, 1);
    const opts = { ...defaultTraceOptions(D), rOut: 0 };
    const edge = (sign: number) => {
      let lo = 0; // captured at centre
      let hi = 0.006 * sign;
      for (let it = 0; it < 40; it++) {
        const mid = 0.5 * (lo + hi);
        if (traceScreenPoint(cam, mid, 0, opts).status === "captured") lo = mid;
        else hi = mid;
      }
      const t = 0.5 * (lo + hi);
      return (D * Math.sin(Math.atan(t))) / Math.sqrt(1 - 2 / D);
    };
    const { prograde, retrograde } = photonOrbitRadii(a);
    const right = edge(1);
    const left = edge(-1);
    expect(Math.abs(right - -photonOrbitLambda(a, retrograde))).toBeLessThan(0.01);
    expect(Math.abs(left - -photonOrbitLambda(a, prograde))).toBeLessThan(0.01);
  });

  it("face-on redshift equals 1 / (√(1−f_obs) u^t) for zero-angular-momentum photons", () => {
    const D = 500;
    const a = 0.7;
    const cam = orbitCamera(a, D, 0, 0, 0.1, 1);
    const fObs = (2 * D) / (D * D + a * a);
    const opts = defaultTraceOptions(D, 30);
    let hits = 0;
    for (const sx of [0.012, 0.02, 0.03, 0.045]) {
      const res = traceScreenPoint(cam, sx, 0, opts);
      if (res.status !== "disk" || res.r === null || res.g === null) continue;
      hits++;
      const expected = 1 / (Math.sqrt(1 - fObs) * circularOrbit(a, res.r).ut);
      expect(Math.abs(res.g - expected)).toBeLessThan(1e-8);
    }
    expect(hits).toBeGreaterThanOrEqual(3);
  });
});

describe("disk model", () => {
  it("Page–Thorne flux vanishes at the ISCO, peaks outside it and is normalised", () => {
    for (const a of [0, 0.9]) {
      const t = pageThorneFluxTable(a, 30);
      expect(t.values[0]).toBeLessThan(1e-6);
      expect(Math.max(...t.values)).toBeCloseTo(1, 2);
      expect(t.rPeak).toBeGreaterThan(t.rIn);
      expect(sampleFlux(t, t.rIn * 0.99)).toBe(0);
    }
    const s = pageThorneFluxTable(0, 30);
    expect(s.rPeak).toBeGreaterThan(8);
    expect(s.rPeak).toBeLessThan(11);
  });

  it("blackbody colours run red → white → blue", () => {
    const c3 = blackbodyLinearSRGB(3000);
    const c65 = blackbodyLinearSRGB(6500);
    const c20 = blackbodyLinearSRGB(20000);
    expect(c3[0]).toBeGreaterThan(c3[2] * 3);
    expect(Math.abs(c65[0] / c65[2] - 1)).toBeLessThan(0.15);
    expect(c20[2]).toBeGreaterThan(c20[0]);
  });
});

describe("optically thin 230 GHz model (A12)", () => {
  const onCircle = (a: number, r: number, phi: number): [number, number] => {
    const R = Math.sqrt(r * r + a * a); // equatorial KS point at BL radius r
    return [R * Math.cos(phi), R * Math.sin(phi)];
  };

  it("plunging gas matches the Schwarzschild Cunningham solution and joins the ISCO orbit", () => {
    const E = Math.sqrt(8 / 9), L = 2 * Math.sqrt(3);
    for (const r of [5.5, 4, 3, 2.2]) {
      const [x, y] = onCircle(0, r, 0.4);
      const u = plungeVelocity(0, x, y);
      const ur = (x * u[1] + y * u[2]) / r; // a = 0: dr/dτ = x̂·u
      expect(ur).toBeCloseTo(-Math.sqrt(E * E - (1 - 2 / r) * (1 + (L * L) / (r * r))), 10);
      const uphi = (x * u[2] - y * u[1]) / (r * r);
      expect(uphi).toBeCloseTo(L / (r * r), 10);
    }
    for (const a of [0.5, 0.94]) {
      const ri = iscoRadius(a);
      const [x, y] = onCircle(a, ri * (1 - 1e-9), 1.1);
      const up = plungeVelocity(a, x, y), uc = thinDiskVelocity(a, x, y, ri);
      for (let m = 0; m < 4; m++) expect(Math.abs(up[m] - uc[m])).toBeLessThan(1e-4);
    }
  });

  it("ring fit recovers a synthetic ring and its central depression", () => {
    const N = 96, d0 = 41.3;
    const img = new Float64Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const rr = Math.hypot(i + 0.5 - 50.2, j + 0.5 - 46.7);
      img[j * N + i] = Math.exp(-((rr - d0 / 2) ** 2) / 8);
    }
    const fit = fitRing(img, N, N);
    expect(Math.abs(fit.diameter - d0) / d0).toBeLessThan(0.005);
    expect(fit.fc).toBeLessThan(0.01);
    expect(fitRing(gaussianBlur(img, N, N, 20), N, N).fc).toBeGreaterThan(0.5);
  });

  it("a = 0 face-on emission ring sits just outside the critical curve 2√27 M", () => {
    const N = 64, half = 7, D = 1e4;
    const cam = orbitCamera(0, D, 1e-3, 0, 2 * Math.atan(half / D), 1);
    const img = traceThinDiskImage(cam, N, N, { ...defaultTraceOptions(D, 50), rtol: 1e-9, atol: 1e-11 }, 50);
    const d = fitRing(thinDiskIntensity(img, (r) => r ** -3), N, N).diameter * ((2 * half) / N);
    expect(d).toBeGreaterThan(2 * Math.sqrt(27));
    expect(d).toBeLessThan(2 * Math.sqrt(27) * 1.06);
  }, 30000);
});

describe("S7 circular-orbit observer", () => {
  const cases: Array<[number, number]> = [
    [0, 10],
    [0.9, 30],
    [0.9, 2.5],
    [-0.6, 12],
  ];

  it("u is the BPT circular geodesic and the tetrad is orthonormal", () => {
    for (const [a, r] of cases) {
      const f = buildCameraFrame(circularOrbitCamera(a, r, 0.7, 0.6, 1.5));
      const g = f.metric;
      const orb = circularOrbit(a, r);
      const [x, y] = f.position;
      expect(dot4(g, f.u, f.u)).toBeCloseTo(-1, 12);
      expect(f.u[0]).toBeCloseTo(orb.ut, 10);
      expect(f.u[1]).toBeCloseTo(-orb.omega * y * f.u[0], 10);
      expect(f.u[2]).toBeCloseTo(orb.omega * x * f.u[0], 10);
      expect(f.u[3]).toBe(0);
      // u_t = −E (conserved energy)
      expect(dot4(g, f.u, [1, 0, 0, 0])).toBeCloseTo(-orb.energy, 10);
      const e = [f.u, f.eForward, f.eRight, f.eUp];
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 4; j++) expect(Math.abs(dot4(g, e[i], e[j]) - (i === j ? (i === 0 ? -1 : 1) : 0))).toBeLessThan(1e-12);
      const k = initialMomentum(f, 0.2, -0.1);
      expect(Math.abs(photonHamiltonian(a, k[0], { x: f.position, k: [k[1], k[2], k[3]] }))).toBeLessThan(1e-13);
    }
  });

  it("the static camera is unchanged and has sky Doppler exactly 1", () => {
    const cam = orbitCamera(0.9, 30, (75 * Math.PI) / 180, 0, (35 * Math.PI) / 180, 1);
    const a = buildCameraFrame(cam);
    const b = buildCameraFrame({ ...cam, observer: "static" });
    expect(a).toEqual(b);
    expect(a.u.slice(1)).toEqual([0, 0, 0]);
    expect(a.u[0]).toBe(1 / Math.sqrt(-a.metric[0][0]));
    for (const [sx, sy] of [[0, 0], [0.3, -0.2], [-0.5, 0.4]]) expect(Math.abs(skyDoppler(a, initialMomentum(a, sx, sy)) - 1)).toBeLessThan(1e-14);
  });

  it("sky Doppler spans sqrt((1−v)/(1+v)) … sqrt((1+v)/(1−v)) with γ = E/√(1−2/r)", () => {
    for (const [a, r] of cases) {
      const f = buildCameraFrame(circularOrbitCamera(a, r, 0.7, 0.6, 1.5));
      const g = f.metric;
      const gamma = circularOrbit(a, r).energy / Math.sqrt(1 - 2 / r);
      const v = Math.sqrt(1 - 1 / (gamma * gamma));
      if (a === 0) expect(v).toBeCloseTo(Math.sqrt(1 / (r - 2)), 12); // Schwarzschild: v = √(M/(r−2M))
      // direction of motion relative to the static observer, in the camera's rest space
      const us = [1 / Math.sqrt(-g[0][0]), 0, 0, 0];
      const gu = dot4(g, us, f.u);
      expect(-gu).toBeCloseTo(gamma, 10);
      const w = us.map((c, i) => -(c + gu * f.u[i]));
      const wn = Math.sqrt(dot4(g, w, w));
      const n = w.map((c) => c / wn);
      const dir = (s: number) => {
        const kUp = f.u.map((c, i) => -c + s * n[i]);
        return skyDoppler(f, lower4(g, kUp));
      };
      expect(dir(1)).toBeCloseTo(Math.sqrt((1 + v) / (1 - v)), 10);
      expect(dir(-1)).toBeCloseTo(Math.sqrt((1 - v) / (1 + v)), 10);
      for (const [sx, sy] of [[0, 0], [0.4, 0.1], [-0.6, -0.3], [0.9, 0.5]]) {
        const D = skyDoppler(f, initialMomentum(f, sx, sy));
        expect(D).toBeLessThanOrEqual(Math.sqrt((1 + v) / (1 - v)) + 1e-12);
        expect(D).toBeGreaterThanOrEqual(Math.sqrt((1 - v) / (1 + v)) - 1e-12);
      }
    }
  });

  it("aim static-centre: the central pixel receives the static camera's central ray", () => {
    for (const [a, r] of cases) {
      const cam = circularOrbitCamera(a, r, 0.7, 0.6, 1.5);
      const kOrbit = initialMomentum(buildCameraFrame(cam), 0, 0);
      const coord = circularOrbitCamera(a, r, 0.7, 0.6, 1.5, "coordinate");
      const kStatic = initialMomentum(buildCameraFrame({ ...coord, observer: "static" }), 0, 0);
      const s = kOrbit[0] / kStatic[0];
      for (let i = 1; i < 4; i++) expect(kOrbit[i]).toBeCloseTo(s * kStatic[i], 12);
      // the static ray has k_t = √(−g_tt), so the scale is 1/D of that ray; for a = 0 the
      // line of sight is perpendicular to the motion in the static frame, D = γ
      expect(s * skyDoppler(buildCameraFrame(cam), kOrbit)).toBeCloseTo(1, 12);
      if (a === 0) expect(1 / s).toBeCloseTo(circularOrbit(0, r).energy / Math.sqrt(1 - 2 / r), 12);
    }
  });

  it("equatorialPose rotates a free pose rigidly onto the equator", () => {
    const cam = orbitCamera(0.9, 45, (35 * Math.PI) / 180, 1.1, 0.6, 1.5);
    const fwd: [number, number, number] = [-0.8 * cam.position[0] + 3, -cam.position[1], -cam.position[2] + 5];
    const pose = equatorialPose(0.9, cam.position, fwd, [0, 0, 1], 30);
    expect(pose.position[2]).toBe(0);
    expect(Math.atan2(pose.position[1], pose.position[0])).toBeCloseTo(1.1, 12);
    expect(Math.hypot(...pose.position)).toBeCloseTo(45, 12); // R > rMin: distance kept
    const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const scale = 45 / Math.hypot(...cam.position);
    // view relative to the hole is preserved: angles between −position, forward and up
    expect(dot(pose.forward, pose.position) / scale).toBeCloseTo(dot(fwd, cam.position), 9);
    expect(dot(pose.forward, pose.up)).toBeCloseTo(dot(fwd, [0, 0, 1]), 12);
    expect(Math.hypot(...pose.forward)).toBeCloseTo(Math.hypot(...fwd), 12);
    expect(equatorialPose(0.9, cam.position, fwd, [0, 0, 1], 60).r).toBe(60);
  });

  it("far from the hole, aberration tilts a ray perpendicular to the motion by asin v", () => {
    const r = 1e4;
    const f = { ...circularOrbitCamera(0, r, 0, 0.1, 1, "coordinate"), forward: [0, 0, 1] as [number, number, number], up: [1, 0, 0] as [number, number, number] };
    const opts = { ...defaultTraceOptions(r), rOut: 0 };
    const moving = traceScreenPoint(f, 0, 0, opts);
    const staticRay = traceScreenPoint({ ...f, observer: "static" }, 0, 0, opts);
    expect(moving.status).toBe("escaped");
    expect(staticRay.status).toBe("escaped");
    const d1 = moving.escapeDir!, d0 = staticRay.escapeDir!;
    const angle = Math.acos(Math.min(1, d1[0] * d0[0] + d1[1] * d0[1] + d1[2] * d0[2]));
    expect(Math.abs(angle - Math.asin(Math.sqrt(1 / (r - 2))))).toBeLessThan(1e-6);
    // the backwards ray leans against the motion (+y at azimuth 0)
    expect(d1[1]).toBeLessThan(d0[1]);
  });
});

describe("S7 infalling observer (E = 1, L = 0, Q = 0)", () => {
  /** BL θ, KS φ and Carter's p_θ from a KS Cartesian position and covariant momentum (p_θ is the same in BL and KS) */
  const blAngles = (a: number, x: Vec3, p: number[]) => {
    const r = ksRadius(a, x[0], x[1], x[2]);
    const ct = x[2] / r, st = Math.sqrt(Math.max(0, 1 - ct * ct));
    const phi = Math.atan2(x[1], x[0]) - Math.atan2(a, r);
    const dx = [(r * Math.cos(phi) - a * Math.sin(phi)) * ct, (r * Math.sin(phi) + a * Math.cos(phi)) * ct, -r * st];
    return { r, ct, st, pTheta: p[1] * dx[0] + p[2] * dx[1] + p[3] * dx[2] };
  };

  it("u is a unit timelike vector with E = 1, L = 0, also inside the ergosphere, and the tetrad is orthonormal", () => {
    for (const a of [0, 0.5, 0.9, -0.7]) for (const r of [30, 6, 2.5, 1.9, 1.55]) for (const th of [0.3, 1.0, Math.PI / 2]) {
      if (r <= outerHorizon(a) + 0.05) continue;
      const pos = ksPosition(a, r, th, 0.7);
      const f = buildCameraFrame({ spin: a, position: pos, forward: [-pos[0], -pos[1], -pos[2]], up: [0, 0, 1], fovY: 0.8, aspect: 1.5, observer: "infall" });
      const g = f.metric, ul = lower4(g, f.u);
      expect(Math.abs(dot4(g, f.u, f.u) + 1)).toBeLessThan(1e-12);
      expect(Math.abs(ul[0] + 1)).toBeLessThan(1e-12); // E = −u_t = 1
      expect(Math.abs(-pos[1] * ul[1] + pos[0] * ul[2])).toBeLessThan(1e-12 * r); // L = u_φ = 0
      expect(Math.abs(blAngles(a, pos, ul).pTheta)).toBeLessThan(1e-12 * r); // u_θ = 0 → Q = 0
      const e = [f.u, f.eForward, f.eRight, f.eUp];
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 4; j++) expect(Math.abs(dot4(g, e[i], e[j]) - (i === j ? (i === 0 ? -1 : 1) : 0))).toBeLessThan(1e-11);
      const k = initialMomentum(f, 0.2, -0.1);
      expect(Math.abs(photonHamiltonian(a, k[0], { x: f.position, k: [k[1], k[2], k[3]] }))).toBeLessThan(1e-12);
    }
    // inside the ergosphere the static observer does not exist, the infalling one does
    const inside = ksPosition(0.9, 1.6, Math.PI / 2, 0);
    expect(() => buildCameraFrame({ spin: 0.9, position: inside, forward: [-1, 0, 0], up: [0, 0, 1], fovY: 0.8, aspect: 1 })).toThrow();
    expect(() => buildCameraFrame({ spin: 0.9, position: inside, forward: [-1, 0, 0], up: [0, 0, 1], fovY: 0.8, aspect: 1, observer: "infall" })).not.toThrow();
  });

  it("is a geodesic: integrating H = ½ g^{μν}p_μp_ν from r = 30 into the ergosphere keeps E, L, K and matches the closed form", () => {
    const a = 0.9, th = (60 * Math.PI) / 180;
    const x0 = ksPosition(a, 30, th, 0.4);
    const p0 = lower4(ksMetricLower(a, ...x0), infallVelocity(a, x0));
    const kt = p0[0]; // −E
    let x: Vec3 = [x0[0], x0[1], x0[2]], k: Vec3 = [p0[1], p0[2], p0[3]], tau = 0;
    const carterK = (xx: Vec3, kk: Vec3) => {
      const { ct, st, pTheta } = blAngles(a, xx, [kt, ...kk]);
      const L = xx[0] * kk[1] - xx[1] * kk[0];
      const E = -kt;
      return { L, K: pTheta * pTheta + ct * ct * (a * a * (1 - E * E) + (L * L) / (st * st)) + (L - a * E) ** 2 };
    };
    const K0 = carterK(x, k).K; // = a²
    expect(K0).toBeCloseTo(a * a, 12);
    const rStop = outerHorizon(a) + 0.1; // 1.536, inside the ergosphere at θ = 60° (r_E = 1.893)
    let maxL = 0, maxK = 0, maxU = 0, maxH = 0;
    const add = (v: Vec3, d: Vec3, s: number): Vec3 => [v[0] + s * d[0], v[1] + s * d[1], v[2] + s * d[2]];
    for (let n = 0; n < 200000; n++) {
      const r = ksRadius(a, ...x);
      if (r < rStop) break;
      const h = 1e-3 * r;
      // classical RK4 in proper time (p^μ = dx^μ/dτ for a unit-mass particle)
      const [dx1, dk1] = photonRhs(a, kt, x, k);
      const [dx2, dk2] = photonRhs(a, kt, add(x, dx1, h / 2), add(k, dk1, h / 2));
      const [dx3, dk3] = photonRhs(a, kt, add(x, dx2, h / 2), add(k, dk2, h / 2));
      const [dx4, dk4] = photonRhs(a, kt, add(x, dx3, h), add(k, dk3, h));
      x = [0, 1, 2].map((i) => x[i] + (h / 6) * (dx1[i] + 2 * dx2[i] + 2 * dx3[i] + dx4[i])) as Vec3;
      k = [0, 1, 2].map((i) => k[i] + (h / 6) * (dk1[i] + 2 * dk2[i] + 2 * dk3[i] + dk4[i])) as Vec3;
      tau += h;
      const c = carterK(x, k);
      maxL = Math.max(maxL, Math.abs(c.L));
      maxK = Math.max(maxK, Math.abs(c.K - K0) / K0);
      maxH = Math.max(maxH, Math.abs(photonHamiltonian(a, kt, { x, k }) + 0.5));
      const ref = lower4(ksMetricLower(a, ...x), infallVelocity(a, x));
      maxU = Math.max(maxU, Math.hypot(k[0] - ref[1], k[1] - ref[2], k[2] - ref[3]) / Math.hypot(ref[1], ref[2], ref[3]));
    }
    const { r: rEnd, ct } = blAngles(a, x, [kt, ...k]);
    expect(rEnd).toBeLessThan(rStop);
    expect(rEnd).toBeGreaterThan(outerHorizon(a));
    // roadmap S7: relative drift of E, L, Carter constant < 1e-10 (E is exact here: k_t is held fixed)
    expect(maxL).toBeLessThan(1e-10);
    expect(maxK).toBeLessThan(1e-10);
    expect(maxH).toBeLessThan(1e-10);
    // the numerical momentum is the closed-form u (lowered) wherever the particle is, and θ is kept
    expect(maxU).toBeLessThan(1e-9);
    expect(Math.abs(Math.acos(ct) - th)).toBeLessThan(1e-10);
    // proper time against the closed form τ = ∫ Σ / √(2r(r² + a²)) dr (composite Simpson in u = √r)
    const integrand = (u: number) => { const r = u * u; return ((r * r + a * a * Math.cos(th) ** 2) / Math.sqrt(2 * r * (r * r + a * a))) * 2 * u; };
    const N = 20000, u0 = Math.sqrt(rEnd), u1 = Math.sqrt(30), hu = (u1 - u0) / N;
    let simpson = integrand(u0) + integrand(u1);
    for (let i = 1; i < N; i++) simpson += (i % 2 ? 4 : 2) * integrand(u0 + i * hu);
    const tauRef = (simpson * hu) / 3;
    expect(Math.abs(tau - tauRef) / tauRef).toBeLessThan(1e-9);
  });

  it("clampKsRadius moves a camera along its ray onto BL r = rMin and leaves farther ones alone", () => {
    for (const a of [0, 0.9, -0.99]) for (const dir of [[1, 0, 0], [0.3, -0.4, Math.sqrt(0.75)], [0, 0, -1]] as Vec3[]) {
      const rMin = outerHorizon(a) + 0.1, near: Vec3 = [dir[0] * 0.5, dir[1] * 0.5, dir[2] * 0.5];
      const p = clampKsRadius(a, near, rMin);
      expect(ksRadius(a, ...p)).toBeCloseTo(rMin, 12);
      expect(Math.hypot(p[0] - dir[0] * Math.hypot(...p), p[1] - dir[1] * Math.hypot(...p), p[2] - dir[2] * Math.hypot(...p))).toBeLessThan(1e-12);
      const far: Vec3 = [dir[0] * 5, dir[1] * 5, dir[2] * 5];
      expect(clampKsRadius(a, far, rMin)).toBe(far);
    }
  });

  it("Schwarzschild: the shadow edge of the static and the infalling camera against the closed forms", () => {
    // static: sin α = (3√3/r)√(1 − 2/r) (r > 3, α < 90°); infalling: aberration of that edge for a
    // camera moving towards the hole at v = √(2/r) relative to the static one,
    // cos α' = (cos α + v)/(1 + v cos α)
    for (const r of [6, 4]) {
      const aStatic = Math.asin((3 * Math.sqrt(3) / r) * Math.sqrt(1 - 2 / r));
      const v = Math.sqrt(2 / r);
      const aFall = Math.acos((Math.cos(aStatic) + v) / (1 + v * Math.cos(aStatic)));
      for (const [observer, expected] of [["static", aStatic], ["infall", aFall]] as const) {
        const cam = { spin: 0, position: [r, 0, 0] as Vec3, forward: [-1, 0, 0] as Vec3, up: [0, 0, 1] as Vec3, fovY: 0.5, aspect: 1, observer };
        const opts = { ...defaultTraceOptions(r), rOut: 0 };
        // bisect the edge in the angle from the line of sight (screen offset tan α)
        let lo = 0.05, hi = Math.min(expected + 0.3, 1.5);
        expect(traceScreenPoint(cam, 0, Math.tan(lo), opts).status).toBe("captured");
        expect(traceScreenPoint(cam, 0, Math.tan(hi), opts).status).toBe("escaped");
        for (let i = 0; i < 24; i++) {
          const mid = 0.5 * (lo + hi);
          if (traceScreenPoint(cam, 0, Math.tan(mid), opts).status === "captured") lo = mid; else hi = mid;
        }
        expect(Math.abs(0.5 * (lo + hi) - expected), `${observer} r ${r}`).toBeLessThan(1e-6);
      }
    }
  });

  it("Schwarzschild: starlight from straight overhead arrives at ν/ν∞ = 1/(1 + √(2M/r))", () => {
    for (const r of [1e6, 100, 10, 3, 2.2]) {
      const pos: Vec3 = [r / Math.sqrt(2), 0, r / Math.sqrt(2)];
      const f = buildCameraFrame({ spin: 0, position: pos, forward: pos, up: [0, 1, 0], fovY: 0.5, aspect: 1, observer: "infall" });
      expect(skyDoppler(f, initialMomentum(f, 0, 0))).toBeCloseTo(1 / (1 + Math.sqrt(2 / r)), 12);
    }
    // the same ray escapes for the tracer even just outside the horizon
    const pos: Vec3 = [2.2, 0, 0];
    const cam = { spin: 0, position: pos, forward: pos, up: [0, 0, 1] as Vec3, fovY: 0.5, aspect: 1, observer: "infall" as const };
    expect(traceScreenPoint(cam, 0, 0, { ...defaultTraceOptions(2.2), rOut: 0 }).status).toBe("escaped");
  });
});
