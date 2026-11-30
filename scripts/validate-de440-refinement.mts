/** F5 full-ephemeris differential-correction report for the DE440 grid minimum. */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { De440EphemerisService } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { timeScales } = require("../app/lib/astro/timeScales.ts") as typeof import("../app/lib/astro/timeScales");
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { refineLambertTransfer } = require("../app/lib/flight/lambertRefinement.ts") as typeof import("../app/lib/flight/lambertRefinement");
const grid = JSON.parse(readFileSync("docs/handoff/f5-earth-mars-grid.json", "utf8")) as { best: { departureUtc:string; timeOfFlightDays:number }; kernelRevision:string };
const departureDate = new Date(grid.best.departureUtc), departureTdb = timeScales(departureDate).tdb;
const arrivalDate = new Date(departureDate.getTime()+grid.best.timeOfFlightDays*86400*1000), arrivalTdb = timeScales(arrivalDate).tdb;
const path = `${process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris"}/de440s.bsp`;
const service = new De440EphemerisService(parseDe440Kernel(readFileSync(path)), { revision: grid.kernelRevision });
const evaluator = await service.prepareWindow({ start: departureTdb, end: arrivalTdb, bodyIds:["sun","earth","mars-barycenter"], frame:"ICRF", center:"SSB" });
const result = refineLambertTransfer({ evaluator, departureBodyId:"earth", arrivalBodyId:"mars-barycenter", centralBodyId:"sun", departureTdb,
  tofS:arrivalTdb.secondsSinceJ2000-departureTdb.secondsSinceJ2000, centralMuKm3PerSec2:DE440_GM[10]!/1e9,
  perturbingBodies:[{id:"earth",muM3PerSec2:DE440_GM[399]!,distanceExclusionRadiusM:924e6},{id:"mars-barycenter",muM3PerSec2:DE440_GM[4]!,distanceExclusionRadiusM:577e6}], sampleStepS:3600,
  maxCorrectionIterations:5, positionToleranceKm:0.05, shootingDeltaVStepKmPerSec:1e-5, thirdBodyDistanceSofteningM:0, ephemerisRevision:grid.kernelRevision });
const report={generatedAt:new Date().toISOString(),source:"DE440s ICRF Sun-centred third-body DOP853 with finite-difference Lambert shooting",departureUtc:departureDate.toISOString(),arrivalUtc:arrivalDate.toISOString(),timeOfFlightDays:grid.best.timeOfFlightDays,
  target:{departure:"earth",arrival:"mars-barycenter",central:"sun",center:"sun",frame:"ICRF",ephemerisRevision:grid.kernelRevision},lambert:result.lambert,arrivalPositionErrorKm:result.arrivalPositionErrorKm,arrivalVInfKmPerSec:result.arrivalVInfKmPerSec,departureCorrectionKmPerSec:result.departureCorrectionKmPerSec,correctionIterations:result.correctionIterations,thirdBodyDistanceSofteningM:result.thirdBodyDistanceSofteningM,thirdBodyExclusionRadiiM:result.thirdBodyExclusionRadiiM,integration:result.integration,
  thresholds:{arrivalPositionKm:0.05},passed:result.arrivalPositionErrorKm<0.05};
writeFileSync("docs/handoff/f5-de440-refinement.json",JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({generatedAt:report.generatedAt,departureUtc:report.departureUtc,arrivalUtc:report.arrivalUtc,arrivalPositionErrorKm:report.arrivalPositionErrorKm,arrivalVInfKmPerSec:report.arrivalVInfKmPerSec,departureCorrectionKmPerSec:report.departureCorrectionKmPerSec,correctionIterations:report.correctionIterations,passed:report.passed}));
if(!report.passed)process.exitCode=1;
