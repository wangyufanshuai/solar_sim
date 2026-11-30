/** Validate the actual X1 data files against independent orbital and climate calculations. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import type { TdbTime } from "../app/lib/astro/contract";
import type { FictionVector3 } from "../app/lib/fiction/sim/fictionReplayContract";

const require = createRequire(import.meta.url);
const {De440Kernel} = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const {De440Evaluator} = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const stateEpochs = [-31_557_600, -86_400, 0, 86_400, 31_557_600];
const astroIds = ["sun","earth","moon","venus","mercury"];
const tdb = (secondsSinceJ2000: number): TdbTime => ({scale:"TDB",secondsSinceJ2000});
const kernel = new De440Kernel(readFileSync(resolve(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris","de440s.bsp")));
const evaluator = new De440Evaluator(kernel,{start:tdb(stateEpochs[0]!),end:tdb(stateEpochs.at(-1)!),bodyIds:astroIds,frame:"ICRF",center:"SSB"},"x1-real-isolation");
const realBytes = () => Buffer.from(Float64Array.from(stateEpochs.flatMap(seconds=>astroIds.flatMap(id=>{
  const epoch=tdb(seconds), state=evaluator.bodyState(id,epoch,"ICRF","SSB");
  return [...state.posKm,...state.velKmPerSec,...evaluator.bodyOrientation(id,epoch)];
}))).buffer);
const before = realBytes();

const {loadHourglassDemo,loadHourglassReplay,loadFictionBenchmark,sampleFictionReplay} =
  require("../app/lib/fiction/sim/fictionReplay.ts") as typeof import("../app/lib/fiction/sim/fictionReplay");
const {createHourglassReplay,HOURGLASS_CLIMATE_CELLS,HOURGLASS_KNOTS_PER_YEAR,HOURGLASS_REPLAY_YEARS} =
  require("../app/lib/fiction/sim/hourglassReplay.ts") as typeof import("../app/lib/fiction/sim/hourglassReplay");
const {X1_PLAYBACK_VALIDATION_REPORT} = require("../app/lib/fiction/sim/fictionReplayEnergy.ts") as typeof import("../app/lib/fiction/sim/fictionReplayEnergy");
const {hourglassInitialBodies,HOURGLASS_G,HANHAI_SPIN_AXIS} =
  require("../app/lib/fiction/sim/hourglassSystem.ts") as typeof import("../app/lib/fiction/sim/hourglassSystem");
const {ZonalClimate,HANHAI_CLIMATE,dailyInsolationFraction} =
  require("../app/lib/fiction/sim/latitudeClimate.ts") as typeof import("../app/lib/fiction/sim/latitudeClimate");

const [replay,burrau,figureEight,fixture] = await Promise.all([
  loadHourglassReplay(), loadFictionBenchmark("burrau"), loadFictionBenchmark("figure-eight"), loadHourglassDemo(),
]);
assert.equal(replay.provenance.kind,"integrated");
assert.equal(replay.bodies.length,5);
assert(replay.bodies.some(body=>body.kind==="moon" && body.primaryId==="fiction:planet/hanhai"));
assert.equal(replay.samples.length,HOURGLASS_REPLAY_YEARS*HOURGLASS_KNOTS_PER_YEAR+1);

for (const series of [replay,burrau,figureEight]) {
  assert(series.counterfactual && series.bodies.every(body=>body.counterfactual && body.id.startsWith("fiction:")));
  assert(series.samples.every((s,i)=>i===0 || s.elapsedJulianYears>series.samples[i-1]!.elapsedJulianYears));
}
for (const demo of [burrau,figureEight]) {
  assert.equal(demo.frame,"FICTION_BENCHMARK");
  assert(demo.samples.every(sample=>sample.states.length===3 && sample.planetEnvironment===null));
  for (const event of demo.events ?? []) {
    assert(demo.samples.some(sample=>sample.elapsedJulianYears===event.elapsedJulianYears));
    assert.equal(event.elapsedJulianYears,event.benchmarkTime*demo.benchmarkUnitScale!.julianYearsPerTimeUnit);
  }
}

const epochs = replay.samples.flatMap((sample,i) =>
  i===0 ? [sample.elapsedJulianYears] : [(replay.samples[i-1]!.elapsedJulianYears+sample.elapsedJulianYears)/2,sample.elapsedJulianYears],
);
const seriesList = [replay,burrau,figureEight];
const energyReplays = seriesList.map(series => {
  const units = series.benchmarkUnitScale;
  return {
    masses: series.bodies.map(body => body.massSolar),
    gravity: units ? units.auPerLengthUnit ** 3 / units.julianYearsPerTimeUnit ** 2 : HOURGLASS_G,
    samples: series.samples.map(knot => [
      knot.states.map(state => state.posAu), knot.states.map(state => state.velAuPerJulianYear),
    ]),
  };
});
const {states:reference,replayKnotEnergy,...referenceMetadata} = JSON.parse(execFileSync(process.env.SOLAR_SIM_REFERENCE_PYTHON ?? "python",["scripts/validate-hourglass-reference.py"],{
  encoding:"utf8",windowsHide:true,maxBuffer:16*1024*1024,
  input:JSON.stringify({epochs,bodies:hourglassInitialBodies(),gravity:HOURGLASS_G,energyReplays}),
})) as {states:readonly (readonly [readonly FictionVector3[],readonly FictionVector3[]])[];referencePositionDifferenceAu:number;referenceVelocityDifferenceAuPerJulianYear:number;scipyVersion:string;replayKnotEnergy:number[]};
assert.equal(reference.length,epochs.length);
const kmPerAu = replay.si.metresPerAu/1000;
const distance = (a:FictionVector3,b:FictionVector3)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const dot = (a:FictionVector3,b:FictionVector3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
assert.equal(replayKnotEnergy.length, seriesList.length);
const replayEnergyDiagnostics = seriesList.map((series, index) => {
  const diagnostics = series.diagnostics;
  assert(diagnostics?.energySampleScope === "replay-knots" && diagnostics.reportFile === X1_PLAYBACK_VALIDATION_REPORT);
  const decimalMaxRelativeEnergyError = replayKnotEnergy[index]!;
  return {
    scenarioId: series.scenarioId,
    elapsedJulianYears: [series.samples[0]!.elapsedJulianYears, series.samples.at(-1)!.elapsedJulianYears],
    knots: series.samples.length,
    publishedMaxRelativeEnergyError: diagnostics.maxRelativeEnergyError,
    decimalMaxRelativeEnergyError,
    absoluteDifference: Math.abs(diagnostics.maxRelativeEnergyError - decimalMaxRelativeEnergyError),
  };
});
let maxNodePositionKm=0,maxMidpointPositionKm=0,maxNodeVelocityMPerS=0,maxMidpointVelocityMPerS=0;
let maxLightAngleDeg=0,maxIrradianceRelativeError=0;
let minTemperatureK=Infinity,maxTemperatureK=-Infinity,sumTemperatureK=0,totalTemperatures=0;
for (const [index,time] of epochs.entries()) {
  const sample=sampleFictionReplay(replay,time), [positions,velocities]=reference[index]!;
  const dp=Math.max(...sample.states.map((s,i)=>distance(s.posAu,positions[i]!)))*kmPerAu;
  const dv=Math.max(...sample.states.map((s,i)=>distance(s.velAuPerJulianYear,velocities[i]!)))*replay.si.metresPerSecondPerAuPerJulianYear;
  if(index%2===0) {maxNodePositionKm=Math.max(maxNodePositionKm,dp);maxNodeVelocityMPerS=Math.max(maxNodeVelocityMPerS,dv);}
  else {maxMidpointPositionKm=Math.max(maxMidpointPositionKm,dp);maxMidpointVelocityMPerS=Math.max(maxMidpointVelocityMPerS,dv);}
  const env=sample.planetEnvironment!;
  const receiver=sample.states.find(state=>state.id===env.planetId)!;
  assert.equal(env.temperatureK.length,replay.latitudeDeg.length);
  for (const temperature of env.temperatureK) {
    assert(Number.isFinite(temperature) && temperature>0);
    minTemperatureK=Math.min(minTemperatureK,temperature);
    maxTemperatureK=Math.max(maxTemperatureK,temperature);
    sumTemperatureK+=temperature;
    totalTemperatures++;
  }
  assert.equal(env.lights.length,3);
  for(const light of env.lights) {
    const star=sample.states.find(state=>state.id===light.starId)!;
    const body=replay.bodies.find(body=>body.id===light.starId);
    assert(body?.kind==="star");
    const offset:FictionVector3=[star.posAu[0]-receiver.posAu[0],star.posAu[1]-receiver.posAu[1],star.posAu[2]-receiver.posAu[2]];
    const [a,b,c]=light.directionFromPlanet,[x,y,z]=offset;
    const angle=Math.atan2(Math.hypot(b*z-c*y,c*x-a*z,a*y-b*x),dot(offset,light.directionFromPlanet))*180/Math.PI;
    maxLightAngleDeg=Math.max(maxLightAngleDeg,angle);
    const flux=body.luminosityW/(4*Math.PI*dot(offset,offset)*replay.si.metresPerAu**2);
    maxIrradianceRelativeError=Math.max(maxIrradianceRelativeError,Math.abs(light.irradianceWm2/flux-1));
  }
}

const timeFine=createHourglassReplay({knotsPerYear:2*HOURGLASS_KNOTS_PER_YEAR});
const latitudeFine=createHourglassReplay({climateCells:2*HOURGLASS_CLIMATE_CELLS});
let maxClimateStepHalvingK=0,maxClimateGridHalvingK=0;
for(const [i,sample] of replay.samples.entries()){
  const fineTime=timeFine.samples[2*i]!.planetEnvironment!.temperatureK;
  const fineGrid=latitudeFine.samples[i]!.planetEnvironment!.temperatureK;
  for(const [j,value] of sample.planetEnvironment!.temperatureK.entries()){
    maxClimateStepHalvingK=Math.max(maxClimateStepHalvingK,Math.abs(value-fineTime[j]!));
    maxClimateGridHalvingK=Math.max(maxClimateGridHalvingK,Math.abs(value-(fineGrid[2*j]!+fineGrid[2*j+1]!)/2));
  }
}

// P1(mu)=mu is an exact eigenfunction of the spherical diffusion operator (eigenvalue -2).
const climate=new ZonalClimate(HOURGLASS_CLIMATE_CELLS);
const absorbed=climate.latitudeDeg.map(()=>HANHAI_CLIMATE.olrAtReferenceWm2);
const mu=climate.latitudeDeg.map(latitude=>Math.sin(latitude*Math.PI/180));
const baseline=HANHAI_CLIMATE.referenceTemperatureK;
let temperatures=mu.map(value=>baseline+15*value);
const seconds=2*replay.si.secondsPerJulianYear;
const timeSteps=4096;
for(let i=0;i<timeSteps;i++) temperatures=climate.step(temperatures,absorbed,seconds/timeSteps);
const expectedFactor=Math.exp(-(HANHAI_CLIMATE.olrSlopeWm2K+2*HANHAI_CLIMATE.diffusionWm2K)*seconds/HANHAI_CLIMATE.heatCapacityJm2K);
const maxAnalyticDiffusionErrorK=Math.max(...temperatures.map((value,i)=>Math.abs(value-(baseline+15*mu[i]!*expectedFactor))));

let maxDailyInsolationFractionError=0;
for(const latitude of [-1,-0.95,-0.5,0,0.5,0.95,1]){
  for(const declination of [-0.6,-0.3,0,0.3,0.6]){
    const stepCount=65_536;
    let independent=0;
    for(let k=0;k<stepCount;k++){
      const longitude=2*Math.PI*(k+0.5)/stepCount;
      const stellar:FictionVector3=[Math.sqrt(1-declination**2),0,declination];
      const surface:FictionVector3=[Math.sqrt(1-latitude**2)*Math.cos(longitude),Math.sqrt(1-latitude**2)*Math.sin(longitude),latitude];
      independent+=Math.max(0,dot(stellar,surface))/stepCount;
    }
    maxDailyInsolationFractionError=Math.max(maxDailyInsolationFractionError,Math.abs(independent-dailyInsolationFraction(latitude,declination)));
  }
}
const checks={
  referenceConvergence:referenceMetadata.referencePositionDifferenceAu*kmPerAu<0.05,
  nodePositionsBelowOneKm:maxNodePositionKm<1,
  playbackMidpointsBelowTwoKm:maxMidpointPositionKm<2,
  lightAngleAndIrradiance:maxLightAngleDeg<0.1 && maxIrradianceRelativeError<1e-6,
  climateAnalyticMode:maxAnalyticDiffusionErrorK<1e-4,
  climateAngularQuadrature:maxDailyInsolationFractionError<1e-8,
  climateStepAndGridHalving:maxClimateStepHalvingK<0.02 && maxClimateGridHalvingK<1,
  realDe440BytesIdentical:before.equals(realBytes()),
  replayEnergyDiagnosticsMatch: replayEnergyDiagnostics.every(entry => entry.absoluteDifference < 1e-12),
  oldFixtureLoadsWithoutDiagnostics: fixture.provenance.kind === "fixture" && fixture.diagnostics === undefined,
};
const report={passed:Object.values(checks).every(Boolean),checks,epochs:epochs.length,orbitalNodes:replay.samples.length,
  reference:referenceMetadata,maxNodePositionKm,maxMidpointPositionKm,maxNodeVelocityMPerS,maxMidpointVelocityMPerS,
  maxLightAngleDeg,maxIrradianceRelativeError,climate:{minTemperatureK,maxTemperatureK,meanTemperatureK:sumTemperatureK/totalTemperatures,
    maxClimateStepHalvingK,maxClimateGridHalvingK,maxAnalyticDiffusionErrorK,maxDailyInsolationFractionError,
    latitudeCells:HOURGLASS_CLIMATE_CELLS,constants:HANHAI_CLIMATE},
  ephemeris:{bytes:before.length,sha256:createHash("sha256").update(before).digest("hex")},
  demonstrations:{burrau:burrau.samples.length,figureEight:figureEight.samples.length},
  replayEnergyDiagnostics,
};
writeFileSync(new URL("../docs/handoff/" + X1_PLAYBACK_VALIDATION_REPORT,import.meta.url),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report));
if(!report.passed)process.exitCode=1;
