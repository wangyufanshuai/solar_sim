import {readFileSync,writeFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {integrateSpacecraftTrajectory}=require("../app/lib/flight/spacecraftDynamics") as typeof import("../app/lib/flight/spacecraftDynamics");
const {finiteThrustDemoRequest,lunarPerturbationDemoRequest}=require("../app/lib/flight/spacecraftScenarios") as typeof import("../app/lib/flight/spacecraftScenarios");
const {parseDe440Kernel}=require("../app/lib/astro/de440Spk") as typeof import("../app/lib/astro/de440Spk");
const {De440EphemerisService}=require("../app/lib/astro/de440Ephemeris") as typeof import("../app/lib/astro/de440Ephemeris");
const service=new De440EphemerisService(parseDe440Kernel(readFileSync((process.env.SOLAR_SIM_EPHEMERIS_DIR??"D:/SolarSimData/ephemeris")+"/de440s.bsp")));
const evaluator=await service.prepareWindow({start:{scale:"TDB",secondsSinceJ2000:0},end:{scale:"TDB",secondsSinceJ2000:172800},
  bodyIds:["earth","moon"],frame:"ICRF",center:{bodyId:"earth"}});
for(const [name,request] of [["synthetic-finite-thrust",finiteThrustDemoRequest()],["synthetic-lunar-perturbation",lunarPerturbationDemoRequest(evaluator)]] as const){
 const result=integrateSpacecraftTrajectory(request);
 const output="app/lib/astro/fixtures/"+name+".json";
 writeFileSync(output,JSON.stringify(result.trajectory,null,2)+"\n");
 console.log(JSON.stringify({output,samples:result.trajectory.samples.length,events:result.trajectory.events.length,diagnostics:result.diagnostics}));
}
