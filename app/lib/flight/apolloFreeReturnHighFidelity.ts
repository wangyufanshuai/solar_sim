import type { EphemerisEvaluator, Vec3 } from "../astro/contract";
import { DE440_GM } from "../astro/de440Constants";
import type { ApolloFreeReturnFixture } from "./apolloFreeReturn";
import { thirdBodyForceFromEphemeris } from "./ephemerisForces";
import type { IntegratedTrajectoryRequest } from "./spacecraftDynamics";

const earthRadiusM = 6_378_137;
const entryInterfaceRadiusM = (6_378.137 + 121.92) * 1000;
const toMeters = (value: readonly number[]): Vec3 => [value[0]! * 1000, value[1]! * 1000, value[2]! * 1000];
const subtract = (left: readonly number[], right: readonly number[]): Vec3 => [
  left[0]! - right[0]!, left[1]! - right[1]!, left[2]! - right[2]!,
];

function earthStateAtModelEpoch(replay: ApolloFreeReturnFixture): { positionKm: Vec3; velocityKmPerSec: Vec3 } {
  const [xAxis, yAxis] = replay.frame.axesAtOrientationEpoch;
  const earthRadius = replay.parameters.distanceKm * replay.primaries.earth[0]!;
  const rate = earthRadius / replay.parameters.timeUnitS;
  return {
    positionKm: [earthRadius * xAxis[0]!, earthRadius * xAxis[1]!, earthRadius * xAxis[2]!],
    velocityKmPerSec: [rate * yAxis[0]!, rate * yAxis[1]!, rate * yAxis[2]!],
  };
}

/** Convert the CR3BP barycentric first sample to an Earth-centred SI state. */
export function earthCenteredApolloInitialState(replay: ApolloFreeReturnFixture) {
  const sample = replay.samples[0];
  if (!sample) throw new RangeError("Apollo free-return replay has no initial sample");
  const earth = earthStateAtModelEpoch(replay);
  return {
    positionM: toMeters(subtract(sample.positionIcrfKm, earth.positionKm)),
    velocityMPerSec: toMeters(subtract(sample.velocityIcrfKmPerSec, earth.velocityKmPerSec)),
    massKg: 1,
  } as const;
}

/** Build a DE440-forced Earth-centred propagation request using the CR3BP TLI state. */
export function buildApolloFreeReturnHighFidelityRequest(
  replay: ApolloFreeReturnFixture,
  ephemeris: Pick<EphemerisEvaluator, "bodyState">,
): IntegratedTrajectoryRequest {
  const thirdBodies = [
    thirdBodyForceFromEphemeris(ephemeris, "moon", "earth", DE440_GM[301]!),
    thirdBodyForceFromEphemeris(ephemeris, "sun", "earth", DE440_GM[10]!),
  ];
  return {
    craftId: "apollo-free-return-de440-sensitivity",
    epochTdbSeconds: replay.frame.orientationEpochTdbSeconds,
    initialState: earthCenteredApolloInitialState(replay),
    sampleTimesS: replay.samples.map((sample) => sample.timeS),
    frame: "ICRF",
    origin: { bodyId: "earth" },
    model: {
      central: { muM3PerSec2: DE440_GM[399]!, radiusM: earthRadiusM },
      thirdBodies,
      dryMassKg: 1,
      thrust: () => ({ thrustN: [0, 0, 0], ispS: 1 }),
    },
    geometricEvents: [
      { kind: "periapsis", label: "earth-periapsis" },
      { kind: "sphere", label: "earth-interface-in", radiusM: entryInterfaceRadiusM, inwardOnly: true },
      { kind: "sphere", label: "earth-interface-out", radiusM: entryInterfaceRadiusM, inwardOnly: false },
    ],
    integrator: {
      maxStepS: 30,
      relativeTolerance: 2e-13,
      absoluteTolerance: [1e-5, 1e-5, 1e-5, 1e-8, 1e-8, 1e-8, 1e-8],
    },
  };
}
