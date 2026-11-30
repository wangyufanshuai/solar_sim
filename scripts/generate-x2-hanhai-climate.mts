/** Integrate the X1 five-body orbit and publish two-year trailing means of the X1 zonal climate. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { FictionOrbitSample, IncidentStarlight } from "../app/lib/fiction/sim/fictionReplayContract";
import type { NewtonianSnapshot } from "../app/lib/fiction/sim/regularizedChain";
import type { HourglassClimateNode, HourglassClimateSeries } from "../app/lib/fiction/sim/hourglassClimate";

const require = createRequire(import.meta.url);
const { validateHourglassClimateSeries } = require("../app/lib/fiction/sim/hourglassClimate.ts") as typeof import("../app/lib/fiction/sim/hourglassClimate");
const { FICTION_SI } = require("../app/lib/fiction/sim/fictionReplayContract.ts") as typeof import("../app/lib/fiction/sim/fictionReplayContract");
const { incidentStarlight, sampleFictionReplay } = require("../app/lib/fiction/sim/fictionReplay.ts") as typeof import("../app/lib/fiction/sim/fictionReplay");
const { HOURGLASS_CLIMATE_CELLS } = require("../app/lib/fiction/sim/hourglassReplay.ts") as typeof import("../app/lib/fiction/sim/hourglassReplay");
const { HANHAI_ID, HANHAI_SPIN_AXIS, HOURGLASS_BODIES, HOURGLASS_G, HOURGLASS_ID, HOURGLASS_ORBITS,
  hourglassInitialBodies, hourglassReplayStates } = require("../app/lib/fiction/sim/hourglassSystem.ts") as typeof import("../app/lib/fiction/sim/hourglassSystem");
const { ZonalClimate } = require("../app/lib/fiction/sim/latitudeClimate.ts") as typeof import("../app/lib/fiction/sim/latitudeClimate");
const { RegularizedChain } = require("../app/lib/fiction/sim/regularizedChain.ts") as typeof import("../app/lib/fiction/sim/regularizedChain");

const durationJulianYears = 10_000;
const historicalStartHanhaiYears = -5_000;
const julianYearsPerHanhaiYear = 0.734;
const historicalStartJulianYears = historicalStartHanhaiYears * julianYearsPerHanhaiYear;
const nodeStepJulianYears = 2;
const climateStepsPerJulianYear = 128;
const orbits = HOURGLASS_ORBITS;
const innerMass = HOURGLASS_BODIES[0]!.massSolar + HOURGLASS_BODIES[1]!.massSolar;
const outerPeriodJulianYears = Math.sqrt(orbits.outerStar.semimajorAxisAu ** 3 / (innerMass + HOURGLASS_BODIES[2]!.massSolar));
const innerPeriodJulianYears = Math.sqrt(orbits.innerStars.semimajorAxisAu ** 3 / innerMass);

function integrateClimate(years: number, stepsPerYear: number, directMidpoints = false) {
  const chain = new RegularizedChain(hourglassInitialBodies(), {
    gravitationalConstant: HOURGLASS_G, relativeTolerance: 2e-13, minimumOrder: 10,
  });
  const climate = new ZonalClimate(HOURGLASS_CLIMATE_CELLS);
  const knot = (snapshot: NewtonianSnapshot): FictionOrbitSample => ({ elapsedJulianYears: snapshot.time,
    states: hourglassReplayStates(snapshot), planetEnvironment: null });
  const lightAt = (sample: FictionOrbitSample) => incidentStarlight(HOURGLASS_BODIES, sample.states, HANHAI_ID);
  let left = knot(chain.snapshot());
  const initialLights = lightAt(left);
  const initialEnergy = chain.energy();
  const durationSeconds = FICTION_SI.secondsPerJulianYear / stepsPerYear;
  const stepsPerNode = nodeStepJulianYears * stepsPerYear;
  let maxRelativeEnergyErrorAtNodes = 0;
  let temperatureK = climate.equilibrium(climate.absorbedFlux(initialLights, HANHAI_SPIN_AXIS));
  const nodes: HourglassClimateNode[] = [{ elapsedJulianYears: 0, temperatureK,
    irradianceWm2ByStar: initialLights.map(light => light.irradianceWm2) }];

  for (let nodeIndex = 1; nodeIndex <= years / nodeStepJulianYears; nodeIndex += 1) {
    const radiantSum = new Float64Array(initialLights.length);
    const temperatureSum = new Float64Array(temperatureK.length);
    const firstStep = (nodeIndex - 1) * stepsPerNode;
    const midpoint = (offset: number) => (firstStep + offset + 0.5) / stepsPerYear;
    const sampleClimate = (lights: readonly IncidentStarlight[]) => {
      const next = climate.step(temperatureK, climate.absorbedFlux(lights, HANHAI_SPIN_AXIS), durationSeconds);
      for (let star = 0; star < lights.length; star += 1) radiantSum[star]! += lights[star]!.irradianceWm2;
      for (let band = 0; band < next.length; band += 1) temperatureSum[band]! += (temperatureK[band]! + next[band]!) / 2;
      temperatureK = next;
    };
    const elapsedJulianYears = nodeIndex * nodeStepJulianYears;
    if (directMidpoints) {
      for (let offset = 0; offset < stepsPerNode; offset += 1) {
        sampleClimate(lightAt(knot(chain.advanceTo(midpoint(offset)))));
      }
      chain.advanceTo(elapsedJulianYears);
    } else {
      let offset = 0;
      // Resolve climate forcing inside each accepted orbital step using the replay's Cartesian Hermite interpolation.
      chain.advanceTo(elapsedJulianYears, snapshot => {
        const right = knot(snapshot);
        const bracket = { bodies: HOURGLASS_BODIES, samples: [left, right] };
        while (offset < stepsPerNode && midpoint(offset) <= right.elapsedJulianYears) {
          sampleClimate(lightAt(sampleFictionReplay(bracket, midpoint(offset))));
          offset += 1;
        }
        left = right;
      });
      assert.equal(offset, stepsPerNode);
    }
    maxRelativeEnergyErrorAtNodes = Math.max(maxRelativeEnergyErrorAtNodes, Math.abs(chain.energy() / initialEnergy - 1));
    nodes.push({ elapsedJulianYears, irradianceWm2ByStar: Array.from(radiantSum, value => value / stepsPerNode),
      temperatureK: Array.from(temperatureSum, value => value / stepsPerNode) });
  }
  return { nodes, latitudeDeg: climate.latitudeDeg, starIds: initialLights.map(light => light.starId), maxRelativeEnergyErrorAtNodes };
}

function reverseTimeSnapshot(snapshot: NewtonianSnapshot): NewtonianSnapshot {
  return {
    time: -snapshot.time,
    bodies: snapshot.bodies.map(body => ({
      mass: body.mass,
      position: body.position,
      velocity: body.velocity.map(value => -value) as [number, number, number],
    })),
  };
}

function integrateHistoricalClimate(stepsPerYear: number) {
  const reverseChain = new RegularizedChain(hourglassInitialBodies().map(body => ({
    mass: body.mass,
    position: body.position,
    velocity: body.velocity.map(value => -value) as [number, number, number],
  })), {
    gravitationalConstant: HOURGLASS_G, relativeTolerance: 2e-13, minimumOrder: 10,
  });
  const climate = new ZonalClimate(HOURGLASS_CLIMATE_CELLS);
  const knot = (snapshot: NewtonianSnapshot): FictionOrbitSample => ({ elapsedJulianYears: snapshot.time,
    states: hourglassReplayStates(snapshot), planetEnvironment: null });
  const lightAt = (sample: FictionOrbitSample) => incidentStarlight(HOURGLASS_BODIES, sample.states, HANHAI_ID);
  const nodeCount = Math.round(Math.abs(historicalStartJulianYears) / nodeStepJulianYears);
  const reverseSamples: FictionOrbitSample[] = [];
  const initialEnergy = reverseChain.energy();
  let maxRelativeEnergyError = 0;
  for (let index = 0; index <= nodeCount; index += 1) {
    const elapsedReverseYears = index * nodeStepJulianYears;
    const snapshot = reverseChain.advanceTo(elapsedReverseYears);
    maxRelativeEnergyError = Math.max(maxRelativeEnergyError, Math.abs(reverseChain.energy() / initialEnergy - 1));
    reverseSamples.push(knot(reverseTimeSnapshot(snapshot)));
  }
  const chronological = reverseSamples.reverse();
  const nodes: HourglassClimateNode[] = [];
  const firstLights = lightAt(chronological[0]!);
  nodes.push({ elapsedJulianYears: historicalStartJulianYears,
    irradianceWm2ByStar: firstLights.map(light => light.irradianceWm2),
    temperatureK: climate.equilibrium(climate.absorbedFlux(firstLights, HANHAI_SPIN_AXIS)) });
  for (let index = 1; index < chronological.length; index += 1) {
    const left = chronological[index - 1]!;
    const right = chronological[index]!;
    const midpoint = (left.elapsedJulianYears + right.elapsedJulianYears) / 2;
    const lights = lightAt(sampleFictionReplay({ bodies: HOURGLASS_BODIES, samples: [left, right] }, midpoint));
    nodes.push({ elapsedJulianYears: historicalStartJulianYears + index * nodeStepJulianYears,
      irradianceWm2ByStar: lights.map(light => light.irradianceWm2),
      temperatureK: climate.equilibrium(climate.absorbedFlux(lights, HANHAI_SPIN_AXIS)) });
  }
  return {
    nodes: nodes.slice(0, -1),
    latitudeDeg: climate.latitudeDeg,
    starIds: firstLights.map(light => light.starId),
    maxRelativeEnergyError,
  };
}

function quantize(values: readonly number[], factor: number): number[] {
  return values.map(value => Math.round(value * factor) / factor);
}

const mode = process.argv[2];
if (mode !== undefined && mode !== "--check") throw new Error("Usage: node --import tsx scripts/generate-x2-hanhai-climate.mts [--check]");
const output = new URL("../app/lib/fiction/fixtures/hourglass-climate.json", import.meta.url);
const header = {
  counterfactual: true, scenarioId: HOURGLASS_ID, planetId: HANHAI_ID, epoch: "hourglass-era-zero",
  outerSemimajorAxisAu: orbits.outerStar.semimajorAxisAu, outerPeriodJulianYears, innerPeriodJulianYears,
  nodeStepJulianYears, climateStepsPerJulianYear,
} as const;

if (mode === "--check") {
  const text = readFileSync(output, "utf8");
  const series = JSON.parse(text) as HourglassClimateSeries;
  validateHourglassClimateSeries(series);
  for (const [key, value] of Object.entries(header)) assert.equal(series[key as keyof typeof header], value);
  assert.equal(series.nodes[0]!.elapsedJulianYears, historicalStartJulianYears);
  assert.equal(series.nodes.at(-1)!.elapsedJulianYears, durationJulianYears);
  const referenceYears = 64;
  const referenceStepsPerJulianYear = 2 * climateStepsPerJulianYear;
  const reference = integrateClimate(referenceYears, referenceStepsPerJulianYear, true);
  assert.deepEqual(series.starIds, reference.starIds);
  assert.deepEqual(series.latitudeDeg, reference.latitudeDeg);
  let maxTemperatureErrorK = 0;
  let maxIrradianceRelativeError = 0;
  for (const [index, expected] of reference.nodes.entries()) {
    const actual = series.nodes[index + Math.round(Math.abs(historicalStartJulianYears) / nodeStepJulianYears)]!;
    for (const [band, temperature] of actual.temperatureK.entries()) {
      maxTemperatureErrorK = Math.max(maxTemperatureErrorK, Math.abs(temperature - expected.temperatureK[band]!));
    }
    for (const [star, irradiance] of actual.irradianceWm2ByStar.entries()) {
      maxIrradianceRelativeError = Math.max(maxIrradianceRelativeError, Math.abs(irradiance / expected.irradianceWm2ByStar[star]! - 1));
    }
  }
  assert(maxTemperatureErrorK < 0.1 && maxIrradianceRelativeError < 0.001);
  console.log(JSON.stringify({ referenceYears, referenceStepsPerJulianYear,
    maxTemperatureErrorK, maxIrradianceRelativeError, referenceEnergyErrorAtNodes: reference.maxRelativeEnergyErrorAtNodes,
    sha256: createHash("sha256").update(text).digest("hex") }));
} else {
  const historical = integrateHistoricalClimate(climateStepsPerJulianYear);
  const trajectory = integrateClimate(durationJulianYears, climateStepsPerJulianYear);
  const series: HourglassClimateSeries = {
    ...header, starIds: trajectory.starIds, latitudeDeg: trajectory.latitudeDeg,
    nodes: [...historical.nodes, ...trajectory.nodes].map(node => ({ elapsedJulianYears: node.elapsedJulianYears,
      irradianceWm2ByStar: quantize(node.irradianceWm2ByStar, 1e6), temperatureK: quantize(node.temperatureK, 1e3) })),
  };
  validateHourglassClimateSeries(series);
  assert(trajectory.maxRelativeEnergyErrorAtNodes < 1e-9);
  const { nodes, ...metadata } = series;
  const rows = nodes.map(node => "    " + JSON.stringify(node));
  const text = JSON.stringify(metadata, null, 2).slice(0, -2) + ',\n  "nodes": [\n' + rows.join(",\n") + "\n  ]\n}\n";
  writeFileSync(output, text);
  console.log(JSON.stringify({ nodes: nodes.length, durationJulianYears, nodeStepJulianYears, climateStepsPerJulianYear,
    historicalStartHanhaiYears, julianYearsPerHanhaiYear, historicalStartJulianYears, historicalNodes: historical.nodes.length,
    innerPeriodJulianYears, outerPeriodJulianYears, maxRelativeEnergyErrorAtNodes: trajectory.maxRelativeEnergyErrorAtNodes,
    historicalMaxRelativeEnergyError: historical.maxRelativeEnergyError,
    bytes: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex") }));
}
