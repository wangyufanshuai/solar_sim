import type { TrajectoryOrigin, Vec3 } from "../astro/contract";
import { dot, norm } from "./planetaryConics";
import type { MissionExponentialAtmosphere, MissionGravitySelection } from "./missionEnvironment";
import type { Dop853Options, InertialFrame, SpacecraftForceModel, SpacecraftInitialState, ThirdBodyForce } from "./spacecraftDynamics";

export interface MissionForceModel {
  readonly central: Omit<SpacecraftForceModel["central"], "poleAt" | "harmonicGravity">;
  readonly gravityField?: MissionGravitySelection;
  readonly atmosphere?: MissionExponentialAtmosphere;
  readonly thirdBodies?: readonly Omit<ThirdBodyForce, "frame" | "stateAt">[];
  readonly radiationPressure?: {
    readonly areaM2: number;
    readonly coefficientOfReflectivity?: number;
    readonly shadow?: "point-sun" | "finite-disc";
    readonly sunRadiusM?: number;
  };
  readonly circularThirdBody?: {
    readonly id: string;
    readonly distanceM: number;
    readonly timeUnitS: number;
    /** ICRF axes at phase zero, which is the mission epoch. */
    readonly axes: readonly [Vec3, Vec3];
  };
}

interface MissionSegmentBase {
  readonly id: string;
  /** End offset in seconds from epochTdbS. The start is the previous segment's end. */
  readonly endS: number;
}

export type MissionEventSpec =
  | { readonly id: string; readonly kind: "periapsis" | "eclipse" | "burn-start" | "burn-end" }
  | { readonly id: string; readonly kind: "soi" | "entry-sphere"; readonly radiusM: number }
  | { readonly id: string; readonly kind: "staging"; readonly timeS: number; readonly massDropKg: number };

export type MissionTimedSegment = MissionSegmentBase & {
  readonly origin?: TrajectoryOrigin;
  readonly forceModel?: MissionForceModel;
  readonly integrator?: Dop853Options;
  readonly sampleStepS?: number;
  /** Offsets from the segment start, including both endpoints. */
  readonly sampleTimesS?: readonly number[];
  readonly attitude?: "velocity";
  /** Events relative to this leg. Omit to use the original automatic detections. */
  readonly events?: readonly MissionEventSpec[];
} & (
  | { readonly kind: "propagate" }
  | {
    readonly kind: "finite-burn";
    readonly thrustN: Vec3;
    readonly ispS: number;
    /** Offsets from epochTdbS. Defaults are the segment endpoints. */
    readonly ignitionS?: number;
    readonly cutoffS?: number;
    readonly steering?: "prograde" | "retrograde";
  }
);

export type MissionSegment = MissionTimedSegment | (MissionSegmentBase & {
  readonly kind: "impulsive-burn";
  readonly deltaVMPerSec: Vec3;
  readonly ispS: number;
});

export interface MissionScript {
  readonly id: string;
  readonly revision: number;
  readonly epochTdbS: number;
  readonly frame: InertialFrame;
  readonly origin: TrajectoryOrigin;
  readonly spacecraft: { readonly dryMassKg: number };
  readonly initialState: SpacecraftInitialState;
  readonly forceModel: MissionForceModel;
  readonly integrator?: Dop853Options;
  readonly segments: readonly MissionSegment[];
}

export const DEFAULT_MISSION_SAMPLE_STEP_S = 60;
export const STANDARD_GRAVITY_M_PER_SEC2 = 9.80665;
const maximumMissionSamples = 100_000;

export function missionEphemerisBodyIds(script: MissionScript): readonly string[] {
  const origins = new Set<string>();
  const bodies = new Set<string>();
  let originChanged = false;
  let previousOrigin = script.origin;
  if (previousOrigin !== "SSB") origins.add(previousOrigin.bodyId);
  for (const segment of script.segments) {
    if (segment.kind === "impulsive-burn") continue;
    const origin = segment.origin ?? script.origin;
    if (origin !== "SSB") origins.add(origin.bodyId);
    originChanged ||= !sameMissionOrigin(origin, previousOrigin);
    previousOrigin = origin;
    const model = segment.forceModel ?? script.forceModel;
    for (const body of model.thirdBodies ?? []) {
      if (body.id !== model.circularThirdBody?.id) bodies.add(body.id);
    }
    if (model.radiationPressure || segment.events?.some(event => event.kind === "eclipse")) bodies.add("sun");
  }
  return originChanged || bodies.size ? [...new Set([...origins, ...bodies])] : [];
}

