import type { TrajectoryEventKind, Vec3 } from "../astro/contract";
import { gravityForMission } from "./missionEnvironment";
import { runMissionScript, type MissionContext, type MissionRun } from "./missionRuntime";
import { finiteBurnWindow, validateMissionScript, type MissionScript, type MissionSegment } from "./missionScript";
import { solveTargetedMission, type TargetedMissionResult } from "./missionTargeting";
import { boundOrbitElements, incomingBPlane, osculatingConic, dot } from "./planetaryConics";

type Axis = 0 | 1 | 2;
type Bounds = { readonly lower: number; readonly upper: number; readonly step: number; readonly scale?: number };
export type MissionProgramControl = Bounds & (
  | { readonly kind: "departure-epoch" }
  | { readonly kind: "impulse-component"; readonly segmentId: string; readonly axis: Axis }
  | { readonly kind: "ignition-time" | "burn-duration" | "leg-duration"; readonly segmentId: string }
);
export type MissionProgramGoal = {
  readonly segmentId: string;
  readonly target: number;
  readonly tolerance: number;
  readonly scale?: number;
} & (
  | { readonly kind: "position" | "velocity"; readonly axis: Axis }
  | { readonly kind: "periapsis" | "apoapsis" }
  | { readonly kind: "b-plane-t" | "b-plane-r"; readonly pole: Vec3 }
  | { readonly kind: "event-time"; readonly event: TrajectoryEventKind; readonly eventLabel?: string; readonly eventIndex?: number }
);

export interface MissionTargetingDirective {
  readonly kind: "target-vary-achieve";
  readonly id: string;
  /** Same offset as the preceding physical segment. The directive adds no flight time. */
  readonly endS: number;
  readonly controls: readonly MissionProgramControl[];
  readonly goals: readonly MissionProgramGoal[];
}

export type MissionProgram = Omit<MissionScript, "segments"> & {
  readonly segments: readonly (MissionSegment | MissionTargetingDirective)[];
};

type Diagnostic = { readonly id: string; readonly solution: TargetedMissionResult };
export type MissionProgramRun = { readonly targeting: readonly Diagnostic[] } & (
  | { readonly status: "feasible"; readonly resolvedScript: MissionScript; readonly run: MissionRun }
  | { readonly status: "constraint-violation" | "unresolved"; readonly resolvedScript: null; readonly run: null }
);

/** Separate physical segments from instantaneous targeting commands for ordinary propagation and export. */
export function missionProgramScript(program: MissionProgram): MissionScript {
  if (!Array.isArray(program.segments)) throw new RangeError("Mission program needs a segment array");
  const ids = new Set<string>();
  const seenSegments = new Set<string>();
  const segments: MissionSegment[] = [];
  for (const segment of program.segments) {
    if (typeof segment?.id !== "string" || !segment.id.trim() || ids.has(segment.id)) {
      throw new RangeError("Duplicate or missing mission program segment ID: " + segment?.id);
    }
    ids.add(segment.id);
    if (segment.kind !== "target-vary-achieve") {
      segments.push(segment);
      seenSegments.add(segment.id);
      continue;
    }
    if (segment.endS !== segments.at(-1)?.endS) throw new RangeError("Target directive must follow a physical segment at its end epoch");
    if (!Array.isArray(segment.controls) || !segment.controls.length || !Array.isArray(segment.goals) || !segment.goals.length) {
      throw new RangeError("Target directive requires controls and goals");
    }
    for (const item of [...segment.controls, ...segment.goals]) {
      if (item.kind !== "departure-epoch" && !seenSegments.has(item.segmentId)) {
        throw new RangeError("Target reference " + item.segmentId + " must precede the directive");
      }
    }
  }
  const script = { ...program, segments };
  validateMissionScript(script);
  return script;
}

/** Cover every bounded trial epoch while preparing a single DE440 evaluator. */
export function missionProgramWindow(program: MissionProgram, script: MissionScript) {
  let start = script.epochTdbS;
  let latestDeparture = start;
  const durations = new Map(script.segments.map((segment, i) => [segment.id, segment.endS - (script.segments[i - 1]?.endS ?? 0)]));
  for (const segment of program.segments) {
    if (segment.kind !== "target-vary-achieve") continue;
    for (const control of segment.controls) {
      if (!Number.isFinite(control.lower) || !Number.isFinite(control.upper) || control.lower > control.upper) {
        throw new RangeError("Targeting bounds must be finite and ordered in " + segment.id);
      }
      if (control.kind === "departure-epoch") {
        start = Math.min(start, control.lower);
        latestDeparture = Math.max(latestDeparture, control.upper);
      } else if (control.kind === "leg-duration") {
        durations.set(control.segmentId, Math.max(durations.get(control.segmentId)!, control.upper));
      }
    }
  }
  // Accumulate relative offsets before adding the epoch, matching the runtime's time representation.
  const maximumDuration = [...durations.values()].reduce((sum, value) => sum + value, 0);
  return { start, end: latestDeparture + Math.max(maximumDuration, script.segments.at(-1)!.endS) };
}

