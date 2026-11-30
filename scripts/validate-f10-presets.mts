import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { TdbTime, TrajectorySample, Vec3 } from "../app/lib/astro/contract";
import type { ApolloFreeReturnFixture } from "../app/lib/flight/apolloFreeReturn";
import type { EarthMarsMissionDesign, EarthMarsLegId } from "../app/lib/flight/earthMarsMission";
import type { ImportedState } from "../app/lib/flight/importedEphemeris";
import type { MissionForceModel, MissionScript, MissionTimedSegment } from "../app/lib/flight/missionScript";

const require = createRequire(import.meta.url);
const ephemerisPath = process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { naifIdForBody } = require("../app/lib/astro/bodyCatalog.ts") as typeof import("../app/lib/astro/bodyCatalog");
const { transformInertialVector } = require("../app/lib/astro/frames.ts") as typeof import("../app/lib/astro/frames");
const { EARTH_MARS_FORCE_BODIES, EARTH_MARS_2028_VEHICLE, EARTH_MARS_2028_TARGET, propagateEarthMarsMission } =
  require("../app/lib/flight/earthMarsMission.ts") as typeof import("../app/lib/flight/earthMarsMission");
const { add, subtract, scale, norm, incomingBPlane } =
  require("../app/lib/flight/planetaryConics.ts") as typeof import("../app/lib/flight/planetaryConics");
const { mars2020Entry, mars2020ForecastEndTdbSeconds, marsEntryConditions } =
  require("../app/lib/flight/mars2020Navigation.ts") as typeof import("../app/lib/flight/mars2020Navigation");
const { missionEphemerisBodyIds, STANDARD_GRAVITY_M_PER_SEC2 } =
  require("../app/lib/flight/missionScript.ts") as typeof import("../app/lib/flight/missionScript");
const { runMissionScript } = require("../app/lib/flight/missionRuntime.ts") as typeof import("../app/lib/flight/missionRuntime");
const { integrateSpacecraftTrajectory } =
  require("../app/lib/flight/spacecraftDynamics.ts") as typeof import("../app/lib/flight/spacecraftDynamics");

const action = process.argv[2] ?? "--check";
assert.ok(action === "--write" || action === "--check", "Use --write or --check");
const project = new URL("../", import.meta.url);
const parseJson = <T,>(path: string): T => JSON.parse(readFileSync(new URL(path, project), "utf8"));
const kernel = parseDe440Kernel(readFileSync(ephemerisPath));
const tdb = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });
const originFor = (bodyId: string) => ({ bodyId });
const stateSI = (state: ImportedState, massKg: number) =>
  ({ positionM: scale(state.posKm, 1000), velocityMPerSec: scale(state.velKmPerSec, 1000), massKg });
const stateFromSample = ({ tdb, pos, vel }: TrajectorySample): ImportedState =>
  ({ tdb, posKm: pos, velKmPerSec: vel });
const gm = (body: string) => DE440_GM[naifIdForBody(body)]!;
const radiusM = { earth: EARTH_MARS_2028_TARGET.earthRadiusKm * 1000, sun: 695_700_000,
  "mars-barycenter": EARTH_MARS_2028_TARGET.marsRadiusKm * 1000 };
const earthMarsBodies = ["sun", ...EARTH_MARS_FORCE_BODIES];
const ephemerisFor = (script: MissionScript) => new De440Evaluator(kernel, {
  frame: script.frame, center: "SSB", bodyIds: missionEphemerisBodyIds(script),
  start: tdb(script.epochTdbS), end: tdb(script.epochTdbS + script.segments.at(-1)!.endS),
}, DE440S_METADATA.revision);
const forceModelFor = (body: keyof typeof radiusM): MissionForceModel => ({
  central: { muM3PerSec2: gm(body), radiusM: radiusM[body] },
  thirdBodies: earthMarsBodies.filter(other => other !== body).map(id => ({ id, muM3PerSec2: gm(id) })),
});

