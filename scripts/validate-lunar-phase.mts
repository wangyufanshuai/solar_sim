import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { Vec3 } from "../app/lib/astro/contract";

const require = createRequire(import.meta.url);
const { SOLAR_SYSTEM_BODIES } = require("../app/data/planetsJ2000.ts") as typeof import("../app/data/planetsJ2000");
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { C_LIGHT, DAY_SECONDS } = require("../app/lib/physicalConstants.ts") as typeof import("../app/lib/physicalConstants");
const { SolarSystemPhysics } = require("../app/lib/solarSystemPhysics.ts") as typeof import("../app/lib/solarSystemPhysics");

const OUTPUT = resolve("docs/handoff/lunar-phase-validation.json");
const KERNEL = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", DE440S_METADATA.fileName));
const STEP_SECONDS = 3600;
const STOP_DAYS = 20;
const SAMPLES = 1 + STOP_DAYS * DAY_SECONDS / STEP_SECONDS;
const ANGLE_LIMIT_DEGREES = 0.01;
const earth = SOLAR_SYSTEM_BODIES.findIndex((body) => body.id === "earth");
const moon = SOLAR_SYSTEM_BODIES.findIndex((body) => body.id === "moon");

const sha256 = createHash("sha256").update(readFileSync(KERNEL)).digest("hex");
assert.equal(sha256, DE440S_METADATA.sha256);
const states = JSON.parse(execFileSync(process.env.SOLAR_SIM_PYTHON || "python", [
  "scripts/flight/sample-deep-space-spk.py", "--kernel", KERNEL,
  "--target", "301", "--center", "399", "--frame", "ECLIPJ2000",
  "--start", "0", "--step", String(STEP_SECONDS), "--count", String(SAMPLES),
], { encoding: "utf8" })) as [number, number, number, number, number, number][];
assert.equal(states.length, SAMPLES);

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
}

function measure(legacyEarthMoonPair: boolean) {
  const physics = new SolarSystemPhysics({ forceFixedRk4: false });
  const pairEps2 = physics.gravityDynamics?.pairEps2;
  assert.ok(pairEps2);
  const ij = earth * physics.n + moon;
  const ji = moon * physics.n + earth;
  if (legacyEarthMoonPair) pairEps2[ij] = pairEps2[ji] = physics.eps2;
  const initialSofteningLengthKm = Math.sqrt(pairEps2[ij]!) / 1000;
  let fallbackFrames = 0;
  const rows = states.map(([x, y, z, vx, vy, vz], index) => {
    if (index > 0) {
      const step = physics.integrateOneFrame(STEP_SECONDS, 1 / C_LIGHT ** 2, "full");
      assert.ok(Math.abs(step.simSecondsAdvanced - STEP_SECONDS) < 1e-9, "propagation must reach every reference epoch");
      if (step.mode !== "dp") fallbackFrames++;
    }
    const r: Vec3 = [x, y, z];
    const v: Vec3 = [vx, vy, vz];
    const relativeKm = (axis: number) => (physics.posM[moon * 3 + axis]! - physics.posM[earth * 3 + axis]!) / 1000;
    const positionKm: Vec3 = [relativeKm(0), relativeKm(1), relativeKm(2)];
    const distanceKm = Math.hypot(positionKm[0] - x, positionKm[1] - y, positionKm[2] - z);
    const angleDeg = Math.atan2(Math.hypot(...cross(r, positionKm)), dot(r, positionKm)) * 180 / Math.PI;
    const along = cross(cross(r, v), r);
    const alongTrackDeg = Math.atan2(dot(positionKm, along) / Math.hypot(...along), dot(r, positionKm) / Math.hypot(...r)) * 180 / Math.PI;
    return { day: index * STEP_SECONDS / DAY_SECONDS, distanceKm, angleDeg, alongTrackDeg };
  });
  return {
    softeningLengthKm: initialSofteningLengthKm,
    fallbackFrames,
    dailyLandmarks: rows.filter((row) => row.day % 5 === 0),
    maxAngularError: rows.reduce((worst, row) => row.angleDeg > worst.angleDeg ? row : worst),
    maxPositionError: rows.reduce((worst, row) => row.distanceKm > worst.distanceKm ? row : worst),
  };
}

const report = {
  model: "Homepage SolarSystemPhysics, J2000 fixture, EIH 1PN adaptive DP5(4) full precision",
  reference: "NAIF CSPICE spkgeo_c, ECLIPJ2000, geometric Moon relative to Earth, DE440s",
  kernelSha256: sha256,
  stopTdbDays: STOP_DAYS,
  sampledEverySeconds: STEP_SECONDS,
  sampleCount: SAMPLES,
  acceptanceDeg: ANGLE_LIMIT_DEGREES,
  legacyGlobalEarthMoonPair: measure(true),
  defaultRuntime: measure(false),
};
console.log(JSON.stringify(report, null, 2));
assert.ok(report.legacyGlobalEarthMoonPair.maxAngularError.angleDeg > ANGLE_LIMIT_DEGREES, "control should reproduce the drift");
assert.equal(report.defaultRuntime.fallbackFrames, 0, "no fixed-step fallback");
assert.ok(report.defaultRuntime.maxAngularError.angleDeg < ANGLE_LIMIT_DEGREES, "the default runtime must satisfy the angular requirement");
if (process.argv.includes("--check")) {
  assert.deepEqual(JSON.parse(readFileSync(OUTPUT, "utf8")), report);
} else {
  writeFileSync(OUTPUT, JSON.stringify(report, null, 2) + "\n");
}
