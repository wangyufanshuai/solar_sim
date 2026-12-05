import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { thirdBodyForceFromEphemeris } = require("../app/lib/flight/ephemerisForces.ts") as typeof import("../app/lib/flight/ephemerisForces");
const { integrateSpacecraftTrajectory } = require("../app/lib/flight/spacecraftDynamics.ts") as typeof import("../app/lib/flight/spacecraftDynamics");

const root = resolve(import.meta.dirname, "..");
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ?? join(
  process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris",
  "de440s.bsp",
));
const isolatedReportPath = join(root, "docs/handoff/s8-mercury-perihelion-1pn-report.json");
const reportPath = join(root, "docs/handoff/s8-mercury-perihelion-de440-report.json");
const epochTdbSeconds = 0;
const durationS = 36_525 * 86_400;
const dayS = 86_400;
const speedOfLightMPerSec = 299_792_458;
const radiansToArcsec = 180 * 3_600 / Math.PI;
const kernelBytes = readFileSync(kernelPath);
const kernelSha256 = createHash("sha256").update(kernelBytes).digest("hex");
const isolatedReportText = readFileSync(isolatedReportPath, "utf8").replaceAll("\r\n", "\n");
const isolatedReport = JSON.parse(isolatedReportText) as {
  precessionArcsecPerJulianCentury: { newtonian: number; schwarzschild1PN: number; closedForm: number };
};
const kernel = parseDe440Kernel(kernelBytes);
const bodyIds = [
  "sun", "mercury", "venus-barycenter", "earth", "moon", "mars-barycenter", "jupiter-barycenter", "saturn-barycenter", "uranus-barycenter", "neptune-barycenter", "pluto-barycenter",
] as const;
const evaluator = new De440Evaluator(kernel, {
  start: { scale: "TDB", secondsSinceJ2000: epochTdbSeconds },
  end: { scale: "TDB", secondsSinceJ2000: durationS },
  bodyIds,
  frame: "ICRF",
  center: { bodyId: "sun" },
}, "de440s-2020-12-21");
const mercury = evaluator.bodyState("mercury", { scale: "TDB", secondsSinceJ2000: epochTdbSeconds }, "ICRF", { bodyId: "sun" });
const muSun = DE440_GM[10]!;
const initialState = {
  positionM: mercury.posKm.map((value) => value * 1000) as [number, number, number],
  velocityMPerSec: mercury.velKmPerSec.map((value) => value * 1000) as [number, number, number],
  massKg: 1,
};
const thirdBodyDefinitions = [
  ["venus-barycenter", 2], ["earth", 399], ["moon", 301], ["mars-barycenter", 4],
  ["jupiter-barycenter", 5], ["saturn-barycenter", 6], ["uranus-barycenter", 7], ["neptune-barycenter", 8], ["pluto-barycenter", 9],
] as const;
const thirdBodies = thirdBodyDefinitions.map(([id, naif]) =>
  thirdBodyForceFromEphemeris(evaluator, id, "sun", DE440_GM[naif]!),
);
const integrator = {
  relativeTolerance: 1e-12,
  absoluteTolerance: [1e-3, 1e-3, 1e-3, 1e-9, 1e-9, 1e-9, 1e-12],
  maxStepS: 12 * 3_600,
  maxAcceptedSteps: 1_000_000,
};

function eccentricityVector(sample: { pos: readonly number[]; vel: readonly number[] }) {
  const position = sample.pos.map((value) => value * 1000);
  const velocity = sample.vel.map((value) => value * 1000);
  const radius = Math.hypot(...position);
  const speedSquared = velocity.reduce((sum, value) => sum + value ** 2, 0);
  const radialSpeed = position.reduce((sum, value, index) => sum + value * velocity[index]!, 0);
  return position.map((value, index) => ((speedSquared - muSun / radius) * value - radialSpeed * velocity[index]!) / muSun);
}

function norm(value: readonly number[]) { return Math.hypot(...value); }
function dot(left: readonly number[], right: readonly number[]) { return left.reduce((sum, value, index) => sum + value * right[index]!, 0); }
function cross(left: readonly number[], right: readonly number[]) {
  return [left[1]! * right[2]! - left[2]! * right[1]!, left[2]! * right[0]! - left[0]! * right[2]!, left[0]! * right[1]! - left[1]! * right[0]!];
}
function unit(value: readonly number[]) {
  const length = norm(value);
  return value.map((component) => component / length);
}

function periapsisAngles(samples: readonly { tdb: { secondsSinceJ2000: number }; pos: readonly number[]; vel: readonly number[] }[]) {
  const first = unit(eccentricityVector(samples[0]!));
  const normal = unit(cross(samples[0]!.pos, samples[0]!.vel));
  const perpendicular = unit(cross(normal, first));
  const raw = samples.map((sample) => {
    const direction = unit(eccentricityVector(sample));
    return Math.atan2(dot(direction, perpendicular), dot(direction, first));
  });
  const unwrapped = [raw[0]!];
  for (let index = 1; index < raw.length; index++) {
    let angle = raw[index]!;
    const previous = unwrapped[index - 1]!;
    while (angle - previous > Math.PI) angle -= 2 * Math.PI;
    while (angle - previous < -Math.PI) angle += 2 * Math.PI;
    unwrapped.push(angle);
  }
  return samples.map((sample, index) => ({
    tdbSeconds: sample.tdb.secondsSinceJ2000,
    angleRad: unwrapped[index]!,
    eccentricity: norm(eccentricityVector(sample)),
  }));
}

