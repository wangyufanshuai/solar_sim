import { describe, expect, it } from "vitest";
import { FICTION_SI } from "./fictionReplayContract";
import { createHourglassReplay } from "./hourglassReplay";
import { HANHAI_SPIN_AXIS, HOURGLASS_G, hourglassInitialBodies } from "./hourglassSystem";
import { dailyInsolationFraction, HANHAI_CLIMATE, ZonalClimate } from "./latitudeClimate";

describe("approved Hourglass initial state", () => {
  it("uses centered five-body initial conditions and the declared large moon", () => {
    const bodies=hourglassInitialBodies();
    expect(bodies).toHaveLength(5);
    for(const quantity of ["position","velocity"] as const) {
      for(let axis=0;axis<3;axis++) {
        expect(Math.abs(bodies.reduce((sum,b)=>sum+b.mass*b[quantity][axis]!,0))).toBeLessThan(1e-14);
      }
    }
    const [a,b,,,moon]=bodies;
    const planet=bodies[3]!;
    expect(Math.hypot(...a!.position.map((value,i)=>value-b!.position[i]!))).toBeCloseTo(12,12);
    expect(Math.hypot(...moon!.position.map((value,i)=>value-planet.position[i]!))*FICTION_SI.metresPerAu).toBeCloseTo(384_400_000,2);
    const relativeSpeed=Math.hypot(...moon!.velocity.map((value,i)=>value-planet.velocity[i]!));
    expect(relativeSpeed**2).toBeCloseTo(HOURGLASS_G*(planet.mass+moon!.mass)*FICTION_SI.metresPerAu/384_400_000,12);
    expect(Math.hypot(...HANHAI_SPIN_AXIS)).toBeCloseTo(1,14);
  });

  it("starts the selected outer orbit and each scan candidate at the same eccentricity and inclination", () => {
    for (const expectedAxis of [undefined, 55, 64, 70, 76]) {
      const [a,b,c] = hourglassInitialBodies("stars", undefined, expectedAxis);
      const innerMass = a!.mass + b!.mass;
      const relative = (key: "position" | "velocity") => c![key].map((value, index) =>
        value - (a!.mass * a![key][index]! + b!.mass * b![key][index]!) / innerMass,
      );
      const position = relative("position");
      const velocity = relative("velocity");
      const radius = Math.hypot(...position);
      const mu = HOURGLASS_G * (innerMass + c!.mass);
      const semimajorAxis = 1 / (2 / radius - Math.hypot(...velocity) ** 2 / mu);
      expect(semimajorAxis).toBeCloseTo(expectedAxis ?? 64, 12);
      expect(radius / semimajorAxis - 1).toBeCloseTo(0.40, 13);
      expect(Math.atan2(Math.abs(velocity[2]!), Math.abs(velocity[1]!)) * 180 / Math.PI).toBeCloseTo(15, 12);
      expect(position[0]).toBeCloseTo(-radius, 12);
    }
  });

  it("produces five bodies and three light sources with climate at each published node", () => {
    const data=createHourglassReplay({durationYears:0.25,knotsPerYear:32,climateCells:8});
    expect(data.samples).toHaveLength(9);
    expect(data.diagnostics?.energySampleScope).toBe("replay-knots");
    expect(data.diagnostics?.maxRelativeEnergyError).toBeLessThan(1e-9);
    expect(data.bodies.filter(body=>body.kind==="moon")).toHaveLength(1);
    for(const s of data.samples) {
      expect(s.states).toHaveLength(5);
      expect(s.planetEnvironment!.lights).toHaveLength(3);
      expect(s.planetEnvironment!.temperatureK).toHaveLength(8);
      expect(s.planetEnvironment!.temperatureK.every(temp=>temp>0 && Number.isFinite(temp))).toBe(true);
    }
  });
});

describe("latitude energy balance", () => {
  it("gets the equinox average and the polar-day and polar-night limits", () => {
    expect(dailyInsolationFraction(0,0)).toBeCloseTo(1/Math.PI,15);
    expect(dailyInsolationFraction(1,0.5)).toBe(0.5);
    expect(dailyInsolationFraction(-1,0.5)).toBe(0);
  });

  it("preserves a uniform radiative equilibrium with closed polar boundaries", () => {
    const climate=new ZonalClimate(32);
    const absorbed=climate.latitudeDeg.map(()=>HANHAI_CLIMATE.olrAtReferenceWm2);
    const baseline=HANHAI_CLIMATE.referenceTemperatureK;
    const equilibrium=climate.equilibrium(absorbed);
    const after=climate.step(equilibrium,absorbed,FICTION_SI.secondsPerJulianYear/64);
    expect(Math.max(...after.map(t=>Math.abs(t-baseline)))).toBeLessThan(1e-10);
  });
});
