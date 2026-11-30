/**
 * Roadmap F / C3: a provisional `EphemerisService` for the flight view until F2's DE440 service.
 * It implements the contract exactly (async `prepareWindow` → synchronous `EphemerisEvaluator`),
 * so switching to F2 changes the service object and nothing that reads it.
 *
 * Every position here is a published low-precision approximation, labelled as such in the view:
 *
 * - Planets and the Earth–Moon barycentre: E. M. Standish, "Keplerian Elements for Approximate
 *   Positions of the Major Planets" (JPL), Table 1, valid 1800–2050, heliocentric, J2000 ecliptic
 *   and equinox. JPL's nominal longitude errors: Mercury 15″, Venus 20″, EM barycentre 20″, Mars
 *   40″, Jupiter 400″, Saturn 600″, Uranus 50″, Neptune 10″. Measured against Horizons near 2000
 *   (provisionalEphemerisReference.ts) all bodies are within them except Uranus (≤ 71″) and Neptune
 *   (≤ 45″). The outer planets' elements describe their system barycentres.
 * - Moon: geocentric Astronomical Almanac low-precision series (provisionalEphemeris.ts, ≈ 0.3°).
 *   Earth = EMB − Moon / (1 + M⊕/M☾), Moon = Earth + geocentric Moon.
 * - Sun about the solar-system barycentre: −Σ GMᵢ rᵢ / Σ GM over the Sun and the eight planet
 *   systems (approximation: dwarf planets and asteroids neglected, a few hundred km).
 * - Velocities: central differences of the positions over ±VELOCITY_STEP_S (approximation; the
 *   truncation error is below the positions' own error).
 * - ICRF: the J2000 ecliptic rotated by the J2000 obliquity (skyFrame.ts); the ≈ 20 mas frame bias
 *   between the J2000 mean equator and the ICRF is neglected.
 * - Orientation: Earth turns by the Earth rotation angle about the J2000 pole; the Moon is a rigid
 *   lock with body x toward the Earth and body z toward ecliptic north (libration neglected).
 *
 * Window semantics (contract review round 2, R1/R2 as proposed to Codex): an evaluator answers only
 * inside its window and throws `RangeError` outside it; it accepts the window's bodies, the centre
 * "SSB" or any body of the window, and the frames ICRF and ECLIPJ2000.
 */
import type {
  EphemerisEvaluator,
  EphemerisFrame,
  EphemerisService,
  EphemerisWindow,
  EphemerisWindowRequest,
  Quaternion,
  ReferenceCenter,
  StateVector,
  TdbTime,
  Vec3,
} from "../../lib/astro/contract";
import { ECLIPTIC_FROM_ICRS, ICRS_FROM_ECLIPTIC, matMul, mul, type Mat3 } from "../../lib/skyFrame";
import { AU_KM, earthRotationAngle, moonGeocentricEclipJ2000 } from "./provisionalEphemeris";
import { fromTdb, timeScales } from "../../lib/astro/timeScales";
import { labelSeconds } from "./calendarLabels";

const D2R = Math.PI / 180;
const DAY_S = 86400;
const CENTURY_S = 36525 * DAY_S;
export const VELOCITY_STEP_S = 60;
export const PROVISIONAL_REVISION = "provisional:standish-table1+aa-moon";

/** Standish Table 1 rows: [a AU, e, I°, L°, ϖ°, Ω°] at J2000 and their rates per Julian century */
type Elements = readonly [number, number, number, number, number, number];
const STANDISH_TABLE_1: Record<string, readonly [Elements, Elements]> = {
  mercury: [[0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593], [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081]],
  venus: [[0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255], [0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418]],
  "earth-moon-barycenter": [[1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0], [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0]],
  mars: [[1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891], [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343]],
  jupiter: [[5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909], [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106]],
  saturn: [[9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448], [-0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794]],
  uranus: [[19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503], [-0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589]],
  neptune: [[30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574], [0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664]],
};

/** GM of the Sun and of each planet system, km³/s² (DE440 values), for the barycentre offset only */
const GM_SUN = 132712440041.279419;
const GM_SYSTEM: Record<string, number> = {
  mercury: 22031.868551, venus: 324858.592, "earth-moon-barycenter": 403503.235502, mars: 42828.375816,
  jupiter: 126712764.1, saturn: 37940584.8418, uranus: 5794556.4, neptune: 6836527.10058,
};
const GM_TOTAL = GM_SUN + Object.values(GM_SYSTEM).reduce((a, b) => a + b, 0);
/** Earth / Moon mass ratio (DE440) */
const EARTH_MOON_MASS_RATIO = 81.3005682214972154;

