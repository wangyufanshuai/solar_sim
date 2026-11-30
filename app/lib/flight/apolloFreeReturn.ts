import type { Vec3 } from "../astro/contract";
import {
  EARTH_MOON_CR3BP_PARAMETERS, EARTH_MOON_PRIMARY_POSITIONS, integrateCr3bp, sampleCr3bpState,
  type Cr3bpIcrfAxes, type Cr3bpState,
} from "./cr3bp";
import { solveLambert } from "./lambert";

const { distanceKm, timeUnitS, velocityUnitKmPerSec, earthMuKm3PerSec2, moonMuKm3PerSec2 } =
  EARTH_MOON_CR3BP_PARAMETERS;
const earthX = EARTH_MOON_PRIMARY_POSITIONS.earth[0];
const moonX = EARTH_MOON_PRIMARY_POSITIONS.moon[0];
const earthRadiusKm = 6_378.137;
const moonRadiusKm = 1_737.4;
const parkingAltitudeKm = 200;
const targets = {
  lunarPeriluneAltitudeKm: 250,
  vacuumEarthPerigeeAltitudeKm: 45,
  entryInterfaceAltitudeKm: 121.92, // Apollo's 400,000 ft, measured above this model's spherical Earth.
} as const;
const identityAxes: Cr3bpIcrfAxes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

export const APOLLO_FREE_RETURN_RADII_KM = { earth: earthRadiusKm, moon: moonRadiusKm } as const;

type EventState = { timeNormalized: number; state: Cr3bpState };

function altitudeKm(state: Cr3bpState, centerX: number, radiusKm: number): number {
  return distanceKm * Math.hypot(state[0] - centerX, state[1], state[2]) - radiusKm;
}

function earthRadialMotion([x, y, z, vx, vy, vz]: Cr3bpState): number {
  return (x - earthX) * vx + y * vy + z * vz;
}

function earthRelativeVelocity([x, y, , vx, vy, vz]: Cr3bpState): Vec3 {
  return [velocityUnitKmPerSec * (vx - y), velocityUnitKmPerSec * (vy + x - earthX), velocityUnitKmPerSec * vz];
}

function bracketRoot<T>(left: T, right: T, evaluate: (value: T) => number, middle: (a: T, b: T) => T, iterations: number): T {
  const start = evaluate(left);
  const end = evaluate(right);
  if (start === 0) return left;
  if (end === 0) return right;
  if (!(start * end < 0)) throw new RangeError("Free-return root is outside its bracket");
  for (let i = 0; i < iterations; i++) {
    const mid = middle(left, right);
    const value = evaluate(mid);
    if (value === 0) return mid;
    if ((value < 0) === (start < 0)) left = mid;
    else right = mid;
  }
  return middle(left, right);
}

function locateEvent(left: EventState, right: EventState, evaluate: (state: Cr3bpState) => number): EventState {
  return bracketRoot(left, right, sample => evaluate(sample.state), (a, b) => {
    const half = (b.timeNormalized - a.timeNormalized) / 2;
    return {
      timeNormalized: a.timeNormalized + half,
      state: integrateCr3bp(a.state, [0, half])[1]!,
    };
  }, 33);
}

function seedFlyby() {
  const departureDirectionRad = -167 * Math.PI / 180;
  const guessTimeS = 2.9 * 86_400;
  const moonAngle = guessTimeS / timeUnitS;
  const departureRadius = earthRadiusKm + parkingAltitudeKm;
  const periluneRadius = moonRadiusKm + targets.lunarPeriluneAltitudeKm;
  const aimRadius = distanceKm + periluneRadius;
  const lambert = solveLambert({
    r1Km: [departureRadius * Math.cos(departureDirectionRad), departureRadius * Math.sin(departureDirectionRad), 0],
    r2Km: [aimRadius * Math.cos(moonAngle), aimRadius * Math.sin(moonAngle), 0],
    tofS: guessTimeS, muKm3PerSec2: earthMuKm3PerSec2, motion: "retrograde",
  });
  const vMoon: Vec3 = [-velocityUnitKmPerSec * Math.sin(moonAngle), velocityUnitKmPerSec * Math.cos(moonAngle), 0];
  const vInfinity = Math.hypot(...lambert.v2KmPerSec.map((value, i) => value - vMoon[i]!));
  // Use the Lambert lunar-relative terminal speed as a patched-conic seed. The CR3BP shooting
  // then replaces this patched-conic approximation and supplies the actual departure velocity.
  const vPerilune = Math.hypot(vInfinity, Math.sqrt(2 * moonMuKm3PerSec2 / periluneRadius));
  return {
    transferTimeS: guessTimeS,
    transferAngleRad: lambert.transferAngleRad,
    departureVelocityKmPerSec: lambert.v1KmPerSec,
    lunarExcessSpeedKmPerSec: vInfinity,
    periluneVyNormalized: -vPerilune / velocityUnitKmPerSec - periluneRadius / distanceKm,
  };
}

