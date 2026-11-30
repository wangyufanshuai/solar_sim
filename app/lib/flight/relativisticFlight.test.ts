import { describe, expect, it } from "vitest";
import { aberratePhotonDirection, constantProperAcceleration, constantProperAccelerationFromCoordinateTime, constantProperAccelerationTrajectory, flipProperAccelerationTrajectory, gpsClockRate, gpsGeoidClockRate, shapiroDelaySeconds, SPEED_OF_LIGHT_M_PER_S, STANDARD_GRAVITY_M_PER_S2, validateLocalRelativisticTrajectory } from "./relativisticFlight";
import type { LocalRelativisticTrajectory } from "../astro/contract";
import publishedWorldline from "./fixtures/hypothetical-1g-to-09c.json";
import proximaWorldline from "./fixtures/hypothetical-1g-flip-to-proxima.json";

describe("F6 relativistic flight primitives", () => {
  it("matches the GPS weak-field clock-rate scale", () => {
    const result=gpsClockRate(3.986004418e14,26_560_000,6_378_137);
    expect(result.driftUsPerDay).toBeCloseTo(38.4373,3);
    expect(result.driftUsPerDay).toBeCloseTo(38.6,0);
    expect(result.gravitationalDriftUsPerDay).toBeCloseTo(45.7,0);
    expect(result.kinematicDriftUsPerDay).toBeCloseTo(-7.2,0);
    expect(result.driftUsPerDay).toBeCloseTo(result.gravitationalDriftUsPerDay+result.kinematicDriftUsPerDay,10);
    expect(result.fractionalRate).toBeGreaterThan(0);
    expect(result.model).toBe("weak-field-static-plus-kinematic");
  });
  it("matches the published GPS geoid rate and the opposite-sign frequency preset", () => {
    const result=gpsGeoidClockRate(26_561_750,3.986004418e14);
    expect(Math.abs(result.fractionalRate-4.4647e-10)).toBeLessThan(5e-15);
    expect(result.driftUsPerDay).toBeCloseTo(38.575,2);
    expect(result.frequencyPresetFractionalRate).toBe(-result.fractionalRate);
    expect(result.model).toBe("weak-field-geoid-plus-kinematic");
  });
  it("adds a positive Schwarzschild delay to geometric light time", () => {
    const result=shapiroDelaySeconds(1.32712440018e20,1.495978707e11,1.495978707e11,1.495978707e11);
    expect(result.shapiroSeconds).toBeGreaterThan(0);
    expect(result.totalSeconds).toBeGreaterThan(result.geometricSeconds);
  });
  it("satisfies the 1g hyperbolic closed forms and inverse time map", () => {
    const tau=86400, state=constantProperAcceleration(tau), inverse=constantProperAccelerationFromCoordinateTime(state.coordinateTimeS);
    expect(state.velocityMPerSec).toBeLessThan(SPEED_OF_LIGHT_M_PER_S);
    expect(inverse.properTimeS).toBeCloseTo(tau,10);
    expect(state.gamma).toBeCloseTo(1/Math.sqrt(1-(state.velocityMPerSec/SPEED_OF_LIGHT_M_PER_S)**2),12);
    expect(state.beta).toBeCloseTo(state.velocityMPerSec/SPEED_OF_LIGHT_M_PER_S,14);
    expect(state.positionM).toBeGreaterThan(0);
  });
  it("retains the Newtonian limit for short burns without cosh subtraction", () => {
    for (const time of [1e-6,0.01,1]) {
      const state=constantProperAcceleration(time);
      expect(Math.abs(state.positionM/(0.5*9.80665*time*time)-1)).toBeLessThan(2e-15);
      const inverse=constantProperAccelerationFromCoordinateTime(state.coordinateTimeS);
      expect(Math.abs(inverse.properTimeS/time-1)).toBeLessThan(2e-15);
      expect(Math.abs(inverse.positionM/state.positionM-1)).toBeLessThan(2e-15);
    }
  });
  it("retains the supplied coordinate epoch and rejects unresolvable near-c states", () => {
    expect(constantProperAccelerationFromCoordinateTime(1e8).coordinateTimeS).toBe(1e8);
    expect(constantProperAcceleration(0,Number.MIN_VALUE).positionM).toBe(0);
    expect(()=>constantProperAcceleration(1e10)).toThrow(RangeError);
  });
  it("emits a monotonic trajectory with both time coordinates", () => {
    const trajectory=constantProperAccelerationTrajectory(3600,5);
    expect(trajectory.samples).toHaveLength(5);
    expect(trajectory.samples[0].properTimeS).toBe(0);
    expect(trajectory.samples[0].posM).toEqual([0,0,0]);
    expect(trajectory.referenceFrame).toBe("local-inertial");
    expect(trajectory.units.position).toBe("m");
    expect(trajectory.samples.at(-1)?.properTimeS).toBe(3600);
    for (let index=1; index<trajectory.samples.length; index++) {
      expect(trajectory.samples[index].coordinateTimeS).toBeGreaterThan(trajectory.samples[index-1].coordinateTimeS);
      expect(trajectory.samples[index].properTimeS).toBeGreaterThan(trajectory.samples[index-1].properTimeS);
    }
    expect(trajectory.mode).toBe("hypothetical-constant-proper-acceleration");
  });
  it("matches the beta 0.9 transverse aberration reference", () => {
    const beta=0.9, result=aberratePhotonDirection([0,-1,0],[beta*SPEED_OF_LIGHT_M_PER_S,0,0]);
    const expectedForwardComponent=beta, expectedTransverseComponent=Math.sqrt(1-beta*beta), expectedShiftRad=Math.asin(beta);
    expect(result.observerSourceDirection[0]).toBeCloseTo(expectedForwardComponent,12);
    expect(result.observerSourceDirection[1]).toBeCloseTo(expectedTransverseComponent,12);
    expect(Math.atan2(result.observerSourceDirection[0],result.observerSourceDirection[1])).toBeCloseTo(expectedShiftRad,12);
    expect(result.frequencyRatio).toBeCloseTo(1/Math.sqrt(1-beta*beta),12);
    expect(result.model).toBe("special-relativistic-aberration");
  });
  it("round trips a non-axis Lorentz boost and its frequency ratio", () => {
    const velocity=[0.3*SPEED_OF_LIGHT_M_PER_S,-0.4*SPEED_OF_LIGHT_M_PER_S,0.2*SPEED_OF_LIGHT_M_PER_S] as const;
    const forward=aberratePhotonDirection([3,4,-1],velocity);
    const inverse=aberratePhotonDirection(forward.observerPhotonDirection,[-velocity[0],-velocity[1],-velocity[2]]);
    for (let axis=0;axis<3;axis++) expect(inverse.observerPhotonDirection[axis]).toBeCloseTo(forward.labPhotonDirection[axis],14);
    expect(forward.frequencyRatio*inverse.frequencyRatio).toBeCloseTo(1,14);
    expect(aberratePhotonDirection([1e308,1e308,1e308],[0,0,0]).observerPhotonDirection[0]).toBeCloseTo(1/Math.sqrt(3),14);
  });
  it("retains a tiny positive Shapiro signal with coincident and radial limits", () => {
    expect(shapiroDelaySeconds(3.986004418e14,7e6,7e6,0).totalSeconds).toBe(0);
    expect(shapiroDelaySeconds(3.986004418e14,7e6,7e6,1e-9).shapiroSeconds).toBeGreaterThan(0);
    const radial=shapiroDelaySeconds(3.986004418e14,7e6,8e6,1e6);
    expect(radial.shapiroSeconds).toBeCloseTo(2*3.986004418e14/SPEED_OF_LIGHT_M_PER_S**3*Math.log(8/7),24);
  });
  it.each([[-1,9.8],[1,-1],[1,0]])("rejects invalid relativistic inputs", (time,acceleration) => { expect(()=>constantProperAcceleration(time,acceleration)).toThrow(RangeError); });
  it("rejects invalid light-path triangles and sample counts", () => {
    expect(()=>shapiroDelaySeconds(1,10,20,5)).toThrow(RangeError);
    expect(()=>constantProperAccelerationTrajectory(1,1)).toThrow(RangeError);
    expect(()=>aberratePhotonDirection([0,0,0],[0,0,0])).toThrow(RangeError);
    expect(()=>aberratePhotonDirection([1,0,0],[SPEED_OF_LIGHT_M_PER_S,0,0])).toThrow(RangeError);
  });
});