/** Run a serializable sequence. A failure returns diagnostics but publishes no partial mission. */
export async function runMissionProgram(program: MissionProgram, context: MissionContext = {}): Promise<MissionProgramRun> {
  const physical = missionProgramScript(program);
  const targeting: Diagnostic[] = [];
  let resolved = { ...physical, segments: [] as readonly MissionSegment[] };
  let offset = 0;
  for (const segment of program.segments) {
    context.signal?.throwIfAborted();
    if (segment.kind !== "target-vary-achieve") {
      resolved = { ...resolved, segments: [...resolved.segments, shiftSegment(segment, offset)] };
      continue;
    }
    const seed = normalizeSampleOffsets(resolved);
    const controls = segment.controls.map(control => {
      const name = control.kind === "departure-epoch" ? control.kind
        : [control.segmentId, control.kind, control.kind === "impulse-component" ? control.axis : undefined].join(":");
      return { name, unit: control.kind === "impulse-component" ? "m/s" : "s", value: controlValue(seed, control),
        lower: control.lower, upper: control.upper, step: control.step, scale: control.scale };
    });
    const goals = segment.goals.map((goal, index) => ({
      name: [goal.segmentId, goal.kind, index].join(":"), unit: goalUnit(goal),
      target: goal.target, tolerance: goal.tolerance, scale: goal.scale,
    }));
    const apply = (values: readonly number[]) => segment.controls.reduce(
      (script, control, index) => varyScript(script, control, values[index]!), seed,
    );
    const { onSegment: _onSegment, ...trialContext } = context;
    const solution = await solveTargetedMission(async values => {
      const script = apply(values);
      const run = await runMissionScript(script, trialContext);
      return segment.goals.map(goal => goalValue(script, run, goal, context.orientations));
    }, controls, goals, { signal: context.signal, yieldControl: context.yieldToHost });
    context.signal?.throwIfAborted();
    targeting.push({ id: segment.id, solution });
    if (solution.status !== "feasible") {
      return { status: solution.status, targeting, resolvedScript: null, run: null };
    }
    resolved = apply(solution.controlValues);
    offset = resolved.segments.at(-1)!.endS - segment.endS;
  }
  resolved = normalizeSampleOffsets(resolved);
  const run = await runMissionScript(resolved, context);
  return { status: "feasible", resolvedScript: resolved, targeting, run };
}

function segmentIndex(script: MissionScript, id: string): number {
  const index = script.segments.findIndex(segment => segment.id === id);
  if (index < 0) throw new RangeError("Unknown segment " + id);
  return index;
}

function checkedAxis(axis: Axis): Axis {
  if (axis !== 0 && axis !== 1 && axis !== 2) throw new RangeError("Targeting axis must be 0, 1 or 2");
  return axis;
}

function controlValue(script: MissionScript, control: MissionProgramControl): number {
  if (control.kind === "departure-epoch") return script.epochTdbS;
  const index = segmentIndex(script, control.segmentId);
  const segment = script.segments[index]!;
  const start = script.segments[index - 1]?.endS ?? 0;
  if (control.kind === "impulse-component" && segment.kind === "impulsive-burn") {
    return segment.deltaVMPerSec[checkedAxis(control.axis)];
  }
  if (control.kind === "leg-duration" && segment.kind !== "impulsive-burn") return segment.endS - start;
  if ((control.kind === "ignition-time" || control.kind === "burn-duration") && segment.kind === "finite-burn") {
    const { ignition, cutoff } = finiteBurnWindow(segment, script.epochTdbS, start);
    return control.kind === "ignition-time" ? (segment.ignitionS ?? start) - start : cutoff - ignition;
  }
  throw new RangeError("Control " + control.kind + " is incompatible with " + segment.kind);
}

function shiftSegment(segment: MissionSegment, offset: number): MissionSegment {
  if (offset === 0) return segment;
  return segment.kind === "finite-burn"
    ? { ...segment, endS: segment.endS + offset,
      ...(segment.ignitionS === undefined ? {} : { ignitionS: segment.ignitionS + offset }),
      ...(segment.cutoffS === undefined ? {} : { cutoffS: segment.cutoffS + offset }) }
    : { ...segment, endS: segment.endS + offset };
}

