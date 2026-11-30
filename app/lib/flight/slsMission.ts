import type { TrajectoryEvent, TrajectorySample, Vec3 } from "../astro/contract";
import { iauRotation } from "../astro/iauOrientation";
import { timeScales } from "../astro/timeScales";
import { mul } from "../skyFrame";
import { attitudeForDirection } from "./attitude";
import {
  integrateSpacecraftTrajectory,
  type IntegratedTrajectoryRequest,
  type IntegratedTrajectoryResult,
} from "./spacecraftDynamics";

const earthRadiusM = 6_378_137;
const earthMuM3PerSec2 = 3.9860043550702266e14;
const earthJ2 = 1.08262668e-3;
const g = 9.80665;
const toRad = Math.PI / 180;

export const SLS_ASCENT_REFERENCE = Object.freeze({
  launchUtc: "2022-11-16T06:47:44Z",
  launchEpochTdbSeconds: timeScales(new Date("2022-11-16T06:47:44Z")).tdb.secondsSinceJ2000,
  boosterCutoffS: 126,
  boosterSeparationS: 132,
  fairingSeparationS: 191,
  abortTowerSeparationS: 196,
  coreCutoffS: 483,
  coreSeparationS: 495,
  icpsIgnitionS: 3176,
  icpsCutoffS: 3198,
  tliIgnitionS: 5367,
  tliCutoffS: 6447,
  modeledEndS: 7056,
  publishedInsertion: {
    speedKmPerSec: 7.79674,
    apogeeAltitudeKm: 972.1 * 1.609344,
    perigeeAltitudeKm: 16 * 1.609344,
  },
  source: "NASA Artemis I press kit and SLS Post-Flight Data Analysis (NASA NTRS 20230017105)",
  interpretation: "finite-thrust demonstrator with endpoint-calibrated guidance",
  sourceReferences: [
    "https://www.nasa.gov/artemis-i-press-kit/",
    "https://www.nasa.gov/wp-content/uploads/2023/05/artemis-i-reference-guide-inter.pdf",
    "https://ntrs.nasa.gov/citations/20230017105",
    "https://ntrs.nasa.gov/citations/20230010480",
  ],
} as const);

export const SLS_ASCENT_VEHICLE = Object.freeze({
  initialMassKg: 2_608_000,
  dryMassKg: 22_000,
  boosterPropellantKg: 1_253_400,
  boosterEffectiveIspS: 266,
  boosterDropMassKg: 198_600,
  corePropellantKg: 987_000,
  coreEffectiveIspS: 453,
  coreDropMassKg: 105_000,
  fairingDropMassKg: 3_000,
  abortTowerDropMassKg: 6_000,
  icpsThrustN: 110_000,
  icpsIspS: 450,
  icpsDropMassKg: 4_500,
} as const);

type MissionEventId =
  | "liftoff" | "booster-cutoff" | "booster-separation" | "fairing-separation" | "abort-tower-separation"
  | "core-cutoff" | "orbit-insertion" | "core-separation" | "icps-ignition" | "icps-cutoff"
  | "tli-ignition" | "tli-cutoff" | "modeled-payload-separation";

const reference = SLS_ASCENT_REFERENCE;
const vehicle = SLS_ASCENT_VEHICLE;
const timeline = [
  ["liftoff", 0, "burn-start", "SLS liftoff"],
  ["booster-cutoff", reference.boosterCutoffS, "burn-end", "SRB cutoff"],
  ["booster-separation", reference.boosterSeparationS, "staging", "SRB separation", vehicle.boosterDropMassKg],
  ["fairing-separation", reference.fairingSeparationS, "staging", "service module fairing jettison", vehicle.fairingDropMassKg],
  ["abort-tower-separation", reference.abortTowerSeparationS, "staging", "launch abort tower jettison", vehicle.abortTowerDropMassKg],
  ["core-cutoff", reference.coreCutoffS, "burn-end", "core-stage cutoff"],
  ["orbit-insertion", reference.coreCutoffS, undefined, "initial Earth-orbit insertion"],
  ["core-separation", reference.coreSeparationS, "staging", "core-stage separation", vehicle.coreDropMassKg],
  ["icps-ignition", reference.icpsIgnitionS, "burn-start", "ICPS ignition (perigee raise)"],
  ["icps-cutoff", reference.icpsCutoffS, "burn-end", "ICPS cutoff (perigee raise)"],
  ["tli-ignition", reference.tliIgnitionS, "burn-start", "ICPS ignition (TLI)"],
  ["tli-cutoff", reference.tliCutoffS, "burn-end", "ICPS cutoff (TLI)"],
  ["modeled-payload-separation", reference.modeledEndS, "staging", "Orion/ICPS separation", vehicle.icpsDropMassKg],
] as const satisfies readonly (readonly [MissionEventId, number, TrajectoryEvent["kind"] | undefined, string, number?])[];