function shootFromPerilune(vy: number) {
  const initial: Cr3bpState = [moonX + (moonRadiusKm + targets.lunarPeriluneAltitudeKm) / distanceKm, 0, 0, 0, vy, 0];
  const times = Array.from({ length: 76 }, (_, index) => index / 100);
  const states = integrateCr3bp(initial, times);
  const index = states.findIndex((state, i) => i > 0 && earthRadialMotion(states[i - 1]!) < 0 && earthRadialMotion(state) >= 0);
  if (index < 0) throw new RangeError("Free-return trial did not reach an Earth perigee");
  const perigee = locateEvent(
    { timeNormalized: times[index - 1]!, state: states[index - 1]! },
    { timeNormalized: times[index]!, state: states[index]! },
    earthRadialMotion,
  );
  return { initial, perigee, perigeeAltitudeKm: altitudeKm(perigee.state, earthX, earthRadiusKm) };
}

export function designApolloFreeReturn() {
  const lambertSeed = seedFlyby();
  const low = shootFromPerilune(lambertSeed.periluneVyNormalized - 0.02);
  const high = shootFromPerilune(lambertSeed.periluneVyNormalized + 0.02);
  const shot = bracketRoot(low, high, trial => trial.perigeeAltitudeKm - targets.vacuumEarthPerigeeAltitudeKm,
    (a, b) => shootFromPerilune((a.initial[4] + b.initial[4]) / 2), 30);
  const { initial, perigee } = shot;

  const earlyTime = perigee.timeNormalized - 0.01;
  const early = { timeNormalized: earlyTime, state: integrateCr3bp(initial, [0, earlyTime])[1]! };
  const reachAltitude = (heightKm: number) => (state: Cr3bpState) => altitudeKm(state, earthX, earthRadiusKm) - heightKm;
  const parkingCrossing = locateEvent(early, perigee, reachAltitude(parkingAltitudeKm));
  const inbound = locateEvent(early, perigee, reachAltitude(targets.entryInterfaceAltitudeKm));
  const lateTime = perigee.timeNormalized + 0.01;
  const late = { timeNormalized: lateTime, state: integrateCr3bp(perigee.state, [0, 0.01])[1]! };
  const outbound = locateEvent(perigee, late, reachAltitude(targets.entryInterfaceAltitudeKm));

  // The planar synodic equations admit time reversal (x,y,vx,vy) → (x,−y,−vx,vy).
  // The shoot starts at the far-side symmetry crossing y=vx=0. Reflect the inbound leg's
  // 200 km crossing to get the post-TLI launch state, then propagate continuously from there.
  const [x, y, , vx, vy] = parkingCrossing.state;
  const departure: Cr3bpState = [x, -y, 0, -vx, vy, 0];
  const postTliVelocity = earthRelativeVelocity(departure);
  const circularSpeed = Math.sqrt(earthMuKm3PerSec2 / (earthRadiusKm + parkingAltitudeKm));
  const angle = Math.atan2(-y, x - earthX);
  const parkingVelocity: Vec3 = [circularSpeed * Math.sin(angle), -circularSpeed * Math.cos(angle), 0];
  const deltaV: Vec3 = [postTliVelocity[0] - parkingVelocity[0], postTliVelocity[1] - parkingVelocity[1], 0];
  const offset = parkingCrossing.timeNormalized;
  return {
    initialState: departure,
    lambertSeed,
    target: targets,
    parkingAltitudeKm,
    burns: [{
      kind: "trans-lunar-injection", timeS: 0, deltaVModelInertialKmPerSec: deltaV,
      magnitudeKmPerSec: Math.hypot(...deltaV),
    }] as const,
    returnEarthPerigeeAltitudeKm: shot.perigeeAltitudeKm,
    timesNormalized: {
      perilune: offset,
      returnInbound: offset + inbound.timeNormalized,
      returnPerigee: offset + perigee.timeNormalized,
      returnOutbound: offset + outbound.timeNormalized,
    },
  };
}