function savePreset(script: MissionScript) {
  const file = new URL("app/lib/flight/fixtures/f10-" + script.id + ".json", project);
  const text = JSON.stringify(script, (key, value: unknown) =>
    key === "sampleTimesS" ? JSON.stringify(value) : value, 2).replace(
      /"sampleTimesS": "(\[[0-9.,e+\-]+\])"/g, '"sampleTimesS": $1',
    ) + "\n";
  if (action === "--write") writeFileSync(file, text);
  else assert.equal(readFileSync(file, "utf8").replaceAll("\r\n", "\n"), text);
}

const apollo = parseJson<ApolloFreeReturnFixture>("app/lib/flight/fixtures/apollo-free-return.json");
const p = apollo.parameters;
const axes = apollo.frame.axesAtOrientationEpoch;
const earthDistance = p.distanceKm * apollo.primaries.earth[0];
function circularState(distanceKm: number, angle: number) {
  const [x, y] = axes;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const component = (i: 0 | 1 | 2) => distanceKm * (cos * x[i] + sin * y[i]);
  const rate = (i: 0 | 1 | 2) => distanceKm / p.timeUnitS * (-sin * x[i] + cos * y[i]);
  return { position: [component(0), component(1), component(2)] as const, velocity: [rate(0), rate(1), rate(2)] as const };
}
const apolloEarthState = (angle: number) => circularState(earthDistance, angle);
const tli = apollo.design.burns[0];
const deltaV = scale(add(scale(axes[0], tli.deltaVModelInertialKmPerSec[0]),
  scale(axes[1], tli.deltaVModelInertialKmPerSec[1])), 1000);
const apolloFirst = apollo.samples[0]!;
const apolloIspS = 450;
const apolloTimes = apollo.samples.map(sample => sample.timeS);
const apolloScript: MissionScript = {
  id: "apollo-free-return", revision: 1, epochTdbS: apollo.frame.orientationEpochTdbSeconds, frame: "ICRF",
  origin: originFor("earth"), spacecraft: { dryMassKg: 0.5 },
  initialState: { positionM: scale(subtract(apolloFirst.positionIcrfKm, apolloEarthState(0).position), 1000),
    velocityMPerSec: subtract(scale(subtract(apolloFirst.velocityIcrfKmPerSec, apolloEarthState(0).velocity), 1000), deltaV),
    massKg: Math.exp(norm(deltaV) / (apolloIspS * STANDARD_GRAVITY_M_PER_SEC2)) },
  forceModel: {
    central: { muM3PerSec2: p.earthMuKm3PerSec2 * 1e9, radiusM: apollo.radiiKm.earth * 1000,
      soiRadiusM: (apollo.radiiKm.earth + apollo.returnWindow.interfaceAltitudeKm) * 1000 },
    thirdBodies: [{ id: "moon", muM3PerSec2: p.moonMuKm3PerSec2 * 1e9 }],
    circularThirdBody: { id: "moon", distanceM: p.distanceKm * 1000, timeUnitS: p.timeUnitS, axes: [axes[0], axes[1]] },
  },
  integrator: { maxStepS: 60, relativeTolerance: 2e-13, absoluteTolerance: [1e-5, 1e-5, 1e-5, 1e-8, 1e-8, 1e-8, 1e-8] },
  segments: [{ id: "tli", kind: "impulsive-burn", endS: 0, deltaVMPerSec: deltaV, ispS: apolloIspS },
    { id: "free-return", kind: "propagate", endS: apolloTimes.at(-1)!, sampleTimesS: apolloTimes }],
};
const apolloRun = await runMissionScript(apolloScript);
// The F7 archive was integrated in the normalized rotating frame. Its original SI inertial
// reference has the same right-hand side as the script and is the migration baseline.
const apolloReference = integrateSpacecraftTrajectory({
  craftId: apolloScript.id, epochTdbSeconds: 0, frame: "ICRF", origin: apolloScript.origin,
  initialState: { ...apolloScript.initialState, massKg: 1,
    velocityMPerSec: scale(subtract(apolloFirst.velocityIcrfKmPerSec, apolloEarthState(0).velocity), 1000) },
  model: {
    central: apolloScript.forceModel.central,
    thirdBodies: [{ id: "moon", muM3PerSec2: p.moonMuKm3PerSec2 * 1e9, stateAt: time => {
      const moon = circularState(p.distanceKm, time / p.timeUnitS);
      return { positionM: scale(moon.position, 1000), velocityMPerSec: scale(moon.velocity, 1000) };
    } }],
    dryMassKg: 1, thrust: () => ({ thrustN: [0, 0, 0], ispS: 0 }),
  },
  sampleTimesS: apolloTimes, integrator: apolloScript.integrator,
});
let apolloPositionM = 0, apolloVelocityMPerSec = 0, rotatingPositionM = 0;
for (const [index, sample] of apolloRun.segments[1]!.trajectory.samples.entries()) {
  const reference = apollo.samples[index]!;
  const inertial = apolloReference.trajectory.samples[index]!;
  const earth = apolloEarthState(reference.timeNormalized);
  assert.equal(sample.tdb.secondsSinceJ2000, apolloScript.epochTdbS + reference.timeS);
  apolloPositionM = Math.max(apolloPositionM, 1000 * norm(subtract(sample.pos, inertial.pos)));
  apolloVelocityMPerSec = Math.max(apolloVelocityMPerSec, 1000 * norm(subtract(sample.vel, inertial.vel)));
  rotatingPositionM = Math.max(rotatingPositionM, 1000 * norm(subtract(add(sample.pos, earth.position), reference.positionIcrfKm)));
}
assert.ok(apolloPositionM < 0.001 && apolloVelocityMPerSec < 1e-6,
  "Free-return parity error " + JSON.stringify({ apolloPositionM, apolloVelocityMPerSec }));
