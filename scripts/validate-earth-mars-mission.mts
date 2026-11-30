import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { TdbTime, TrajectorySample } from "../app/lib/astro/contract";
import type { EarthMarsLegId } from "../app/lib/flight/earthMarsMission";

const require = createRequire(import.meta.url);
const { naifIdForBody } = require("../app/lib/astro/bodyCatalog.ts") as typeof import("../app/lib/astro/bodyCatalog");
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { importEpoch } = require("../app/lib/flight/importTime.ts") as typeof import("../app/lib/flight/importTime");
const { rotateByQuaternion } = require("../app/lib/flight/attitude.ts") as typeof import("../app/lib/flight/attitude");
const { add, boundOrbitElements, dot, norm, subtract, unit } = require("../app/lib/flight/planetaryConics.ts") as typeof import("../app/lib/flight/planetaryConics");
const {
  EARTH_MARS_FORCE_BODIES, EARTH_MARS_2028_TARGET, EARTH_MARS_2028_VEHICLE,
  designEarthMarsMission, propagateEarthMarsMission,
} = require("../app/lib/flight/earthMarsMission.ts") as typeof import("../app/lib/flight/earthMarsMission");

const action = process.argv[2] ?? "--check";
assert.ok(["--write", "--check"].includes(action), "Use --write or --check");
const root = resolve(import.meta.dirname, "..");
const target = EARTH_MARS_2028_TARGET;
const vehicle = EARTH_MARS_2028_VEHICLE;
const departureLabel = "2028-11-30T00:00:00Z";
const nominalArrivalLabel = "2029-10-16T00:00:00Z";
const departure = importEpoch(departureLabel, "UTC");
const nominalArrival = importEpoch(nominalArrivalLabel, "UTC");
const day = 86_400;
const bodyIds = ["sun", ...EARTH_MARS_FORCE_BODIES];
const sourcePath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const source = readFileSync(sourcePath);
const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const ephemerisSha256 = sha256(source);
const evaluator = new De440Evaluator(parseDe440Kernel(source), {
  start: departure, end: { ...nominalArrival, secondsSinceJ2000: nominalArrival.secondsSinceJ2000 + 3 * day },
  bodyIds, frame: "ICRF", center: { bodyId: "sun" },
}, ephemerisSha256);

const calibration = designEarthMarsMission(evaluator, departure.secondsSinceJ2000, nominalArrival.secondsSinceJ2000);
const { design } = calibration;
const run = propagateEarthMarsMission(evaluator, design);
const tight = propagateEarthMarsMission(evaluator, design, true);

function bodyIdOf(trajectory: (typeof run.legs)[number]["trajectory"]) {
  assert.notEqual(trajectory.origin, "SSB");
  if (trajectory.origin === "SSB") throw new RangeError("Missing mission centre");
  return trajectory.origin.bodyId;
}

function maxGap(rows: readonly TrajectorySample[], gap: (sample: TrajectorySample, i: number) => number) {
  let value = -Infinity;
  let index = -1;
  for (const [i, sample] of rows.entries()) {
    const difference = gap(sample, i);
    if (difference > value) { value = difference; index = i; }
  }
  return { value, index, tdbSecondsSinceJ2000: rows[index]!.tdb.secondsSinceJ2000 };
}

const convergence = run.legs.map(({ id, trajectory, diagnostics }, i) => {
  const comparison = tight.legs[i]!;
  assert.equal(id, comparison.id);
  for (const [j, sample] of trajectory.samples.entries()) {
    assert.deepEqual(sample.tdb, comparison.trajectory.samples[j]!.tdb);
    assert.ok(sample.massKg > vehicle.dryMassKg);
    if (norm(sample.thrustN) > 0) {
      assert.ok(dot(unit(sample.thrustN), rotateByQuaternion(sample.attitude, [1, 0, 0])) > 1 - 1e-12);
    }
  }
  return {
    id, center: bodyIdOf(trajectory), samples: trajectory.samples.length, diagnostics,
    tighterDiagnostics: comparison.diagnostics,
    positionKm: maxGap(trajectory.samples, (sample, j) => norm(subtract(sample.pos, comparison.trajectory.samples[j]!.pos))),
    velocityKmPerSec: maxGap(trajectory.samples, (sample, j) => norm(subtract(sample.vel, comparison.trajectory.samples[j]!.vel))),
    massKg: maxGap(trajectory.samples, (sample, j) => Math.abs(sample.massKg - comparison.trajectory.samples[j]!.massKg)),
  };
});

