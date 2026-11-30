import { describe, expect, it } from "vitest";
import { spacecraftDerivative } from "./spacecraftForces";
import type { SpacecraftForceModel } from "./spacecraftDynamics";

const model:SpacecraftForceModel={central:{muM3PerSec2:3.986004418e14,radiusM:6378137,
  zonalCoefficients:[1.08262668e-3,-2.532e-6,-1.6196e-6],poleAt:()=>[0,0.6,0.8]},
  dryMassKg:100,thrust:()=>({thrustN:[0,0,0],ispS:0})};
function derivative(y:Float64Array,m=model){const out=new Float64Array(7);spacecraftDerivative(0,y,out,m,true);return out;}

describe("F3 force model",()=>{
  it("matches the gradient of the zonal potential for a tilted pole",()=>{
    const y=new Float64Array([7e6,1.2e6,2e6,0,0,0,1000]);
    const potential=(r:number[])=>{
      const norm=Math.hypot(...r),s=(0.6*r[1]!+0.8*r[2]!)/norm;
      const [j2,j3,j4]=model.central.zonalCoefficients!;
      const p2=(3*s*s-1)/2,p3=(5*s**3-3*s)/2,p4=(35*s**4-30*s*s+3)/8;
      const ratio=model.central.radiusM/norm;
      return -model.central.muM3PerSec2/norm*(1-j2!*ratio**2*p2-j3!*ratio**3*p3-j4!*ratio**4*p4);
    };
    const actual=derivative(y);
    for(let i=0;i<3;i++){
      const plus=Array.from(y.slice(0,3)),minus=[...plus];
      plus[i]+=10;minus[i]-=10;
      expect(Math.abs(actual[i+3]!+(potential(plus)-potential(minus))/20)).toBeLessThan(2e-9);
    }
  });
  it("removes SRP in shadow and uses atmosphere co-rotation",()=>{
    const base:SpacecraftForceModel={central:{muM3PerSec2:0,radiusM:10},dryMassKg:100,
      thrust:()=>({thrustN:[0,0,0],ispS:0}),sun:{positionAt:()=>[1.495978707e11,0,0],areaM2:20}};
    const shadow=derivative(new Float64Array([-100,0,0,0,0,0,1000]),base);
    const lit=derivative(new Float64Array([100,0,0,0,0,0,1000]),base);
    expect(shadow.slice(3,6)).toEqual(new Float64Array([0,0,0]));
    expect(lit[3]).toBeLessThan(0);
    const drag={...base,sun:undefined,atmosphere:{densityKgPerM3:()=>1,dragCoefficient:2,areaM2:1,rotationRadPerSec:0.01}};
    expect(derivative(new Float64Array([100,0,0,0,1,0,1000]),drag).slice(3,6)).toEqual(new Float64Array([0,0,0]));
    expect(derivative(new Float64Array([100,0,0,0,2,0,1000]),drag)[4]).toBeLessThan(0);
  });
  it("keeps a planet-centred patched-conic handoff finite with an exclusion radius",()=>{
    const handoff:SpacecraftForceModel={central:{muM3PerSec2:1e14,radiusM:1},dryMassKg:1,
      thirdBodies:[{id:"planet",muM3PerSec2:4e14,distanceExclusionRadiusM:2e6,stateAt:()=>({positionM:[1e6,0,0],velocityMPerSec:[0,0,0]})}],
      thrust:()=>({thrustN:[0,0,0],ispS:0})};
    const out=derivative(new Float64Array([1e6,0,0,0,1,0,1]),handoff);
    expect(out.every(Number.isFinite)).toBe(true);
  });
});
