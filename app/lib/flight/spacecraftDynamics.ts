import type { Quaternion, Trajectory, TrajectoryEvent, TrajectorySample, Vec3 } from "../astro/contract";
import { dop853Step, type Derivative } from "./dop853";
import type { HarmonicGravityField } from "./harmonicGravity";
import { spacecraftDerivative, thrustCommand, eclipseClearance, validateForceModel } from "./spacecraftForces";

export type InertialFrame = "ICRF" | "ECLIPJ2000";

export interface SpacecraftInitialState {
  readonly positionM: Vec3;
  readonly velocityMPerSec: Vec3;
  readonly massKg: number;
}

export interface ThirdBodyForce {
  readonly id: string;
  readonly muM3PerSec2: number;
  readonly frame?: InertialFrame;
  /** Geometric state relative to the central body, in the integrator's axes and SI units. */
  readonly stateAt: (tdbSeconds: number) => { positionM: Vec3; velocityMPerSec: Vec3 };
  /** Optional boundary regularization for patched-conic handoff arcs. */
  readonly distanceSofteningM?: number;
  /** Inside this radius the body's direct attraction is smoothly excluded for a heliocentric handoff arc. */
  readonly distanceExclusionRadiusM?: number;
}

export interface ThrustCommand {
  readonly thrustN: Vec3;
  readonly ispS: number;
}

export interface SpacecraftForceModel {
  readonly central: {
    readonly muM3PerSec2: number;
    readonly radiusM: number;
    readonly j2?: number;
    /** J2, J3, ... in unnormalised zonal convention. Overrides j2 when supplied. */
    readonly zonalCoefficients?: readonly number[];
    /** Replaces the point-mass and zonal terms with a complete field in the source body-fixed frame. */
    readonly harmonicGravity?: HarmonicGravityField;
    /** Unit pole in the trajectory frame. Defaults to +Z for synthetic models. */
    readonly poleAt?: (tdbSeconds: number) => Vec3;
    readonly soiRadiusM?: number;
    /** Test-particle Schwarzschild correction, beta=gamma=1, static spherical centre. */
    readonly includeSchwarzschild1PN?: boolean;
  };
  readonly thirdBodies?: readonly ThirdBodyForce[];
  readonly sun?: {
    readonly muM3PerSec2?: number;
    readonly positionAt: (tdbSeconds: number) => Vec3;
    readonly irradianceWPerM2?: number;
    readonly areaM2?: number;
    readonly coefficientOfReflectivity?: number;
    readonly shadowFactorAt?: (tdbSeconds: number, positionM: Vec3) => number;
    /** Signed outer contact, positive in direct sunlight. Paired with a finite-disc shadow model. */
    readonly shadowClearanceAt?: (tdbSeconds: number, positionM: Vec3) => number;
  };
  readonly atmosphere?: {
    readonly densityKgPerM3: (altitudeM: number, tdbSeconds: number) => number;
    readonly dragCoefficient: number;
    readonly areaM2: number;
    /** Co-rotation about the central body's pole. */
    readonly rotationRadPerSec?: number;
  };
  readonly thrust: (tdbSeconds: number, state: Readonly<Float64Array>) => ThrustCommand;
  readonly dryMassKg: number;
  readonly attitude?: (tdbSeconds: number, state: Readonly<Float64Array>) => Quaternion;
}

export interface Dop853Options {
  readonly relativeTolerance?: number;
  /** SI absolute tolerances for x,y,z,vx,vy,vz,m, or one value for all components. */
  readonly absoluteTolerance?: number | readonly number[];
  readonly initialStepS?: number;
  readonly maxStepS?: number;
  readonly minStepS?: number;
  readonly maxAcceptedSteps?: number;
  readonly maxRejectedSteps?: number;
  readonly eventToleranceS?: number;
}

export type SpacecraftGeometricEvent =
  | { readonly kind: "periapsis" | "eclipse"; readonly label: string }
  | { readonly kind: "sphere"; readonly label: string; readonly radiusM: number; readonly inwardOnly: boolean };