assert.ok(rotatingPositionM < 0.1);
savePreset(apolloScript);

const transfer = parseJson<{ design: EarthMarsMissionDesign; legs: { id: EarthMarsLegId;
  trajectory: { samples: readonly TrajectorySample[] } }[] }>("app/lib/flight/fixtures/earth-mars-2028.json");
const { design } = transfer;
const vehicle = EARTH_MARS_2028_VEHICLE;
const transferEpoch = design.departureTdbS;
const centers = ["earth", "sun", "mars-barycenter", "mars-barycenter", "mars-barycenter"] as const;
const maxStepsS = [1800, 21600, 1800, 12, 120] as const;
const transferSegments = transfer.legs.map(({ id, trajectory }, index): MissionTimedSegment => {
  const [first, last] = [trajectory.samples[0]!.tdb.secondsSinceJ2000, trajectory.samples.at(-1)!.tdb.secondsSinceJ2000];
  const center = centers[index]!;
  const common = { id, endS: last - transferEpoch, origin: originFor(center), forceModel: forceModelFor(center),
    integrator: { maxStepS: maxStepsS[index]!, relativeTolerance: 3e-13,
      absoluteTolerance: [1e-4, 1e-4, 1e-4, 1e-9, 1e-9, 1e-9, 1e-8] },
    sampleTimesS: trajectory.samples.map(sample => sample.tdb.secondsSinceJ2000 - first), attitude: "velocity" as const };
  if (id === "earth-departure") return { ...common, kind: "finite-burn", cutoffS: design.earthBurnEndTdbS - transferEpoch,
    thrustN: [design.earthThrustN, 0, 0], steering: "prograde", ispS: vehicle.earthIspS };
  if (id === "mars-capture") return { ...common, kind: "finite-burn",
    thrustN: [vehicle.marsThrustN, 0, 0], steering: "retrograde", ispS: vehicle.marsIspS };
  return { ...common, kind: "propagate" };
});
const transferScript: MissionScript = {
  id: "earth-mars-2028", revision: 1, epochTdbS: transferEpoch, frame: "ICRF", origin: originFor("earth"),
  spacecraft: { dryMassKg: vehicle.dryMassKg }, initialState: design.parkingStateEarthCentered,
  forceModel: forceModelFor("earth"), segments: transferSegments,
};
const transferEphemeris = ephemerisFor(transferScript);
const transferRun = await runMissionScript(transferScript, { ephemeris: transferEphemeris });
const legacy = propagateEarthMarsMission(transferEphemeris, design);
let transferPositionM = 0, transferVelocityMPerSec = 0, transferMassKg = 0;
for (const [index, segment] of transferRun.segments.entries()) {
  const previous = legacy.legs[index]!;
  assert.equal(segment.id, previous.id);
  assert.deepEqual(segment.trajectory.origin, previous.trajectory.origin);
  assert.equal(segment.trajectory.samples.length, previous.trajectory.samples.length);
  for (const [i, sample] of segment.trajectory.samples.entries()) {
    const ref = previous.trajectory.samples[i]!;
    assert.deepEqual(sample.tdb, ref.tdb);
    transferPositionM = Math.max(transferPositionM, 1000 * norm(subtract(sample.pos, ref.pos)));
    transferVelocityMPerSec = Math.max(transferVelocityMPerSec, 1000 * norm(subtract(sample.vel, ref.vel)));
    transferMassKg = Math.max(transferMassKg, Math.abs(sample.massKg - ref.massKg));
  }
}
assert.ok(transferPositionM < 0.001 && transferVelocityMPerSec < 1e-6 && transferMassKg < 1e-8,
  "Five-leg parity error " + JSON.stringify({ transferPositionM, transferVelocityMPerSec, transferMassKg }));