const joins = run.legs.slice(1).map(({ id, trajectory }, i) => {
  const previous = run.legs[i]!.trajectory;
  const start = trajectory.samples[0]!;
  const end = previous.samples.at(-1)!;
  assert.deepEqual(start.tdb, end.tdb);
  const center = bodyIdOf(trajectory);
  const from = bodyIdOf(previous);
  const offset = from === center ? undefined : evaluator.bodyState(from, start.tdb, "ICRF", { bodyId: center });
  return {
    enteringLeg: id,
    tdbSecondsSinceJ2000: start.tdb.secondsSinceJ2000,
    positionKm: norm(subtract(start.pos, offset ? add(end.pos, offset.posKm) : end.pos)),
    velocityKmPerSec: norm(subtract(start.vel, offset ? add(end.vel, offset.velKmPerSec) : end.vel)),
    massKg: Math.abs(start.massKg - end.massKg),
  };
});

const referenceInput = {
  design,
  bodies: bodyIds.map(id => ({ naifId: naifIdForBody(id), gmKm3PerSec2: DE440_GM[naifIdForBody(id)]! / 1e9 })),
  burns: {
    earth: { direction: 1, thrustN: design.earthThrustN, ispS: vehicle.earthIspS },
    mars: { direction: -1, thrustN: vehicle.marsThrustN, ispS: vehicle.marsIspS },
  },
  legs: run.legs.map(({ id, trajectory }) => ({
    id, naifId: naifIdForBody(bodyIdOf(trajectory)),
    rows: trajectory.samples.map(sample => [sample.tdb.secondsSinceJ2000, ...sample.pos, ...sample.vel, sample.massKg]),
  })),
};
const referenceProcess = spawnSync(process.env.SOLAR_SIM_PYTHON ?? "python", [
  join(root, "scripts/validate-earth-mars-mission-reference.py"),
  "--library", resolve(process.env.SOLAR_SIM_CSPICE_DLL ?? "D:/SolarSimData/reference/cspice/cspice.dll"),
  "--kernel", sourcePath,
], { input: JSON.stringify(referenceInput), encoding: "utf8", timeout: 300_000, maxBuffer: 1024 * 1024 });
assert.ifError(referenceProcess.error);
assert.equal(referenceProcess.status, 0, referenceProcess.stderr);
type Gap = ReturnType<typeof maxGap>;
type Gaps = { positionKm: Gap; velocityKmPerSec: Gap; massKg: Gap };
const reference = JSON.parse(referenceProcess.stdout) as {
  scipyVersion: string;
  legs: { id: EarthMarsLegId; independentLeg: Gaps; continuousFromParkingOrbit: Gaps }[];
  referenceInsertion: { periapsisRadiusKm: number; apoapsisRadiusKm: number; semimajorAxisKm: number; eccentricity: number };
  frameSwitches: { enteringLeg: EarthMarsLegId; tdbSecondsSinceJ2000: number; differentialAccelerationMPerSec2: number }[];
};

