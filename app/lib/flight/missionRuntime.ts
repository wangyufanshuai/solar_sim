import type { EphemerisEvaluator, TdbTime, Trajectory, TrajectoryEvent, TrajectoryOrigin, TrajectorySample, Vec3 } from "../astro/contract";
import { transformInertialVector } from "../astro/frames";
import { sha256Hex } from "../astro/sha256";
import { attitudeForDirection } from "./attitude";
import { thirdBodyForceFromEphemeris } from "./ephemerisForces";
import { atmosphereForMission, gravityForMission, type MissionGravitySource, type MissionOrientationProvider } from "./missionEnvironment";
import { finiteSolarDiscShadow } from "./spacecraftForces";
import {
  DEFAULT_MISSION_SAMPLE_STEP_S,
  STANDARD_GRAVITY_M_PER_SEC2,
  burnPropellantKg,
  finiteBurnWindow,
  massAfterPropellant,
  missionEphemerisBodyIds,
  missionStaging,
  sameMissionOrigin,
  validateMissionScript,
  type MissionScript,
  type MissionSegment,
  type MissionTimedSegment,
} from "./missionScript";
import { add, norm, scale, unit } from "./planetaryConics";
import {
  iterateSpacecraftTrajectory, type InertialFrame, type IntegrationDiagnostics, type SpacecraftForceModel,
  type SpacecraftGeometricEvent, type SpacecraftInitialState,
} from "./spacecraftDynamics";

const noThrust = { thrustN: [0, 0, 0] as const, ispS: 0 };
const identityAttitude = [0, 0, 0, 1] as const;
const toMeters = (vector: Vec3): Vec3 => scale(vector, 1000);
const toKilometers = ([x, y, z]: Vec3): Vec3 => [x / 1000, y / 1000, z / 1000];
const tdb = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });
const velocityOf = (state: Readonly<Float64Array>): Vec3 => [state[3]!, state[4]!, state[5]!];
const velocityAttitude = (_time: number, state: Readonly<Float64Array>) => attitudeForDirection(velocityOf(state));
type MissionEphemeris = Pick<EphemerisEvaluator, "window" | "bodyState">;

export interface MissionContext {
  readonly ephemeris?: MissionEphemeris;
  readonly orientations?: MissionOrientationProvider;
  readonly signal?: AbortSignal;
  readonly yieldToHost?: () => Promise<void>;
  readonly onSegment?: (finishedSegments: number) => void;
}

export interface MissionLegResult {
  readonly id: string;
  readonly kind: MissionSegment["kind"];
  readonly trajectory: Trajectory;
  readonly diagnostics: IntegrationDiagnostics | null;
  readonly propellantUsedKg: number;
  readonly deltaVMPerSec: number;
  readonly gravitySource?: MissionGravitySource;
}

export interface MissionRun {
  readonly id: string;
  readonly revision: number;
  readonly scriptSha256: string;
  readonly ephemerisRevision: string | null;
  readonly segments: readonly MissionLegResult[];
  readonly events: readonly TrajectoryEvent[];
  readonly propellant: { readonly usedKg: number; readonly remainingKg: number };
  readonly deltaVMPerSec: number;
}

export async function runMissionScript(script: MissionScript, context: MissionContext = {}): Promise<MissionRun> {
  context.signal?.throwIfAborted();
  validateMissionScript(script);
  const requiresEphemeris = missionEphemerisBodyIds(script).length > 0;
  const ephemeris = context.ephemeris;
  if (requiresEphemeris && !ephemeris) throw new RangeError("Mission origin changes and ephemeris forces require an ephemeris");
  const digestInput = new TextEncoder().encode(JSON.stringify(script, (_key, value: unknown) =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, (value as Record<string, unknown>)[key]]))
      : value,
  ));
  const scriptSha256 = await sha256Hex(digestInput.buffer);
  context.signal?.throwIfAborted();
  let dryMass = script.spacecraft.dryMassKg;
  const segments: MissionLegResult[] = [];
  const events: TrajectoryEvent[] = [];
  let startS = 0;
  let origin = script.origin;
  let last: TrajectorySample | undefined;
  for (const segment of script.segments) {
    context.signal?.throwIfAborted();
    const start = script.epochTdbS + startS;
    const nextOrigin: TrajectoryOrigin = segment.kind === "impulsive-burn" ? origin : segment.origin ?? script.origin;
    const state = stateAtLegStart(script, last, origin, nextOrigin, start, ephemeris);
    const staging = missionStaging(segment.kind === "impulsive-burn" ? undefined : segment.events, dryMass);
    const leg = segment.kind === "impulsive-burn"
      ? runImpulse(script, segment, origin, start, state, dryMass)
      : await runTimedLeg(script, segment, nextOrigin, startS, start, state, dryMass, staging, context);
    dryMass = staging.at(-1)?.dryMassKgAfter ?? dryMass;
    context.signal?.throwIfAborted();
    last = leg.trajectory.samples.at(-1)!;
    segments.push(leg);
    events.push(...leg.trajectory.events);
    origin = nextOrigin;
    startS = segment.endS;
    context.onSegment?.(segments.length);
  }
  context.signal?.throwIfAborted();
  const finalMass = last!.massKg;
  const stagedMassKg = script.spacecraft.dryMassKg - dryMass;
  return {
    id: script.id, revision: script.revision, scriptSha256,
    ephemerisRevision: requiresEphemeris ? ephemeris!.window.revision : null,
    segments, events,
    propellant: { usedKg: script.initialState.massKg - finalMass - stagedMassKg, remainingKg: finalMass - dryMass },
    deltaVMPerSec: segments.reduce((total, segment) => total + segment.deltaVMPerSec, 0),
  };
}