function linearSlope(rows: readonly { tdbSeconds: number; angleRad: number }[]) {
  const meanTime = rows.reduce((sum, row) => sum + row.tdbSeconds, 0) / rows.length;
  const meanAngle = rows.reduce((sum, row) => sum + row.angleRad, 0) / rows.length;
  const numerator = rows.reduce((sum, row) => sum + (row.tdbSeconds - meanTime) * (row.angleRad - meanAngle), 0);
  const denominator = rows.reduce((sum, row) => sum + (row.tdbSeconds - meanTime) ** 2, 0);
  return numerator / denominator;
}

function propagate(includeSchwarzschild1PN: boolean) {
  const result = integrateSpacecraftTrajectory({
    craftId: includeSchwarzschild1PN ? "mercury-de440-1pn" : "mercury-de440-newtonian",
    epochTdbSeconds,
    initialState,
    sampleTimesS: [0, durationS],
    model: {
      central: { muM3PerSec2: muSun, radiusM: 695_700_000, includeSchwarzschild1PN },
      thirdBodies,
      dryMassKg: 1,
      thrust: () => ({ thrustN: [0, 0, 0] as [number, number, number], ispS: 300 }),
    },
    frame: "ICRF",
    origin: { bodyId: "sun" },
    integrator,
  });
  const eventEpochs = result.trajectory.events.filter((event) => event.kind === "periapsis").map((event) => event.tdb.secondsSinceJ2000);
  assert.ok(eventEpochs.length > 100 && eventEpochs.length < 500);
  const sampled = integrateSpacecraftTrajectory({
    craftId: includeSchwarzschild1PN ? "mercury-de440-1pn-events" : "mercury-de440-newtonian-events",
    epochTdbSeconds,
    initialState,
    sampleTimesS: [0, ...eventEpochs],
    model: {
      central: { muM3PerSec2: muSun, radiusM: 695_700_000, includeSchwarzschild1PN },
      thirdBodies,
      dryMassKg: 1,
      thrust: () => ({ thrustN: [0, 0, 0] as [number, number, number], ispS: 300 }),
    },
    frame: "ICRF",
    origin: { bodyId: "sun" },
    geometricEvents: [],
    integrator,
  });
  const rows = periapsisAngles(sampled.trajectory.samples.slice(1));
  return { result, rows };
}

const newtonian = propagate(false);
const relativistic = propagate(true);
const toArcsecPerCentury = (slope: number) => slope * durationS * radiansToArcsec;
const newtonianRate = toArcsecPerCentury(linearSlope(newtonian.rows));
const relativisticRate = toArcsecPerCentury(linearSlope(relativistic.rows));
const report = {
  schema: "s8-mercury-perihelion-de440-v1",
  source: {
    kernelPath,
    kernelBytes: kernelBytes.length,
    kernelSha256,
    revision: "de440s-2020-12-21",
    epochTdbSeconds,
    frame: "Sun-centred ICRF",
    timeScale: "TDB",
    isolatedControlReport: isolatedReportPath,
    isolatedControlReportSha256: createHash("sha256").update(isolatedReportText).digest("hex"),
  },
  model: {
    durationS,
    durationJulianYears: durationS / (365.25 * dayS),
    centralBody: "sun",
    thirdBodies: thirdBodyDefinitions.map(([id, naif]) => ({ id, naif, gmM3PerSec2: DE440_GM[naif]! })),
    newtonian: "Sun point mass plus DE440 time-dependent planetary point-mass perturbations",
    relativistic: "same N-body model plus static Schwarzschild 1PN correction at the Sun",
    omissions: ["planetary multipoles", "solar J2", "asteroids", "Mercury self gravity", "ephemeris fitting residuals"],
    periapsisExtraction: "DOP853 periapsis root events followed by a second propagation at those epochs",
  },
  control: {
    isolatedNewtonianArcsecPerCentury: isolatedReport.precessionArcsecPerJulianCentury.newtonian,
    isolatedSchwarzschild1PNArcsecPerCentury: isolatedReport.precessionArcsecPerJulianCentury.schwarzschild1PN,
    isolatedClosedFormArcsecPerCentury: isolatedReport.precessionArcsecPerJulianCentury.closedForm,
  },
  result: {
    newtonianArcsecPerCentury: newtonianRate,
    schwarzschild1PNArcsecPerCentury: relativisticRate,
    planetaryPerturbationOnNewtonianArcsecPerCentury: newtonianRate - isolatedReport.precessionArcsecPerJulianCentury.newtonian,
    onePNIncrementArcsecPerCentury: relativisticRate - newtonianRate,
    periapses: { newtonian: newtonian.rows.length, schwarzschild1PN: relativistic.rows.length },
  },
  diagnostics: {
    newtonian: newtonian.result.diagnostics,
    schwarzschild1PN: relativistic.result.diagnostics,
    meanEccentricity: {
      newtonian: newtonian.rows.reduce((sum, row) => sum + row.eccentricity, 0) / newtonian.rows.length,
      schwarzschild1PN: relativistic.rows.reduce((sum, row) => sum + row.eccentricity, 0) / relativistic.rows.length,
    },
  },
};
assert.ok(report.result.periapses.newtonian > 100 && report.result.periapses.schwarzschild1PN > 100);
assert.ok(Number.isFinite(report.result.newtonianArcsecPerCentury));
assert.ok(Number.isFinite(report.result.schwarzschild1PNArcsecPerCentury));
assert.equal(report.diagnostics.newtonian.rejectedSteps, 0);
assert.equal(report.diagnostics.schwarzschild1PN.rejectedSteps, 0);
const output = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--write")) writeFileSync(reportPath, output);
else assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), output);
console.log(output);