function normalizeSampleOffsets(script: MissionScript): MissionScript {
  const { epochTdbS } = script;
  return { ...script, segments: script.segments.map((segment, index) => {
    if (segment.kind === "impulsive-burn" || !segment.sampleTimesS) return segment;
    const duration = (epochTdbS + segment.endS) - (epochTdbS + (script.segments[index - 1]?.endS ?? 0));
    const priorDuration = segment.sampleTimesS.at(-1)!;
    if (duration === priorDuration) return segment;
    const sampleTimesS = segment.sampleTimesS.map((time, i, list) => i === list.length - 1 ? duration : time / priorDuration * duration);
    return { ...segment, sampleTimesS };
  }) };
}

function varyScript(script: MissionScript, control: MissionProgramControl, value: number): MissionScript {
  if (control.kind === "departure-epoch") return normalizeSampleOffsets({ ...script, epochTdbS: value });
  const index = segmentIndex(script, control.segmentId);
  const segments = [...script.segments];
  const segment = segments[index]!;
  const start = segments[index - 1]?.endS ?? 0;
  if (control.kind === "impulse-component" && segment.kind === "impulsive-burn") {
    const deltaV: [number, number, number] = [...segment.deltaVMPerSec];
    deltaV[checkedAxis(control.axis)] = value;
    segments[index] = { ...segment, deltaVMPerSec: deltaV };
  } else if (control.kind === "leg-duration" && segment.kind !== "impulsive-burn") {
    const endS = start + value;
    const change = endS - segment.endS;
    segments[index] = { ...segment, endS };
    for (let i = index + 1; i < segments.length; i++) segments[i] = shiftSegment(segments[i]!, change);
  } else if (segment.kind === "finite-burn" && (control.kind === "ignition-time" || control.kind === "burn-duration")) {
    const before = segment.ignitionS ?? start;
    const ignitionS = control.kind === "ignition-time" ? start + value : before;
    const cutoffS = ignitionS + (control.kind === "burn-duration" ? value : (segment.cutoffS ?? segment.endS) - before);
    segments[index] = { ...segment, ignitionS, cutoffS };
  } else throw new RangeError("Unsupported mission control " + control.kind);
  return normalizeSampleOffsets({ ...script, segments });
}

function goalUnit(goal: MissionProgramGoal): string {
  if (goal.kind === "velocity") return "m/s";
  if (goal.kind === "event-time") return "s TDB";
  return "m";
}

function goalValue(script: MissionScript, run: MissionRun, goal: MissionProgramGoal, orientations: MissionContext["orientations"]): number {
  const index = segmentIndex(script, goal.segmentId);
  const segment = script.segments[index]!;
  const trajectory = run.segments[index]!.trajectory;
  const sample = trajectory.samples.at(-1)!;
  if (goal.kind === "position") return sample.pos[checkedAxis(goal.axis)] * 1000;
  if (goal.kind === "velocity") return sample.vel[checkedAxis(goal.axis)] * 1000;
  if (goal.kind === "event-time") {
    const event = trajectory.events.filter(event => event.kind === goal.event &&
      (goal.eventLabel === undefined || event.label === goal.eventLabel))[goal.eventIndex ?? 0];
    if (!event) throw new RangeError("Target event has no occurrence: " + goal.event);
    return event.tdb.secondsSinceJ2000;
  }
  if (segment.kind === "impulsive-burn" || trajectory.origin === "SSB") {
    throw new RangeError("Orbit geometry needs a body-centered timed segment");
  }
  const force = segment.forceModel ?? script.forceModel;
  const mu = (force.gravityField
    ? gravityForMission(force.gravityField, trajectory.origin, script.frame, orientations).field.muM3PerSec2
    : force.central.muM3PerSec2) / 1e9;
  if (goal.kind === "b-plane-t" || goal.kind === "b-plane-r") {
    const plane = incomingBPlane(sample.pos, sample.vel, mu, goal.pole);
    return 1000 * dot(plane.bVectorKm, goal.kind === "b-plane-t" ? plane.tHat : plane.rHat);
  }
  if (goal.kind === "periapsis") {
    const conic = osculatingConic(sample.pos, sample.vel, mu);
    return 1000 * dot(conic.h, conic.h) / (mu * (1 + conic.eccentricity));
  }
  if (goal.kind === "apoapsis") return 1000 * boundOrbitElements(sample.pos, sample.vel, mu).apoapsisRadiusKm;
  throw new RangeError("Unsupported target goal");
}
