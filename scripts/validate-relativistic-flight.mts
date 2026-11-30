/** F6: independent ODE/quadrature, Decimal, published GPS and native CSPICE comparisons. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const require=createRequire(import.meta.url);
const flight=require("../app/lib/flight/relativisticFlight.ts") as typeof import("../app/lib/flight/relativisticFlight");
const { De440Kernel }=require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { createDe440EphemerisService }=require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { receiveGeometricLight }=require("../app/lib/astro/lightTime.ts") as typeof import("../app/lib/astro/lightTime");
const c=flight.SPEED_OF_LIGHT_M_PER_S, acceleration=flight.STANDARD_GRAVITY_M_PER_S2;

type Worldline=ReturnType<typeof flight.constantProperAcceleration>;
interface NativeReference {
  readonly kernelSha256:string;
  readonly decimalMethod:string;
  readonly worldlines:readonly Pick<Worldline,"properTimeS"|"properAccelerationMPerSec2"|"coordinateTimeS"|"positionM"|"velocityMPerSec"|"gamma">[];
  readonly cspice:{readonly toolkit:string; readonly aberration:string; readonly rows:readonly {
    readonly emitterId:string; readonly receiverId:string; readonly receptionTdbS:number;
    readonly lightTimeSeconds:number; readonly observerToEmitterKm:readonly number[];
  }[]};
}
const reference=JSON.parse(readFileSync(new URL("./fixtures/relativistic-flight-reference.json",import.meta.url),"utf8")) as NativeReference;
const kernelBytes=readFileSync(resolve(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris","de440s.bsp"));
if (createHash("sha256").update(kernelBytes).digest("hex")!==reference.kernelSha256) throw new Error("DE440s does not match the native reference kernel");
const service=createDe440EphemerisService(new De440Kernel(kernelBytes));

// Dimensionless coordinate time u=a*t/c; X=a*x/c^2, B=v/c, P=a*tau/c.
type ODEState=readonly [X:number,B:number,P:number];
function derivative([, beta]:ODEState):ODEState {
  const inverseGamma=Math.sqrt(1-beta*beta);
  return [beta,inverseGamma**3,inverseGamma];
}
function addScaled(state:ODEState,slope:ODEState,scale:number):ODEState {
  return [state[0]+scale*slope[0],state[1]+scale*slope[1],state[2]+scale*slope[2]];
}
function integrateCoordinateTime(durationS:number,steps:number):{positionM:number;velocityMPerSec:number;properTimeS:number} {
  const h=(acceleration/c)*durationS/steps;
  const sums=[0,0,0], corrections=[0,0,0];
  for (let index=0;index<steps;index++) {
    const state=sums as unknown as ODEState;
    const k1=derivative(state),k2=derivative(addScaled(state,k1,h/2)),k3=derivative(addScaled(state,k2,h/2)),k4=derivative(addScaled(state,k3,h));
    for (let axis=0;axis<3;axis++) {
      const increment=h*(k1[axis]+2*k2[axis]+2*k3[axis]+k4[axis])/6;
      const corrected=increment-corrections[axis],next=sums[axis]+corrected;
      corrections[axis]=(next-sums[axis])-corrected;
      sums[axis]=next;
    }
  }
  return {positionM:sums[0]*c*c/acceleration,velocityMPerSec:sums[1]*c,properTimeS:sums[2]*c/acceleration};
}
function simpsonDelay(mu:number,r1:number,r2:number,separation:number,intervals=20_000):number {
  const projection=(r2*r2-r1*r1-separation*separation)/(2*separation);
  const integrand=(fraction:number)=>separation/Math.sqrt(r1*r1+2*projection*separation*fraction+separation*separation*fraction*fraction);
  let sum=integrand(0)+integrand(1);
  for (let index=1;index<intervals;index++) sum+=(index%2===0?2:4)*integrand(index/intervals);
  return (2*mu/c**3)*sum/(3*intervals);
}
function relativeError(actual:number,expected:number):number {
  return expected===0 ? Math.abs(actual) : Math.abs((actual-expected)/expected);
}

const gps=flight.gpsClockRate(3.986004418e14,26_560_000,6_378_137);
const gpsGeoid=flight.gpsGeoidClockRate(26_561_750,3.986004418e14);
const gpsPublishedFractionalRate=4.4647e-10;
const gpsPublishedError=Math.abs(gpsGeoid.fractionalRate-gpsPublishedFractionalRate);
const decimalRows=reference.worldlines.map(row=>{
  const state=flight.constantProperAcceleration(row.properTimeS,row.properAccelerationMPerSec2);
  return {properTimeS:row.properTimeS,positionErrorM:Math.abs(state.positionM-row.positionM),
    positionRelativeError:relativeError(state.positionM,row.positionM),
    velocityRelativeError:relativeError(state.velocityMPerSec,row.velocityMPerSec),
    coordinateTimeRelativeError:relativeError(state.coordinateTimeS,row.coordinateTimeS),
    gammaRelativeError:relativeError(state.gamma,row.gamma)};
});
const maximumDecimalRelativeError=Math.max(...decimalRows.flatMap(row=>[
  row.positionRelativeError,row.velocityRelativeError,row.coordinateTimeRelativeError,row.gammaRelativeError]));

const oneG=flight.constantProperAcceleration(365.25*86400);
const betaNine=flight.constantProperAcceleration(c/acceleration*Math.atanh(0.9));
const integrationSteps=20_000;
const rk4Rows=[oneG,betaNine].map(state=>{
  const numerical=integrateCoordinateTime(state.coordinateTimeS,integrationSteps);
  return {properTimeS:state.properTimeS,coordinateTimeS:state.coordinateTimeS,beta:state.beta,
    positionErrorM:Math.abs(numerical.positionM-state.positionM),
    positionRelativeError:relativeError(numerical.positionM,state.positionM),
    velocityErrorMPerSec:Math.abs(numerical.velocityMPerSec-state.velocityMPerSec),
    properTimeErrorS:Math.abs(numerical.properTimeS-state.properTimeS)};
});
const convergence=[32,64,128].map(steps=>({steps,
  positionErrorM:Math.abs(integrateCoordinateTime(oneG.coordinateTimeS,steps).positionM-oneG.positionM)}));
const convergenceRatios=convergence.slice(1).map((row,index)=>convergence[index].positionErrorM/row.positionErrorM);

const shapiroCases=[
  {name:"sun-1au-chord",mu:1.3271244e20,r1:1.495978707e11,r2:1.495978707e11,R:1.495978707e11},
  {name:"earth-orbit-to-orbit",mu:3.986004418e14,r1:26_560_000,r2:42_164_000,R:40_000_000},
  {name:"earth-radial-500km",mu:3.986004418e14,r1:6_400_000,r2:6_900_000,R:500_000},
].map(({name,mu,r1,r2,R})=>{
  const result=flight.shapiroDelaySeconds(mu,r1,r2,R),numerical=simpsonDelay(mu,r1,r2,R);
  return {name,emitterRadiusM:r1,receiverRadiusM:r2,separationM:R,
    ...result,numericalShapiroSeconds:numerical,errorSeconds:Math.abs(numerical-result.shapiroSeconds)};
});

const aberrationRows=[];
for (const beta of [0,1e-7,0.001,0.5,0.9]) {
  const gamma=1/Math.sqrt(1-beta*beta);
  for (let angleDeg=0;angleDeg<=180;angleDeg+=5) {
    const theta=angleDeg*Math.PI/180;
    const result=flight.aberratePhotonDirection([-Math.cos(theta),-Math.sin(theta),0],[beta*c,0,0]);
    const expected=Math.atan2(Math.sin(theta)/gamma,Math.cos(theta)+beta);
    const actual=Math.atan2(result.observerSourceDirection[1],result.observerSourceDirection[0]);
    aberrationRows.push({beta,angleDeg,errorDeg:Math.abs(actual-expected)*180/Math.PI,
      frequencyRatioError:Math.abs(result.frequencyRatio-gamma*(1+beta*Math.cos(theta)))});
  }
}
const maximumAberrationErrorDeg=Math.max(...aberrationRows.map(row=>row.errorDeg));
const maximumFrequencyRatioError=Math.max(...aberrationRows.map(row=>row.frequencyRatioError));

const lightTimeRows=[];
for (const row of reference.cspice.rows) {
  const epoch=row.receptionTdbS;
  const evaluator=await service.prepareWindow({start:{scale:"TDB",secondsSinceJ2000:epoch-86400},
    end:{scale:"TDB",secondsSinceJ2000:epoch},bodyIds:[row.emitterId,row.receiverId],frame:"ICRF",center:"SSB"});
  const result=receiveGeometricLight(evaluator,row.emitterId,row.receiverId,{scale:"TDB",secondsSinceJ2000:epoch});
  lightTimeRows.push({emitterId:row.emitterId,receiverId:row.receiverId,receptionTdbS:epoch,
    lightTimeSeconds:result.lightTimeSeconds,referenceSeconds:row.lightTimeSeconds,
    errorSeconds:Math.abs(result.lightTimeSeconds-row.lightTimeSeconds),
    positionErrorKm:Math.hypot(...result.observerToEmitterKm.map((x,index)=>x-row.observerToEmitterKm[index])),
    residualSeconds:result.residualSeconds,epochRoundoffSeconds:result.epochRoundoffSeconds,iterations:result.iterations});
}
const maximumLightTimeErrorSeconds=Math.max(...lightTimeRows.map(row=>row.errorSeconds));
const maximumLightTimePositionErrorKm=Math.max(...lightTimeRows.map(row=>row.positionErrorKm));

const trajectory=flight.constantProperAccelerationTrajectory(betaNine.properTimeS,4097);
flight.validateLocalRelativisticTrajectory(trajectory);
function hermiteMidpoint(start:number,end:number,startSlope:number,endSlope:number,step:number):number {
  return (start+end)/2+step*(startSlope-endSlope)/8;
}
let maximumSamplePositionErrorM=0,maximumSampleProperTimeErrorS=0;
for (let index=1;index<trajectory.samples.length;index++) {
  const start=trajectory.samples[index-1],end=trajectory.samples[index],step=end.coordinateTimeS-start.coordinateTimeS;
  const middle=flight.constantProperAccelerationFromCoordinateTime((start.coordinateTimeS+end.coordinateTimeS)/2,acceleration);
  const position=hermiteMidpoint(start.posM[0],end.posM[0],start.velMPerSec[0],end.velMPerSec[0],step);
  const properTime=hermiteMidpoint(start.properTimeS,end.properTimeS,1/start.gamma,1/end.gamma,step);
  maximumSamplePositionErrorM=Math.max(maximumSamplePositionErrorM,Math.abs(position-middle.positionM));
  maximumSampleProperTimeErrorS=Math.max(maximumSampleProperTimeErrorS,Math.abs(properTime-middle.properTimeS));
}
const sampling={sampleCount:trajectory.samples.length,parameter:"proper-time",interpolation:"coordinate-time cubic Hermite",
  maximumMidpointPositionErrorM:maximumSamplePositionErrorM,maximumMidpointProperTimeErrorS:maximumSampleProperTimeErrorS};
flight.validateLocalRelativisticTrajectory({...trajectory,sampling},{requireSampling:true});
const checks={
  gpsGeoid: gpsPublishedError<5e-15,
  decimalWorldlines:decimalRows.length===7&&maximumDecimalRelativeError<16*Number.EPSILON,
  rk4Worldlines:rk4Rows.every(row=>row.positionRelativeError<16*Number.EPSILON&&row.velocityErrorMPerSec<1e-6&&row.properTimeErrorS<50e-9),
  fourthOrderConvergence:convergenceRatios.every(ratio=>ratio>12&&ratio<20),
  shapiro:shapiroCases.every(row=>row.shapiroSeconds>0&&row.errorSeconds<1e-15),
  aberration:aberrationRows.length===185&&maximumAberrationErrorDeg<0.1&&maximumFrequencyRatioError<1e-12,
  cspiceLightTime:lightTimeRows.length===24&&maximumLightTimeErrorSeconds<1e-9&&maximumLightTimePositionErrorKm<1e-5,
  fixtureSampling:maximumSamplePositionErrorM<1000&&maximumSampleProperTimeErrorS<1e-3,
};
const passed=Object.values(checks).every(Boolean);
const report={generatedAt:new Date().toISOString(),passed,checks,
  gps:{staticSpherical:gps,staticParameters:{centralMuM3PerSec2:3.986004418e14,orbitalRadiusM:26_560_000,referenceRadiusM:6_378_137},
    geoid:gpsGeoid,publishedFractionalRate:gpsPublishedFractionalRate,publishedError:gpsPublishedError,
    publishedReference:"https://tf.nist.gov/general/pdf/2444.pdf; eq. (2.5); printed rounded frequency preset -4.4647e-10"},
  oneG,sampling,decimal:{method:reference.decimalMethod,maximumRelativeError:maximumDecimalRelativeError,rows:decimalRows},
  rk4:{method:"independent coordinate-time RK4, dimensionless variables and compensated accumulation",steps:integrationSteps,rows:rk4Rows,convergence,convergenceRatios,
    toleranceNote:"Position uses relative float64 tolerance: one metre is about one ULP at a one-year 1g distance."},
  shapiro:{model:"static one-mass first-post-Newtonian approximation",reference:"https://iers-conventions.obspm.fr/content/chapter11/tn36_c11.pdf; eq. 11.17",rows:shapiroCases},
  aberration:{model:"Lorentz photon boost versus polar-angle formula",rowCount:aberrationRows.length,maximumErrorDeg:maximumAberrationErrorDeg,maximumFrequencyRatioError,
    betaNineTransverse:aberrationRows.find(row=>row.beta===0.9&&row.angleDeg===90),rendererIntegration:"Claude-owned; numerical result is not a new GPU camera measurement"},
  lightTime:{toolkit:reference.cspice.toolkit,correction:"CN; no Shapiro or stellar aberration",kernelSha256:reference.kernelSha256,
    maximumErrorSeconds:maximumLightTimeErrorSeconds,maximumPositionErrorKm:maximumLightTimePositionErrorKm,rows:lightTimeRows}};
writeFileSync(new URL("../docs/handoff/f6-relativistic-validation.json",import.meta.url),JSON.stringify(report,null,2)+"\n");
if (passed) {
  mkdirSync(new URL("../app/lib/flight/fixtures/",import.meta.url),{recursive:true});
  writeFileSync(new URL("../app/lib/flight/fixtures/hypothetical-1g-to-09c.json",import.meta.url),JSON.stringify({...trajectory,sampling},null,2)+"\n");
}
console.log(JSON.stringify({passed,checks,gpsStaticUsPerDay:gps.driftUsPerDay,gpsGeoidUsPerDay:gpsGeoid.driftUsPerDay,
  sampling,maximumDecimalRelativeError,rk4Rows,convergenceRatios,maximumAberrationErrorDeg,maximumLightTimeErrorSeconds,maximumLightTimePositionErrorKm}));
if (!passed) process.exitCode=1;