export interface IntegratedTrajectoryRequest {
  readonly craftId: string;
  readonly epochTdbSeconds: number;
  readonly initialState: SpacecraftInitialState;
  readonly sampleTimesS: readonly number[];
  readonly model: SpacecraftForceModel;
  readonly frame: InertialFrame;
  readonly origin: "SSB" | { readonly bodyId: string };
  /** Nominal main-engine axis in craft-body coordinates. Defaults to the shared +X convention. */
  readonly thrustAxisBody?: Vec3;
  /** Known thrust discontinuities. Integration uses the left limit before each boundary. */
  readonly maneuverTimesS?: readonly number[];
  /** An explicit selection of geometric events. The default tracks periapsis, SOI and eclipse when configured. */
  readonly geometricEvents?: readonly SpacecraftGeometricEvent[];
  /** Ideal co-moving separation: mass changes instantaneously, position/velocity stay continuous. */
  readonly staging?: readonly {
    readonly timeS: number;
    readonly massDropKg: number;
    readonly dryMassKgAfter?: number;
    readonly label: string;
  }[];
  readonly integrator?: Dop853Options;
}

export interface IntegrationDiagnostics {
  readonly acceptedSteps: number;
  readonly rejectedSteps: number;
  readonly maxNormalizedError: number;
  readonly minStepS: number;
  readonly maxStepS: number;
}

export interface IntegratedTrajectoryResult {
  readonly trajectory: Trajectory;
  readonly diagnostics: IntegrationDiagnostics;
}

function finite(value: number, name: string): number {
  if (!Number.isFinite(value)) throw new RangeError(name + " must be finite");
  return value;
}

function positive(value: number, name: string): number {
  if (!(finite(value, name) > 0)) throw new RangeError(name + " must be positive");
  return value;
}

function locateRoot(g: (fraction: number) => number, lo: number, hi: number, h: number, tolerance: number): number {
  let left = g(lo);
  const right = g(hi);
  if (left === 0) return lo;
  if (right === 0) return hi;
  if ((left > 0) === (right > 0)) throw new Error("Event root is not bracketed");
  for (let i = 0; i < 80 && (hi - lo) * h > tolerance; i++) {
    const mid = (lo + hi) / 2;
    const value = g(mid);
    if (value === 0) return mid;
    if ((value > 0) === (left > 0)) { lo = mid; left = value; } else hi = mid;
  }
  return (lo + hi) / 2;
}

export function integrateSpacecraftTrajectory(request: IntegratedTrajectoryRequest): IntegratedTrajectoryResult {
  const steps = iterateSpacecraftTrajectory(request);
  for (let next = steps.next(); ; next = steps.next()) {
    if (next.done) return next.value;
  }
}

