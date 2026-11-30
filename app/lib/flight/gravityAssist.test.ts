import { describe, expect, it } from "vitest";
import { evaluateGravityAssist } from "./gravityAssist";

describe("F5 patched-conic gravity assist candidate", () => {
  it("conserves planet-relative speed and reports turn/impact geometry", () => {
    const candidate=evaluateGravityAssist({bodyId:"earth",bodyRadiusKm:6378.137,bodyMuKm3PerSec2:398600.4418,bodyVelocityKmPerSec:[29.8,0,0],incomingVInfKmPerSec:[5,0,0],periapsisRadiusKm:6678.137,flybyAxis:[0,0,1]});
    expect(candidate.status).toBe("valid");
    expect(candidate.periapsisAltitudeKm).toBeCloseTo(300,10);
    expect(candidate.incomingVInfKmPerSec).toBeCloseTo(candidate.outgoingVInfKmPerSec,12);
    expect(candidate.turnAngleRad).toBeGreaterThan(0);
    expect(candidate.impactParameterKm).toBeGreaterThan(candidate.periapsisRadiusKm);
    expect(candidate.outgoingHeliocentricVelocityKmPerSec[0]).toBeCloseTo(29.8+5*Math.cos(candidate.turnAngleRad),12);
  });
  it("supports the opposite B-plane turn with the same energy", () => {
    const common={bodyId:"jupiter",bodyRadiusKm:71492,bodyMuKm3PerSec2:126712764.8,bodyVelocityKmPerSec:[0,13,0] as [number,number,number],incomingVInfKmPerSec:[8,0,0] as [number,number,number],periapsisRadiusKm:150000,flybyAxis:[0,0,1] as [number,number,number]};
    const plus=evaluateGravityAssist({...common,turnSign:1}),minus=evaluateGravityAssist({...common,turnSign:-1});
    expect(plus.turnAngleRad).toBeCloseTo(minus.turnAngleRad,14);
    expect(plus.outgoingVInfKmPerSec).toBeCloseTo(minus.outgoingVInfKmPerSec,14);
    expect(plus.outgoingHeliocentricVelocityKmPerSec[1]).toBeGreaterThan(13);
    expect(minus.outgoingHeliocentricVelocityKmPerSec[1]).toBeLessThan(13);
  });
  it.each([
    {periapsisRadiusKm:6378.137},
    {periapsisRadiusKm:6000},
  ])("rejects impact trajectories", ({periapsisRadiusKm}) => {
    expect(()=>evaluateGravityAssist({bodyId:"earth",bodyRadiusKm:6378.137,bodyMuKm3PerSec2:398600.4418,bodyVelocityKmPerSec:[0,0,0],incomingVInfKmPerSec:[5,0,0],periapsisRadiusKm,flybyAxis:[0,0,1]})).toThrow(RangeError);
  });
});