const pitchKnots = [[0, 90], [8, 90], [55, 68.42], [126, 63.24], [265, 39.31], [483, -11.93]] as const;

export interface SlsAscentResult extends IntegratedTrajectoryResult {
  readonly request: IntegratedTrajectoryRequest;
  readonly insertion: {
    readonly sampleIndex: number;
    readonly altitudeKm: number;
    readonly speedKmPerSec: number;
    readonly apogeeAltitudeKm: number;
    readonly perigeeAltitudeKm: number;
  };
  readonly missionEvents: readonly {
    readonly id: MissionEventId;
    readonly tdbSecondsSinceJ2000: number;
    readonly label: string;
    readonly source: string;
  }[];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function unit(value: Vec3): Vec3 {
  const length = Math.hypot(...value);
  if (!(length > 0) || !Number.isFinite(length)) throw new RangeError("SLS guidance vector must be finite and nonzero");
  return scale(value, 1 / length);
}

function scale(value: Vec3, factor: number): Vec3 {
  return [value[0] * factor, value[1] * factor, value[2] * factor];
}

function mix(a: Vec3, aFactor: number, b: Vec3, bFactor: number): Vec3 {
  return [a[0] * aFactor + b[0] * bFactor, a[1] * aFactor + b[1] * bFactor, a[2] * aFactor + b[2] * bFactor];
}

function ascentDirection(timeS: number, position: Vec3, normal: Vec3): Vec3 {
  const index = pitchKnots.findIndex(([time]) => time > timeS);
  const [t0, p0] = pitchKnots[Math.max(0, index - 1)]!;
  const [t1, p1] = pitchKnots[index]!;
  const pitch = (p0 + (p1 - p0) * Math.max(0, timeS - t0) / (t1 - t0)) * toRad;
  const radial = unit(position);
  return mix(radial, Math.sin(pitch), unit(cross(normal, radial)), Math.cos(pitch));
}

/** The fitted pitch schedule and effective exhaust speeds describe an idealised ascent in vacuum. */
export function createSlsAscentRequest(options: { readonly maxStepS?: number } = {}): IntegratedTrajectoryRequest {
  const epoch = reference.launchEpochTdbSeconds;
  const latitude = 28.608 * toRad, longitude = -80.604 * toRad;
  const padUnit: Vec3 = [
    Math.cos(latitude) * Math.cos(longitude), Math.cos(latitude) * Math.sin(longitude), Math.sin(latitude),
  ];
  const fixedPad: [number, number, number] = [...scale(padUnit, earthRadiusM + 1)];
  const rotation = iauRotation("earth", epoch);
  const positionM = mul(rotation.matrix, fixedPad);
  const velocityMPerSec = mul(rotation.derivative, fixedPad);
  const normal = unit(cross(positionM, velocityMPerSec));
  const thrust: IntegratedTrajectoryRequest["model"]["thrust"] = (tdbSeconds, state) => {
    const elapsedS = tdbSeconds - epoch;
    if (elapsedS < reference.coreCutoffS) {
      const coreFlow = vehicle.corePropellantKg / reference.coreCutoffS;
      // Linear booster mass flow with unit mean over the 126 s burn.
      const boosterFlow = elapsedS < reference.boosterCutoffS
        ? vehicle.boosterPropellantKg / reference.boosterCutoffS * (1.14 - 0.28 * elapsedS / reference.boosterCutoffS)
        : 0;
      const ispS = (coreFlow * vehicle.coreEffectiveIspS + boosterFlow * vehicle.boosterEffectiveIspS) / (coreFlow + boosterFlow);
      return {
        thrustN: scale(ascentDirection(elapsedS, [state[0]!, state[1]!, state[2]!], normal), g * ispS * (coreFlow + boosterFlow)),
        ispS,
      };
    }
    const burning = (elapsedS >= reference.icpsIgnitionS && elapsedS < reference.icpsCutoffS)
      || (elapsedS >= reference.tliIgnitionS && elapsedS < reference.tliCutoffS);
    return {
      thrustN: burning ? scale(unit([state[3]!, state[4]!, state[5]!]), vehicle.icpsThrustN) : [0, 0, 0],
      ispS: vehicle.icpsIspS,
    };
  };
  const maneuverTimesS = [...new Set([...timeline.map(([, time]) => time), ...pitchKnots.map(([time]) => time)])].sort((a, b) => a - b);
  const samples = new Set<number>(maneuverTimesS);
  for (let t = 0; t < reference.coreSeparationS; t += 2) samples.add(t);
  for (let t = 500; t < reference.modeledEndS; t += 10) samples.add(t);
  return {
    craftId: "sls-block-1-ascent-demonstrator",
    epochTdbSeconds: epoch,
    initialState: { positionM, velocityMPerSec, massKg: vehicle.initialMassKg },
    sampleTimesS: [...samples].sort((a, b) => a - b),
    maneuverTimesS,
    staging: timeline.flatMap(([, timeS, kind, label, massDropKg]) =>
      kind === "staging" ? [{ timeS, massDropKg, label }] : []),
    model: {
      central: {
        muM3PerSec2: earthMuM3PerSec2, radiusM: earthRadiusM, j2: earthJ2,
        poleAt: tdb => mul(iauRotation("earth", tdb).matrix, [0, 0, 1]),
      },
      dryMassKg: vehicle.dryMassKg,
      thrust,
      attitude: (tdb, state) => {
        const command = thrust(tdb, state).thrustN;
        return attitudeForDirection(Math.hypot(...command) > 0 ? unit(command) : unit([state[3]!, state[4]!, state[5]!]));
      },
    },
    frame: "ICRF",
    origin: { bodyId: "earth" },
    thrustAxisBody: [1, 0, 0],
    integrator: {
      relativeTolerance: 1e-10,
      absoluteTolerance: [1e-2, 1e-2, 1e-2, 1e-5, 1e-5, 1e-5, 1e-6],
      maxStepS: options.maxStepS ?? 2,
    },
  };
}

/** Instantaneous two-body osculating elements at orbit insertion in the J2 propagation. */
function insertionAt(sample: TrajectorySample, sampleIndex: number): SlsAscentResult["insertion"] {
  const mu = earthMuM3PerSec2 / 1e9;
  const radius = Math.hypot(...sample.pos);
  const speedKmPerSec = Math.hypot(...sample.vel);
  const a = 1 / (2 / radius - speedKmPerSec ** 2 / mu);
  const e = Math.hypot(...mix(cross(sample.vel, cross(sample.pos, sample.vel)), 1 / mu, sample.pos, -1 / radius));
  const radiusKm = earthRadiusM / 1000;
  if (!(a > 0 && e < 1 && a * (1 - e) > radiusKm)) throw new RangeError("SLS demonstrator failed to reach a bound insertion orbit");
  return {
    sampleIndex, altitudeKm: radius - radiusKm, speedKmPerSec,
    apogeeAltitudeKm: a * (1 + e) - radiusKm, perigeeAltitudeKm: a * (1 - e) - radiusKm,
  };
}

export function simulateSlsAscent(options: { readonly maxStepS?: number } = {}): SlsAscentResult {
  const request = createSlsAscentRequest(options);
  const result = integrateSpacecraftTrajectory(request);
  const atTime = (seconds: number) => ({ scale: "TDB" as const, secondsSinceJ2000: request.epochTdbSeconds + seconds });
  const insertionIndex = request.sampleTimesS.indexOf(reference.coreCutoffS);
  const insertion = insertionAt(result.trajectory.samples[insertionIndex]!, insertionIndex);
  // Fuel stays above dry mass. The prescribed engine transitions are exact schedule boundaries,
  // including booster cutoff when the still-burning core keeps total thrust above zero.
  const events: TrajectoryEvent[] = result.trajectory.events.filter(event => event.kind !== "burn-start" && event.kind !== "burn-end");
  for (const [, time, kind, label] of timeline) {
    if (kind === "burn-start" || kind === "burn-end") events.push({ tdb: atTime(time), kind, label });
  }
  events.sort((a, b) => a.tdb.secondsSinceJ2000 - b.tdb.secondsSinceJ2000);
  return {
    ...result, request, insertion,
    trajectory: { ...result.trajectory, events },
    missionEvents: timeline.map(([id, seconds, , label]) => ({
      id, label, tdbSecondsSinceJ2000: atTime(seconds).secondsSinceJ2000,
      source: id === "orbit-insertion" ? "modeled osculating orbit at main engine cutoff" : reference.source,
    })),
  };
}