const earth = run.legs[0]!.trajectory.samples;
const parking = boundOrbitElements(earth[0]!.pos, earth[0]!.vel, DE440_GM[399]! / 1e9);
assert.ok(parking.eccentricity < 1e-12 && Math.abs(parking.semimajorAxisKm - target.earthRadiusKm - target.parkingAltitudeKm) < 1e-9);
const injected = earth.find(sample => sample.tdb.secondsSinceJ2000 === design.earthBurnEndTdbS)!;
const capture = run.legs[3]!.trajectory.samples;
const captured = capture.at(-1)!;
const orbit = run.legs[4]!.trajectory.samples;
const periapsisAltitudeKm = run.insertionElements.periapsisRadiusKm - target.marsRadiusKm;
const apoapsisAltitudeKm = run.insertionElements.apoapsisRadiusKm - target.marsRadiusKm;
const designSemimajorAxis = target.marsRadiusKm + (target.periapsisAltitudeKm + target.apoapsisAltitudeKm) / 2;
const designEccentricity = (target.apoapsisAltitudeKm - target.periapsisAltitudeKm) / (2 * designSemimajorAxis);
const insertionVsDesign = {
  periapsisAltitudeKm: periapsisAltitudeKm - target.periapsisAltitudeKm,
  apoapsisAltitudeKm: apoapsisAltitudeKm - target.apoapsisAltitudeKm,
  semimajorAxisKm: run.insertionElements.semimajorAxisKm - designSemimajorAxis,
  eccentricity: run.insertionElements.eccentricity - designEccentricity,
};
const referenceInsertionVsDesign = {
  periapsisAltitudeKm: reference.referenceInsertion.periapsisRadiusKm - target.marsRadiusKm - target.periapsisAltitudeKm,
  apoapsisAltitudeKm: reference.referenceInsertion.apoapsisRadiusKm - target.marsRadiusKm - target.apoapsisAltitudeKm,
  semimajorAxisKm: reference.referenceInsertion.semimajorAxisKm - designSemimajorAxis,
  eccentricity: reference.referenceInsertion.eccentricity - designEccentricity,
};
const rp = calibration.aimPeriapsisRadiusKm;
const vInfinity = run.bPlane.excessSpeedKmPerSec;
const bTargetKm = rp * Math.sqrt(1 + 2 * DE440_GM[4]! / 1e9 / (rp * vInfinity ** 2));
const bPlaneVsTarget = {
  bDotTKm: run.bPlane.bDotTKm - bTargetKm,
  bDotRKm: run.bPlane.bDotRKm,
  conicPeriapsisTimeS: run.bPlane.tdb.secondsSinceJ2000 + run.bPlane.secondsToPeriapsis - nominalArrival.secondsSinceJ2000,
};
const orbitClosure = {
  positionKm: norm(subtract(orbit[0]!.pos, orbit.at(-1)!.pos)),
  velocityKmPerSec: norm(subtract(orbit[0]!.vel, orbit.at(-1)!.vel)),
};
const burns = {
  departure: {
    durationS: design.earthBurnEndTdbS - design.departureTdbS,
    propellantKg: earth[0]!.massKg - injected.massKg,
    idealDeltaVKmPerSec: vehicle.earthIspS * 9.80665 * Math.log(earth[0]!.massKg / injected.massKg) / 1e3,
  },
  capture: {
    durationS: design.captureEndTdbS - design.captureStartTdbS,
    propellantKg: capture[0]!.massKg - captured.massKg,
    idealDeltaVKmPerSec: vehicle.marsIspS * 9.80665 * Math.log(capture[0]!.massKg / captured.massKg) / 1e3,
  },
};
assert.equal(norm(injected.thrustN), 0, "Injection cutoff is an explicit sample");
assert.equal(norm(captured.thrustN), 0, "Capture cutoff is an explicit sample");
assert.ok(Math.abs(burns.departure.propellantKg - design.earthThrustN * burns.departure.durationS / (9.80665 * vehicle.earthIspS)) < 1e-6);
assert.ok(Math.abs(burns.capture.propellantKg - vehicle.marsThrustN * burns.capture.durationS / (9.80665 * vehicle.marsIspS)) < 1e-6);

const limits = {
  maxReferenceInsertionRadiusErrorKm: 0.005,
  maxBPlanePeriapsisTimeErrorS: 0.001,
  maxPropagationPositionKm: 0.02,
  maxPropagationVelocityKmPerSec: 0.00002,
  maxPropagationMassKg: 1e-5,
  maxHandoffPositionKm: 1e-7,
  maxHandoffVelocityKmPerSec: 1e-10,
  maxHandoffAccelerationMPerSec2: 1e-6,
  maxInsertionRadiusErrorKm: 0.001,
  maxBPlaneErrorKm: 0.001,
  maxOrbitReturnPositionKm: 1,
};
console.log(JSON.stringify({
  insertionVsDesign, bPlaneVsTarget, orbitClosure,
  peakReferencePositionErrorM: Math.max(...reference.legs.map(leg => leg.continuousFromParkingOrbit.positionKm.value)) * 1e3,
}));
assert.equal(run.legs.length, reference.legs.length);
for (const [i, checked] of convergence.entries()) {
  const test = reference.legs[i]!;
  assert.equal(checked.id, test.id);
  for (const errors of [checked, test.independentLeg, test.continuousFromParkingOrbit]) {
    assert.ok(errors.positionKm.value < limits.maxPropagationPositionKm, checked.id + " position error");
    assert.ok(errors.velocityKmPerSec.value < limits.maxPropagationVelocityKmPerSec, checked.id + " velocity error");
    assert.ok(errors.massKg.value < limits.maxPropagationMassKg, checked.id + " mass error");
  }
}
for (const join of joins) {
  assert.ok(join.positionKm < limits.maxHandoffPositionKm && join.velocityKmPerSec < limits.maxHandoffVelocityKmPerSec);
  assert.equal(join.massKg, 0);
}
assert.equal(reference.frameSwitches.length, 2);
for (const entry of reference.frameSwitches) {
  assert.ok(entry.differentialAccelerationMPerSec2 < limits.maxHandoffAccelerationMPerSec2);
}
assert.ok(Math.abs(insertionVsDesign.periapsisAltitudeKm) < limits.maxInsertionRadiusErrorKm);
assert.ok(Math.abs(insertionVsDesign.apoapsisAltitudeKm) < limits.maxInsertionRadiusErrorKm);
assert.ok(Math.abs(referenceInsertionVsDesign.periapsisAltitudeKm) < limits.maxReferenceInsertionRadiusErrorKm);
assert.ok(Math.abs(referenceInsertionVsDesign.apoapsisAltitudeKm) < limits.maxReferenceInsertionRadiusErrorKm);
assert.ok(Math.abs(bPlaneVsTarget.bDotTKm) < limits.maxBPlaneErrorKm && Math.abs(bPlaneVsTarget.bDotRKm) < limits.maxBPlaneErrorKm);
assert.ok(Math.abs(bPlaneVsTarget.conicPeriapsisTimeS) < limits.maxBPlanePeriapsisTimeErrorS);
assert.ok(orbitClosure.positionKm < limits.maxOrbitReturnPositionKm);

