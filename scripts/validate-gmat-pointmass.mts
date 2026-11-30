import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const require=createRequire(import.meta.url);
const {integrateSpacecraftTrajectory}=require("../app/lib/flight/spacecraftDynamics") as typeof import("../app/lib/flight/spacecraftDynamics");
const horizons=JSON.parse(readFileSync("scripts/fixtures/flight-horizons.json","utf8")) as {cases:{name:string;rows:{posKm:number[];velKmPerSec:number[]}[]}[]};
const first=horizons.cases.find(c=>c.name==="ISS-short-arc")!.rows[0]!;
const outputPath=process.env.GMAT_OUTPUT_PATH??"D:/SolarSimData/reference/gmat/R2026a/output/f3-pointmass-gmat-minimal.txt";
const gmat=readFileSync(outputPath,"utf8").trim().split(/\r?\n/).filter(Boolean).map(line=>line.trim().split(/\s+/).slice(0,7).map(Number));
const result=integrateSpacecraftTrajectory({craftId:"gmat-pointmass-crosscheck",epochTdbSeconds:0,
 initialState:{positionM:first.posKm.map(v=>v*1000) as [number,number,number],velocityMPerSec:first.velKmPerSec.map(v=>v*1000) as [number,number,number],massKg:1000},
 sampleTimesS:gmat.map((_,i)=>i*60),frame:"ICRF",origin:{bodyId:"earth"},
 model:{central:{muM3PerSec2:3.986004418e14,radiusM:6378137},dryMassKg:1,thrust:()=>({thrustN:[0,0,0],ispS:0})},
 integrator:{relativeTolerance:1e-12,maxStepS:30}});
const rows=gmat.map((row,i)=>({index:i,positionErrorM:Math.hypot(...result.trajectory.samples[i]!.pos.map((v,j)=>v*1000-(row[j+1]! * 1000))),velocityErrorMPerSec:Math.hypot(...result.trajectory.samples[i]!.vel.map((v,j)=>v*1000-(row[j+4]! * 1000)))}));
const report={generatedAt:new Date().toISOString(),externalTool:"NASA GSFC GMAT R2026a GmatConsole",forceModel:"Earth point mass only; no primary harmonic field, drag, SRP or third bodies",rows:rows.length,maxPositionErrorM:Math.max(...rows.map(r=>r.positionErrorM)),maxVelocityErrorMPerSec:Math.max(...rows.map(r=>r.velocityErrorMPerSec)),diagnostics:result.diagnostics,rows};
writeFileSync("docs/handoff/f3-gmat-pointmass-validation.json",JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({...report,rows:undefined}));
if(report.maxPositionErrorM>1||report.maxVelocityErrorMPerSec>1e-3)process.exitCode=1;
