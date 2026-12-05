/**
 * Roadmap F7-d: the DE440-retargeted Apollo-style free return (Codex, f7-apollo-free-return-closure.md),
 * propagated in the page for /flight/earth-moon.
 *
 * Model and numbers are Codex's: the CR3BP fixture's TLI state, Earth-centred ICRF, Earth point mass
 * plus DE440 Moon and Sun differential point-mass gravity (buildApolloFreeReturnHighFidelityRequest),
 * the frozen TLI velocity correction from the closure report, and the report's DOP853 settings
 * (relative tolerance 2e-14, 30 s maximum step). This file only runs that propagation with the
 * page's DE440 service and turns the result into display states.
 *
 * - Samples: every SAMPLE_STEP_S (30 s) from TLI to the report's end time, from the integrator's own
 *   dense output. Between samples the craft state is a cubic Hermite interpolation of the sampled
 *   positions and velocities (approximation; at perigee, the worst case, its position error is of
 *   order h⁴·|r⁽⁴⁾|/384 ≈ 0.1 m for h = 30 s).
 * - Earth events: the integrator's own root finding (periapsis about Earth, and the 121.92 km entry
 *   interface sphere, both directions). The return perigee is the first Earth periapsis after the lunar
 *   flyby (the TLI point itself is the parking-orbit perigee).
 * - Lunar perilune: the sample interval where the Moon-relative radial speed changes sign from − to +,
 *   then bisection on r·v of the Hermite craft state minus the exact DE440 Moon state.
 * - Display frames, as for the Orion replay (artemisEarthMoon.ts): Earth-centred, true km. "rotating":
 *   x along the Moon's DE440 position at the same epoch, z along its instantaneous orbit normal.
 *   "inertial": those axes frozen at TLI.
 */
import type { EphemerisEvaluator, EphemerisService, TdbTime, Vec3 } from "../../lib/astro/contract";
import { APOLLO_FREE_RETURN_RADII_KM, type ApolloFreeReturnFixture } from "../../lib/flight/apolloFreeReturn";
import { applyApolloTliCorrection } from "../../lib/flight/apolloFreeReturnClosure";
import { buildApolloFreeReturnHighFidelityRequest } from "../../lib/flight/apolloFreeReturnHighFidelity";
import { iterateSpacecraftTrajectory } from "../../lib/flight/spacecraftDynamics";
import closure from "../../../docs/handoff/f7-apollo-free-return-closure-report.json";
import type { FreeReturnEventKind, TimelineTick } from "./earthMoonMissions";

export type FreeReturnDe440Frame = "rotating" | "inertial";
type Axes = readonly [Vec3, Vec3, Vec3];

export const SAMPLE_STEP_S = 30;
const END_S = closure.model.endTimeS;
const ENTRY_INTERFACE_RADIUS_M = (APOLLO_FREE_RETURN_RADII_KM.earth + 121.92) * 1000;
const earth = { bodyId: "earth" } as const;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => { const n = norm(a); return [a[0] / n, a[1] / n, a[2] / n]; };
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function lunarAxes(position: Vec3, velocity: Vec3): Axes {
  const x = unit(position);
  const z = unit(cross(position, velocity));
  return [x, cross(z, x), z];
}
const project = (v: Vec3, axes: Axes): Vec3 => [dot(axes[0], v), dot(axes[1], v), dot(axes[2], v)];

/** cubic Hermite position and velocity at fraction s of an interval of length h */
function hermite(p0: Vec3, v0: Vec3, p1: Vec3, v1: Vec3, h: number, s: number): { pos: Vec3; vel: Vec3 } {
  const s2 = s * s, s3 = s2 * s;
  const a = 2 * s3 - 3 * s2 + 1, b = (s3 - 2 * s2 + s) * h, c = -2 * s3 + 3 * s2, d = (s3 - s2) * h;
  const da = (6 * s2 - 6 * s) / h, db = 3 * s2 - 4 * s + 1, dc = (-6 * s2 + 6 * s) / h, dd = 3 * s2 - 2 * s;
  const pos = [0, 1, 2].map((k) => a * p0[k]! + b * v0[k]! + c * p1[k]! + d * v1[k]!) as unknown as Vec3;
  const vel = [0, 1, 2].map((k) => da * p0[k]! + db * v0[k]! + dc * p1[k]! + dd * v1[k]!) as unknown as Vec3;
  return { pos, vel };
}

