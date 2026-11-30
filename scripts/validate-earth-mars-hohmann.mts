/** NASA/JPL educational circular-orbit Earth-Mars baseline, independent of DE440 grid code. */
import { writeFileSync } from "node:fs";
const mu = 132712440018;
const auKm = 149597870.7;
const earthRadiusKm = auKm;
const marsRadiusKm = 1.52*auKm;
const semiMajorKm = (earthRadiusKm+marsRadiusKm)/2;
const earthCircular = Math.sqrt(mu/earthRadiusKm);
const transferPeriapsis = Math.sqrt(mu*(2/earthRadiusKm-1/semiMajorKm));
const vinf = transferPeriapsis-earthCircular;
const c3 = vinf*vinf;
const tofDays = Math.PI*Math.sqrt(semiMajorKm**3/mu)/86400;
const marsMotionDeg = 360/687*tofDays;
const phaseDeg = 180-marsMotionDeg;
const report={generatedAt:new Date().toISOString(),source:"NASA/JPL educational circular-orbit assumptions",assumptions:{earthRadiusAu:1,marsRadiusAu:1.52,marsPeriodDays:687},semiMajorKm,transferTimeDays:tofDays,launchPhaseDeg:phaseDeg,earthVinfKmPerSec:vinf,c3Km2PerSec2:c3,reference:{transferTimeDays:259,launchPhaseDeg:44},passed:Math.abs(tofDays-259)<2&&Math.abs(phaseDeg-44)<1};
writeFileSync("docs/handoff/f5-earth-mars-hohmann.json",JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report));
if(!report.passed)process.exitCode=1;
