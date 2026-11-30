import { describe, expect, it } from "vitest";
import { integrateSpacecraftTrajectory, type IntegratedTrajectoryRequest, type SpacecraftForceModel } from "./spacecraftDynamics";
import { conicalShadowFactor, spacecraftDerivative, exponentialDensity } from "./spacecraftForces";

const EARTH_MU = 3.986004418e14;
const EARTH_RADIUS = 6_378_137;

function sampleTimes(endS: number, intervalS: number): number[] {
  return Array.from({ length: Math.floor(endS / intervalS) + 1 }, (_, index) => index * intervalS);
}

function centralModel(thrust: SpacecraftForceModel["thrust"]): SpacecraftForceModel {
  return {
    central: { muM3PerSec2: EARTH_MU, radiusM: EARTH_RADIUS, soiRadiusM: 924_000_000 },
    dryMassKg: 500,
    thrust,
  };
}

describe("F3 spacecraft dynamics", () => {
  const freeFlight = (changes: Partial<IntegratedTrajectoryRequest> = {}): IntegratedTrajectoryRequest => ({
    craftId:"analytic-flight", epochTdbSeconds:0,
    initialState:{positionM:[100,0,0], velocityMPerSec:[0,0,0], massKg:1000},
    sampleTimesS:[0,30], frame:"ICRF", origin:{bodyId:"earth"},
    model:{central:{muM3PerSec2:0,radiusM:1},dryMassKg:500,thrust:()=>({thrustN:[0,0,0],ispS:100})},
    ...changes,
  });

  it("keeps a circular two-body orbit bounded with DOP853", () => {
    const radius = EARTH_RADIUS + 400_000;
    const circularSpeed = Math.sqrt(EARTH_MU / radius);
    const result = integrateSpacecraftTrajectory({
      craftId: "two-body-test",
      epochTdbSeconds: 0,
      initialState: { positionM: [radius, 0, 0], velocityMPerSec: [0, circularSpeed, 0], massKg: 1000 },
      sampleTimesS: sampleTimes(6000, 60),
      model: centralModel(() => ({ thrustN: [0, 0, 0], ispS: 300 })),
      frame: "ICRF",
      origin: { bodyId: "earth" },
      integrator: { relativeTolerance: 1e-11, absoluteTolerance: 1e-6, maxStepS: 120 },
    });
    const radii = result.trajectory.samples.map((sample) => Math.hypot(...sample.pos) * 1000);
    const radiusError = Math.max(...radii.map((value) => Math.abs(value - radius)));
    expect(radiusError).toBeLessThan(2);
    expect(result.diagnostics.acceptedSteps).toBeGreaterThan(0);
    expect(result.trajectory.samples.every((sample) => sample.massKg === 1000)).toBe(true);
  });

  it("integrates finite thrust and reports burn events with rocket-equation mass flow", () => {
    const thrust = 1000;
    const isp = 100;
    const result = integrateSpacecraftTrajectory({
      craftId: "finite-thrust-test",
      epochTdbSeconds: 10_000,
      initialState: { positionM: [EARTH_RADIUS + 400_000, 0, 0], velocityMPerSec: [0, 7672.6, 0], massKg: 1000 },
      sampleTimesS: [0, 5, 10, 15, 20],
      maneuverTimesS:[10],
      model: centralModel((tdbSeconds) => ({ thrustN: tdbSeconds < 10_010 ? [thrust, 0, 0] : [0, 0, 0], ispS: isp })),
      frame: "ICRF",
      origin: { bodyId: "earth" },
      integrator: { relativeTolerance: 1e-10, absoluteTolerance: 1e-7, maxStepS: 2 },
    });
    const finalMass = result.trajectory.samples.at(-1)!.massKg;
    expect(finalMass).toBeCloseTo(1000 - (thrust / (isp * 9.80665)) * 10, 5);
    expect(result.trajectory.events.map((event) => event.kind)).toEqual(["burn-start", "burn-end"]);
    expect(result.trajectory.samples[1]!.thrustN[0]).toBe(thrust);
    expect(result.trajectory.samples.at(-1)!.thrustN[0]).toBe(0);
  });

  it("detects a central-body eclipse transition from the configured Sun geometry", () => {
    const model = { ...centralModel(() => ({ thrustN: [0, 0, 0], ispS: 300 })), central: { muM3PerSec2: 0, radiusM: EARTH_RADIUS } };
    const result = integrateSpacecraftTrajectory({
      craftId: "eclipse-test",
      epochTdbSeconds: 0,
      initialState: { positionM: [-EARTH_RADIUS - 400_000, 0, 0], velocityMPerSec: [0, 0, 0], massKg: 1000 },
      sampleTimesS: [0, 1, 2],
      model: {
        ...model,
        sun: { muM3PerSec2: 1.3271244e20, positionAt: (tdbSeconds) => tdbSeconds < 1 ? [149_597_870_700, 0, 0] : [149_597_870_700, 1_000_000_000_000, 0], irradianceWPerM2: 1361, areaM2: 1, coefficientOfReflectivity: 1 },
      },
      frame: "ICRF",
      origin: { bodyId: "earth" },
    });
    expect(result.trajectory.events.map((event) => event.kind)).toEqual(["eclipse-out"]);
  });

  it("matches the vacuum rocket equation through automatic propellant exhaustion", () => {
    const mass = 1000, dry = 999.9, force = 100, isp = 100;
    const result = integrateSpacecraftTrajectory(freeFlight({
      sampleTimesS:[0,5,10],
      model:{central:{muM3PerSec2:0,radiusM:1},dryMassKg:dry,thrust:()=>({thrustN:[force,0,0],ispS:isp})},
      integrator:{maxStepS:2,relativeTolerance:1e-12,absoluteTolerance:1e-9},
    }));
    const final = result.trajectory.samples.at(-1)!;
    expect(final.massKg).toBe(dry);
    expect(final.thrustN).toEqual([0,0,0]);
    expect(final.vel[0]*1000).toBeCloseTo(isp*9.80665*Math.log(mass/dry),7);
    const cutoff = result.trajectory.events.find(e=>e.kind==="burn-end")!;
    expect(cutoff.tdb.secondsSinceJ2000).toBeCloseTo((mass-dry)*isp*9.80665/force,6);
    expect(cutoff.label).toBe("propellant-depleted");
    expect(result.diagnostics.maxNormalizedError).toBeLessThanOrEqual(1);
  });

  it("stops at non-sample burn boundaries and applies an actual co-moving staging mass drop", () => {
    const burnStart=3.125, burnEnd=11.75, force=10, isp=100;
    const result=integrateSpacecraftTrajectory(freeFlight({
      maneuverTimesS:[burnStart,burnEnd],
      staging:[{timeS:20,massDropKg:100,dryMassKgAfter:400,label:"drop-empty-stage"}],
      model:{central:{muM3PerSec2:0,radiusM:1},dryMassKg:500,
        thrust:t=>({thrustN:t>=burnStart&&t<burnEnd?[force,0,0]:[0,0,0],ispS:isp})},
    }));
    expect(result.trajectory.samples.at(-1)!.massKg).toBeCloseTo(900-force/(isp*9.80665)*(burnEnd-burnStart),8);
    expect(result.trajectory.events.map(e=>e.kind)).toEqual(["burn-start","burn-end","staging"]);
    expect(result.trajectory.events[0]!.tdb.secondsSinceJ2000).toBeCloseTo(burnStart,6);
    expect(result.trajectory.events[1]!.tdb.secondsSinceJ2000).toBeCloseTo(burnEnd,6);
    expect(result.trajectory.events[2]!.tdb.secondsSinceJ2000).toBe(20);
  });

  it("locates eclipse, periapsis and SOI roots between coarse output samples", () => {
    const result=integrateSpacecraftTrajectory(freeFlight({
      initialState:{positionM:[100,-30,0],velocityMPerSec:[0,2,0],massKg:1000},
      model:{central:{muM3PerSec2:0,radiusM:10,soiRadiusM:Math.hypot(100,20)},dryMassKg:500,
        thrust:()=>({thrustN:[0,0,0],ispS:0}),
        sun:{positionAt:()=>[-1e9,0,0],areaM2:0}},
      integrator:{maxStepS:2},
    }));
    const time=(kind:string)=>result.trajectory.events.filter(e=>e.kind===kind).map(e=>e.tdb.secondsSinceJ2000);
    expect(time("eclipse-in")[0]).toBeCloseTo(10,4);
    expect(time("eclipse-out")[0]).toBeCloseTo(20,4);
    expect(time("periapsis")[0]).toBeCloseTo(15,6);
    expect(time("soi")[0]).toBeCloseTo(5,6);
    expect(time("soi")[1]).toBeCloseTo(25,6);
  });

  it("allows a dry spacecraft to coast and leaves caller inputs untouched", () => {
    const request=freeFlight();
    const copy=JSON.stringify(request.initialState);
    const result=integrateSpacecraftTrajectory({...request,model:{...request.model,dryMassKg:1000}});
    expect(result.trajectory.samples.at(-1)!.massKg).toBe(1000);
    expect(JSON.stringify(request.initialState)).toBe(copy);
    expect(result.trajectory.events).toEqual([]);
  });

  it("keeps a periapsis that lands on an output boundary", () => {
    const a=2e7,e=0.6,period=2*Math.PI*Math.sqrt(a**3/EARTH_MU);
    const result=integrateSpacecraftTrajectory(freeFlight({
      initialState:{positionM:[-a*(1+e),0,0],velocityMPerSec:[0,-Math.sqrt(EARTH_MU*(1-e)/(a*(1+e))),0],massKg:1000},
      sampleTimesS:[0,period/2,period,1.5*period,2*period,2.5*period,3*period],
      model:centralModel(()=>({thrustN:[0,0,0],ispS:0})),
    }));
    const events=result.trajectory.events.filter(e=>e.kind==="periapsis");
    expect(events.length).toBe(3);
    events.forEach((event,i)=>expect(event.tdb.secondsSinceJ2000).toBeCloseTo((i+0.5)*period,3));
  });

  it("fails when the minimum step cannot meet the requested tolerance", () => {
    expect(()=>integrateSpacecraftTrajectory(freeFlight({
      initialState:{positionM:[7e6,0,0],velocityMPerSec:[0,7600,0],massKg:1000},
      sampleTimesS:[0,200],model:centralModel(()=>({thrustN:[0,0,0],ispS:0})),
      integrator:{relativeTolerance:1e-30,absoluteTolerance:1e-30,initialStepS:100,minStepS:100,maxStepS:100},
    }))).toThrow("minimum step");
  });

  it.each([NaN,Infinity,-1,0])("rejects invalid tolerance %s", value => {
    expect(()=>integrateSpacecraftTrajectory(freeFlight({integrator:{relativeTolerance:value}}))).toThrow(RangeError);
  });

  it("rejects invalid callbacks, impossible staging and step-budget exhaustion", () => {
    const request=freeFlight();
    expect(()=>integrateSpacecraftTrajectory({...request,model:{...request.model,thrust:()=>({thrustN:[1,0,0],ispS:0})}})).toThrow("Isp");
    expect(()=>integrateSpacecraftTrajectory({...request,model:{...request.model,attitude:()=>[0,0,0,2]}})).toThrow("quaternion");
    expect(()=>integrateSpacecraftTrajectory({...request,staging:[{timeS:10,massDropKg:900,label:"invalid"}]})).toThrow("dry mass");
    expect(()=>integrateSpacecraftTrajectory({...request,integrator:{maxAcceptedSteps:1}})).toThrow("step limit");
    expect(()=>integrateSpacecraftTrajectory({...request,sampleTimesS:[0,Infinity]})).toThrow(RangeError);
  });
});

