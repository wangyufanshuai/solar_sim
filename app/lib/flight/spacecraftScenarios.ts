import type { EphemerisEvaluator } from "../astro/contract";
import { DE440_GM } from "../astro/de440Constants";
import { iauRotation } from "../astro/iauOrientation";
import { attitudeForDirection } from "./attitude";
import { thirdBodyForceFromEphemeris } from "./ephemerisForces";
import type { IntegratedTrajectoryRequest } from "./spacecraftDynamics";

const radius=6378137, altitude=400000, mu=DE440_GM[399]!;
const poleAt=(t:number)=>{
  const m=iauRotation("earth",t).matrix;
  return [m[2],m[5],m[8]] as const;
};
const central={muM3PerSec2:mu,radiusM:radius,j2:1.08262668e-3,poleAt,soiRadiusM:924000000};

/** Synthetic initial conditions and burn plan, not a reconstructed Artemis mission. */
export function finiteThrustDemoRequest():IntegratedTrajectoryRequest {
  return {
    craftId:"synthetic-finite-thrust-and-staging",epochTdbSeconds:0,frame:"ICRF",origin:{bodyId:"earth"},thrustAxisBody:[1,0,0],
    initialState:{positionM:[radius+altitude,0,0],velocityMPerSec:[0,Math.sqrt(mu/(radius+altitude)),0],massKg:50000},
    sampleTimesS:Array.from({length:241},(_,i)=>i*30),maneuverTimesS:[0,900],
    staging:[{timeS:900,massDropKg:4000,dryMassKgAfter:22500,label:"synthetic-empty-stage-separation"}],
    model:{central,dryMassKg:26500,
      attitude:(_t,y)=>attitudeForDirection([y[3]!,y[4]!,y[5]!]),
      thrust:(t,y)=>{
        const speed=Math.hypot(y[3]!,y[4]!,y[5]!);
        return {thrustN:t<900?[20000*y[3]!/speed,20000*y[4]!/speed,20000*y[5]!/speed]:[0,0,0],ispS:450};
      }},
    integrator:{relativeTolerance:1e-10,maxStepS:30},
  };
}

/** A synthetic 48-hour LEO with real DE440 Moon tides. */
export function lunarPerturbationDemoRequest(evaluator:EphemerisEvaluator):IntegratedTrajectoryRequest {
  return {
    craftId:"synthetic-leo-lunar-perturbation",epochTdbSeconds:0,frame:"ICRF",origin:{bodyId:"earth"},thrustAxisBody:[1,0,0],
    initialState:{positionM:[radius+altitude,0,0],velocityMPerSec:[0,Math.sqrt(mu/(radius+altitude)),0],massKg:1000},
    sampleTimesS:Array.from({length:2881},(_,i)=>i*60),
    model:{central,thirdBodies:[thirdBodyForceFromEphemeris(evaluator,"moon","earth",DE440_GM[301]!)],
      dryMassKg:900,thrust:()=>({thrustN:[0,0,0],ispS:0})},
    integrator:{relativeTolerance:1e-10,maxStepS:60},
  };
}
