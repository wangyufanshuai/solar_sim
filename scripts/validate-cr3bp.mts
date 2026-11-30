import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { EarthMoonCr3bpReplay } from "../app/lib/flight/cr3bp";

const require = createRequire(import.meta.url);
const {
  EARTH_MOON_CR3BP_PARAMETERS, EARTH_MOON_PRIMARY_POSITIONS, NRHO_9_2_REFERENCE,
  computeLagrangePoints, correctNrho92, earthMoonIcrfAxes, integrateCr3bp, sampleCr3bpState,
} = require("../app/lib/flight/cr3bp.ts") as typeof import("../app/lib/flight/cr3bp");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");

const root = resolve(import.meta.dirname, "..");
const input = process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const source = readFileSync(input);
const tdb = 0; // J2000. The existing CSPICE reference contains the same epoch.
const lunar = parseDe440Kernel(source).evaluateBodyRelative("moon", "earth", tdb);
const axes = earthMoonIcrfAxes(lunar.posKm, lunar.velKmPerSec);
const correction = correctNrho92();
const { periodNormalized, initialState } = correction;
const secondsPerDay = 86_400;
const periodDays = periodNormalized * EARTH_MOON_CR3BP_PARAMETERS.timeUnitS / secondsPerDay;
const times = Array.from({ length: 513 }, (_, i) => periodNormalized * i / 512);
const lagrangePoints = computeLagrangePoints();
const states = integrateCr3bp(initialState, times);
const samples = states.map((state, i) => sampleCr3bpState(state, times[i]!, axes));

const replay: EarthMoonCr3bpReplay = {
  schema: "earth-moon-cr3bp-v1",
  frame: {
    rotating: "earth-moon-synodic", inertial: "ICRF", origin: "Earth-Moon barycenter (circular model)",
    epochTdbSeconds: tdb, epochIcrfAxes: axes, orientationSource: "DE440s",
  },
  units: {
    timeS: "s", positionRotatingNormalized: "DU", velocityRotatingNormalized: "DU/TU",
    positionIcrfKm: "km", velocityIcrfKmPerSec: "km/s",
  },
  parameters: EARTH_MOON_CR3BP_PARAMETERS,
  primaryPositionsNormalized: EARTH_MOON_PRIMARY_POSITIONS,
  lagrangePoints,
  nrho: { family: "L2-southern", resonance: "9:2", periodDays, periodNormalized, samples },
};
const preview: EarthMoonCr3bpReplay = {
  ...replay, nrho: { ...replay.nrho, samples: samples.filter((_, i) => i % 128 === 0) },
};
function serializeReplay(set: EarthMoonCr3bpReplay) {
  const json = JSON.stringify({ ...set, nrho: { ...set.nrho, samples: [] } }, null, 2);
  const rows = set.nrho.samples.map(sample => "      " + JSON.stringify(sample)).join(",\n");
  return json.replace('"samples": []', '"samples": [\n' + rows + "\n    ]") + "\n";
}
function sha256(value: string | Uint8Array) {
  return createHash("sha256").update(value).digest("hex");
}
const fixtureText = serializeReplay(replay);
const c = samples.map(sample => sample.jacobiConstant);
const radiiKm = samples.map(({ positionRotatingNormalized: [x, y, z] }) =>
  Math.hypot(x - EARTH_MOON_PRIMARY_POSITIONS.moon[0], y, z) * replay.parameters.distanceKm);
const delta = states.at(-1)!.map((value, i) => value - initialState[i]!);
const jacobiDrift = Math.max(...c) - Math.min(...c);
const closurePositionKm = Math.hypot(...delta.slice(0, 3)) * replay.parameters.distanceKm;
const closureVelocityKmPerSec = Math.hypot(...delta.slice(3)) * replay.parameters.velocityUnitKmPerSec;
const periodDifferenceS = (periodDays - NRHO_9_2_REFERENCE.periodDays) * secondsPerDay;
assert.ok(jacobiDrift < 1e-12, "Jacobi drift reaches 1e-12");
assert.ok(lagrangePoints.every(point => point.equilibriumResidual < 1e-13), "Lagrange point residual exceeds tolerance");
assert.ok(closurePositionKm < 1e-3 && closureVelocityKmPerSec < 1e-6, "NRHO fails one-period closure");
assert.ok(Math.abs(periodDifferenceS) < 86.4, "NRHO period differs from the published reference by 0.001 d or more");
assert.ok(Math.abs(Math.min(...radiiKm) - NRHO_9_2_REFERENCE.periluneKm) < 1e-6);
assert.ok(samples[0]!.positionRotatingNormalized[2] > 0 && samples[256]!.positionRotatingNormalized[2] < 0, "Expected southern NRHO");

const run = spawnSync(process.env.SOLAR_SIM_PYTHON ?? "python", [join(root, "scripts/validate-cr3bp-reference.py")], {
  cwd: root, input: fixtureText, encoding: "utf8",
});
if (run.error) throw run.error;
assert.equal(run.status, 0, run.stderr);
const reference: unknown = JSON.parse(run.stdout);

const report = {
  fixture: "app/lib/flight/fixtures/earth-moon-cr3bp.json",
  fixtureSha256: sha256(fixtureText),
  orientationDe440sSha256: sha256(source),
  lagrangePoints,
  nrho: {
    sampleCount: samples.length,
    periodDays, publishedPeriodDays: NRHO_9_2_REFERENCE.periodDays, periodDifferenceS,
    periluneRadiusKm: Math.min(...radiiKm), apoluneRadiusKm: Math.max(...radiiKm),
    jacobiConstant: c[0], jacobiDrift,
    closurePositionKm, closureVelocityKmPerSec,
    correction,
  },
  reference,
};
const files = [
  [report.fixture, fixtureText],
  ["app/lib/flight/fixtures/earth-moon-cr3bp-preview.json", serializeReplay(preview)],
  ["docs/handoff/f7-cr3bp-report.json", JSON.stringify(report, null, 2) + "\n"],
] as const;
const write = process.argv.includes("--write");
for (const [name, content] of files) {
  const path = join(root, name);
  if (write) writeFileSync(path, content);
  else assert.equal(readFileSync(path, "utf8").replaceAll("\r\n", "\n"), content, name + " differs from the generated artifact");
}
console.log(JSON.stringify(report, null, 2));
