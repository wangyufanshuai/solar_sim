/** Separate numerical error, force-model residuals and render sampling accuracy. */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { SpacecraftForceModel, IntegratedTrajectoryRequest } from "../app/lib/flight/spacecraftDynamics";
const require=createRequire(import.meta.url);
const {integrateSpacecraftTrajectory}=require("../app/lib/flight/spacecraftDynamics") as typeof import("../app/lib/flight/spacecraftDynamics");
const {parseDe440Kernel}=require("../app/lib/astro/de440Spk") as typeof import("../app/lib/astro/de440Spk");
const {De440EphemerisService}=require("../app/lib/astro/de440Ephemeris") as typeof import("../app/lib/astro/de440Ephemeris");
const {thirdBodyForceFromEphemeris}=require("../app/lib/flight/ephemerisForces") as typeof import("../app/lib/flight/ephemerisForces");
const {iauRotation}=require("../app/lib/astro/iauOrientation") as typeof import("../app/lib/astro/iauOrientation");
const {DE440_GM}=require("../app/lib/astro/de440Constants") as typeof import("../app/lib/astro/de440Constants");
const {finiteThrustDemoRequest,lunarPerturbationDemoRequest}=require("../app/lib/flight/spacecraftScenarios") as typeof import("../app/lib/flight/spacecraftScenarios");
const coast=()=>({thrustN:[0,0,0] as const,ispS:0});
const mu=3.986004418e14,a=2e7,e=0.6,n=Math.sqrt(mu/a**3),period=2*Math.PI/n;
const times=[...Array.from({length:141},(_,i)=>3*period*i/140)];
const ellipse:IntegratedTrajectoryRequest={craftId:"analytic-eccentric-orbit",epochTdbSeconds:0,
  initialState:{positionM:[-a*(1+e),0,0],velocityMPerSec:[0,-Math.sqrt(mu*(1-e)/(a*(1+e))),0],massKg:1000},
  sampleTimesS:times,model:{central:{muM3PerSec2:mu,radiusM:6378137},dryMassKg:500,thrust:coast},
  frame:"ICRF",origin:{bodyId:"earth"},integrator:{relativeTolerance:1e-11,maxStepS:60}};
const ellipseResult=integrateSpacecraftTrajectory(ellipse);
const ellipseRows=ellipseResult.trajectory.samples.map((s,i)=>{
  const mean=Math.PI+n*times[i]!;
  let eccentric=mean;
  for(let k=0;k<20;k++) eccentric-=(eccentric-e*Math.sin(eccentric)-mean)/(1-e*Math.cos(eccentric));
  const q=1-e*Math.cos(eccentric);
  const position=[a*(Math.cos(eccentric)-e),a*Math.sqrt(1-e*e)*Math.sin(eccentric),0];
  const velocity=[-a*n*Math.sin(eccentric)/q,a*n*Math.sqrt(1-e*e)*Math.cos(eccentric)/q,0];
  const energy=s.vel.reduce((sum,v)=>sum+(v*1000)**2,0)/2-mu/Math.hypot(...s.pos.map(v=>v*1000));
  return {timeS:times[i],positionErrorM:Math.hypot(...s.pos.map((v,j)=>v*1000-position[j]!)),
    velocityErrorMPerSec:Math.hypot(...s.vel.map((v,j)=>v*1000-velocity[j]!)),relativeEnergyError:Math.abs((energy+mu/(2*a))/(mu/(2*a)))};
});
const periapses=ellipseResult.trajectory.events.filter(event=>event.kind==="periapsis");
const analytic={source:"Kepler equation, three eccentric orbits",samples:times.length,
  maxPositionErrorM:Math.max(...ellipseRows.map(r=>r.positionErrorM)),
  maxVelocityErrorMPerSec:Math.max(...ellipseRows.map(r=>r.velocityErrorMPerSec)),
  maxRelativeEnergyError:Math.max(...ellipseRows.map(r=>r.relativeEnergyError)),
  periapsisCount:periapses.length,
  maxPeriapsisTimeErrorS:Math.max(...periapses.map((event,i)=>Math.abs(event.tdb.secondsSinceJ2000-(i+0.5)*period))),
  diagnostics:ellipseResult.diagnostics};

