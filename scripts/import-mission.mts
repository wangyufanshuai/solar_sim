/** Offline F4 import CLI. Raw sources and output directories are selected explicitly. */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { importMission, createMissionReplay } = require("../app/lib/flight/missionReplay.ts") as typeof import("../app/lib/flight/missionReplay");
const { parseTleCatalog, tleEpochAtOffset } = require("../app/lib/flight/tleImport.ts") as typeof import("../app/lib/flight/tleImport");
const { values } = parseArgs({ options: {
  format:{type:"string"}, input:{type:"string"}, output:{type:"string"}, source:{type:"string"}, catalog:{type:"string"},
  "mass-kg":{type:"string"}, "mass-source":{type:"string",default:"modeled"}, "ancillary-note":{type:"string"}, segment:{type:"string",default:"0"},
  "duration-seconds":{type:"string",default:"7200"},"step-seconds":{type:"string",default:"30"}, events:{type:"string"}, "derive-periapsis":{type:"boolean"}, help:{type:"boolean"},
}});
if(values.help){
  console.log("node --import tsx scripts/import-mission.mts --format OEM|Horizons|TLE --input FILE --output FILE --source REFERENCE --mass-kg NUMBER --mass-source measured|modeled|unavailable --ancillary-note TEXT [--derive-periapsis] [--segment 0] [--catalog ID --duration-seconds 7200 --step-seconds 30] [--events FILE]");
  process.exit(0);
}
for(const key of ["format","input","output","source","mass-kg","ancillary-note"] as const) if(!values[key])throw new Error(`Missing --${key}`);
const format=values.format as "OEM"|"Horizons"|"TLE";
if(!["OEM","Horizons","TLE"].includes(format))throw new Error("Unsupported --format");
const massKg=Number(values["mass-kg"]),segmentIndex=Number(values.segment);
if(!Number.isFinite(massKg)||massKg<0||!Number.isInteger(segmentIndex)||segmentIndex<0)throw new Error("Invalid mass or segment");
let content=readFileSync(values.input!,"utf8");
if(format === "Horizons") {
  const wrapper=JSON.parse(content) as { payload?: unknown };
  if(wrapper.payload && typeof wrapper.payload === "object") content=JSON.stringify(wrapper.payload);
}
let arc: ReturnType<typeof importMission>;
if(format==="TLE"){
  const records=parseTleCatalog(content).filter(r=>r.catalogId===values.catalog);
  if(records.length!==1)throw new Error("--catalog must select exactly one TLE");
  const duration=Number(values["duration-seconds"]),step=Number(values["step-seconds"]);
  if(!Number.isFinite(duration)||!Number.isFinite(step)||duration<=0||step<=0||duration>7*86400||duration/step>100000)throw new Error("Invalid TLE sample interval");
  const offsets=Array.from({length:Math.floor(duration/step)+1},(_,i)=>i*step);
  if(offsets.at(-1)!<duration)offsets.push(duration);
  arc=importMission({format:"TLE",content,catalogId:records[0]!.catalogId,epochs:offsets.map(t=>tleEpochAtOffset(records[0]!,t)),sourceReference:values.source!});
}else arc=importMission({format,content,sourceReference:values.source!});
const events=values.events?JSON.parse(readFileSync(values.events,"utf8")):undefined;
if(events!==undefined&&!Array.isArray(events))throw new Error("--events must contain a JSON array of referenced TDB events");
const replay=createMissionReplay(arc,{segmentIndex,events,derivePeriapsis:values["derive-periapsis"]===true,
  ancillary:{status:{mass:(values["mass-source"] ?? "modeled") as "measured"|"modeled"|"unavailable",thrust:"unavailable",attitude:"unavailable"},
  description:values["ancillary-note"]!,sample:()=>({massKg,thrustN:[0,0,0],attitude:[0,0,0,1]})}});
writeFileSync(values.output!,JSON.stringify(replay,null,2)+"\n");
console.log(JSON.stringify({output:values.output,craftId:replay.trajectory.craftId,source:replay.trajectory.provenance.source,samples:replay.trajectory.samples.length,events:replay.trajectory.events.length,ancillary:replay.importInfo.ancillary}));
