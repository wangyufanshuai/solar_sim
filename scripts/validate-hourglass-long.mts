/** X0 long-arc conservation audit for the selected five-body system. */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import type { NewtonianBody, NewtonianSnapshot } from "../app/lib/fiction/sim/regularizedChain";

const require = createRequire(import.meta.url);
const {RegularizedChain} = require("../app/lib/fiction/sim/regularizedChain.ts") as typeof import("../app/lib/fiction/sim/regularizedChain");
const {HOURGLASS_G, hourglassInitialBodies} = require("../app/lib/fiction/sim/hourglassSystem.ts") as typeof import("../app/lib/fiction/sim/hourglassSystem");

function readSample(directory: string, id: number) {
  const input = readFileSync(join(directory, "manifest.json"));
  const manifest = JSON.parse(input.toString("utf8")) as {
    gravity: number;
    fiveBodyLimitYears: number;
    escapeRadiusAu: number;
    samples: readonly { id: number; fiveBody?: readonly NewtonianBody[] }[];
  };
  const initial = manifest.samples.find(sample => sample.id === id)?.fiveBody;
  if (initial?.length !== 5 || manifest.gravity !== HOURGLASS_G) throw new RangeError("Invalid frozen five-body input");
  const fingerprint = createHash("sha256").update(input)
    .update(readFileSync(new URL(import.meta.url)))
    .update(readFileSync(new URL("../app/lib/fiction/sim/regularizedChain.ts", import.meta.url)))
    .digest("hex");
  return { initial, fingerprint, limitYears: manifest.fiveBodyLimitYears, escapeRadiusAu: manifest.escapeRadiusAu };
}

const args = process.argv.slice(2);
const sampleId = args[0] === "--sample" ? Number(args[2]) : null;
const sample = sampleId === null ? null : readSample(args[1]!, sampleId);
const endYears = Number(sample ? args[3] ?? sample.limitYears : args[0] ?? 100_000);
if (!Number.isSafeInteger(endYears) || endYears <= 0 || endYears > (sample?.limitYears ?? 100_000)) {
  throw new RangeError("Expected an audit duration of 1–100,000 Julian years");
}
const resultPath = sample
  ? join(args[1]!, "five-" + String(sampleId).padStart(2, "0") + (endYears === sample.limitYears ? "" : "-smoke") + ".json")
  : undefined;
if (resultPath && existsSync(resultPath)) {
  const receipt = JSON.parse(readFileSync(resultPath, "utf8")) as { fingerprint: string; sampleId: number; durationLimitYears: number };
  if (receipt.fingerprint !== sample!.fingerprint || receipt.sampleId !== sampleId || receipt.durationLimitYears !== endYears) {
    throw new Error("Existing five-body result does not match the frozen run");
  }
  console.log(JSON.stringify({ sampleId, resumedFromResult: true }));
  process.exit(0);
}
const options = {gravitationalConstant:HOURGLASS_G, relativeTolerance:1e-10, minimumOrder:14} as const;
const initial = sample?.initial ?? hourglassInitialBodies();
const interiorIndices = [0, 1, 3, 4] as const;
const interiorMass = interiorIndices.reduce<number>((sum, index) => sum + initial[index]!.mass, 0);
const chain = new RegularizedChain(initial, options);
const initialEnergy = chain.energy();
let maxRelativeEnergyError = 0;
let maximumErrorTimeYears = 0;
let checkedSteps = 0;
let minLunarDistanceAu = Infinity, maxLunarDistanceAu = 0;
let minPlanetDistanceAu = Infinity, maxPlanetDistanceAu = 0;
let maximumLunarSpecificEnergy = -Infinity;
let maximumPlanetSpecificEnergy = -Infinity;
let minOuterStarDistanceAu = Infinity;
let maxAngularMomentumDrift = 0;
let maxOuterDistanceAu = 0;
let maxOuterSpecificEnergy = -Infinity;
let minPlanetEccentricity = Infinity, maxPlanetEccentricity = 0;
let lastAcceptedYears = 0;
let escape: { lowerBracketJulianYears: number; elapsedJulianYears: number; outerOrbit: ReturnType<typeof outerOrbit> } | null = null;
const stopAtEscape = Symbol("stop at the first accepted escaped state");
const started = performance.now();