const minSampledAltitude = (rows: readonly TrajectorySample[], radiusKm: number) => Math.min(...rows.map(sample => norm(sample.pos) - radiusKm));
const earthMinSampledAltitudeKm = minSampledAltitude(earth, target.earthRadiusKm);
const marsMinSampledAltitudeKm = Math.min(...run.legs.slice(2).map(leg => minSampledAltitude(leg.trajectory.samples, target.marsRadiusKm)));
assert.ok(Math.abs(earthMinSampledAltitudeKm - target.parkingAltitudeKm) < 0.01);
assert.ok(marsMinSampledAltitudeKm > 200);
const epoch = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });
const replay = {
  craftId: "earth-mars-2028", kind: "hypothetical-mission-design",
  provenance: { ephemeris: "DE440s", ephemerisSha256, frame: "ICRF", timeScale: "TDB",
    marsCenter: "Mars system barycenter", occultationsIncluded: false },
  target, vehicle, design,
  milestones: [
    { kind: "departure-ignition", tdb: epoch(design.departureTdbS), legId: "earth-departure" },
    { kind: "departure-cutoff", tdb: epoch(design.earthBurnEndTdbS), legId: "earth-departure" },
    { kind: "cruise-start", tdb: epoch(design.cruiseStartTdbS), legId: "cruise" },
    { kind: "b-plane-estimate", tdb: run.bPlane.tdb, legId: "mars-approach" },
    { kind: "capture-ignition", tdb: epoch(design.captureStartTdbS), legId: "mars-capture" },
    { kind: "capture-cutoff", tdb: epoch(design.captureEndTdbS), legId: "mars-orbit" },
    { kind: "one-design-period", tdb: epoch(design.orbitEndTdbS), legId: "mars-orbit" },
  ],
  bPlane: run.bPlane,
  insertionElements: run.insertionElements,
  legs: run.legs.map(({ id, trajectory }, i) => ({
    id, trajectory: { ...trajectory, provenance: {
      ...trajectory.provenance, errorVsRefKm: reference.legs[i]!.continuousFromParkingOrbit.positionKm.value,
    } },
  })),
};

const replayJson = JSON.stringify(replay) + "\n";
const report = {
  ephemerisSha256, fixtureSha256: sha256(replayJson), fixtureBytes: Buffer.byteLength(replayJson),
  window: { departureLabel, nominalArrivalLabel, departure, nominalArrival },
  limits, calibration,
  departureC3Km2PerSec2: run.departureC3Km2PerSec2,
  bPlane: run.bPlane, bPlaneVsTarget, burns,
  earthMinSampledAltitudeKm, marsMinSampledAltitudeKm, massAfterCaptureKg: captured.massKg,
  dryMassKg: vehicle.dryMassKg, parking, insertionVsDesign, referenceInsertionVsDesign, insertionElements: run.insertionElements,
  onePeriodLaterElements: run.onePeriodLaterElements, orbitClosure, joins, convergence, reference,
};
const fixturePath = join(root, "app/lib/flight/fixtures/earth-mars-2028.json");
const reportPath = join(root, "docs/handoff/f8-earth-mars-2028-report.json");
if (action === "--write") {
  writeFileSync(fixturePath, replayJson, "utf8");
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", "utf8");
} else {
  assert.equal(readFileSync(fixturePath, "utf8"), replayJson, "Mission data differ from the checked-in fixture");
  const previous = JSON.parse(readFileSync(reportPath, "utf8")) as { fixtureSha256: string };
  assert.equal(previous.fixtureSha256, report.fixtureSha256, "Mission report does not match the fixture");
}
console.log(JSON.stringify({ action, fixtureBytes: report.fixtureBytes, samples: convergence.map(leg => leg.samples), fixtureSha256: report.fixtureSha256 }));