const radau=JSON.parse(readFileSync("scripts/fixtures/flight-radau.json","utf8"));
const p=radau.parameters;
const numericalModel:SpacecraftForceModel={
  central:{muM3PerSec2:p.mu,radiusM:p.radius,zonalCoefficients:p.zonals},dryMassKg:400000,thrust:coast,
  atmosphere:{densityKgPerM3:alt=>p.densityAt400Km*Math.exp(-(alt-400000)/p.scaleHeightM),
    dragCoefficient:p.cd,areaM2:p.dragAreaM2,rotationRadPerSec:p.omega},
  sun:{positionAt:()=>p.sunPositionM,areaM2:p.srpAreaM2,coefficientOfReflectivity:p.cr,irradianceWPerM2:p.irradiance},
  thirdBodies:[{id:"synthetic-moon",muM3PerSec2:p.moonMu,stateAt:()=>({positionM:p.moonPositionM,velocityMPerSec:[0,0,0]})}],
};
const leo=integrateSpacecraftTrajectory({craftId:"independent-LEO-reference",epochTdbSeconds:0,
  initialState:{positionM:radau.initialState.slice(0,3),velocityMPerSec:radau.initialState.slice(3,6),massKg:radau.initialState[6]},
  sampleTimesS:radau.timesS,frame:"ICRF",origin:{bodyId:"earth"},model:numericalModel,
  integrator:{relativeTolerance:1e-11,maxStepS:30}});
const radauRows=leo.trajectory.samples.map((s,i)=>{
  const ref=radau.states[i];
  return {timeS:radau.timesS[i],positionErrorM:Math.hypot(...s.pos.map((v,j)=>1000*v-ref[j])),
    velocityErrorMPerSec:Math.hypot(...s.vel.map((v,j)=>1000*v-ref[j+3]))};
});
const independent={source:radau.source,solver:radau.solver,samples:radauRows.length,
  maxPositionErrorM:Math.max(...radauRows.map(r=>r.positionErrorM)),
  maxVelocityErrorMPerSec:Math.max(...radauRows.map(r=>r.velocityErrorMPerSec)),diagnostics:leo.diagnostics};

const kernel=parseDe440Kernel(readFileSync((process.env.SOLAR_SIM_EPHEMERIS_DIR??"D:/SolarSimData/ephemeris")+"/de440s.bsp"));
const service=new De440EphemerisService(kernel);
const fixtureEvaluator=await service.prepareWindow({start:{scale:"TDB",secondsSinceJ2000:0},
  end:{scale:"TDB",secondsSinceJ2000:172800},bodyIds:["earth","moon"],frame:"ICRF",center:{bodyId:"earth"}});
const sampling=[];
for(const [name,request] of [["synthetic-finite-thrust",finiteThrustDemoRequest()],
  ["synthetic-lunar-perturbation",lunarPerturbationDemoRequest(fixtureEvaluator)]] as const){
  const fixture=JSON.parse(readFileSync("app/lib/astro/fixtures/"+name+".json","utf8")) as import("../app/lib/astro/contract").Trajectory;
  const coarse=request.sampleTimesS;
  const fineTimes=coarse.flatMap((t,i)=>i<coarse.length-1?[t,(t+coarse[i+1]!)/2]:[t]);
  const fine=integrateSpacecraftTrajectory({...request,sampleTimesS:fineTimes}).trajectory;
  let maxHermiteMidpointErrorM=0,maxStoredSampleDifferenceM=0;
  fixture.samples.forEach((s,i)=>{
    maxStoredSampleDifferenceM=Math.max(maxStoredSampleDifferenceM,Math.hypot(...s.pos.map((v,j)=>1000*(v-fine.samples[2*i]!.pos[j]!))));
    if(i===fixture.samples.length-1)return;
    const next=fixture.samples[i+1]!,dt=next.tdb.secondsSinceJ2000-s.tdb.secondsSinceJ2000;
    const mid=s.pos.map((v,j)=>0.5*(v+next.pos[j]!)+dt/8*(s.vel[j]!-next.vel[j]!));
    maxHermiteMidpointErrorM=Math.max(maxHermiteMidpointErrorM,Math.hypot(...mid.map((v,j)=>1000*(v-fine.samples[2*i+1]!.pos[j]!))));
  });
  sampling.push({name,samples:fixture.samples.length,intervalS:coarse[1],maxHermiteMidpointErrorM,maxStoredSampleDifferenceM,
    reference:"Same force model with half-spacing integration; sampling check only"});
}
const references=JSON.parse(readFileSync("scripts/fixtures/flight-horizons.json","utf8")) as {
  source:string;retrievedAt:string;cases:{name:string;targetNaifId:number;centerNaifId:number;frame:string;correction:string;
    rows:{jdTdb:number;posKm:number[];velKmPerSec:number[]}[]}[]};