describe("F10 environmental forces", () => {
  it("reduces a uniformly bright solar disc continuously through both contacts", () => {
    const sunAngularRadius = 0.004;
    const occulterAngularRadius = 0.02;
    const visibilityAt = (separation: number) => conicalShadowFactor({
      separationRad: separation, sunAngularRadiusRad: sunAngularRadius,
      occulterAngularRadiusRad: occulterAngularRadius, occulterInFront: true,
    });
    const inner = occulterAngularRadius - sunAngularRadius;
    const outer = occulterAngularRadius + sunAngularRadius;
    expect(visibilityAt(inner - 1e-8)).toBe(0);
    expect(visibilityAt(inner + 1e-8)).toBeLessThan(1e-7);
    const centre = visibilityAt(occulterAngularRadius);
    expect(centre).toBeGreaterThan(0.5);
    expect(centre).toBeLessThan(0.55);
    expect(visibilityAt(outer - 1e-8)).toBeGreaterThan(1 - 1e-7);
    expect(visibilityAt(outer + 1e-8)).toBe(1);
  });

  it("uses finite-disc visibility in the cannonball acceleration", () => {
    const state = Float64Array.of(-EARTH_RADIUS - 400_000, 0, 0, 0, 0, 0, 1000);
    const result = new Float64Array(7);
    const model: SpacecraftForceModel = {
      ...centralModel(() => ({ thrustN: [0, 0, 0], ispS: 0 })),
      central: { muM3PerSec2: 0, radiusM: EARTH_RADIUS },
      sun: { positionAt: () => [149_597_870_700 - EARTH_RADIUS - 400_000, 0, 0],
        areaM2: 10, coefficientOfReflectivity: 1.2, shadowFactorAt: () => 0.25 },
    };
    spacecraftDerivative(0, state, result, model, false);
    expect(result[3]).toBeCloseTo(-0.25 * 1361 / 299_792_458 * 12 / 1000, 20);
  });

  it("opposes the velocity relative to the co-rotating exponential atmosphere", () => {
    const radius = EARTH_RADIUS + 400_000;
    const rotation = 7.292115e-5;
    const mass = 1000;
    const state = Float64Array.of(radius, 0, 0, 0, rotation * radius + 100, 0, mass);
    const result = new Float64Array(7);
    const density = exponentialDensity({ referenceAltitudeM: 350_000, referenceDensityKgPerM3: 1e-11, scaleHeightM: 50_000 });
    expect(density(400_000)).toBeCloseTo(1e-11 / Math.E, 24);
    spacecraftDerivative(0, state, result, {
      ...centralModel(() => ({ thrustN: [0, 0, 0], ispS: 0 })),
      central: { muM3PerSec2: 0, radiusM: EARTH_RADIUS },
      atmosphere: { densityKgPerM3: density, rotationRadPerSec: rotation, areaM2: 10, dragCoefficient: 2 },
    }, false);
    expect(result[4]).toBeCloseTo(-0.5 * density(400_000) * 20 * 100 ** 2 / mass, 22);
  });
});
