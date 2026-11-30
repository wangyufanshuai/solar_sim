/**
 * Observer camera in Kerr–Schild coordinates.
 *
 * Two observers are supported (S7):
 *  - "static" (default): at rest with respect to the KS coordinates, u ∝ ∂_t. This
 *    requires the camera to sit outside the ergosphere.
 *  - "circular": on the prograde equatorial circular geodesic through the camera
 *    position, u ∝ ∂_t + Ω ∂_φ with Ω = 1/(r^{3/2} + a) (Bardeen–Press–Teukolsky),
 *    the same 4-velocity the thin disk uses for its emitters (emitterVelocity). In KS
 *    Cartesian ∂_φ = (−y, x, 0), and for r = const dt_KS = dt_BL, dφ_KS = dφ_BL.
 *    Orbits exist outside the prograde photon orbit; they are stable only outside
 *    the ISCO. The camera must also be outside the ergosphere (r > 2 on the
 *    equator), because the sky colour is referred to the static observer there.
 *  - "infall": falling freely from rest at infinity with zero angular momentum
 *    (E = 1, L = 0, Carter Q = 0). This geodesic is known in closed form (the Kerr
 *    analogue of the Painlevé–Gullstrand "rain" observer): it keeps its BL θ, and in BL
 *      Σ dr/dτ = −√(2r(r² + a²)),  Σ dφ/dτ = 2ar/Δ,  Σ dt/dτ = (r² + a²)²/Δ − a² sin²θ.
 *    In KS (t_KS = t_BL + ∫2r/Δ dr, φ_KS = φ_BL + ∫a/Δ dr) the 1/Δ terms cancel, see
 *    infallVelocity(); the observer is regular down to and through the horizon, so it
 *    can sit inside the ergosphere where no static observer exists. Its sky colour is
 *    referred to infinity (where it started at rest): D = 1/k_t, exact for stars at rest
 *    far away, including the gravitational blueshift.
 *  - "geodesic": any timelike geodesic; the caller passes u (input.velocity), usually
 *    from kerrGeodesicObserver.ts, which integrates a general (E, L, Q) worldline and
 *    parallel-transports a tetrad along it. With input.tetrad the transported legs are
 *    used as they are (a gyroscope-stabilised camera); without it forward/up are
 *    Gram–Schmidt-ed against u as for the other observers. Sky colour is referred to
 *    infinity, D = 1/k_t, as for "infall". The camera must be outside the horizon.
 *
 * An orthonormal tetrad
 * (u, e_forward, e_right, e_up) is built by metric Gram–Schmidt in float64.
 * The GPU receives these four vectors plus g_{μν}(camera) and only forms the
 * per-pixel linear combination, so both tracers start from identical rays.
 *
 * Per pixel (screen coords sx, sy already scaled by tan(fov/2)):
 *   d = (e_f + sx e_r + sy e_u) / √(1 + sx² + sy²)
 *   k^μ = −u^μ + d^μ          (past-directed null vector, traced backwards)
 *   k_μ = g_{μν} k^ν          (E_obs = k·u = 1 by construction)
 */
import { dot4, emitterVelocity, ksMetricLower, ksRadius, outerHorizon, photonOrbitRadii, type Vec3 } from "./kerrMetricKS";

export type KerrObserver = "static" | "circular" | "infall" | "geodesic";

export type KerrCameraInput = {
  spin: number;
  /** camera position, KS Cartesian, units of M */
  position: Vec3;
  /** look direction (Euclidean, need not be unit) */
  forward: Vec3;
  /** approximate up direction */
  up: Vec3;
  /** vertical field of view, radians */
  fovY: number;
  aspect: number;
  /** observer 4-velocity; default "static" */
  observer?: KerrObserver;
  /** "geodesic" only: contravariant KS Cartesian 4-velocity (required) */
  velocity?: number[];
  /** "geodesic" only: orthonormal spatial legs orthogonal to velocity, used instead of forward/up */
  tetrad?: { eForward: number[]; eRight: number[]; eUp: number[] };
};

export type KerrCameraFrame = {
  spin: number;
  position: Vec3;
  observer: KerrObserver;
  u: number[];
  eForward: number[];
  eRight: number[];
  eUp: number[];
  /** g_{μν} at the camera, row-major 4×4 */
  metric: number[][];
  /**
   * numerator of the sky Doppler factor D = skyRef / k_t: √(−g_tt) (frequency relative to
   * a static observer at the camera) for "static" and "circular", 1 (relative to infinity)
   * for "infall" and "geodesic"
   */
  skyRef: number;
  tanHalfFovY: number;
  aspect: number;
};