export function missionNeedsOrientation(script: MissionScript): boolean {
  return script.segments.some(segment => {
    if (segment.kind === "impulsive-burn") return false;
    const body = (segment.forceModel ?? script.forceModel).gravityField?.body;
    return body === "earth" || body === "moon";
  });
}

export function sameMissionOrigin(a: TrajectoryOrigin, b: TrajectoryOrigin): boolean {
  return a === "SSB" || b === "SSB" ? a === b : a.bodyId === b.bodyId;
}

export function finiteBurnWindow(
  segment: Extract<MissionTimedSegment, { kind: "finite-burn" }>, epoch: number, startS: number,
): { ignition: number; cutoff: number } {
  const ignitionS = segment.ignitionS === undefined ? startS : segment.ignitionS;
  const cutoffS = segment.cutoffS === undefined ? segment.endS : segment.cutoffS;
  const ignition = epoch + ignitionS;
  const cutoff = epoch + cutoffS;
  if (!Number.isFinite(ignitionS) || !Number.isFinite(cutoffS) || ignitionS < startS || cutoffS > segment.endS ||
      ignitionS >= cutoffS || ignition >= cutoff) {
    throw new RangeError("Burn ignition and cutoff must be ordered within segment " + segment.id);
  }
  return { ignition, cutoff };
}

export function burnPropellantKg(
  segment: Exclude<MissionSegment, { kind: "propagate" }>, magnitude: number, startMassKg: number, durationS = 0,
): number {
  const exhaustSpeed = segment.ispS * STANDARD_GRAVITY_M_PER_SEC2;
  if (segment.kind === "impulsive-burn") return -startMassKg * Math.expm1(-magnitude / exhaustSpeed);
  return durationS * magnitude / exhaustSpeed;
}