function outerOrbit(bodies: readonly NewtonianBody[]) {
  // Use the mass center of the other four bodies for the outer star's
  // instantaneous two-body diagnostic. Integration still uses all pairs.
  const star = bodies[2]!;
  let [x, y, z] = star.position;
  let [vx, vy, vz] = star.velocity;
  for (const index of interiorIndices) {
    const body = bodies[index]!;
    const weight = body.mass / interiorMass;
    x -= weight * body.position[0];
    y -= weight * body.position[1];
    z -= weight * body.position[2];
    vx -= weight * body.velocity[0];
    vy -= weight * body.velocity[1];
    vz -= weight * body.velocity[2];
  }
  const distanceAu = Math.hypot(x, y, z);
  return {
    distanceAu,
    radialVelocityAuPerYear: (x*vx + y*vy + z*vz) / distanceAu,
    specificEnergyAu2PerYear2: (vx*vx + vy*vy + vz*vz) / 2 - HOURGLASS_G * (interiorMass + star.mass) / distanceAu,
  };
}

function radius(a: NewtonianBody, b: NewtonianBody): number {
  return Math.hypot(a.position[0]-b.position[0], a.position[1]-b.position[1], a.position[2]-b.position[2]);
}
function specificEnergy(a: NewtonianBody, b: NewtonianBody, distance: number): number {
  const dx=a.velocity[0]-b.velocity[0], dy=a.velocity[1]-b.velocity[1], dz=a.velocity[2]-b.velocity[2];
  return (dx*dx+dy*dy+dz*dz)/2 - HOURGLASS_G*(a.mass+b.mass)/distance;
}
function eccentricity(a: NewtonianBody, b: NewtonianBody, distance: number): number {
  const rx = b.position[0]-a.position[0], ry = b.position[1]-a.position[1], rz = b.position[2]-a.position[2];
  const vx = b.velocity[0]-a.velocity[0], vy = b.velocity[1]-a.velocity[1], vz = b.velocity[2]-a.velocity[2];
  const mu = HOURGLASS_G * (a.mass+b.mass);
  const radial = rx*vx + ry*vy + rz*vz;
  const scale = vx*vx + vy*vy + vz*vz - mu/distance;
  return Math.hypot(scale*rx - radial*vx, scale*ry - radial*vy, scale*rz - radial*vz) / mu;
}
function angularMomentum(bodies: readonly NewtonianBody[]): [number,number,number] {
  const out: [number,number,number] = [0,0,0];
  for (const {position:[x,y,z],velocity:[vx,vy,vz],mass} of bodies) {
    out[0] += mass*(y*vz-z*vy);
    out[1] += mass*(z*vx-x*vz);
    out[2] += mass*(x*vy-y*vx);
  }
  return out;
}
const initialAngularMomentum = angularMomentum(chain.snapshot().bodies);

function observe({bodies,time}: NewtonianSnapshot, energy: number) {
  const relative = Math.abs((energy-initialEnergy)/initialEnergy);
  if (relative > maxRelativeEnergyError) {
    maxRelativeEnergyError = relative;
    maximumErrorTimeYears = time;
  }
  const [heng,banhuo,youtong,planet,moon] = bodies as readonly [NewtonianBody,NewtonianBody,NewtonianBody,NewtonianBody,NewtonianBody];
  const lunarDistance = radius(planet,moon), planetDistance = radius(heng,planet);
  minLunarDistanceAu = Math.min(minLunarDistanceAu,lunarDistance);
  maxLunarDistanceAu = Math.max(maxLunarDistanceAu,lunarDistance);
  minPlanetDistanceAu = Math.min(minPlanetDistanceAu,planetDistance);
  maxPlanetDistanceAu = Math.max(maxPlanetDistanceAu,planetDistance);
  maximumLunarSpecificEnergy = Math.max(maximumLunarSpecificEnergy,specificEnergy(planet,moon,lunarDistance));
  maximumPlanetSpecificEnergy = Math.max(maximumPlanetSpecificEnergy,specificEnergy(heng,planet,planetDistance));
  minOuterStarDistanceAu = Math.min(minOuterStarDistanceAu,radius(heng,youtong),radius(banhuo,youtong));
  const exterior = outerOrbit(bodies);
  maxOuterDistanceAu = Math.max(maxOuterDistanceAu, exterior.distanceAu);
  maxOuterSpecificEnergy = Math.max(maxOuterSpecificEnergy, exterior.specificEnergyAu2PerYear2);
  if (++checkedSteps % 16 === 0) {
    const [x,y,z] = angularMomentum(bodies);
    maxAngularMomentumDrift = Math.max(maxAngularMomentumDrift,Math.hypot(x-initialAngularMomentum[0],y-initialAngularMomentum[1],z-initialAngularMomentum[2]));
  }
  if (sample) {
    const e = eccentricity(heng, planet, planetDistance);
    minPlanetEccentricity = Math.min(minPlanetEccentricity, e);
    maxPlanetEccentricity = Math.max(maxPlanetEccentricity, e);
    if (exterior.distanceAu > sample.escapeRadiusAu && exterior.specificEnergyAu2PerYear2 > 0) {
      escape = { lowerBracketJulianYears: lastAcceptedYears, elapsedJulianYears: time, outerOrbit: exterior };
      throw stopAtEscape;
    }
  }
  lastAcceptedYears = time;
}