/**
 * Moves a KS Cartesian position along its ray from the origin so that its BL radius is at least
 * `rMin` (returned unchanged if it already is). Exact: on the ray with cos α = z/|x| the KS radius
 * solves r⁴ − (R² − a²) r² − a² R² cos²α = 0, so R = √((r² + a²) / (1 + a² cos²α / r²)).
 */
export function clampKsRadius(spin: number, position: Vec3, rMin: number): Vec3 {
  const R = Math.hypot(position[0], position[1], position[2]);
  if (!(R > 0)) return [0, 0, Math.sqrt(rMin * rMin + spin * spin) / Math.sqrt(1 + (spin * spin) / (rMin * rMin))];
  if (ksRadius(spin, position[0], position[1], position[2]) >= rMin) return position;
  const c = position[2] / R;
  const s = Math.sqrt((rMin * rMin + spin * spin) / (1 + (spin * spin * c * c) / (rMin * rMin))) / R;
  return [position[0] * s, position[1] * s, position[2] * s];
}

/** Camera on a sphere of radius `distance`, inclination from the spin axis, looking at the hole. */
export function orbitCamera(spin: number, distance: number, inclination: number, azimuth: number, fovY: number, aspect: number): KerrCameraInput {
  const s = Math.sin(inclination);
  const position: Vec3 = [distance * s * Math.cos(azimuth), distance * s * Math.sin(azimuth), distance * Math.cos(inclination)];
  return { spin, position, forward: [-position[0], -position[1], -position[2]], up: [0, 0, 1], fovY, aspect };
}

/**
 * Camera on the equatorial circular orbit (Ω = 1/(r^{3/2} + a)) of BL radius r, at KS
 * azimuth `azimuth`. On the KS equator x² + y² = r² + a².
 *
 * aim = "static-centre" (default): the camera is pointed so that its central pixel
 * receives the same null ray as the central pixel of a static camera at the same place
 * looking at the hole (k_orbit ∝ k_static), i.e. the pointing undoes the aberration of
 * the line of sight to the hole. Everything else in the image is still what the moving
 * observer sees. aim = "coordinate": forward is the coordinate direction −(x, y), so
 * aberration shows up as a shift of the hole towards the direction of motion.
 */
export function circularOrbitCamera(spin: number, r: number, azimuth: number, fovY: number, aspect: number, aim: "static-centre" | "coordinate" = "static-centre"): KerrCameraInput {
  const rho = Math.sqrt(r * r + spin * spin);
  const position: Vec3 = [rho * Math.cos(azimuth), rho * Math.sin(azimuth), 0];
  const coordinate: Vec3 = [-position[0], -position[1], 0];
  const forward = aim === "static-centre" ? aimLikeStatic(spin, position, coordinate) : coordinate;
  return { spin, position, forward, up: [0, 0, 1], fovY, aspect, observer: "circular" };
}

/**
 * Forward vector for a circular-orbit camera at `position` such that its central pixel
 * receives the same null ray as a static camera there looking along `staticForward`
 * (k_orbit ∝ k_static). The static camera's backwards ray is k = −u_s + n_s; any spatial
 * f with [0, f] = k − (k^t/u^t) u projects onto the orbiting observer's rest-space
 * direction of that ray.
 */
export function aimLikeStatic(spin: number, position: Vec3, staticForward: Vec3): Vec3 {
  const g = ksMetricLower(spin, position[0], position[1], position[2]);
  const us = observerVelocity(spin, position, "static");
  const u = observerVelocity(spin, position, "circular");
  const v = [0, staticForward[0], staticForward[1], staticForward[2]];
  const vu = dot4(g, v, us);
  const p = v.map((c, i) => c + vu * us[i]);
  const pn = Math.sqrt(dot4(g, p, p));
  const k = us.map((c, i) => -c + p[i] / pn);
  const c = k[0] / u[0];
  return [k[1] - c * u[1], k[2] - c * u[2], k[3] - c * u[3]];
}

/**
 * Moves a free camera pose onto the equatorial plane for the circular-orbit observer:
 * the pose is rotated about the azimuthal direction φ̂ through the camera (a rigid
 * rotation about an axis through the hole), so the camera keeps its distance, azimuth
 * and its view relative to the hole. The BL radius is then raised to at least rMin.
 */