export function validateMissionScript(script: MissionScript): void {
  if (typeof script.id !== "string" || !script.id.trim() || !Number.isInteger(script.revision) || script.revision < 1) {
    throw new RangeError("Mission ID and positive integer revision are required");
  }
  if (!Number.isFinite(script.epochTdbS)) throw new RangeError("Mission epochTdbS must be finite");
  if (!["ICRF", "ECLIPJ2000"].includes(script.frame)) throw new RangeError("Invalid mission frame");
  validateOrigin(script.origin, "mission");
  if (!Array.isArray(script.segments) || !script.segments.length) throw new RangeError("Mission needs at least one segment");
  let dryMass = script.spacecraft?.dryMassKg;
  if (!Number.isFinite(dryMass) || dryMass <= 0) throw new RangeError("Mission dry mass must be positive");
  if (!Number.isFinite(script.initialState?.massKg) || script.initialState.massKg < dryMass) {
    throw new RangeError("Initial mass is invalid or below dry mass");
  }
  validateVector(script.initialState.positionM, "Position");
  validateVector(script.initialState.velocityMPerSec, "Velocity");
  validateMissionIntegrator(script.integrator);
  validateMissionForceModel(script.forceModel);
  const ids = new Set<string>();
  let startS = 0, plannedSamples = 0, availableMassKg = script.initialState.massKg;
  for (const segment of script.segments as readonly MissionSegment[]) {
    if (!segment || typeof segment !== "object") throw new RangeError("Mission segment must be an object");
    if (typeof segment.id !== "string" || !segment.id.trim()) throw new RangeError("Segment ID is required");
    if (ids.has(segment.id)) throw new RangeError("Duplicate segment ID: " + segment.id);
    ids.add(segment.id);
    const start = script.epochTdbS + startS;
    const end = script.epochTdbS + segment.endS;
    if (!Number.isFinite(segment.endS) || !Number.isFinite(end)) {
      throw new RangeError("Segment end epoch must be finite: " + segment.id);
    }
    const kind: unknown = segment.kind;
    if (segment.kind === "propagate" || segment.kind === "finite-burn") {
      const duration = end - start;
      if (!(Number.isFinite(duration) && duration > 0)) {
        throw new RangeError("Timed segment end must follow its start and span a finite interval in absolute TDB: " + segment.id);
      }
      if (segment.origin !== undefined) validateOrigin(segment.origin, segment.id);
      if (segment.forceModel !== undefined) validateMissionForceModel(segment.forceModel);
      if (segment.integrator !== undefined) validateMissionIntegrator(segment.integrator);
      if (segment.attitude !== undefined && segment.attitude !== "velocity") {
        throw new RangeError("Invalid attitude mode for segment " + segment.id);
      }
      const forceModel = segment.forceModel ?? script.forceModel;
      const origin = segment.origin ?? script.origin;
      if (forceModel.thirdBodies?.length && origin === "SSB") {
        throw new RangeError("Third-body forces require a body-centered origin: " + segment.id);
      }
      validateMissionEvents(segment, origin, forceModel.central.radiusM, start, duration);
      const staging = missionStaging(segment.events, dryMass);
      const postStageDryMass = staging.at(-1)?.dryMassKgAfter ?? dryMass;
      availableMassKg -= dryMass - postStageDryMass;
      dryMass = postStageDryMass;
      if (segment.sampleStepS !== undefined && !(Number.isFinite(segment.sampleStepS) && segment.sampleStepS > 0)) {
        throw new RangeError("Sample step must be positive: " + segment.id);
      }
      if (segment.sampleTimesS !== undefined) {
        const times = segment.sampleTimesS;
        if (!Array.isArray(times)) throw new RangeError("Explicit sample times must be an array: " + segment.id);
        if (times[0] !== 0 || times.at(-1) !== duration) {
          throw new RangeError("Explicit sample times must span the segment: " + segment.id);
        }
        let previous = -Infinity;
        for (const time of times) {
          const absoluteTime = start + time;
          if (!Number.isFinite(time) || !Number.isFinite(absoluteTime) || absoluteTime <= previous) {
            throw new RangeError("Explicit sample times must increase: " + segment.id);
          }
          previous = absoluteTime;
        }
        plannedSamples += times.length;
      } else {
        const step = segment.sampleStepS ?? DEFAULT_MISSION_SAMPLE_STEP_S;
        plannedSamples += Math.ceil(duration / step) + 1;
      }
    } else if (segment.kind === "impulsive-burn") {
      if (segment.endS !== startS) throw new RangeError("Impulse end must equal its start: " + segment.id);
      plannedSamples++;
    } else {
      if (kind === "target-vary-achieve") {
        throw new RangeError("Send target-vary-achieve directives to runMissionProgram before propagating a resolved MissionScript");
      }
      throw new RangeError("Unsupported mission segment kind: " + String(kind));
    }
    if (plannedSamples > maximumMissionSamples) throw new RangeError("Mission exceeds the sample limit");
    if (segment.kind !== "propagate" && !(Number.isFinite(segment.ispS * STANDARD_GRAVITY_M_PER_SEC2) &&
        Number.isFinite(segment.ispS) && segment.ispS > 0)) {
      throw new RangeError("Burn Isp must be positive: " + segment.id);
    }
    if (segment.kind === "impulsive-burn") {
      validateVector(segment.deltaVMPerSec, "Impulse Δv");
      const deltaV = norm(segment.deltaVMPerSec);
      const fuel = burnPropellantKg(segment, deltaV, availableMassKg);
      availableMassKg = massAfterPropellant(availableMassKg, fuel, dryMass, segment.id);
    }
    if (segment.kind === "finite-burn") {
      validateVector(segment.thrustN, "Finite-burn thrust");
      if (segment.steering !== undefined && segment.steering !== "prograde" && segment.steering !== "retrograde") {
        throw new RangeError("Invalid velocity steering for segment " + segment.id);
      }
      const { ignition, cutoff } = finiteBurnWindow(segment, script.epochTdbS, startS);
      const fuel = burnPropellantKg(segment, norm(segment.thrustN), availableMassKg, cutoff - ignition);
      availableMassKg = massAfterPropellant(availableMassKg, fuel, dryMass, segment.id);
    }
    startS = segment.endS;
  }
}