savePreset(transferScript);

type TcmReport = { benchmark: {
  cruise: { radiationM2PerKg: number };
  propellant: { initialWetMassKg: number; hypotheticalCruisePropellantKg: number; ispS: number };
  maneuvers: { id: string; before: ImportedState; massBeforeKg: number; reconstructedImpulse: {
    epoch: TdbTime; post: ImportedState; deltaVelocityKmPerSec: Vec3;
    forecast: { bPlane: { tdb: TdbTime; bDotTKm: number; bDotRKm: number }; entry: ReturnType<typeof marsEntryConditions> };
  } }[];
} };
const { benchmark } = parseJson<TcmReport>("docs/handoff/mars2020-navigation-report.json");
const { before, massBeforeKg, reconstructedImpulse } = benchmark.maneuvers.find(item => item.id === "TCM-3")!;
const { forecast, post, epoch: impulse, deltaVelocityKmPerSec } = reconstructedImpulse;
const tcmEpoch = before.tdb.secondsSinceJ2000;
const offset = (time: TdbTime) => time.secondsSinceJ2000 - tcmEpoch;
const marsId = "mars-barycenter";
const radiation = benchmark.cruise.radiationM2PerKg;
const cruiseForce = forceModelFor("sun");
const terminalForce = forceModelFor(marsId);
const dryMassKg = benchmark.propellant.initialWetMassKg - benchmark.propellant.hypotheticalCruisePropellantKg;
const terminalDuration = mars2020ForecastEndTdbSeconds - forecast.bPlane.tdb.secondsSinceJ2000;
const tcmScript: MissionScript = {
  id: "mars2020-tcm3", revision: 1, epochTdbS: tcmEpoch, origin: originFor("sun"), frame: "ICRF",
  spacecraft: { dryMassKg }, initialState: stateSI(before, massBeforeKg),
  forceModel: { ...cruiseForce, central: { ...cruiseForce.central,
    muM3PerSec2: gm("sun") - 1361 / 299_792_458 * 149_597_870_700 ** 2 * radiation } },
  integrator: { maxStepS: 600, relativeTolerance: 3e-13 },
  segments: [
    { id: "pre-tcm3", kind: "propagate", endS: offset(impulse), sampleStepS: offset(impulse) },
    { id: "tcm3", kind: "impulsive-burn", endS: offset(impulse), deltaVMPerSec: scale(deltaVelocityKmPerSec, 1000),
      ispS: benchmark.propellant.ispS },
    { id: "post-tcm3", kind: "propagate", endS: offset(post.tdb), sampleStepS: post.tdb.secondsSinceJ2000 - impulse.secondsSinceJ2000 },
    { id: "heliocentric-cruise", kind: "propagate", endS: offset(forecast.bPlane.tdb),
      sampleStepS: forecast.bPlane.tdb.secondsSinceJ2000 - post.tdb.secondsSinceJ2000,
      integrator: { maxStepS: 21600, relativeTolerance: 3e-13 } },
    { id: "mars-approach", kind: "propagate", endS: mars2020ForecastEndTdbSeconds - tcmEpoch, origin: originFor(marsId),
      integrator: { maxStepS: 240, relativeTolerance: 3e-13 }, sampleStepS: 1200,
      forceModel: { ...terminalForce, central: { ...terminalForce.central, soiRadiusM: mars2020Entry.radiusKm * 1e3 },
        // The published fit uses a fixed effective Cr*A/m. Rescale area to the fixed post-impulse mass.
        radiationPressure: { areaM2: radiation * massBeforeKg * Math.exp(
          -1000 * norm(deltaVelocityKmPerSec) / (benchmark.propellant.ispS * STANDARD_GRAVITY_M_PER_SEC2)) } } },
  ],
};
assert.ok(terminalDuration > 0);
const tcmEphemeris = ephemerisFor(tcmScript);
const tcmRun = await runMissionScript(tcmScript, { ephemeris: tcmEphemeris });
const tcmPost = tcmRun.segments[2]!.trajectory.samples.at(-1)!;
const tcmPositionM = 1000 * norm(subtract(tcmPost.pos, post.posKm));
const tcmVelocityMPerSec = 1000 * norm(subtract(tcmPost.vel, post.velKmPerSec));
const approach = tcmRun.segments.at(-1)!.trajectory;
const bPlane = incomingBPlane(approach.samples[0]!.pos, approach.samples[0]!.vel, gm(marsId) / 1e9,
  transformInertialVector([0, 0, 1], "ECLIPJ2000", "ICRF"));
