import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { GeodesicStart, ObserverSample } from "../app/lib/kerr-v4/kerrGeodesicObserver";
import type { KerrCircularBranch } from "../app/lib/flight/kerrCircularOrbit";

const require = createRequire(import.meta.url);
const { geodesicStartVelocity, geodesicInvariants, integrateObserver } =
  require("../app/lib/kerr-v4/kerrGeodesicObserver.ts") as typeof import("../app/lib/kerr-v4/kerrGeodesicObserver");
const { dot4, ksMetricLower, ksRadius } =
  require("../app/lib/kerr-v4/kerrMetricKS.ts") as typeof import("../app/lib/kerr-v4/kerrMetricKS");
const { circularOrbitConstants, circularOrbitPrecession } =
  require("../app/lib/flight/kerrCircularOrbit.ts") as typeof import("../app/lib/flight/kerrCircularOrbit");

const output = fileURLToPath(new URL("../docs/handoff/s7-kerr-circular-orbit-report.json", import.meta.url));
const hScale = 1e-3;
const cases: readonly { readonly spin: number; readonly radius: number; readonly branch: KerrCircularBranch }[] = [
  { spin: 0, radius: 8, branch: 1 },
  { spin: 0.5, radius: 8, branch: 1 },
  { spin: 0.9, radius: 8, branch: 1 },
  { spin: 0.9, radius: 4, branch: 1 },
  { spin: 0.5, radius: 8, branch: -1 },
  { spin: -0.8, radius: 8, branch: -1 },
];

function unwrap(angle: number): number {
  return angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
}

function gyroscopeAngle(spin: number, sample: ObserverSample): number {
  const g = ksMetricLower(spin, sample.x[0], sample.x[1], sample.x[2]);
  const project = (vector: number[], basis: readonly number[][]) => {
    let result = vector.map((value, index) => value + dot4(g, vector, sample.u) * sample.u[index]!);
    for (const leg of basis) {
      const coefficient = dot4(g, result, leg);
      result = result.map((value, index) => value - coefficient * leg[index]!);
    }
    const norm = Math.sqrt(dot4(g, result, result));
    return result.map((value) => value / norm);
  };
  const [x, y] = sample.x;
  const radius = Math.hypot(x, y);
  const radial = project([0, x / radius, y / radius, 0], []);
  const tangential = project([0, -y / radius, x / radius, 0], [radial]);
  return Math.atan2(dot4(g, sample.e[0], tangential), dot4(g, sample.e[0], radial));
}

function orbitStart(spin: number, radius: number, branch: KerrCircularBranch): GeodesicStart {
  const constants = circularOrbitConstants(spin, radius, branch);
  return {
    energy: constants.energy, angularMomentum: constants.angularMomentum, carterQ: 0,
    r: radius, theta: Math.PI / 2, phi: 0, radialSign: 1, polarSign: 1,
  };
}