export function equatorialPose(spin: number, position: Vec3, forward: Vec3, up: Vec3, rMin: number): { position: Vec3; forward: Vec3; up: Vec3; r: number } {
  const [x, y, z] = position;
  const R = Math.hypot(x, y, z);
  const phi = Math.atan2(y, x);
  const theta = Math.acos(Math.max(-1, Math.min(1, z / R)));
  const k: Vec3 = [-Math.sin(phi), Math.cos(phi), 0];
  const beta = Math.PI / 2 - theta;
  const cb = Math.cos(beta), sb = Math.sin(beta);
  const rot = (v: Vec3): Vec3 => {
    const kv = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
    const kx: Vec3 = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
    return [0, 1, 2].map((i) => v[i] * cb + kx[i] * sb + k[i] * kv * (1 - cb)) as Vec3;
  };
  const r = Math.max(Math.sqrt(Math.max(R * R - spin * spin, 0)), rMin);
  const rho = Math.sqrt(r * r + spin * spin);
  return { position: [rho * Math.cos(phi), rho * Math.sin(phi), 0], forward: rot(forward), up: rot(up), r };
}

/** KS Cartesian position at BL radius r, polar angle θ and KS azimuth φ: x + iy = (r + ia) sin θ e^{iφ}. */
export function ksPosition(spin: number, r: number, theta: number, phi: number): Vec3 {
  const s = Math.sin(theta);
  return [s * (r * Math.cos(phi) - spin * Math.sin(phi)), s * (r * Math.sin(phi) + spin * Math.cos(phi)), r * Math.cos(theta)];
}

/**
 * 4-velocity (contravariant, KS Cartesian) of the observer falling from rest at infinity
 * with E = 1, L = 0, Q = 0 (file header). With A = r² + a² = s², 2r = b²:
 *   Σ u^t_KS = s (s² + s b + b²)/(s + b) − a² sin²θ    [(A² − 2r√(2rA))/Δ, 1/Δ cancelled]
 *   Σ u^r    = −b s
 *   Σ u^φ_KS = −a b/(s + b)                             [(2ar − a√(2rA))/Δ, 1/Δ cancelled]
 *   u^θ = 0,
 * then x = sin θ (r cos φ − a sin φ), y = sin θ (r sin φ + a cos φ), z = r cos θ are
 * differentiated along (r, φ). Valid for any r > 0 (including inside the horizon).
 */
export function infallVelocity(spin: number, position: Vec3): number[] {
  const [x, y, z] = position;
  const a = spin;
  const r = ksRadius(a, x, y, z);
  const ct = z / r, st2 = Math.max(0, 1 - ct * ct), st = Math.sqrt(st2);
  const sigma = r * r + a * a * ct * ct;
  const s = Math.sqrt(r * r + a * a), b = Math.sqrt(2 * r);
  const ut = (s * (s * s + s * b + b * b) / (s + b) - a * a * st2) / sigma;
  const ur = (-b * s) / sigma;
  const uphi = (-a * b) / ((s + b) * sigma);
  // KS azimuth from x + iy = (r + ia) sin θ e^{iφ}; on the axis (sin θ = 0) x = y = 0 and φ drops out
  const phi = Math.atan2(y, x) - Math.atan2(a, r);
  const c = Math.cos(phi), sn = Math.sin(phi);
  return [
    ut,
    st * (c * ur - (r * sn + a * c) * uphi),
    st * (sn * ur + (r * c - a * sn) * uphi),
    ct * ur,
  ];
}

/** Observer 4-velocity (contravariant, KS Cartesian) at the camera. */
export function observerVelocity(spin: number, position: Vec3, observer: KerrObserver = "static"): number[] {
  const [x, y, z] = position;
  if (observer === "geodesic") throw new Error("a geodesic camera takes its 4-velocity from KerrCameraInput.velocity");
  if (observer === "infall") {
    if (!(ksRadius(spin, x, y, z) > outerHorizon(spin))) throw new Error("the infalling camera must be outside the horizon (rays are captured at r_+)");
    return infallVelocity(spin, position);
  }
  const g = ksMetricLower(spin, x, y, z);
  const gtt = g[0][0];
  if (gtt >= 0) throw new Error("camera is inside the ergosphere: the sky colour needs a static observer there");
  if (observer === "static") return [1 / Math.sqrt(-gtt), 0, 0, 0];
  const r = ksRadius(spin, x, y, z);
  if (Math.abs(z) > 1e-9 * r) throw new Error("a circular-orbit observer must be on the equator (z = 0)");
  // emitterVelocity orbits in +φ: prograde for a ≥ 0, retrograde for a < 0
  const rPhoton = spin >= 0 ? photonOrbitRadii(spin).prograde : photonOrbitRadii(spin).retrograde;
  if (r <= rPhoton) throw new Error("no timelike circular orbit at or inside the photon orbit");
  return emitterVelocity(spin, x, y);
}