function stateAtLegStart(
  script: MissionScript, previous: TrajectorySample | undefined, from: TrajectoryOrigin, to: TrajectoryOrigin,
  start: number, ephemeris: MissionEphemeris | undefined,
): SpacecraftInitialState {
  if (sameMissionOrigin(from, to)) {
    return previous ? { positionM: toMeters(previous.pos), velocityMPerSec: toMeters(previous.vel), massKg: previous.massKg }
      : script.initialState;
  }
  // In an SSB departure, negate the destination's barycentric state. In all other cases, add the old origin's offset.
  const body = from === "SSB" ? to : from;
  if (!ephemeris || body === "SSB") throw new RangeError("Mission origin changes require a prepared ephemeris");
  const offset = ephemeris.bodyState(body.bodyId, tdb(start), script.frame, from === "SSB" ? "SSB" : to);
  const sign = from === "SSB" ? -1 : 1;
  const positionOffsetKm = scale(offset.posKm, sign);
  const velocityOffsetKmPerSec = scale(offset.velKmPerSec, sign);
  if (!previous) {
    return { ...script.initialState,
      positionM: add(script.initialState.positionM, toMeters(positionOffsetKm)),
      velocityMPerSec: add(script.initialState.velocityMPerSec, toMeters(velocityOffsetKmPerSec)),
    };
  }
  return { massKg: previous.massKg,
    positionM: toMeters(add(previous.pos, positionOffsetKm)),
    velocityMPerSec: toMeters(add(previous.vel, velocityOffsetKmPerSec)),
  };
}

function runImpulse(
  script: MissionScript, segment: Extract<MissionSegment, { kind: "impulsive-burn" }>,
  origin: TrajectoryOrigin, time: number, state: SpacecraftInitialState, dryMass: number,
): MissionLegResult {
  const deltaV = norm(segment.deltaVMPerSec);
  const fuel = burnPropellantKg(segment, deltaV, state.massKg);
  const mass = massAfterPropellant(state.massKg, fuel, dryMass, segment.id);
  const { positionM, velocityMPerSec: [vx, vy, vz] } = state;
  const [dx, dy, dz] = segment.deltaVMPerSec;
  const instant = tdb(time);
  const sample: TrajectorySample = {
    tdb: instant, pos: toKilometers(positionM), vel: toKilometers([vx + dx, vy + dy, vz + dz]),
    massKg: mass, thrustN: noThrust.thrustN, attitude: identityAttitude,
  };
  const events: TrajectoryEvent[] = deltaV > 0
    ? [{ tdb: instant, kind: "burn-start", label: segment.id }, { tdb: instant, kind: "burn-end", label: segment.id }] : [];
  return {
    id: segment.id, kind: segment.kind, deltaVMPerSec: deltaV, propellantUsedKg: state.massKg - mass,
    diagnostics: null,
    trajectory: {
      craftId: script.id, frame: script.frame, origin, samples: [sample], events,
      thrustAxisBody: [1, 0, 0], provenance: { source: "integrated" },
    },
  };
}