describe("R6 local worldline data boundary", () => {
  const generated=()=>constantProperAccelerationTrajectory(3600,3);
  it("accepts the published fixture, including sampling, without modifying it", () => {
    expect(validateLocalRelativisticTrajectory(publishedWorldline,{requireSampling:true})).toBe(publishedWorldline);
  });
  it("permits an in-memory worldline without measured sampling errors", () => {
    const input=generated();
    const canonical: LocalRelativisticTrajectory=validateLocalRelativisticTrajectory(input);
    expect(canonical).toBe(input);
    expect(()=>validateLocalRelativisticTrajectory(input,{requireSampling:true})).toThrow(/sampling metadata/);
    expect(()=>constantProperAccelerationTrajectory(0,2)).toThrow(RangeError);
  });
  it("accepts a rotated local axis without interpreting it as ICRF", () => {
    const input=generated(),axis=[Math.SQRT1_2,Math.SQRT1_2,0] as const;
    const rotated={...input,travelAxisLocal:axis,samples:input.samples.map(sample=>({...sample,
      posM:axis.map(component=>component*sample.posM[0]),velMPerSec:axis.map(component=>component*sample.velMPerSec[0])}))};
    expect(validateLocalRelativisticTrajectory(rotated)).toBe(rotated);
  });
  const invalidCases:readonly [string,(input:LocalRelativisticTrajectory)=>unknown][]=[
    ["wrong rest-event clock",w=>({...w,samples:w.samples.map((s,i)=>i===0?{...s,coordinateTimeS:1}:s)})],
    ["superluminal beta",w=>({...w,samples:w.samples.map((s,i)=>i===1?{...s,beta:1}:s)})],
    ["off-axis position",w=>({...w,samples:w.samples.map((s,i)=>i===1?{...s,posM:[s.posM[0],1,0]}:s)})],
    ["nonfinite clock",w=>({...w,samples:w.samples.map((s,i)=>i===1?{...s,properTimeS:NaN}:s)})],
    ["inconsistent gamma",w=>({...w,samples:w.samples.map((s,i)=>i===1?{...s,gamma:2}:s)})],
    ["non-unit axis",w=>({...w,travelAxisLocal:[1,1,0]})],
    ["wrong units",w=>({...w,units:{...w.units,position:"km"}})],
    ["foreign absolute epoch",w=>({...w,tdb:{scale:"TDB",secondsSinceJ2000:0}})],
    ["inferred mass",w=>({...w,samples:w.samples.map((s,i)=>i===1?{...s,massKg:1}:s)})],
    ["sampling count mismatch",w=>({...w,sampling:{sampleCount:99,parameter:"proper-time",interpolation:"coordinate-time cubic Hermite",maximumMidpointPositionErrorM:0,maximumMidpointProperTimeErrorS:0}})],
  ];
  it.each(invalidCases)("rejects %s",(_label,makeInvalid)=>{
    expect(()=>validateLocalRelativisticTrajectory(makeInvalid(generated()))).toThrow(RangeError);
  });
});