export function buildCameraFrame(input: KerrCameraInput): KerrCameraFrame {
  const [x, y, z] = input.position;
  const g = ksMetricLower(input.spin, x, y, z);
  let u: number[];
  if (input.observer === "geodesic") {
    if (!input.velocity) throw new Error("a geodesic camera needs KerrCameraInput.velocity");
    if (!(ksRadius(input.spin, x, y, z) > outerHorizon(input.spin))) throw new Error("the geodesic camera must be outside the horizon (rays are captured at r_+)");
    u = input.velocity;
  } else u = observerVelocity(input.spin, input.position, input.observer);
  const skyRef = input.observer === "infall" || input.observer === "geodesic" ? 1 : Math.sqrt(-g[0][0]);
  if (input.observer === "geodesic" && input.tetrad) {
    const t = input.tetrad;
    return { spin: input.spin, position: input.position, observer: "geodesic", u, eForward: t.eForward, eRight: t.eRight, eUp: t.eUp, metric: g, skyRef, tanHalfFovY: Math.tan(input.fovY / 2), aspect: input.aspect };
  }

  const project = (v: number[], basis: number[][]) => {
    let w = v.slice();
    const vu = dot4(g, w, u);
    w = w.map((c, i) => c + vu * u[i]); // remove the u component (u·u = −1)
    for (const e of basis) {
      const ve = dot4(g, w, e);
      w = w.map((c, i) => c - ve * e[i]);
    }
    const n = Math.sqrt(dot4(g, w, w));
    return w.map((c) => c / n);
  };
  const f = input.forward;
  let upv = input.up;
  // guard against forward ∥ up
  const fn = Math.hypot(f[0], f[1], f[2]);
  const cross = Math.abs((f[0] * upv[0] + f[1] * upv[1] + f[2] * upv[2]) / (fn * Math.hypot(upv[0], upv[1], upv[2])));
  if (cross > 0.999) upv = [0, 1, 0];
  const right: Vec3 = [f[1] * upv[2] - f[2] * upv[1], f[2] * upv[0] - f[0] * upv[2], f[0] * upv[1] - f[1] * upv[0]];
  const eForward = project([0, f[0], f[1], f[2]], []);
  const eUp = project([0, upv[0], upv[1], upv[2]], [eForward]);
  const eRight = project([0, right[0], right[1], right[2]], [eForward, eUp]);
  return {
    spin: input.spin,
    position: input.position,
    observer: input.observer ?? "static",
    u,
    eForward,
    eRight,
    eUp,
    metric: g,
    skyRef,
    tanHalfFovY: Math.tan(input.fovY / 2),
    aspect: input.aspect,
  };
}

/** Screen offsets for pixel centre (i, j) of a W×H image, j = 0 at the bottom. */
export function pixelScreen(frame: KerrCameraFrame, i: number, j: number, W: number, H: number): [number, number] {
  return [((2 * (i + 0.5)) / W - 1) * frame.tanHalfFovY * frame.aspect, ((2 * (j + 0.5)) / H - 1) * frame.tanHalfFovY];
}

/** Covariant initial momentum (k_t, k_x, k_y, k_z) of the backwards ray through screen point (sx, sy). */
export function initialMomentum(frame: KerrCameraFrame, sx: number, sy: number): number[] {
  const n = Math.sqrt(1 + sx * sx + sy * sy);
  const kUp = [0, 1, 2, 3].map((m) => -frame.u[m] + (frame.eForward[m] + sx * frame.eRight[m] + sy * frame.eUp[m]) / n);
  const g = frame.metric;
  return [0, 1, 2, 3].map((m) => g[m][0] * kUp[0] + g[m][1] * kUp[1] + g[m][2] * kUp[2] + g[m][3] * kUp[3]);
}

/**
 * Sky frequency ratio ν_camera / ν_ref for the ray with covariant momentum kLower (ν_ref: a static
 * observer at the camera for "static" and "circular", infinity for "infall" and "geodesic"):
 * D = √(−g_tt) / k_t. The backwards ray has E_obs = k·u = 1 and k_t (conserved) is the
 * photon energy at infinity, so 1/k_t = ν_camera/ν_∞, and a static observer at the
 * camera measures ν_static/ν_∞ = 1/√(−g_tt). D = 1 for the static camera; for a moving
 * camera it is the local kinematic Doppler factor (aberration lives in the tetrad).
 * For the infalling observer the reference is infinity instead: D = 1/k_t (frame.skyRef).
 * The shader's sky colour mirrors this (kerrShaderV4.ts, main(), uniform uSkyToInfinity).
 */
export function skyDoppler(frame: KerrCameraFrame, kLower: number[]): number {
  return frame.skyRef / kLower[0];
}