function forceModelForLeg(
  script: MissionScript, segment: MissionTimedSegment, origin: TrajectoryOrigin, dryMassKg: number, context: MissionContext,
): { model: SpacecraftForceModel; gravitySource?: MissionGravitySource } {
  const { central, thirdBodies, circularThirdBody, radiationPressure, gravityField, atmosphere } = segment.forceModel ?? script.forceModel;
  const { ephemeris } = context;
  const { frame, epochTdbS } = script;
  const harmonic = gravityField ? gravityForMission(gravityField, origin, frame, context.orientations) : undefined;
  const bodies = thirdBodies?.map(body => {
    if (circularThirdBody && body.id === circularThirdBody.id) {
      const { axes: [x, y], distanceM, timeUnitS } = circularThirdBody;
      const distanceKm = distanceM / 1000;
      return { ...body, frame, stateAt: (time: number) => {
        const angle = (time - epochTdbS) / timeUnitS;
        const [cosine, sine] = circularTrig(angle);
        // Match the F7 circular ephemeris arithmetic before converting each component to SI.
        const positionM = toMeters(scale(add(scale(x, cosine), scale(y, sine)), distanceKm));
        const velocityMPerSec = toMeters(scale(add(scale(x, -sine), scale(y, cosine)), distanceKm / timeUnitS));
        return { positionM: transformInertialVector(positionM, "ICRF", frame),
          velocityMPerSec: transformInertialVector(velocityMPerSec, "ICRF", frame) };
      } };
    }
    if (!ephemeris || origin === "SSB") throw new RangeError("Third-body forces require a body-centered ephemeris");
    return thirdBodyForceFromEphemeris(ephemeris, body.id, origin.bodyId, body.muM3PerSec2, frame,
      body.distanceSofteningM, body.distanceExclusionRadiusM);
  });
  let sun: SpacecraftForceModel["sun"];
  const eclipseRequested = segment.events?.some(event => event.kind === "eclipse");
  if ((radiationPressure || eclipseRequested) && ephemeris) {
    const positionAt = (time: number) => toMeters(ephemeris.bodyState("sun", tdb(time), frame, origin).posKm);
    const finiteDisc = radiationPressure ? radiationPressure.shadow === "finite-disc" : eclipseRequested;
    if (finiteDisc && (origin === "SSB" || origin.bodyId === "sun")) throw new RangeError("Finite-disc shadow needs a nonsolar central body");
    sun = { positionAt, areaM2: radiationPressure?.areaM2 ?? 0, coefficientOfReflectivity: radiationPressure?.coefficientOfReflectivity,
      ...(finiteDisc && origin !== "SSB" ? finiteSolarDiscShadow(positionAt, origin.bodyId, central.radiusM, radiationPressure?.sunRadiusM) : {}) };
  }
  return { gravitySource: harmonic?.source, model: {
    central: harmonic ? { ...central, harmonicGravity: harmonic.field } : central,
    thirdBodies: bodies, dryMassKg, thrust: () => noThrust,
    attitude: segment.attitude === "velocity" ? velocityAttitude : undefined, sun,
    atmosphere: atmosphere ? atmosphereForMission(atmosphere) : undefined,
  } };
}

// Range reduce to ±π/4 and evaluate the Taylor polynomials through degree 20/21.
// The omitted terms are below 5e-24. Fixed arithmetic keeps the synthetic Moon
// identical across JS engines, including after the worker's code becomes hot.
const halfPiHigh = 1.5707963267341256;
const halfPiLow = 6.077100506506192e-11;
const cosineSeries = [1, -1 / 2, 1 / 24, -1 / 720, 1 / 40320, -1 / 3628800, 1 / 479001600,
  -1 / 87178291200, 1 / 20922789888000, -1 / 6402373705728000, 1 / 2432902008176640000];
const sineSeries = [1, -1 / 6, 1 / 120, -1 / 5040, 1 / 362880, -1 / 39916800, 1 / 6227020800,
  -1 / 1307674368000, 1 / 355687428096000, -1 / 121645100408832000, 1 / 51090942171709440000];

function circularTrig(angle: number): readonly [cosine: number, sine: number] {
  const phase = angle % (2 * Math.PI);
  const quadrant = Math.round(phase / (Math.PI / 2));
  const x = (phase - quadrant * halfPiHigh) - quadrant * halfPiLow;
  const square = x * x;
  const evaluate = (coefficients: readonly number[]) => coefficients.reduceRight((sum, coefficient) => sum * square + coefficient, 0);
  const cosine = evaluate(cosineSeries);
  const sine = x * evaluate(sineSeries);
  switch ((quadrant + 4) % 4) {
    case 1: return [-sine, cosine];
    case 2: return [-cosine, -sine];
    case 3: return [sine, -cosine];
    default: return [cosine, sine];
  }
}

