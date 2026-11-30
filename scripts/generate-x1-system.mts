/** Generate the integrated Hourglass replay and the separate standard demonstrations. */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { FictionBodyId, FictionOrbitSample, FictionReplay, FictionReplayEvent, FictionVector3 } from "../app/lib/fiction/sim/fictionReplayContract";
import type { NewtonianBody, NewtonianSnapshot } from "../app/lib/fiction/sim/regularizedChain";

const require = createRequire(import.meta.url);
const {createHourglassReplay} = require("../app/lib/fiction/sim/hourglassReplay.ts") as typeof import("../app/lib/fiction/sim/hourglassReplay");
const {withReplayKnotDiagnostics} = require("../app/lib/fiction/sim/fictionReplayEnergy.ts") as typeof import("../app/lib/fiction/sim/fictionReplayEnergy");
const {FICTION_SI} = require("../app/lib/fiction/sim/fictionReplayContract.ts") as typeof import("../app/lib/fiction/sim/fictionReplayContract");
const {RegularizedChain} = require("../app/lib/fiction/sim/regularizedChain.ts") as typeof import("../app/lib/fiction/sim/regularizedChain");
const {BURRAU_INITIAL,BURRAU_END,FIGURE_EIGHT_INITIAL,FIGURE_EIGHT_PERIOD} =
  require("../app/lib/fiction/sim/benchmarkCases.ts") as typeof import("../app/lib/fiction/sim/benchmarkCases");

const sourceUnit = {auPerLengthUnit:1,julianYearsPerTimeUnit:1/(2*Math.PI)};
const validation = JSON.parse(readFileSync(new URL("../docs/handoff/x1-three-body-validation.json",import.meta.url),"utf8")) as {
  passed:boolean; burrau:{referencePericenters:{pair:[number,number]; time:number; distance:number}[]; referenceOutcome:{outgoingEscaperAndBoundBinary:boolean}};
};
if (!validation.passed || !validation.burrau.referenceOutcome.outgoingEscaperAndBoundBinary) throw new Error("Benchmark evidence is required");
const closest = validation.burrau.referencePericenters.reduce((a,b)=>a.distance<b.distance?a:b);

function demonstration(name: "burrau" | "figure-eight", initial: readonly NewtonianBody[], end: number): FictionReplay {
  const chain = new RegularizedChain(initial,{gravitationalConstant:1,relativeTolerance:1e-14});
  const id = (index: number): FictionBodyId => `fiction:benchmark/${name}/${index+1}`;
  const sources = {burrau:"Szebehely–Peters Burrau initial conditions", "figure-eight":"Chenciner–Montgomery figure-eight, rounded Simó initial conditions"};
  const bodies = initial.map((body,index)=>({
    id:id(index),kind:"benchmark-point" as const,name:`质量 ${body.mass} · 天体 ${index+1}`,
    counterfactual:true as const,massSolar:body.mass,parameterSource:sources[name],
  }));
  const samples: FictionOrbitSample[] = [];
  function append({time,bodies:states}:NewtonianSnapshot) {
    const elapsedJulianYears=time*sourceUnit.julianYearsPerTimeUnit;
    if (samples.at(-1)?.elapsedJulianYears === elapsedJulianYears) return;
    samples.push({elapsedJulianYears,planetEnvironment:null,states:states.map((body,index)=>({
      id:id(index),posAu:body.position,velAuPerJulianYear:body.velocity.map(v=>v/sourceUnit.julianYearsPerTimeUnit) as unknown as FictionVector3,
    }))});
  }
  append(chain.snapshot());
  const events: FictionReplayEvent[] = [];
  if (name === "burrau") {
    append(chain.advanceTo(closest.time,append));
    events.push({kind:"closest-approach",benchmarkTime:closest.time,elapsedJulianYears:closest.time*sourceUnit.julianYearsPerTimeUnit,bodyIds:closest.pair.map(id)});
  }
  append(chain.advanceTo(end,append));
  if (name === "burrau") {
    events.push({kind:"escape-confirmed",benchmarkTime:end,elapsedJulianYears:end*sourceUnit.julianYearsPerTimeUnit,bodyIds:[id(0)]});
  }
  return withReplayKnotDiagnostics({
    counterfactual:true,scenarioId:`fiction:benchmark/${name}`,frame:"FICTION_BENCHMARK",epoch:"benchmark-start",
    timeUnit:"Julian-year",positionUnit:"AU",velocityUnit:"AU/Julian-year",si:FICTION_SI,benchmarkUnitScale:sourceUnit,
    provenance:{kind:"benchmark",source:sources[name]},bodies,latitudeDeg:[],samples,events,
  });
}

const results = [
  ["hourglass",createHourglassReplay()],
  ["burrau",demonstration("burrau",BURRAU_INITIAL,BURRAU_END)],
  ["figure-eight",demonstration("figure-eight",FIGURE_EIGHT_INITIAL,2*FIGURE_EIGHT_PERIOD)],
] as const;
for (const [name,replay] of results) {
  const bytes = JSON.stringify(replay)+"\n";
  writeFileSync(new URL(`../app/lib/fiction/fixtures/${name}-trajectory.json`,import.meta.url),bytes);
  console.log(JSON.stringify({name,samples:replay.samples.length,bytes:Buffer.byteLength(bytes),timeYears:replay.samples.at(-1)!.elapsedJulianYears}));
}