/** Suspend between trial steps without resetting the integrator or changing its numerical path. */
export function* iterateSpacecraftTrajectory(request: IntegratedTrajectoryRequest): Generator<void, IntegratedTrajectoryResult> {
  finite(request.epochTdbSeconds, "Epoch");
  if (!request.craftId || !["ICRF", "ECLIPJ2000"].includes(request.frame)) throw new RangeError("Invalid craft ID or inertial frame");
  if (request.origin !== "SSB" && !request.origin.bodyId) throw new RangeError("Invalid trajectory origin");
  const times = request.sampleTimesS;
  if (!times.length || times[0] !== 0) throw new RangeError("Trajectory sample times must start at zero");
  times.forEach((time, i) => {
    finite(time, "Sample time");
    finite(time + request.epochTdbSeconds, "Absolute epoch");
    if (i && time <= times[i - 1]!) throw new RangeError("Trajectory sample times must increase");
    if (i && time + request.epochTdbSeconds <= times[i-1]! + request.epochTdbSeconds) throw new RangeError("Sample spacing is below absolute TDB precision");
  });
  const end = times.at(-1)!;
  const initial = request.initialState;
  if (initial.positionM.length !== 3 || initial.velocityMPerSec.length !== 3) throw new RangeError("Initial vectors must have three components");
  const state = new Float64Array([...initial.positionM, ...initial.velocityMPerSec, initial.massKg]);
  if (!state.every(Number.isFinite)) throw new RangeError("Initial state must be finite");
  validateForceModel(request.model);
  const thrustAxisBody: Vec3 = request.thrustAxisBody ?? [1, 0, 0];
  if (thrustAxisBody.length !== 3 || !thrustAxisBody.every(Number.isFinite) || Math.abs(Math.hypot(...thrustAxisBody) - 1) > 1e-10) {
    throw new RangeError("Thrust axis must be a finite unit vector");
  }
  if (initial.massKg < request.model.dryMassKg) throw new RangeError("Initial spacecraft mass is below dry mass");
  for (const body of request.model.thirdBodies ?? []) {
    if (body.frame && body.frame !== request.frame) throw new RangeError("Third-body frame differs from trajectory frame");
  }
  const options = request.integrator ?? {};
  const relativeTolerance = positive(options.relativeTolerance ?? 1e-10, "Relative tolerance");
  const absolute = options.absoluteTolerance ?? [1e-4, 1e-4, 1e-4, 1e-7, 1e-7, 1e-7, 1e-8];
  const absoluteTolerance = typeof absolute === "number" ? Array(7).fill(absolute) as number[] : [...absolute];
  if (absoluteTolerance.length !== 7) throw new RangeError("Expected seven absolute tolerances");
  absoluteTolerance.forEach(value => positive(value, "Absolute tolerance"));
  const maxStepS = positive(options.maxStepS ?? 60, "Maximum step");
  const minStepS = positive(options.minStepS ?? 1e-9, "Minimum step");
  if (minStepS > maxStepS) throw new RangeError("Minimum step exceeds maximum step");
  const eventToleranceS = positive(options.eventToleranceS ?? 1e-7, "Event tolerance");
  const maxAcceptedSteps = positive(options.maxAcceptedSteps ?? 2_000_000, "Accepted-step limit");
  const maxRejectedSteps = positive(options.maxRejectedSteps ?? 100_000, "Rejected-step limit");
  if (!Number.isInteger(maxAcceptedSteps) || !Number.isInteger(maxRejectedSteps)) throw new RangeError("Step limits must be integers");
  let step = Math.min(maxStepS, positive(options.initialStepS ?? Math.min(maxStepS, 1), "Initial step"));
  const maneuvers = request.maneuverTimesS ?? [];
  const staging = [...request.staging ?? []].sort((a, b) => a.timeS - b.timeS);
  for (const t of maneuvers) if (finite(t, "Maneuver time") < 0 || t > end) throw new RangeError("Maneuver lies outside trajectory");
  for (const [i, stage] of staging.entries()) {
    if (!(finite(stage.timeS, "Staging time") > 0) || stage.timeS > end || (i && stage.timeS === staging[i - 1]!.timeS)) throw new RangeError("Invalid or duplicate staging time");
    positive(stage.massDropKg, "Staging mass drop");
    if (stage.dryMassKgAfter !== undefined) positive(stage.dryMassKgAfter, "Post-staging dry mass");
  }
  const boundaries = [...new Set([...times.slice(1), ...maneuvers, ...staging.map(s => s.timeS)])].filter(t => t > 0).sort((a, b) => a - b);
  const outputTimes = new Set(times);
  const snapshots = new Map<number, {state: Float64Array; dryMass: number}>();
  snapshots.set(0, {state: state.slice(), dryMass: request.model.dryMassKg});
  let model = request.model;
  let fuel = initial.massKg > model.dryMassKg;
  let elapsed = 0, acceptedSteps = 0, rejectedSteps = 0, maxNormalizedError = 0;
  let minimumStep = Infinity, maximumStep = 0;
  let trialsSinceYield = 0;
  const events: TrajectoryEvent[] = [];
  const addEvent = (time: number, kind: TrajectoryEvent["kind"], label?: string) => {
    const seconds = request.epochTdbSeconds + time;
    if (events.some(e => e.kind === kind && e.label === label && Math.abs(e.tdb.secondsSinceJ2000 - seconds) <= 4 * eventToleranceS)) return;
    events.push({tdb:{scale:"TDB", secondsSinceJ2000:seconds}, kind, label,
      bodyId: request.origin === "SSB" ? undefined : request.origin.bodyId});
  };
  const thrustMagnitude = (t: number, y: Float64Array, available: boolean) => Math.hypot(...thrustCommand(t, y, model, available).thrustN);
  if (thrustMagnitude(request.epochTdbSeconds, state, fuel) > 1e-9) addEvent(0, "burn-start");

  for (const boundary of boundaries) {
    const forceBoundary = maneuvers.includes(boundary) || staging.some(s => s.timeS === boundary);
    while (elapsed < boundary) {
      if (++trialsSinceYield > 128) {
        trialsSinceYield = 1;
        yield;
      }
      if (acceptedSteps >= maxAcceptedSteps || rejectedSteps >= maxRejectedSteps) throw new Error("DOP853 step limit exceeded");
      let h = Math.min(step, maxStepS, boundary - elapsed);
      if (!(h > 0) || elapsed + h === elapsed) throw new Error("DOP853 cannot advance representable time");
      const start = elapsed;
      const startState = state.slice();
      const modelAtStart = model;
      const fuelAtStart = fuel;
      const derivative: Derivative = (time, y, out) => {
        let epoch = request.epochTdbSeconds + time;
        if (forceBoundary && time >= boundary) {
          epoch -= 2 * Number.EPSILON * Math.max(1, Math.abs(epoch));
        }
        spacecraftDerivative(epoch, y, out, modelAtStart, fuelAtStart);
      };
      let trial = dop853Step(derivative, start, startState, h, relativeTolerance, absoluteTolerance);
      let depleted = fuel && trial.state[6]! <= model.dryMassKg;
      if (depleted && trial.state[6]! < model.dryMassKg) {
        const fraction = locateRoot(x => trial.interpolate(x)[6]! - model.dryMassKg, 0, 1, h, eventToleranceS);
        h *= fraction;
        if (!(h > 0)) throw new Error("Fuel event cannot advance time");
        trial = dop853Step(derivative, start, startState, h, relativeTolerance, absoluteTolerance);
      }
      if (trial.error > 1) {
        rejectedSteps++;
        if (h <= minStepS) throw new Error("DOP853 tolerance cannot be met at minimum step");
        step = Math.max(minStepS, h * Math.max(0.2, 0.9 * trial.error ** (-1 / 8)));
        continue;
      }
      const epochAt = (fraction: number) => request.epochTdbSeconds + start + fraction * h;
      type Root = { g: (f: number) => number; up?: TrajectoryEvent["kind"]; down?: TrajectoryEvent["kind"]; noise?: number; label?: string };
      const periapsis = (label?: string): Root => ({ label, g: f => {
        const y = trial.interpolate(f);
        return (y[0]! * y[3]! + y[1]! * y[4]! + y[2]! * y[5]!) / Math.hypot(y[0]!, y[1]!, y[2]!);
      }, up: "periapsis", noise: 1e-7 });
      const sphere = (radiusM: number, inwardOnly: boolean, label?: string): Root => ({ label, g: f => {
        const y = trial.interpolate(f);
        return Math.hypot(y[0]!, y[1]!, y[2]!) - radiusM;
      }, up: inwardOnly ? undefined : "soi", down: "soi" });
      const eclipse = (label?: string): Root => ({ label,
        g: f => eclipseClearance(epochAt(f), trial.interpolate(f), model), up: "eclipse-out", down: "eclipse-in" });
      const roots: Root[] = [
        {g:f => thrustMagnitude(epochAt(f), trial.interpolate(f), fuelAtStart) - 1e-9, up:"burn-start", down:"burn-end"},
      ];
      if (request.geometricEvents === undefined) {
        roots.unshift(periapsis());
        if (model.central.soiRadiusM) roots.push(sphere(model.central.soiRadiusM, false));
        if (model.sun) roots.push(eclipse());
      } else {
        for (const event of request.geometricEvents) {
          if (event.kind === "sphere") roots.push(sphere(event.radiusM, event.inwardOnly, event.label));
          else roots.push(event.kind === "periapsis" ? periapsis(event.label) : eclipse(event.label));
        }
      }
      for (const root of roots) {
        for (const [lo, hi] of [[0,0.5], [0.5,1]]) {
          const a = root.g(lo!), b = root.g(hi!);
          let kind: TrajectoryEvent["kind"] | undefined;
          if (a < 0 && b >= 0 && b-a > (root.noise ?? 0)) kind = root.up;
          if (root.down && a > 0 && b <= 0) kind = root.down;
          if (kind) addEvent(start + h * locateRoot(root.g, lo!, hi!, h, eventToleranceS), kind, root.label);
        }
      }
      state.set(trial.state);
      elapsed = h === boundary - start ? boundary : start + h;
      if (depleted) {
        state[6] = model.dryMassKg;
        fuel = false;
        addEvent(elapsed, "burn-end", "propellant-depleted");
      }
      acceptedSteps++;
      maxNormalizedError = Math.max(maxNormalizedError, trial.error);
      minimumStep = Math.min(minimumStep, h);
      maximumStep = Math.max(maximumStep, h);
      step = Math.min(maxStepS, Math.max(minStepS, h * (trial.error === 0 ? 10 : Math.min(10, Math.max(0.2, 0.9 * trial.error ** (-1 / 8))))));
    }
    for (const stage of staging.filter(s => s.timeS === boundary)) {
      const dryMass = stage.dryMassKgAfter ?? model.dryMassKg;
      if (dryMass > model.dryMassKg || model.dryMassKg - dryMass > stage.massDropKg + 1e-9) throw new RangeError("Staging dry-mass change exceeds dropped mass");
      if (state[6]! - stage.massDropKg < dryMass) throw new RangeError("Staging would cross dry mass");
      const wasBurning = thrustMagnitude(request.epochTdbSeconds + boundary, state, fuel) > 1e-9;
      state[6] -= stage.massDropKg;
      model = {...model, dryMassKg:dryMass};
      fuel = state[6]! > dryMass;
      addEvent(boundary, "staging", stage.label);
      const isBurning = thrustMagnitude(request.epochTdbSeconds + boundary, state, fuel) > 1e-9;
      if (wasBurning !== isBurning) addEvent(boundary, isBurning ? "burn-start" : "burn-end");
    }
    if (outputTimes.has(boundary)) snapshots.set(boundary, {state:state.slice(), dryMass:model.dryMassKg});
  }
  const samples: TrajectorySample[] = times.map(time => {
    const snapshot = snapshots.get(time)!;
    const y = snapshot.state;
    const tdbSeconds = request.epochTdbSeconds + time;
    const command = thrustCommand(tdbSeconds, y, model, y[6]! > snapshot.dryMass);
    const attitude = request.model.attitude?.(tdbSeconds, y) ?? [0,0,0,1];
    if (attitude.length !== 4 || !attitude.every(Number.isFinite) || Math.abs(Math.hypot(...attitude) - 1) > 1e-8) throw new RangeError("Attitude must be a finite unit quaternion");
    return {tdb:{scale:"TDB", secondsSinceJ2000:tdbSeconds},
      pos:[y[0]!/1000,y[1]!/1000,y[2]!/1000], vel:[y[3]!/1000,y[4]!/1000,y[5]!/1000],
      massKg:y[6]!, thrustN:[...command.thrustN], attitude:[...attitude]};
  });
  events.sort((a,b) => a.tdb.secondsSinceJ2000 - b.tdb.secondsSinceJ2000);
  return {
    trajectory:{craftId:request.craftId, frame:request.frame, origin:request.origin, thrustAxisBody, samples, events, provenance:{source:"integrated"}},
    diagnostics:{acceptedSteps,rejectedSteps,maxNormalizedError,minStepS:acceptedSteps?minimumStep:0,maxStepS:maximumStep},
  };
}