/** Standish Table 1 is valid 1800-01-01 to 2050-12-31; windows outside it are refused */
export const VALID_FROM_TDB_S = labelSeconds({ year: 1800, month: 1, day: 1, hour: 0, minute: 0, second: 0 });
export const VALID_TO_TDB_S = labelSeconds({ year: 2051, month: 1, day: 1, hour: 0, minute: 0, second: 0 });

export const PROVISIONAL_BODIES = ["sun", "mercury", "venus", "earth", "moon", "earth-moon-barycenter", "mars", "jupiter", "saturn", "uranus", "neptune"] as const;
const KNOWN = new Set<string>(PROVISIONAL_BODIES);

/** Kepler's equation E − e sin E = M by Newton iteration (converges in < 10 steps for e < 0.25) */
function eccentricAnomaly(M: number, e: number): number {
  let E = M + e * Math.sin(M);
  for (let k = 0; k < 20; k++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-15) break;
  }
  return E;
}

/** heliocentric J2000-ecliptic position (km) of a Standish body at TDB seconds since J2000 */
export function standishHeliocentricKm(id: string, tdbSec: number): Vec3 {
  const row = STANDISH_TABLE_1[id];
  if (!row) throw new RangeError(`no Standish elements for ${id}`);
  const T = tdbSec / CENTURY_S;
  const [a, e, I, L, peri, node] = row[0].map((v, k) => v + row[1][k]! * T) as unknown as Elements;
  const w = (peri - node) * D2R, O = node * D2R, i = I * D2R;
  let M = ((L - peri) % 360) * D2R;
  if (M > Math.PI) M -= 2 * Math.PI; else if (M < -Math.PI) M += 2 * Math.PI;
  const E = eccentricAnomaly(M, e);
  const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(O), sO = Math.sin(O), ci = Math.cos(i), si = Math.sin(i);
  return [
    ((cw * cO - sw * sO * ci) * xp + (-sw * cO - cw * sO * ci) * yp) * AU_KM,
    ((cw * sO + sw * cO * ci) * xp + (-sw * sO + cw * cO * ci) * yp) * AU_KM,
    (sw * si * xp + cw * si * yp) * AU_KM,
  ];
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];

/** barycentric (SSB) J2000-ecliptic position, km, of any provisional body */
export function barycentricEclipticKm(id: string, tdbSec: number): Vec3 {
  let weighted: Vec3 = [0, 0, 0];
  for (const [body, gm] of Object.entries(GM_SYSTEM)) weighted = add(weighted, scale(standishHeliocentricKm(body, tdbSec), gm));
  const sun = scale(weighted, -1 / GM_TOTAL);
  if (id === "sun") return sun;
  if (id === "earth" || id === "moon") {
    const emb = add(sun, standishHeliocentricKm("earth-moon-barycenter", tdbSec));
    const moonGeo = moonGeocentricEclipJ2000(tdbSec);
    const earth = sub(emb, scale(moonGeo, 1 / (1 + EARTH_MOON_MASS_RATIO)));
    return id === "earth" ? earth : add(earth, moonGeo);
  }
  return add(sun, standishHeliocentricKm(id, tdbSec));
}

const toFrame = (eclipticKm: Vec3, frame: EphemerisFrame): Vec3 => {
  if (frame === "ECLIPJ2000") return eclipticKm;
  if (frame === "ICRF") return mul(ICRS_FROM_ECLIPTIC, [eclipticKm[0], eclipticKm[1], eclipticKm[2]]);
  throw new RangeError(`frame ${frame} is not provided by the provisional service`);
};

/** row-major rotation matrix → [x, y, z, w] quaternion (Shepperd's method) */
export function quaternionFromMat3(m: Mat3): Quaternion {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = m;
  const tr = m00 + m11 + m22;
  let x: number, y: number, z: number, w: number;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = s / 4; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s; x = s / 4; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s; x = (m01 + m10) / s; y = s / 4; z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = s / 4;
  }
  return [x, y, z, w];
}