/** A co-moving stage discards dry hardware and preserves the remaining propellant. */
export function missionStaging(events: readonly MissionEventSpec[] | undefined, dryMassKg: number) {
  return (events ?? []).filter(event => event.kind === "staging").sort((a, b) => a.timeS - b.timeS).map(event => {
    dryMassKg -= event.massDropKg;
    if (!(dryMassKg > 0)) throw new RangeError("Staging would exhaust dry mass: " + event.id);
    return { label: event.id, timeS: event.timeS, massDropKg: event.massDropKg, dryMassKgAfter: dryMassKg };
  });
}

function validateMissionEvents(segment: MissionTimedSegment, origin: TrajectoryOrigin, bodyRadiusM: number,
  start: number, duration: number): void {
  if (segment.events === undefined) return;
  if (!Array.isArray(segment.events)) throw new RangeError("Mission events must be an array: " + segment.id);
  const ids = new Set<string>();
  for (const event of segment.events as readonly MissionEventSpec[]) {
    if (!event || typeof event.id !== "string" || !event.id.trim() || ids.has(event.id)) {
      throw new RangeError("Missing or repeated mission event ID: " + segment.id);
    }
    ids.add(event.id);
    switch (event.kind) {
      case "periapsis":
        break;
      case "soi":
      case "entry-sphere":
        if (!(Number.isFinite(event.radiusM) && event.radiusM > bodyRadiusM)) {
          throw new RangeError("Event sphere radius must exceed the central radius: " + event.id);
        }
        break;
      case "eclipse":
        if (origin === "SSB" || origin.bodyId === "sun" || !(bodyRadiusM > 0)) {
          throw new RangeError("Eclipse requires a nonsolar central body with positive radius: " + event.id);
        }
        break;
      case "burn-start":
      case "burn-end":
        if (segment.kind !== "finite-burn") throw new RangeError("Burn events require a finite-burn leg: " + event.id);
        break;
      case "staging":
        if (segment.kind !== "propagate" || !(event.timeS > 0 && event.timeS <= duration && start + event.timeS > start) ||
            !(Number.isFinite(event.massDropKg) && event.massDropKg > 0)) {
          throw new RangeError("Staging requires a coast epoch and positive dry mass drop: " + event.id);
        }
        break;
      default:
        throw new RangeError("Unsupported mission event in " + segment.id);
    }
  }
}

function validateOrigin(origin: TrajectoryOrigin, label: string): void {
  if (origin !== "SSB" && (typeof origin?.bodyId !== "string" || !origin.bodyId.trim())) {
    throw new RangeError("Invalid origin for " + label);
  }
}

function validateMissionForceModel(model: MissionForceModel): void {
  if (!model?.central) throw new RangeError("A central force model is required");
  if ("poleAt" in model.central || "harmonicGravity" in model.central) throw new RangeError("Use a serializable gravityField selection");
  const nonnegative = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
  if (model.gravityField !== undefined) {
    const selection = model.gravityField;
    if (!selection || !["earth", "moon", "mars"].includes(selection.body) ||
        (selection.degree !== undefined && !(Number.isInteger(selection.degree) && selection.degree >= 0 && selection.degree <= 8)) ||
        (selection.order !== undefined && !(Number.isInteger(selection.order) && selection.order >= 0 && selection.order <= (selection.degree ?? 8)))) {
      throw new RangeError("Invalid mission gravity field or degree/order");
    }
  }
  if (model.atmosphere !== undefined) {
    const atmosphere = model.atmosphere;
    if (!atmosphere || !nonnegative(atmosphere.areaM2) || !nonnegative(atmosphere.dragCoefficient) ||
        !nonnegative(atmosphere.referenceAltitudeM) || !nonnegative(atmosphere.referenceDensityKgPerM3) ||
        !(Number.isFinite(atmosphere.scaleHeightM) && atmosphere.scaleHeightM > 0) ||
        (atmosphere.rotationRadPerSec !== undefined && !Number.isFinite(atmosphere.rotationRadPerSec))) {
      throw new RangeError("Invalid exponential drag configuration");
    }
  }
  const ids = new Set<string>();
  if (model.thirdBodies !== undefined && !Array.isArray(model.thirdBodies)) {
    throw new RangeError("Third-body forces must be an array");
  }
  for (const body of model.thirdBodies ?? []) {
    if (typeof body?.id !== "string" || !body.id.trim() || ids.has(body.id)) {
      throw new RangeError("Third-body force IDs must be nonempty and unique");
    }
    ids.add(body.id);
  }
  const radiation = model.radiationPressure;
  if (radiation !== undefined) {
    if (!radiation || !nonnegative(radiation.areaM2) ||
        (radiation.coefficientOfReflectivity !== undefined && !nonnegative(radiation.coefficientOfReflectivity)) ||
        (radiation.shadow !== undefined && !["point-sun", "finite-disc"].includes(radiation.shadow)) ||
        (radiation.sunRadiusM !== undefined && !(Number.isFinite(radiation.sunRadiusM) && radiation.sunRadiusM > 0))) {
      throw new RangeError("Invalid radiation pressure area, reflectivity or shadow configuration");
    }
  }
  const circular = model.circularThirdBody;
  if (circular !== undefined) {
    if (!circular || !ids.has(circular.id) || !(Number.isFinite(circular.distanceM) && circular.distanceM > 0) ||
        !(Number.isFinite(circular.timeUnitS) && circular.timeUnitS > 0)) {
      throw new RangeError("Circular third body needs a matching force ID, positive distance and positive time unit");
    }
    if (!Array.isArray(circular.axes) || circular.axes.length !== 2) throw new RangeError("Circular third body needs two axes");
    const [x, y] = circular.axes;
    validateVector(x, "Circular axis X");
    validateVector(y, "Circular axis Y");
    if (Math.abs(norm(x) - 1) > 1e-10 || Math.abs(norm(y) - 1) > 1e-10 || Math.abs(dot(x, y)) > 1e-10) {
      throw new RangeError("Circular third-body axes must be orthonormal");
    }
  }
}