async function runTimedLeg(
  script: MissionScript, segment: MissionTimedSegment, origin: TrajectoryOrigin,
  startS: number, start: number, state: SpacecraftInitialState, dryMass: number,
  staging: ReturnType<typeof missionStaging>, context: MissionContext,
): Promise<MissionLegResult> {
  const duration = (script.epochTdbS + segment.endS) - start;
  const step = segment.sampleStepS ?? DEFAULT_MISSION_SAMPLE_STEP_S;
  const sampleTimesS = segment.sampleTimesS ? [...segment.sampleTimesS] : [0];
  if (!segment.sampleTimesS) {
    for (let index = 1; index * step < duration; index++) sampleTimesS.push(index * step);
    sampleTimesS.push(duration);
  }
  const forces = forceModelForLeg(script, segment, origin, dryMass, context);
  let model = forces.model;
  let burn: ReturnType<typeof finiteBurnWindow> | undefined;
  let maneuverTimesS: number[] = [];
  if (segment.kind === "finite-burn") {
    const { ignition, cutoff } = finiteBurnWindow(segment, script.epochTdbS, startS);
    const magnitude = norm(segment.thrustN);
    const expectedFuel = burnPropellantKg(segment, magnitude, state.massKg, cutoff - ignition);
    massAfterPropellant(state.massKg, expectedFuel, model.dryMassKg, segment.id);
    if (magnitude > 0) {
      burn = { ignition, cutoff };
      maneuverTimesS = ignition > start ? [ignition - start, cutoff - start] : [cutoff - start];
      const active = (time: number) => time >= ignition && time < cutoff;
      const sign = segment.steering === "retrograde" ? -1 : 1;
      const steer = (y: Readonly<Float64Array>) => scale(unit(velocityOf(y)), sign);
      const fixedAttitude = segment.steering ? undefined : attitudeForDirection(segment.thrustN);
      model = {
        ...model,
        thrust: (time, y) => active(time) ? {
          thrustN: segment.steering ? scale(steer(y), magnitude) : segment.thrustN, ispS: segment.ispS,
        } : noThrust,
        attitude: (time, y) => {
          if (active(time)) return fixedAttitude ?? attitudeForDirection(steer(y));
          return segment.attitude === "velocity" ? velocityAttitude(time, y) : fixedAttitude ?? identityAttitude;
        },
      };
    }
  }
  const geometricEvents = segment.events?.flatMap((event): SpacecraftGeometricEvent[] => {
    if (event.kind === "periapsis" || event.kind === "eclipse") return [{ kind: event.kind, label: event.id }];
    if (event.kind === "soi" || event.kind === "entry-sphere") {
      return [{ kind: "sphere", label: event.id, radiusM: event.radiusM, inwardOnly: event.kind === "entry-sphere" }];
    }
    return [];
  });
  const steps = iterateSpacecraftTrajectory({
    craftId: script.id, epochTdbSeconds: start, frame: script.frame, origin,
    initialState: state, sampleTimesS, integrator: segment.integrator ?? script.integrator, model, maneuverTimesS, geometricEvents, staging,
  });
  let next = steps.next();
  while (!next.done) {
    await context.yieldToHost?.();
    context.signal?.throwIfAborted();
    next = steps.next();
  }
  const { trajectory, diagnostics } = next.value;
  const endMass = trajectory.samples.at(-1)!.massKg;
  const computed = burn ? commandedBurnEvents(trajectory, segment.id, burn) : trajectory.events;
  const events = segment.events?.flatMap(spec => {
    if (spec.kind === "burn-start" || spec.kind === "burn-end") {
      return computed.filter(event => event.kind === spec.kind).map(event => ({ ...event, label: spec.id }));
    }
    return computed.filter(event => event.label === spec.id && event.kind !== "burn-start" && event.kind !== "burn-end");
  }).sort((a, b) => a.tdb.secondsSinceJ2000 - b.tdb.secondsSinceJ2000) ?? computed;
  const stagedMassKg = dryMass - (staging.at(-1)?.dryMassKgAfter ?? dryMass);
  return {
    id: segment.id, kind: segment.kind, diagnostics,
    ...(forces.gravitySource ? { gravitySource: forces.gravitySource } : {}),
    trajectory: { ...trajectory, events },
    propellantUsedKg: state.massKg - endMass - stagedMassKg,
    deltaVMPerSec: segment.kind === "finite-burn" ? STANDARD_GRAVITY_M_PER_SEC2 * segment.ispS * Math.log(state.massKg / endMass) : 0,
  };
}

function commandedBurnEvents(trajectory: Trajectory, id: string, burn: ReturnType<typeof finiteBurnWindow>): TrajectoryEvent[] {
  const bodyId = trajectory.origin === "SSB" ? undefined : trajectory.origin.bodyId;
  const depleted = trajectory.events.find(event => event.kind === "burn-end" && event.label === "propellant-depleted");
  const events: TrajectoryEvent[] = [
    { tdb: tdb(burn.ignition), kind: "burn-start", label: id, bodyId },
    ...trajectory.events.filter(event => event.kind !== "burn-start" && event.kind !== "burn-end"),
    depleted ?? { tdb: tdb(burn.cutoff), kind: "burn-end", label: id, bodyId },
  ];
  return events.sort((a, b) => a.tdb.secondsSinceJ2000 - b.tdb.secondsSinceJ2000);
}