describe("S6 symmetric 1g worldline", () => {
  const distanceM = 4e16;
  const samplesPerLeg = 9;
  const mode = "hypothetical-1g-flip";

  it("shares an analytic midpoint and reaches the target at rest", () => {
    const trajectory = flipProperAccelerationTrajectory(distanceM, samplesPerLeg);
    expect(trajectory.mode).toBe(mode);
    expect(trajectory.samples).toHaveLength(2 * samplesPerLeg - 1);
    const middle = trajectory.samples[samplesPerLeg - 1]!;
    const end = trajectory.samples.at(-1)!;
    const c = SPEED_OF_LIGHT_M_PER_S;
    const g = STANDARD_GRAVITY_M_PER_S2;
    const gamma = 1 + g * distanceM / (2 * c ** 2);
    expect(middle.posM).toEqual([distanceM / 2, 0, 0]);
    expect(middle.beta).toBeCloseTo(Math.sqrt(1 - 1 / gamma ** 2), 14);
    expect(end.properTimeS).toBe(2 * middle.properTimeS);
    expect(end.coordinateTimeS / (2 * c / g * Math.sqrt(gamma ** 2 - 1))).toBeCloseTo(1, 14);
    expect(end.posM).toEqual([distanceM, 0, 0]);
    expect(end.velMPerSec).toEqual([0, 0, 0]);
    expect(end.beta).toBe(0);
    for (let index = 0; index < samplesPerLeg; index++) {
      expect(trajectory.samples[index]!.beta).toBe(trajectory.samples.at(-1 - index)!.beta);
    }
  });

  it("accepts the flip explicitly and rejects a nonrest endpoint", () => {
    const trajectory = flipProperAccelerationTrajectory(distanceM, samplesPerLeg);
    expect(validateLocalRelativisticTrajectory(trajectory, { mode })).toBe(trajectory);
    const moving = { ...trajectory, samples: trajectory.samples.slice(0, -1) };
    expect(() => validateLocalRelativisticTrajectory(moving, { mode })).toThrow(/final rest event/);
    expect(() => validateLocalRelativisticTrajectory(trajectory)).toThrow(/mode/);
  });

  it("rejects a zero-distance flip and legs without two endpoints", () => {
    expect(() => flipProperAccelerationTrajectory(0, samplesPerLeg)).toThrow(RangeError);
    expect(() => flipProperAccelerationTrajectory(distanceM, 1)).toThrow(RangeError);
  });

  it("loads the 8193-sample Proxima fixture with its interpolation evidence", () => {
    const trajectory = validateLocalRelativisticTrajectory(proximaWorldline, { mode, requireSampling: true });
    expect(trajectory.samples).toHaveLength(8193);
    expect(trajectory.samples[4096]!.beta).toBeCloseTo(0.9496532773939435, 12);
    expect(trajectory.samples.at(-1)!.beta).toBe(0);
  });
});