/** body-fixed → ICRF rotation matrix of the Earth or the Moon (see the file header) */
export function bodyToIcrfMatrix(id: string, tdbSec: number): Mat3 {
  if (id === "earth") {
    const a = earthRotationAngle(tdbSec), c = Math.cos(a), s = Math.sin(a);
    return [c, -s, 0, s, c, 0, 0, 0, 1];
  }
  if (id === "moon") {
    const m = moonGeocentricEclipJ2000(tdbSec), r = Math.hypot(...m);
    const x: Vec3 = [-m[0] / r, -m[1] / r, -m[2] / r];
    const zr: Vec3 = [-x[2] * x[0], -x[2] * x[1], 1 - x[2] * x[2]];
    const zn = Math.hypot(...zr);
    const z: Vec3 = [zr[0] / zn, zr[1] / zn, zr[2] / zn];
    const y: Vec3 = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    const eclipticFromBody: Mat3 = [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
    return matMul(ICRS_FROM_ECLIPTIC, eclipticFromBody);
  }
  throw new RangeError(`orientation of ${id} is not provided by the provisional service`);
}

const centerId = (c: ReferenceCenter) => (c === "SSB" ? "SSB" : c.bodyId);

class ProvisionalEvaluator implements EphemerisEvaluator {
  constructor(readonly window: EphemerisWindow) {}

  private check(tdb: TdbTime) {
    if (tdb.scale !== "TDB") throw new RangeError(`expected a TDB time, got ${tdb.scale}`);
    const t = tdb.secondsSinceJ2000;
    if (!(t >= this.window.start.secondsSinceJ2000 && t <= this.window.end.secondsSinceJ2000)) {
      throw new RangeError(`TDB ${t} s is outside the prepared window`);
    }
  }

  private positionKm(id: string, center: ReferenceCenter, t: number): Vec3 {
    const p = barycentricEclipticKm(id, t);
    return center === "SSB" ? p : sub(p, barycentricEclipticKm(center.bodyId, t));
  }

  bodyState(id: string, tdb: TdbTime, frame: EphemerisFrame, center: ReferenceCenter): StateVector {
    this.check(tdb);
    if (!this.window.bodyIds.includes(id)) throw new RangeError(`${id} is not in the prepared window`);
    const c = centerId(center);
    if (c !== "SSB" && !this.window.bodyIds.includes(c)) throw new RangeError(`centre ${c} is not in the prepared window`);
    const t = tdb.secondsSinceJ2000;
    const pos = this.positionKm(id, center, t);
    const ahead = this.positionKm(id, center, t + VELOCITY_STEP_S), behind = this.positionKm(id, center, t - VELOCITY_STEP_S);
    const vel = scale(sub(ahead, behind), 1 / (2 * VELOCITY_STEP_S));
    return { tdb, frame, center, posKm: toFrame(pos, frame), velKmPerSec: toFrame(vel, frame) };
  }

  bodyStates(ids: readonly string[], tdb: TdbTime, frame: EphemerisFrame, center: ReferenceCenter): readonly StateVector[] {
    return ids.map((id) => this.bodyState(id, tdb, frame, center));
  }

  bodyOrientation(id: string, tdb: TdbTime): Quaternion {
    this.check(tdb);
    if (!this.window.bodyIds.includes(id)) throw new RangeError(`${id} is not in the prepared window`);
    return quaternionFromMat3(bodyToIcrfMatrix(id, tdb.secondsSinceJ2000));
  }
}

async function prepareWindow(request: EphemerisWindowRequest): Promise<EphemerisEvaluator> {
  const { start, end, bodyIds, frame, center } = request;
  if (start.scale !== "TDB" || end.scale !== "TDB") throw new RangeError("window bounds must be TDB");
  if (!(start.secondsSinceJ2000 <= end.secondsSinceJ2000)) throw new RangeError("window start is after its end");
  if (start.secondsSinceJ2000 < VALID_FROM_TDB_S || end.secondsSinceJ2000 > VALID_TO_TDB_S) {
    throw new RangeError("the provisional elements are valid 1800–2050 only");
  }
  for (const id of bodyIds) if (!KNOWN.has(id)) throw new RangeError(`unknown body ${id}`);
  toFrame([0, 0, 0], frame);
  return new ProvisionalEvaluator({ start, end, bodyIds: [...bodyIds], frame, center, source: "fixture", revision: PROVISIONAL_REVISION });
}

/**
 * The provisional service. `source` is "fixture" because the contract has no other non-DE440
 * value yet; review round 2 asks for "provisional", and `revision` names the approximation.
 */
export const provisionalEphemerisService: EphemerisService = { timeScales, fromTdb, prepareWindow };

/** the scene's J2000 ecliptic rotation of a body-fixed frame given its body → ICRF quaternion */
export function eclipticFromBodyMatrix(q: Quaternion): Mat3 {
  const [x, y, z, w] = q;
  const icrfFromBody: Mat3 = [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
  return matMul(ECLIPTIC_FROM_ICRS, icrfFromBody);
}
