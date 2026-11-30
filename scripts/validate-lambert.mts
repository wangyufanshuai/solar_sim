/** Independent two-body endpoint check for the F5 universal-variable Lambert solver. */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { LaunchWindowCell } from "../app/lib/flight/launchWindows";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { solveLambert } = require("../app/lib/flight/lambert.ts") as typeof import("../app/lib/flight/lambert");

const {parseDe440Kernel} = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");

type Vec3 = [number, number, number];
type State = { r: Vec3; v: Vec3 };
const mu = 398600.4418;
const add = (a: Vec3, b: Vec3): Vec3 => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
const scale = (a: Vec3, f: number): Vec3 => [a[0]*f, a[1]*f, a[2]*f];
const acceleration = (r: Vec3, gravity: number): Vec3 => { const radius=Math.hypot(...r), f=-gravity/(radius*radius*radius); return scale(r,f); };
function propagate(initial: State, duration: number, step: number, gravity = mu): State {
  let state={r:[...initial.r] as Vec3,v:[...initial.v] as Vec3};
  const count=Math.ceil(duration/step), h=duration/count;
  const derivative=(s:State):State=>({r:s.v,v:acceleration(s.r, gravity)});
  for(let i=0;i<count;i++){
    const k1=derivative(state),k2=derivative({r:add(state.r,scale(k1.r,h/2)),v:add(state.v,scale(k1.v,h/2))});
    const k3=derivative({r:add(state.r,scale(k2.r,h/2)),v:add(state.v,scale(k2.v,h/2))});
    const k4=derivative({r:add(state.r,scale(k3.r,h)),v:add(state.v,scale(k3.v,h))});
    state={r:add(state.r,scale(add(add(k1.r,scale(add(k2.r,k3.r),2)),k4.r),h/6)),v:add(state.v,scale(add(add(k1.v,scale(add(k2.v,k3.v),2)),k4.v),h/6))};
  }
  return state;
}
const request={r1Km:[7000,0,0] as Vec3,r2Km:[0,8000,1000] as Vec3,tofS:3600,muKm3PerSec2:mu,motion:"prograde" as const};
const solution=solveLambert(request), endpoint=propagate({r:request.r1Km,v:[...solution.v1KmPerSec] as Vec3},request.tofS,0.5);
const positionErrorKm=Math.hypot(...endpoint.r.map((value,index)=>value-request.r2Km[index]!));
const velocityErrorKmPerSec=Math.hypot(...endpoint.v.map((value,index)=>value-solution.v2KmPerSec[index]!));
const {best, kernelRevision, grid} = JSON.parse(readFileSync("docs/handoff/f5-earth-mars-grid.json", "utf8")) as {
  best: LaunchWindowCell; kernelRevision: string; grid: {cells: LaunchWindowCell[]; centralMuKm3PerSec2: number};
};
const kernel = parseDe440Kernel(readFileSync(resolve(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp")));
const selected = grid.cells.filter(cell => cell.departureUtc === best.departureUtc && Math.abs(cell.timeOfFlightDays - best.timeOfFlightDays) <= 10);
selected.push(grid.cells.find(cell => cell.departureUtc.startsWith("2030-10-03") && cell.timeOfFlightDays === 140)!);
const heliocentricGridChecks = selected.map(cell => {
  if (cell.status !== "ok" || !cell.solution) throw new Error("Missing DE440 Lambert solution for RK4 check");
  const start = cell.departureTdb.secondsSinceJ2000, end = cell.arrivalTdb.secondsSinceJ2000;
  const earth = kernel.evaluateBodyRelative("earth", "sun", start);
  const mars = kernel.evaluateBodyRelative("mars-barycenter", "sun", end);
  const initial = {r: [...earth.posKm] as Vec3, v: [...cell.solution.v1KmPerSec] as Vec3};
  const coarse = propagate(initial, end - start, 1800, grid.centralMuKm3PerSec2);
  const fine = propagate(initial, end - start, 900, grid.centralMuKm3PerSec2);
  return {departureUtc: cell.departureUtc, timeOfFlightDays: cell.timeOfFlightDays,
    positionErrorKm: Math.hypot(...fine.r.map((value, i) => value - mars.posKm[i]!)),
    velocityErrorKmPerSec: Math.hypot(...fine.v.map((value,i) => value - cell.solution!.v2KmPerSec[i]!)),
    stepHalvingPositionDifferenceKm: Math.hypot(...fine.r.map((value, i) => value - coarse.r[i]!)),
    stepHalvingVelocityDifferenceKmPerSec: Math.hypot(...fine.v.map((value, i) => value - coarse.v[i]!)),
  };
});
const helioThresholds = {positionKm: 0.02, velocityKmPerSec: 1e-7};
const passed = positionErrorKm < 0.02 && velocityErrorKmPerSec < 0.0001 && heliocentricGridChecks.length === 4 &&
  heliocentricGridChecks.every(row => row.positionErrorKm < helioThresholds.positionKm && row.velocityErrorKmPerSec < helioThresholds.velocityKmPerSec);
const report = {generatedAt: new Date().toISOString(), source: "independent fixed-step RK4 two-body propagation",
  request, solution, positionErrorKm, velocityErrorKmPerSec, thresholds: {positionKm: 0.02, velocityKmPerSec: 0.0001},
  heliocentricGrid: {kernelRevision, stepsS: [1800, 900], thresholds: helioThresholds, rows: heliocentricGridChecks},
  passed,
};
writeFileSync("docs/handoff/f5-lambert-validation.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({passed, positionErrorKm, velocityErrorKmPerSec, heliocentricGridChecks}));
if (!passed) process.exitCode = 1;