function validateMissionIntegrator(options: Dop853Options | undefined): void {
  if (options === undefined) return;
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new RangeError("Mission integrator options must be an object");
  }
  const positiveOption = (value: unknown, name: string, defaultValue?: number): number => {
    if (value === undefined && defaultValue !== undefined) return defaultValue;
    if (typeof value !== "number" || !Number.isFinite(value) || !(value > 0)) {
      throw new RangeError(name + " must be positive");
    }
    return value;
  };
  if (options.relativeTolerance !== undefined) positiveOption(options.relativeTolerance, "Relative tolerance");
  const absolute = options.absoluteTolerance;
  if (absolute !== undefined) {
    if (typeof absolute === "number") {
      positiveOption(absolute, "Absolute tolerance");
    } else if (!Array.isArray(absolute) || absolute.length !== 7) {
      throw new RangeError("Expected seven absolute tolerances");
    } else {
      for (const value of absolute) positiveOption(value, "Absolute tolerance");
    }
  }
  const maxStepS = positiveOption(options.maxStepS, "Maximum step", 60);
  const minStepS = positiveOption(options.minStepS, "Minimum step", 1e-9);
  if (minStepS > maxStepS) throw new RangeError("Minimum step exceeds maximum step");
  if (options.initialStepS !== undefined) positiveOption(options.initialStepS, "Initial step");
  positiveOption(options.eventToleranceS, "Event tolerance", 1e-7);
  const maxAcceptedSteps = positiveOption(options.maxAcceptedSteps, "Accepted-step limit", 2_000_000);
  const maxRejectedSteps = positiveOption(options.maxRejectedSteps, "Rejected-step limit", 100_000);
  if (!Number.isInteger(maxAcceptedSteps) || !Number.isInteger(maxRejectedSteps)) {
    throw new RangeError("Step limits must be integers");
  }
}

export function massAfterPropellant(start: number, fuel: number, dryMass: number, id: string): number {
  if (!Number.isFinite(fuel) || fuel < 0) throw new RangeError("Invalid propellant requirement for segment " + id);
  const remainingMass = start - fuel;
  if ((start === dryMass && fuel > 0) || remainingMass < dryMass - 16 * Number.EPSILON * start) {
    throw new RangeError("Insufficient propellant for segment " + id);
  }
  return Math.max(dryMass, remainingMass);
}

function validateVector(vector: Vec3, name: string): void {
  if (!Array.isArray(vector) || vector.length !== 3 || ![...vector].every(Number.isFinite)) {
    throw new RangeError(name + " must be a finite three-vector");
  }
}