const missions=[];
for(const reference of references.cases){
  const rows=reference.rows,first=rows[0]!,start=(first.jdTdb-2451545)*86400;
  const sampleTimesS=rows.map(row=>(row.jdTdb-first.jdTdb)*86400);
  const duration=sampleTimesS.at(-1)!;
  const isEarth=reference.centerNaifId===399;
  const centre=isEarth?"earth":"sun";
  const bodies=isEarth?["earth","moon","sun"]:["sun","mercury-barycenter","venus-barycenter","earth","moon",
    "mars-barycenter","jupiter-barycenter","saturn-barycenter","uranus-barycenter","neptune-barycenter","pluto-barycenter"];
  const evaluator=await service.prepareWindow({start:{scale:"TDB",secondsSinceJ2000:start},
    end:{scale:"TDB",secondsSinceJ2000:start+duration},bodyIds:bodies,frame:"ICRF",center:{bodyId:centre}});
  const ids=isEarth?[["moon",301],["sun",10]] as const:
    [["mercury-barycenter",1],["venus-barycenter",2],["earth",399],["moon",301],["mars-barycenter",4],
      ["jupiter-barycenter",5],["saturn-barycenter",6],["uranus-barycenter",7],["neptune-barycenter",8],["pluto-barycenter",9]] as const;
  const model:SpacecraftForceModel={central:{muM3PerSec2:DE440_GM[reference.centerNaifId]!,
    radiusM:isEarth?6378137:696340000,j2:isEarth?1.08262668e-3:undefined,
    includeSchwarzschild1PN:!isEarth,
    poleAt:isEarth?t=>{const m=iauRotation("earth",t).matrix;return [m[2],m[5],m[8]];}:undefined},
    thirdBodies:ids.map(([id,target])=>thirdBodyForceFromEphemeris(evaluator,id,centre,DE440_GM[target]!)),
    dryMassKg:1,thrust:coast};
  const request:IntegratedTrajectoryRequest={craftId:reference.name,epochTdbSeconds:start,
    initialState:{positionM:first.posKm.map(v=>v*1000) as [number,number,number],
      velocityMPerSec:first.velKmPerSec.map(v=>v*1000) as [number,number,number],massKg:1000},
    sampleTimesS,model,frame:"ICRF",origin:{bodyId:centre},
    integrator:{maxStepS:isEarth?30:3600,relativeTolerance:1e-12}};
  const result=integrateSpacecraftTrajectory(request);
  const comparison=result.trajectory.samples.map((s,i)=>({elapsedS:sampleTimesS[i],
    positionErrorKm:Math.hypot(...s.pos.map((v,j)=>v-rows[i]!.posKm[j]!)),
    velocityErrorKmPerSec:Math.hypot(...s.vel.map((v,j)=>v-rows[i]!.velKmPerSec[j]!))}));
  const refined=integrateSpacecraftTrajectory({...request,integrator:{maxStepS:isEarth?15:1800,relativeTolerance:1e-13}});
  const maxRefinementDifferenceKm=Math.max(...result.trajectory.samples.map((s,i)=>Math.hypot(...s.pos.map((v,j)=>v-refined.trajectory.samples[i]!.pos[j]!))));
  const mission={name:reference.name,targetNaifId:reference.targetNaifId,centerNaifId:reference.centerNaifId,
    durationDays:duration/86400,samples:rows.length,maxPositionErrorKm:Math.max(...comparison.map(r=>r.positionErrorKm)),
    maxVelocityErrorKmPerSec:Math.max(...comparison.map(r=>r.velocityErrorKmPerSec)),maxRefinementDifferenceKm,
    model:isEarth?"Earth point mass + J2(PCK pole) + DE440 Sun/Moon tides; no fitted drag, reboost or J3+":
      "Sun point mass + static-centre Schwarzschild 1PN + DE440 planetary tides; no spacecraft SRP or manoeuvres",
    diagnostics:result.diagnostics,rows:comparison};
  missions.push(mission);
  console.log(JSON.stringify({...mission,rows:undefined}));
}
const numericalPassed=analytic.maxPositionErrorM<0.1&&analytic.maxRelativeEnergyError<1e-9&&
  analytic.periapsisCount===3&&analytic.maxPeriapsisTimeErrorS<0.001&&independent.maxPositionErrorM<1&&
  independent.maxVelocityErrorMPerSec<0.001&&missions.every(m=>m.maxRefinementDifferenceKm<0.001)&&
  sampling.every(s=>s.maxHermiteMidpointErrorM<1&&s.maxStoredSampleDifferenceM<0.001);
const report={generatedAt:new Date().toISOString(),numericalPassed,analytic,independent,
  missionReference:{source:references.source,retrievedAt:references.retrievedAt,frame:"ICRF",correction:"NONE"},
  missionModelAcceptance:"Residuals are reported, not fitted. GMAT and the Vallado SGP4 vectors remain separate roadmap checks.",
  missions,sampling,analyticRows:ellipseRows,radauRows};
writeFileSync("docs/handoff/f3-dynamics-validation.json",JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({numericalPassed,analytic,independent,sampling}));
if(!numericalPassed)process.exitCode=1;
