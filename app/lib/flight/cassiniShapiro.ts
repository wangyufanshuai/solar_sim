import type { TdbTime } from "../astro/contract";
import { DE440_GM } from "../astro/de440Constants";
import { receiveGeometricLight, type ReceptionLightTime } from "../astro/lightTime";
import { shapiroDelaySeconds, SPEED_OF_LIGHT_M_PER_S } from "./relativisticFlight";

export { SPEED_OF_LIGHT_M_PER_S };
export const SOLAR_GM_M3_PER_S2 = DE440_GM[10]!;
export const SOLAR_RADIUS_M = 695_700_000;
export const ASTRONOMICAL_UNIT_M = 149_597_870_700;

export type CassiniBody = "sun" | "earth" | "cassini";
export type CassiniVec3 = readonly [x: number, y: number, z: number];

/**
 * State access used by the numerical model. The data producer converts CSPICE km vectors to
 * metres before exposing them. Epochs are TDB seconds from J2000.
 */
export interface CassiniStateProvider {
  stateAt(body: CassiniBody, tdbSeconds: number): CassiniVec3;
}

export interface CassiniLightLink {
  readonly emitter: CassiniBody;
  readonly receiver: CassiniBody;
  readonly emissionTdbSeconds: number;
  readonly receptionTdbSeconds: number;
  readonly geometricLightTimeS: number;
  readonly iterations: number;
  readonly geometricResidualS: number;
  readonly epochRoundoffSeconds: number;
  readonly shapiroDelayS: { readonly gamma1: number; readonly gamma0: number };
  /** Closest distance of the finite straight segment to the Sun, in solar radii. */
  readonly impactParameterSolarRadii: number;
  /** Earth-observer elongation for this link, in degrees. */
  readonly solarElongationDeg: number;
}

export interface CassiniTwoWayLight {
  readonly receptionTdbSeconds: number;
  readonly outbound: CassiniLightLink;
  readonly returnLink: CassiniLightLink;
  readonly twoWayGeometricLightTimeS: number;
  readonly twoWayShapiroDelayS: { readonly gamma1: number; readonly gamma0: number };
  readonly impactParameterSolarRadii: number;
  readonly solarElongationDeg: number;
}

export interface CassiniShapiroSample extends CassiniTwoWayLight {
  readonly daysFromConjunction: number;
  readonly relativeFrequencyShiftY: number;
}

export const CASSINI_SHAPIRO_COLUMNS = [
  "daysFromConjunction", "geometricLightTimeS", "delayGamma1Us", "delayGamma0Us",
  "yGamma1", "yGamma0", "impactParameterSolarRadii", "solarElongationDeg",
] as const;

export type CassiniShapiroCurveRow = readonly [
  daysFromConjunction: number, geometricLightTimeS: number, delayGamma1Us: number, delayGamma0Us: number,
  yGamma1: number, yGamma0: number, impactParameterSolarRadii: number, solarElongationDeg: number,
];

export interface CassiniShapiroCurve {
  readonly schema: "cassini-shapiro-2002-v1";
  readonly timeScale: "TDB";
  /** Inclusive start and exclusive end of the dates reported in the paper. */
  readonly experimentWindowTdbSeconds: readonly [number, number];
  readonly conjunction: {
    readonly tdbSeconds: number;
    readonly minimumImpactParameterSolarRadii: number;
    readonly calendarTdb: string;
  };
  readonly peakDelay: { readonly tdbSeconds: number; readonly gamma1Us: number; readonly gamma0Us: number };
  readonly columns: typeof CASSINI_SHAPIRO_COLUMNS;
  readonly samples: readonly CassiniShapiroCurveRow[];
}

type Vec3 = [number, number, number];

function finite(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new RangeError(label + " must be finite");
  return value;
}

function positive(value: number, label: string): number {
  if (!(finite(value, label) > 0)) throw new RangeError(label + " must be positive");
  return value;
}