function runCase(input: (typeof cases)[number]) {
  const { spin, radius, branch } = input;
  const constants = circularOrbitConstants(spin, radius, branch);
  const start = orbitStart(spin, radius, branch);
  const initial = geodesicStartVelocity(spin, start);
  const initialRadius = Math.hypot(initial.position[0], initial.position[1]);
  const initialDphiPerTau = (initial.position[0] * initial.u[2] - initial.position[1] * initial.u[1]) / (initial.position[0] ** 2 + initial.position[1] ** 2);
  const properPeriod = 2 * Math.PI / Math.abs(initialDphiPerTau);
  const worldline = integrateObserver(spin, start, { tauMax: properPeriod, hScale, maxSteps: 1_000_000 });
  assert.equal(worldline.end, "tau", `circular orbit did not finish for a=${spin}, r=${radius}, branch=${branch}`);
  const first = worldline.samples[0]!;
  const last = worldline.samples.at(-1)!;
  const initialInvariants = geodesicInvariants(spin, worldline.pt, first.x, first.k);
  let maxEnergyDrift = 0, maxAngularMomentumDrift = 0, maxCarterDrift = 0, maxHamiltonianDrift = 0;
  const stride = Math.max(1, Math.floor(worldline.samples.length / 1000));
  for (let index = 0; index < worldline.samples.length; index += stride) {
    const sample = worldline.samples[index]!;
    const invariant = geodesicInvariants(spin, worldline.pt, sample.x, sample.k);
    maxEnergyDrift = Math.max(maxEnergyDrift, Math.abs(invariant.E - initialInvariants.E));
    maxAngularMomentumDrift = Math.max(maxAngularMomentumDrift, Math.abs(invariant.L - initialInvariants.L));
    maxCarterDrift = Math.max(maxCarterDrift, Math.abs(invariant.K - initialInvariants.K));
    maxHamiltonianDrift = Math.max(maxHamiltonianDrift, Math.abs(invariant.H + 0.5));
  }
  const finalInvariant = geodesicInvariants(spin, worldline.pt, last.x, last.k);
  maxEnergyDrift = Math.max(maxEnergyDrift, Math.abs(finalInvariant.E - initialInvariants.E));
  maxAngularMomentumDrift = Math.max(maxAngularMomentumDrift, Math.abs(finalInvariant.L - initialInvariants.L));
  maxCarterDrift = Math.max(maxCarterDrift, Math.abs(finalInvariant.K - initialInvariants.K));
  maxHamiltonianDrift = Math.max(maxHamiltonianDrift, Math.abs(finalInvariant.H + 0.5));
  const actualPrecession = unwrap(gyroscopeAngle(spin, last) - gyroscopeAngle(spin, first));
  const expectedPrecession = circularOrbitPrecession(spin, radius, branch);
  const finalRadiusError = ksRadius(spin, last.x[0], last.x[1], last.x[2]) - radius;
  const coordinateAngularVelocityError = (initialDphiPerTau / initial.u[0] - constants.coordinateAngularVelocity);
  return {
    spin, radius, branch, samples: worldline.samples.length - 1, hScale,
    expectedCoordinateAngularVelocity: constants.coordinateAngularVelocity,
    measuredCoordinateAngularVelocity: initialDphiPerTau / initial.u[0],
    coordinateAngularVelocityError,
    properPeriod,
    finalRadiusError,
    expectedPrecession: expectedPrecession,
    measuredPrecession: actualPrecession,
    precessionError: actualPrecession - expectedPrecession,
    maxInvariantDrift: { energy: maxEnergyDrift, angularMomentum: maxAngularMomentumDrift, carterK: maxCarterDrift, hamiltonian: maxHamiltonianDrift },
  };
}

const rows = cases.map(runCase);
const report = {
  schema: "s7-kerr-circular-orbit-v1",
  generatedBy: "scripts/validate-kerr-circular-geodesic.mts",
  units: { spin: "M", radius: "M", angularVelocity: "M^-1", properPeriod: "M", precession: "rad" },
  equations: {
    coordinateAngularVelocity: "Omega_s = s / (r^(3/2) + s*a)",
    precession: "DeltaPsi_s = s * 2*pi * (1 - sqrt(1 - 3/r + 2*s*a/r^(3/2)))",
  },
  hScale,
  thresholds: { coordinateAngularVelocityAbsolute: 2e-9, precessionAbsoluteRad: 2e-6, invariantAbsolute: 1e-9, finalRadiusAbsolute: 1e-4 },
  results: rows,
  maxima: {
    coordinateAngularVelocityAbsolute: Math.max(...rows.map((row) => Math.abs(row.coordinateAngularVelocityError))),
    precessionAbsoluteRad: Math.max(...rows.map((row) => Math.abs(row.precessionError))),
    invariantAbsolute: Math.max(...rows.flatMap((row) => Object.values(row.maxInvariantDrift))),
    finalRadiusAbsolute: Math.max(...rows.map((row) => Math.abs(row.finalRadiusError))),
  },
};
assert(rows.every((row) => Math.abs(row.coordinateAngularVelocityError) < report.thresholds.coordinateAngularVelocityAbsolute));
assert(rows.every((row) => Math.abs(row.precessionError) < report.thresholds.precessionAbsoluteRad));
assert(rows.every((row) => Math.max(...Object.values(row.maxInvariantDrift)) < report.thresholds.invariantAbsolute));
assert(rows.every((row) => Math.abs(row.finalRadiusError) < report.thresholds.finalRadiusAbsolute));

const text = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--check")) {
  assert(existsSync(output), `${output} is missing`);
  assert.equal(readFileSync(output, "utf8").replaceAll("\r\n", "\n"), text, `${output} is stale`);
  console.log("check ok");
} else {
  writeFileSync(output, text);
  console.log("wrote", output);
}
console.log(JSON.stringify(report.maxima));