const tcmBPlaneM = 1000 * Math.hypot(bPlane.bDotTKm - forecast.bPlane.bDotTKm, bPlane.bDotRKm - forecast.bPlane.bDotRKm);
const entry = approach.events.find(event => event.kind === "soi")!;
const tcmEntryS = Math.abs(entry.tdb.secondsSinceJ2000 - forecast.entry.tdb.secondsSinceJ2000);
assert.ok(tcmPositionM < 0.001 && tcmVelocityMPerSec < 1e-6 && tcmBPlaneM < 0.001 && tcmEntryS < 1e-5,
  "TCM-3 parity error " + JSON.stringify({ tcmPositionM, tcmVelocityMPerSec, tcmBPlaneM, tcmEntryS }));
const entryPrevious = approach.samples.findLast(sample => sample.tdb.secondsSinceJ2000 < entry.tdb.secondsSinceJ2000)!;
const entryArc = await runMissionScript({
  ...tcmScript, epochTdbS: entryPrevious.tdb.secondsSinceJ2000, origin: originFor(marsId),
  initialState: stateSI(stateFromSample(entryPrevious), entryPrevious.massKg),
  forceModel: (tcmScript.segments.at(-1)! as MissionTimedSegment).forceModel!,
  integrator: { maxStepS: 20, relativeTolerance: 3e-13 },
  segments: [{ id: "entry-root", kind: "propagate", endS: entry.tdb.secondsSinceJ2000 - entryPrevious.tdb.secondsSinceJ2000,
    sampleStepS: 1200 }],
}, { ephemeris: tcmEphemeris });
const entryState = marsEntryConditions(stateFromSample(entryArc.segments[0]!.trajectory.samples.at(-1)!));
const tcmEntryPositionM = 1000 * norm(subtract(entryState.posKm, forecast.entry.posKm));
assert.ok(tcmEntryPositionM < 0.001, "TCM-3 entry position parity error " + tcmEntryPositionM);
savePreset(tcmScript);

console.log(JSON.stringify({
  apollo: { samples: apolloTimes.length, inertialPositionM: apolloPositionM, inertialVelocityMPerSec: apolloVelocityMPerSec,
    rotatingPositionM },
  earthMars2028: { samples: transferRun.segments.reduce((n, leg) => n + leg.trajectory.samples.length, 0),
    positionM: transferPositionM, velocityMPerSec: transferVelocityMPerSec, massKg: transferMassKg },
  mars2020Tcm3: { postImpulsePositionM: tcmPositionM, postImpulseVelocityMPerSec: tcmVelocityMPerSec,
    bPlaneM: tcmBPlaneM, entryS: tcmEntryS, entryPositionM: tcmEntryPositionM },
}, null, 2));
