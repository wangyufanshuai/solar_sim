/** F5 DE440 Earth-to-Mars zero-revolution C3 grid. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { De440EphemerisService } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { timeScales } = require("../app/lib/astro/timeScales.ts") as typeof import("../app/lib/astro/timeScales");
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { computeLambertWindowGrid } = require("../app/lib/flight/launchWindows.ts") as typeof import("../app/lib/flight/launchWindows");

const directory = process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris";
const kernelPath = resolve(directory, "de440s.bsp");
if (!existsSync(kernelPath)) throw new Error(`Missing DE440 kernel: ${kernelPath}`);
const firstDate = new Date("2026-01-01T00:00:00Z");
const lastDate = new Date("2030-12-31T00:00:00Z");
const dates: Date[] = [];
for (let date = firstDate.getTime(); date <= lastDate.getTime(); date += 14*86400*1000) dates.push(new Date(date));
const maxTofDays = 420;
const windowStart = timeScales(firstDate).tdb;
const windowEnd = timeScales(new Date(lastDate.getTime()+maxTofDays*86400*1000)).tdb;
const service = new De440EphemerisService(parseDe440Kernel(readFileSync(kernelPath)), { revision: "de440s-c1c7feea" });
const center = {bodyId: "sun"} as const;
const evaluator = await service.prepareWindow({
  start: windowStart, end: windowEnd, bodyIds: ["sun", "earth", "mars-barycenter"], frame: "ICRF", center,
});
const centralMuKm3PerSec2 = DE440_GM[10]!/1e9;
const grid = computeLambertWindowGrid({ evaluator, departureBodyId:"earth", arrivalBodyId:"mars-barycenter", referenceCenter:center, centralMuKm3PerSec2,
  departureDatesUtc:dates, timeOfFlightDays:Array.from({length:33},(_,i)=>100+i*10), ephemerisSource:"DE440", ephemerisRevision:evaluator.window.revision });
const valid = grid.cells.filter(cell=>cell.status === "ok" && Number.isFinite(cell.c3Km2PerSec2));
const best = valid.slice().sort((a,b)=>a.c3Km2PerSec2!-b.c3Km2PerSec2!)[0];
const report={generatedAt:new Date().toISOString(),kernelPath,kernelRevision:evaluator.window.revision,summary:{departureDates:dates.length,timeOfFlightDays:33,cells:grid.cells.length,validCells:valid.length,failedCells:grid.cells.length-valid.length},target:{departure:"earth",arrival:"mars-barycenter",center:"sun",frame:"ICRF",muKm3PerSec2:centralMuKm3PerSec2},publicReference:{jplC3Km2PerSec2:11.4,nasaLowEnergyApproxKm2PerSec2:11,comparisonNote:"Public values are mission/teaching baselines, not the same DE440 grid or a pointwise truth target."},best,grid};
writeFileSync("docs/handoff/f5-earth-mars-grid.json",JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({generatedAt:report.generatedAt,departureDates:dates.length,timeOfFlightDays:33,cells:grid.cells.length,validCells:valid.length,failedCells:grid.cells.length-valid.length,
  best:best&&{departureUtc:best.departureUtc,arrivalUtc:best.arrivalUtc,timeOfFlightDays:best.timeOfFlightDays,c3Km2PerSec2:best.c3Km2PerSec2}}));
if(!best)process.exitCode=1;