export function simulateApolloFreeReturn(
  design = designApolloFreeReturn(),
  axes: Cr3bpIcrfAxes = identityAxes,
) {
  const { perilune, returnInbound, returnPerigee, returnOutbound } = design.timesNormalized;
  const eventTimes = [0, perilune, returnInbound, returnPerigee, returnOutbound];
  const cadenceS = 600;
  const times = new Set(eventTimes);
  const endS = returnOutbound * timeUnitS;
  for (let timeS = cadenceS; timeS < endS; timeS += cadenceS) times.add(timeS / timeUnitS);
  // Resolve rapid curvature near both primaries. Keep the short interface arc finer still.
  for (let timeS = 30; timeS <= 7_200; timeS += 30) times.add(timeS / timeUnitS);
  for (let dtS = -3600; dtS <= 3600; dtS += 30) times.add(perilune + dtS / timeUnitS);
  for (let dtS = -7_200; dtS < -600; dtS += 30) times.add(returnInbound + dtS / timeUnitS);
  for (let dtS = -600; returnInbound + dtS / timeUnitS < returnOutbound; dtS += 10) {
    times.add(returnInbound + dtS / timeUnitS);
  }
  const nodes = [...times].sort((a, b) => a - b);
  const states = integrateCr3bp(design.initialState, nodes);
  const samples = states.map((state, index) => ({
    ...sampleCr3bpState(state, nodes[index]!, axes),
    earthAltitudeKm: altitudeKm(state, earthX, earthRadiusKm),
    moonAltitudeKm: altitudeKm(state, moonX, moonRadiusKm),
  }));
  const names = ["tli", "lunar-perilune", "earth-interface-in", "earth-perigee", "earth-interface-out"] as const;
  const events = eventTimes.map((time, index) => {
    const sampleIndex = nodes.indexOf(time);
    return { kind: names[index]!, sampleIndex, timeS: samples[sampleIndex]!.timeS };
  });
  const parameter = samples.map(sample => sample.jacobiConstant);
  const inboundIndex = events[2]!.sampleIndex;
  const inboundState = states[inboundIndex]!;
  const inboundSpeedKmPerSec = Math.hypot(...earthRelativeVelocity(inboundState));
  const inboundRadiusNormalized = (samples[inboundIndex]!.earthAltitudeKm + earthRadiusKm) / distanceKm;
  const radialSpeed = velocityUnitKmPerSec * earthRadialMotion(inboundState) / inboundRadiusNormalized;
  return {
    samples,
    events,
    maxJacobiDrift: Math.max(...parameter) - Math.min(...parameter),
    moonPeriluneAltitudeKm: samples[events[1]!.sampleIndex]!.moonAltitudeKm,
    earthReturnAltitudeKm: samples[events[3]!.sampleIndex]!.earthAltitudeKm,
    returnWindow: {
      interfaceAltitudeKm: targets.entryInterfaceAltitudeKm,
      opensTimeS: returnInbound * timeUnitS,
      closesTimeS: returnOutbound * timeUnitS,
      inboundSpeedKmPerSec,
      inboundFlightPathAngleDeg: 180 / Math.PI * Math.asin(radialSpeed / inboundSpeedKmPerSec),
    },
  };
}

export interface ApolloFreeReturnFixture extends ReturnType<typeof simulateApolloFreeReturn> {
  readonly schema: "apollo-free-return";
  readonly frame: {
    readonly rotating: "earth-moon-synodic";
    readonly inertial: "ICRF";
    readonly origin: "model Earth–Moon barycenter";
    readonly orientationEpochTdbSeconds: number;
    readonly axesAtOrientationEpoch: Cr3bpIcrfAxes;
  };
  readonly units: {
    readonly timeS: "s from TLI";
    readonly positionRotatingNormalized: "DU";
    readonly velocityRotatingNormalized: "DU/TU";
    readonly positionIcrfKm: "km";
    readonly velocityIcrfKmPerSec: "km/s";
  };
  readonly primaries: typeof EARTH_MOON_PRIMARY_POSITIONS;
  readonly radiiKm: typeof APOLLO_FREE_RETURN_RADII_KM;
  readonly parameters: typeof EARTH_MOON_CR3BP_PARAMETERS;
  readonly scope: { readonly source: string; readonly reference: string; readonly orientation: string; readonly omissions: readonly string[] };
  readonly design: Pick<ReturnType<typeof designApolloFreeReturn>, "target" | "parkingAltitudeKm" | "burns" | "lambertSeed">;
}