function subtract(a: CassiniVec3, b: CassiniVec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function add(a: CassiniVec3, b: CassiniVec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scale(vector: CassiniVec3, factor: number): Vec3 {
  return [vector[0] * factor, vector[1] * factor, vector[2] * factor];
}

function dot(a: CassiniVec3, b: CassiniVec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function norm(vector: CassiniVec3): number {
  return Math.hypot(vector[0], vector[1], vector[2]);
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function angleDeg(a: CassiniVec3, b: CassiniVec3): number {
  const denominator = norm(a) * norm(b);
  if (!(denominator > 0)) throw new RangeError("Elongation requires two nonzero vectors");
  return Math.acos(clamp(dot(a, b) / denominator, -1, 1)) * 180 / Math.PI;
}

function distancePointToSegment(point: CassiniVec3, start: CassiniVec3, end: CassiniVec3): number {
  const segment = subtract(end, start);
  const lengthSquared = dot(segment, segment);
  if (!(lengthSquared > 0)) return norm(subtract(point, start));
  const fraction = clamp(dot(subtract(point, start), segment) / lengthSquared, 0, 1);
  return norm(subtract(point, add(start, scale(segment, fraction))));
}

function distancePointToInfiniteLine(point: CassiniVec3, start: CassiniVec3, end: CassiniVec3): number {
  const segment = subtract(end, start);
  const length = norm(segment);
  if (!(length > 0)) return norm(subtract(point, start));
  const cross: Vec3 = [
    (point[1] - start[1]) * segment[2] - (point[2] - start[2]) * segment[1],
    (point[2] - start[2]) * segment[0] - (point[0] - start[0]) * segment[2],
    (point[0] - start[0]) * segment[1] - (point[1] - start[1]) * segment[0],
  ];
  return norm(cross) / length;
}

export function shapiroDelayForGamma(
  centralMuM3PerSec2: number,
  emitterRadiusM: number,
  receiverRadiusM: number,
  separationM: number,
  gamma: number,
): number {
  finite(gamma, "PPN gamma");
  return shapiroDelaySeconds(centralMuM3PerSec2, emitterRadiusM, receiverRadiusM, separationM).shapiroSeconds
    * (1 + gamma) / 2;
}

function straightSegmentIntegral(
  emitter: CassiniVec3,
  receiver: CassiniVec3,
  sun: CassiniVec3,
  subdivisions: number,
): number {
  if (!Number.isSafeInteger(subdivisions) || subdivisions < 2 || subdivisions % 2 !== 0) {
    throw new RangeError("Simpson subdivisions must be a positive even integer");
  }
  const direction = subtract(receiver, emitter);
  const length = norm(direction);
  if (!(length > 0)) return 0;
  const unit = scale(direction, 1 / length);
  const sunFromEmitter = subtract(sun, emitter);
  const closestCoordinate = dot(sunFromEmitter, unit);
  const impact = distancePointToInfiniteLine(sun, emitter, receiver);
  const lower = -closestCoordinate;
  const upper = length - closestCoordinate;
  const largest = Math.max(Math.abs(lower), Math.abs(upper));
  if (!(largest > 0)) return 0;
  const lowerAngle = Math.asin(clamp(lower / largest, -1, 1));
  const upperAngle = Math.asin(clamp(upper / largest, -1, 1));
  const step = (upperAngle - lowerAngle) / subdivisions;
  const integrand = (theta: number): number => {
    const u = largest * Math.sin(theta);
    const jacobian = largest * Math.cos(theta);
    return jacobian / Math.hypot(impact, u);
  };
  let sum = integrand(lowerAngle) + integrand(upperAngle);
  for (let index = 1; index < subdivisions; index += 1) {
    sum += (index % 2 === 0 ? 2 : 4) * integrand(lowerAngle + index * step);
  }
  return sum * step / 3;
}

/**
 * Independent straight-line first-order PPN integral. The path is held fixed in Euclidean
 * geometry and the Sun is static. The sine substitution removes endpoint conditioning near
 * a conjunction. This is an audit reference, not the production model.
 */
export function integrateStraightLineShapiroDelaySeconds(
  centralMuM3PerSec2: number,
  emitterPositionM: CassiniVec3,
  receiverPositionM: CassiniVec3,
  sunPositionM: CassiniVec3,
  gamma: number,
  subdivisions = 16_384,
): number {
  const integral = straightSegmentIntegral(emitterPositionM, receiverPositionM, sunPositionM, subdivisions);
  return (1 + finite(gamma, "PPN gamma")) * positive(centralMuM3PerSec2, "Central GM")
    / SPEED_OF_LIGHT_M_PER_S ** 3 * integral;
}

function linkGeometry(
  provider: CassiniStateProvider,
  emitter: CassiniBody,
  receiver: CassiniBody,
  link: ReceptionLightTime,
): CassiniLightLink {
  const emissionTdbSeconds = link.emissionTdb.secondsSinceJ2000;
  const receptionTdbSeconds = link.receptionTdb.secondsSinceJ2000;
  const emitterPosition = provider.stateAt(emitter, emissionTdbSeconds);
  const receiverPosition = provider.stateAt(receiver, receptionTdbSeconds);
  const sunPosition = provider.stateAt("sun", (emissionTdbSeconds + receptionTdbSeconds) / 2);
  const emitterFromSun = subtract(emitterPosition, sunPosition);
  const receiverFromSun = subtract(receiverPosition, sunPosition);
  const separationM = norm(subtract(receiverPosition, emitterPosition));
  const gamma1 = shapiroDelayForGamma(
    SOLAR_GM_M3_PER_S2,
    norm(emitterFromSun),
    norm(receiverFromSun),
    separationM,
    1,
  );
  const gamma0 = gamma1 / 2;
  const earthPosition = emitter === "earth" ? emitterPosition : receiverPosition;
  const cassiniPosition = emitter === "earth" ? receiverPosition : emitterPosition;
  const earthSun = subtract(sunPosition, earthPosition);
  const earthCassini = subtract(cassiniPosition, earthPosition);
  return {
    emitter,
    receiver,
    emissionTdbSeconds,
    receptionTdbSeconds,
    geometricLightTimeS: link.lightTimeSeconds,
    iterations: link.iterations,
    geometricResidualS: link.residualSeconds,
    epochRoundoffSeconds: link.epochRoundoffSeconds,
    shapiroDelayS: { gamma1, gamma0 },
    impactParameterSolarRadii: distancePointToSegment(sunPosition, emitterPosition, receiverPosition) / SOLAR_RADIUS_M,
    solarElongationDeg: angleDeg(earthSun, earthCassini),
  };
}

/**
 * Geocentre → instantaneous relay → geocentre with an inertial, retarded solve per leg.
 * The Sun is frozen at each leg's midpoint for the first-order monopole correction
 * on the straight geometric path. Effects outside this model include station
 * rotation and position, plasma dispersion, other masses, solar J₂ and 2PN terms.
 */
export function solveCassiniTwoWayLight(
  provider: CassiniStateProvider,
  receptionTdbSeconds: number,
  options: { readonly toleranceSeconds?: number; readonly maxIterations?: number } = {},
): CassiniTwoWayLight {
  const positions = {
    bodyState: (id: CassiniBody, tdb: TdbTime) => ({
      posKm: scale(provider.stateAt(id, tdb.secondsSinceJ2000), 1 / 1000),
    }),
  };
  const receptionTdb = { scale: "TDB" as const, secondsSinceJ2000: receptionTdbSeconds };
  const returnLink = receiveGeometricLight(positions, "cassini", "earth", receptionTdb, options);
  const outbound = receiveGeometricLight(positions, "earth", "cassini", returnLink.emissionTdb, options);
  const returnGeometry = linkGeometry(provider, "cassini", "earth", returnLink);
  const outboundGeometry = linkGeometry(provider, "earth", "cassini", outbound);
  return {
    receptionTdbSeconds,
    outbound: outboundGeometry,
    returnLink: returnGeometry,
    twoWayGeometricLightTimeS: outboundGeometry.geometricLightTimeS + returnGeometry.geometricLightTimeS,
    twoWayShapiroDelayS: {
      gamma1: outboundGeometry.shapiroDelayS.gamma1 + returnGeometry.shapiroDelayS.gamma1,
      gamma0: outboundGeometry.shapiroDelayS.gamma0 + returnGeometry.shapiroDelayS.gamma0,
    },
    impactParameterSolarRadii: Math.min(
      outboundGeometry.impactParameterSolarRadii,
      returnGeometry.impactParameterSolarRadii,
    ),
    solarElongationDeg: returnGeometry.solarElongationDeg,
  };
}

/** y = d(Δt)/dtr in the paper's derivative convention, evaluated with a centred difference. */
export function cassiniShapiroFrequencyShift(provider: CassiniStateProvider, tdbSeconds: number, halfStepS = 30): number {
  positive(halfStepS, "Frequency derivative half-step");
  const left = solveCassiniTwoWayLight(provider, tdbSeconds - halfStepS).twoWayShapiroDelayS.gamma1;
  const right = solveCassiniTwoWayLight(provider, tdbSeconds + halfStepS).twoWayShapiroDelayS.gamma1;
  return (right - left) / (2 * halfStepS);
}

/** One-sided endpoints plus centered interior derivative, in samples per stepSeconds. */
export function centralDifference(values: readonly number[], stepSeconds: number): number[] {
  positive(stepSeconds, "Difference step");
  if (values.length < 2 || values.some(value => !Number.isFinite(value))) {
    throw new RangeError("Difference values must be finite");
  }
  const result = new Array<number>(values.length);
  result[0] = (values[1]! - values[0]!) / stepSeconds;
  for (let index = 1; index < values.length - 1; index += 1) {
    result[index] = (values[index + 1]! - values[index - 1]!) / (2 * stepSeconds);
  }
  result[values.length - 1] = (values.at(-1)! - values.at(-2)!) / stepSeconds;
  return result;
}

export function addShapiroFrequencyShift(
  samples: readonly CassiniTwoWayLight[],
  stepSeconds: number,
): number[] {
  return centralDifference(samples.map(sample => sample.twoWayShapiroDelayS.gamma1), stepSeconds);
}