const blockYears = Math.min(5_000, endYears);
for (let target = blockYears; ; target = Math.min(endYears, target + blockYears)) {
  try {
    chain.advanceTo(target, observe);
  } catch (error) {
    // advanceTo commits the accepted state before invoking observe.
    if (error !== stopAtEscape) throw error;
  }
  const checkpoint = chain.snapshot();
  console.log(JSON.stringify({sampleId,elapsedJulianYears:checkpoint.time, maxRelativeEnergyError, checkedSteps,
    lunarDistanceAu:[minLunarDistanceAu,maxLunarDistanceAu], planetaryDistanceAu:[minPlanetDistanceAu,maxPlanetDistanceAu],
    outerOrbitAtCheckpoint:outerOrbit(checkpoint.bodies)}));
  if (escape || target === endYears) break;
}
const checks = {energyBelowX0Threshold: maxRelativeEnergyError < 1e-9, planetBoundAtAcceptedSteps: maximumPlanetSpecificEnergy < 0,
  moonBoundAtAcceptedSteps: maximumLunarSpecificEnergy < 0};
const report = {
  passed:Object.values(checks).every(Boolean), checks, durationJulianYears:endYears, options,
  bodies:5, initialEnergy, maxRelativeEnergyError, maximumErrorTimeYears, checkedSteps, maxAngularMomentumDrift,
  angularMomentumSampleStride:16,
  lunarDistanceAu:[minLunarDistanceAu,maxLunarDistanceAu], planetaryDistanceAu:[minPlanetDistanceAu,maxPlanetDistanceAu],
  minimumOuterStarToInnerStarDistanceAu:minOuterStarDistanceAu, maximumLunarSpecificEnergy,
  maximumPlanetSpecificEnergy,
  outerOrbit:{
    maxDistanceAu:maxOuterDistanceAu, maxSpecificEnergyAu2PerYear2:maxOuterSpecificEnergy,
    atEnd:outerOrbit(chain.snapshot().bodies),
  },
  statistics:chain.statistics,
};
if (sample && resultPath) {
  const {time, bodies} = chain.snapshot();
  const [heng,,,planet,moon] = bodies as readonly [NewtonianBody,NewtonianBody,NewtonianBody,NewtonianBody,NewtonianBody];
  const terminalPlanetSpecificEnergy = specificEnergy(heng, planet, radius(heng, planet));
  const terminalLunarSpecificEnergy = specificEnergy(planet, moon, radius(planet, moon));
  const receipt = {
    ...report, sampleId, fingerprint: sample.fingerprint, durationLimitYears: endYears,
    durationJulianYears: time, escape, terminalPlanetSpecificEnergy, terminalLunarSpecificEnergy,
    planetBoundAtEnd: terminalPlanetSpecificEnergy < 0, moonBoundAtEnd: terminalLunarSpecificEnergy < 0,
    planetaryEccentricity: [minPlanetEccentricity, maxPlanetEccentricity],
    wallTimeSeconds: (performance.now() - started)/1000,
  };
  const temporary = resultPath + ".tmp";
  writeFileSync(temporary, JSON.stringify(receipt, null, 2) + "\n");
  renameSync(temporary, resultPath);
  console.log(JSON.stringify(receipt));
} else {
  if (endYears === 100_000) {
    writeFileSync(new URL("../docs/handoff/x1-hourglass-long-validation.json", import.meta.url), JSON.stringify(report,null,2)+"\n");
  }
  console.log(JSON.stringify(report));
  if (!report.passed) process.exitCode = 1;
}