export type FreeReturnDe440Event = { kind: FreeReturnEventKind; timeS: number; altitudeKm: number; speedKmPerSec: number; flightPathAngleDeg: number };

export async function prepareFreeReturnDe440(
  fixture: ApolloFreeReturnFixture,
  service: Pick<EphemerisService, "prepareWindow">,
  signal?: AbortSignal,
) {
  const epochS = fixture.frame.orientationEpochTdbSeconds;
  const epoch = (timeS: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000: epochS + timeS });
  const window: EphemerisEvaluator = await service.prepareWindow({
    start: epoch(0), end: epoch(END_S), bodyIds: ["earth", "moon", "sun"], center: earth, frame: "ICRF",
  });
  if (window.window.source !== "DE440") throw new RangeError("The DE440 free return requires the DE440 ephemeris");
  signal?.throwIfAborted();
  const base = buildApolloFreeReturnHighFidelityRequest(fixture, window);
  const sampleTimesS: number[] = [];
  for (let t = 0; t < END_S; t += SAMPLE_STEP_S) sampleTimesS.push(t);
  sampleTimesS.push(END_S);
  const started = performance.now();
  const steps = iterateSpacecraftTrajectory({
    ...base,
    craftId: "apollo-free-return-de440",
    initialState: applyApolloTliCorrection(base.initialState, closure.deltaVMPerSec as unknown as Vec3),
    sampleTimesS,
    integrator: { maxStepS: closure.integrator.maxStepS, relativeTolerance: closure.integrator.relativeTolerance, absoluteTolerance: closure.integrator.absoluteTolerance },
    geometricEvents: [
      { kind: "periapsis", label: "earth-periapsis" },
      { kind: "sphere", label: "earth-interface", radiusM: ENTRY_INTERFACE_RADIUS_M, inwardOnly: false },
    ],
  });
  // run the integrator in slices of about one frame so the page keeps drawing
  let result;
  for (let slice = performance.now(); ; ) {
    const next = steps.next();
    if (next.done) { result = next.value; break; }
    if (performance.now() - slice > 12) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      signal?.throwIfAborted();
      slice = performance.now();
    }
  }
  const propagationMs = performance.now() - started;

  const samples = result.trajectory.samples;
  const times = samples.map((s) => s.tdb.secondsSinceJ2000 - epochS);
  const pos = samples.map((s) => s.pos as Vec3);
  const vel = samples.map((s) => s.vel as Vec3);
  const moonState = (timeS: number) => window.bodyState("moon", epoch(timeS), "ICRF", earth);
  const moonAt = times.map((t) => moonState(t));
  const first = moonAt[0]!;
  const inertialAxes = lunarAxes(first.posKm, first.velKmPerSec);

  function craftAt(timeS: number) {
    if (!(timeS >= 0 && timeS <= END_S)) return null;
    const i = Math.min(times.length - 2, Math.floor(timeS / SAMPLE_STEP_S));
    const h = times[i + 1]! - times[i]!;
    return hermite(pos[i]!, vel[i]!, pos[i + 1]!, vel[i + 1]!, h, (timeS - times[i]!) / h);
  }
  const moonRelative = (timeS: number) => {
    const c = craftAt(timeS)!, m = moonState(timeS);
    return { r: sub(c.pos, m.posKm), v: sub(c.vel, m.velKmPerSec) };
  };
  const describe = (kind: FreeReturnEventKind, timeS: number, center: "earth" | "moon"): FreeReturnDe440Event => {
    const { r, v } = center === "moon" ? moonRelative(timeS) : { r: craftAt(timeS)!.pos, v: craftAt(timeS)!.vel };
    const radius = norm(r), speed = norm(v);
    return {
      kind, timeS, speedKmPerSec: speed,
      altitudeKm: radius - APOLLO_FREE_RETURN_RADII_KM[center],
      flightPathAngleDeg: (Math.asin(dot(r, v) / (radius * speed)) * 180) / Math.PI,
    };
  };

  // lunar perilune: radial speed relative to the Moon goes from − to + (closest approach of the flyby)
  let perilune: FreeReturnDe440Event | null = null;
  let best = Infinity;
  for (let i = 0; i + 1 < times.length; i++) {
    const r0 = sub(pos[i]!, moonAt[i]!.posKm), v0 = sub(vel[i]!, moonAt[i]!.velKmPerSec);
    const r1 = sub(pos[i + 1]!, moonAt[i + 1]!.posKm), v1 = sub(vel[i + 1]!, moonAt[i + 1]!.velKmPerSec);
    if (!(dot(r0, v0) < 0 && dot(r1, v1) >= 0) || norm(r0) > best) continue;
    best = norm(r0);
    let lo = times[i]!, hi = times[i + 1]!;
    for (let k = 0; k < 60 && hi - lo > 1e-7; k++) {
      const mid = (lo + hi) / 2, { r, v } = moonRelative(mid);
      if (dot(r, v) < 0) lo = mid; else hi = mid;
    }
    perilune = describe("lunar-perilune", (lo + hi) / 2, "moon");
  }
  if (!perilune) throw new Error("No lunar perilune found in the DE440 free return");

  const eventTimes = result.trajectory.events.map((e) => ({ label: e.label, timeS: e.tdb.secondsSinceJ2000 - epochS }));
  const perigee = eventTimes.find((e) => e.label === "earth-periapsis" && e.timeS > perilune!.timeS);
  const crossings = eventTimes.filter((e) => e.label === "earth-interface" && e.timeS > perilune!.timeS);
  if (!perigee || crossings.length < 2) throw new Error("The DE440 free return did not reach the entry interface twice");
  const events: FreeReturnDe440Event[] = [
    describe("tli", 0, "earth"),
    perilune,
    describe("earth-interface-in", crossings[0]!.timeS, "earth"),
    describe("earth-perigee", perigee.timeS, "earth"),
    describe("earth-interface-out", crossings[1]!.timeS, "earth"),
  ];

  function stateAt(timeS: number, frame: FreeReturnDe440Frame) {
    const t = Math.min(END_S, Math.max(0, timeS));
    const moon = moonState(t), craft = craftAt(t)!;
    const axes = frame === "inertial" ? inertialAxes : lunarAxes(moon.posKm, moon.velKmPerSec);
    return {
      timeS: t, moonKm: project(moon.posKm, axes), craftKm: project(craft.pos, axes),
      earthAltitudeKm: norm(craft.pos) - APOLLO_FREE_RETURN_RADII_KM.earth,
      moonAltitudeKm: norm(sub(craft.pos, moon.posKm)) - APOLLO_FREE_RETURN_RADII_KM.moon,
      inertialSpeedKmPerSec: norm(craft.vel),
    };
  }
  function projectSample(i: number, frame: FreeReturnDe440Frame): Vec3 {
    const axes = frame === "inertial" ? inertialAxes : lunarAxes(moonAt[i]!.posKm, moonAt[i]!.velKmPerSec);
    return project(pos[i]!, axes);
  }
  return {
    startS: 0, endS: END_S, times, events, propagationMs, diagnostics: result.diagnostics,
    deltaVMPerSec: closure.deltaVMPerSec, deltaVMagnitudeMPerSec: closure.deltaVMagnitudeMPerSec,
    stateAt, projectSample,
  };
}

export type FreeReturnDe440 = Awaited<ReturnType<typeof prepareFreeReturnDe440>>;

export function freeReturnDe440Timeline(fr: FreeReturnDe440, labels: Record<FreeReturnEventKind, string>, timeUnitS: number): TimelineTick[] {
  return fr.events.map((e) => ({ id: `de440-${e.kind}`, kind: e.kind, label: labels[e.kind], timeS: e.timeS, t: e.timeS / timeUnitS }));
}
