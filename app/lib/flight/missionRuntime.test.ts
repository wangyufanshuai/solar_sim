import { describe, expect, it } from "vitest";
import type { EphemerisEvaluator, Vec3 } from "../astro/contract";
import { attitudeForDirection } from "./attitude";
import { runMissionScript, type MissionContext } from "./missionRuntime";
import { validateMissionScript, type MissionScript } from "./missionScript";
import { scale, unit } from "./planetaryConics";
import { integrateSpacecraftTrajectory } from "./spacecraftDynamics";

const initial: MissionScript = {
  id: "mission-test",
  revision: 1,
  epochTdbS: 600_000_000,
  frame: "ICRF",
  origin: "SSB",
  spacecraft: { dryMassKg: 50 },
  initialState: { positionM: [10_000, 0, 0], velocityMPerSec: [0, 2, 0], massKg: 100 },
  forceModel: { central: { muM3PerSec2: 0, radiusM: 0 } },
  segments: [{ id: "coast", kind: "propagate", endS: 10, sampleStepS: 5 }],
};

describe("F10 enhanced mission forces", () => {
  it("uses a selected Mars spherical harmonic field and reports the coefficient source", async () => {
    const script: MissionScript = {
      ...initial, origin: { bodyId: "mars-barycenter" },
      initialState: { positionM: [3_900_000, 0, 0], velocityMPerSec: [0, 2_550, 1_300], massKg: 100 },
      forceModel: { central: { muM3PerSec2: 4.28283758157561e13, radiusM: 3_396_000 } },
      segments: [{ id: "mars-orbit", kind: "propagate", endS: 400, sampleStepS: 400 }],
    };
    const point = await runMissionScript(script);
    const fixed = await runMissionScript({ ...script, forceModel: { ...script.forceModel, gravityField: { body: "mars" } } });
    const endpoint = (run: typeof point) => run.segments[0]!.trajectory.samples.at(-1)!.pos;
    expect(Math.hypot(...endpoint(point).map((p, index) => p - endpoint(fixed)[index]!))).toBeGreaterThan(0.05);
    expect(fixed.segments[0]!.gravitySource).toMatchObject({
      name: "JGMRO120D", degree: 8, order: 8, coefficientSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
  });

  it("requires realization data when Earth harmonics are selected", async () => {
    const script: MissionScript = { ...initial, origin: { bodyId: "earth" },
      forceModel: { ...initial.forceModel, gravityField: { body: "earth" } } };
    await expect(runMissionScript(script)).rejects.toThrow(/orientation asset/);
  });
});

describe("mission script runtime", () => {
  it("locates selected SOI, entry and periapsis events without adding output samples", async () => {
    const script: MissionScript = {
      ...initial, origin: { bodyId: "mars-barycenter" },
      initialState: { positionM: [-1_000, 300, 0], velocityMPerSec: [100, 0, 0], massKg: 100 },
      segments: [{ id: "approach", kind: "propagate", endS: 20, sampleStepS: 20, events: [
        { kind: "soi", id: "soi", radiusM: 500 },
        { kind: "entry-sphere", id: "entry", radiusM: 400 },
        { kind: "periapsis", id: "closest" },
      ] }],
    };
    const result = await runMissionScript(script);
    expect(result.segments[0]!.trajectory.samples).toHaveLength(2);
    expect(result.events.map(({ kind, label }) => [kind, label])).toEqual([
      ["soi", "soi"], ["soi", "entry"], ["periapsis", "closest"], ["soi", "soi"],
    ]);
    const expected = [6, (1_000 - Math.sqrt(400 ** 2 - 300 ** 2)) / 100, 10, 14];
    result.events.forEach(({ tdb }, i) => expect(tdb.secondsSinceJ2000 - script.epochTdbS).toBeCloseTo(expected[i]!, 5));
  });

  it("drops dry hardware without spending propellant and labels prescribed burn events", async () => {
    const result = await runMissionScript({ ...initial, segments: [
      { id: "coast", kind: "propagate", endS: 5, events: [
        { kind: "staging", id: "separate", timeS: 3, massDropKg: 10 },
      ] },
      { id: "ignite", kind: "finite-burn", endS: 15, thrustN: [0, 98.0665, 0], ispS: 100, events: [
        { kind: "burn-start", id: "main-on" }, { kind: "burn-end", id: "main-off" },
      ] },
    ] });
    expect(result.events.map(({ kind, label, tdb }) => [kind, label, tdb.secondsSinceJ2000])).toEqual([
      ["staging", "separate", 600_000_003], ["burn-start", "main-on", 600_000_005], ["burn-end", "main-off", 600_000_015],
    ]);
    expect(result.segments[0]!.trajectory.samples.at(-1)!.massKg).toBe(90);
    expect(result.segments[0]!.propellantUsedKg).toBe(0);
    expect(result.propellant.usedKg).toBeCloseTo(1, 12);
    expect(result.propellant.remainingKg).toBeCloseTo(49, 12);
  });

  it("propagates a zero-force coast with absolute TDB sample times", async () => {
    const run = await runMissionScript(initial);
    const samples = run.segments[0]!.trajectory.samples;
    expect(samples.map(sample => sample.tdb.secondsSinceJ2000)).toEqual([600_000_000, 600_000_005, 600_000_010]);
    expect(samples.at(-1)!.pos[1]).toBeCloseTo(0.02, 13);
    expect(run.propellant.usedKg).toBe(0);
  });

  it("keeps both sides of an impulse and carries the arrival state into the next coast", async () => {
    const run = await runMissionScript({ ...initial, segments: [
      ...initial.segments,
      { id: "impulse", kind: "impulsive-burn", endS: 10, deltaVMPerSec: [0, 98.0665, 0], ispS: 100 },
      { id: "after", kind: "propagate", endS: 15, sampleStepS: 5 },
    ] });
    const [before, impulse, after] = run.segments;
    expect(before!.trajectory.samples.at(-1)!.vel[1]).toBe(0.002);
    const arrival = impulse!.trajectory.samples[0]!;
    expect(arrival.vel[1]).toBeCloseTo(0.1000665, 13);
    expect(arrival.massKg).toBeCloseTo(90.48374180359595, 11);
    expect(after!.trajectory.samples[0]).toEqual(arrival);
    expect(after!.trajectory.samples.at(-1)!.pos[1]).toBeCloseTo(0.5203325, 12);
    expect(run.events.map(event => [event.kind, event.tdb.secondsSinceJ2000])).toEqual([
      ["burn-start", 600_000_010], ["burn-end", 600_000_010],
    ]);
  });

  it("accounts for finite-thrust mass loss and switches off thrust at cutoff", async () => {
    const run = await runMissionScript({ ...initial, segments: [
      { id: "burn", kind: "finite-burn", endS: 10, thrustN: [0, 98.0665, 0], ispS: 100, sampleStepS: 5 },
    ] });
    const samples = run.segments[0]!.trajectory.samples;
    expect(samples[0]!.thrustN).toEqual([0, 98.0665, 0]);
    expect(samples.at(-1)!.thrustN).toEqual([0, 0, 0]);
    expect(samples.at(-1)!.vel[1]).toBeCloseTo(0.002 + 0.980665 * Math.log(100 / 99), 10);
    expect(run.propellant.usedKg).toBeCloseTo(1, 12);
    expect(run.events.map(event => [event.kind, event.tdb.secondsSinceJ2000])).toEqual([
      ["burn-start", 600_000_000], ["burn-end", 600_000_010],
    ]);
  });

  it("rejects a finite burn before returning a trajectory if the prescribed interval exceeds fuel", async () => {
    await expect(runMissionScript({ ...initial, spacecraft: { dryMassKg: 100 }, segments: [
      { id: "burn", kind: "finite-burn", endS: 10, thrustN: [0, 98.0665, 0], ispS: 100 },
    ] })).rejects.toThrow(/propellant/i);
  });

  it("rejects a duplicate segment ID", async () => {
    await expect(runMissionScript({ ...initial, segments: [
      ...initial.segments, { id: "coast", kind: "propagate", endS: 20 },
    ] })).rejects.toThrow(/duplicate/i);
  });

  it("rejects a duration that moves backward", async () => {
    await expect(runMissionScript({ ...initial, segments: [
      ...initial.segments, { id: "earlier", kind: "propagate", endS: 7 },
    ] })).rejects.toThrow(/end/i);
  });

  it("rejects a nonpositive integration tolerance", async () => {
    await expect(runMissionScript({ ...initial, integrator: { relativeTolerance: 0 } })).rejects.toThrow(/tolerance/i);
  });

  it("validates integrator options for an instantaneous-only mission", () => {
    expect(() => validateMissionScript({ ...initial, integrator: { relativeTolerance: 0 }, segments: [
      { id: "impulse", kind: "impulsive-burn", endS: 0, deltaVMPerSec: [0, 0, 0], ispS: 100 },
    ] })).toThrow(/relative tolerance/i);
  });

  it("rejects null defaults and sparse absolute tolerances", () => {
    expect(() => validateMissionScript({ ...initial, integrator: {
      maxStepS: null as unknown as number,
    } })).toThrow(/maximum step/i);
    expect(() => validateMissionScript({ ...initial, integrator: {
      absoluteTolerance: new Array(7) as number[],
    } })).toThrow(/absolute tolerance/i);
  });

  it("rejects a later fuel deficit before executing an earlier segment", async () => {
    let finishedSegments = 0;
    await expect(runMissionScript({ ...initial, segments: [
      { id: "burn", kind: "finite-burn", endS: 10, thrustN: [0, 98.0665, 0], ispS: 100 },
      { id: "too-large", kind: "impulsive-burn", endS: 10, deltaVMPerSec: [0, 2_000, 0], ispS: 100 },
    ] }, { onSegment: () => { finishedSegments++; } })).rejects.toThrow(/propellant/i);
    expect(finishedSegments).toBe(0);
  });

  it("directs unresolved target commands to the mission program runtime", async () => {
    const targetSegment = {
      id: "target",
      kind: "target-vary-achieve",
      endS: 10,
    } as unknown as MissionScript["segments"][number];
    await expect(runMissionScript({ ...initial, segments: [targetSegment] })).rejects.toThrow(
      /target-vary-achieve.*runMissionProgram/i,
    );
  });

  it("produces the same script digest for JSON with different object key order", async () => {
    const { id, ...otherFields } = initial;
    const [a, b, c] = await Promise.all([
      runMissionScript(initial), runMissionScript({ ...otherFields, id }), runMissionScript({ ...initial, revision: 2 }),
    ]);
    expect(a.scriptSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(a.scriptSha256).toBe(b.scriptSha256);
    expect(a.scriptSha256).not.toBe(c.scriptSha256);
  });
});

describe("archived sampling cadence", () => {
  const samples = async (sampleTimesS: readonly number[]) => {
    const run = await runMissionScript({
      ...initial, segments: [{ id: "irregular", kind: "propagate", endS: 10, sampleTimesS }],
    });
    return run.segments[0]!.trajectory.samples;
  };

  it("preserves irregular archived epochs, including both endpoints", async () => {
    const result = await samples([0, 2.5, 4.25, 10]);
    expect(result.map(sample => sample.tdb.secondsSinceJ2000 - initial.epochTdbS)).toEqual([0, 2.5, 4.25, 10]);
  });

  it("rejects an explicit list that omits the terminal sample", async () => {
    await expect(samples([0, 2.5, 4.25])).rejects.toThrow(/span/i);
  });

  it("uses the representable absolute TDB span for a fractional end offset", async () => {
    const endS = 10.1;
    const duration = initial.epochTdbS + endS - initial.epochTdbS;
    const run = await runMissionScript({ ...initial, segments: [
      { id: "fractional", kind: "propagate", endS, sampleTimesS: [0, 5, duration] },
    ] });
    expect(run.segments[0]!.trajectory.samples.at(-1)!.tdb.secondsSinceJ2000).toBe(initial.epochTdbS + endS);
  });

  it("rejects timed spans that collapse at the specified TDB epoch", () => {
    expect(() => validateMissionScript({ ...initial, segments: [
      { id: "unrepresentable", kind: "propagate", endS: 1e-10 },
    ] })).toThrow(/span/i);
  });
});

describe("mission preset inputs", () => {
  const epoch = initial.epochTdbS;
  const earth = { bodyId: "earth" } as const;
  const moon = { bodyId: "moon" } as const;
  const ephemeris: NonNullable<MissionContext["ephemeris"]> = {
    window: {
      source: "fixture", revision: "linear-test", frame: "ICRF", center: "SSB", bodyIds: ["earth", "moon", "sun"],
      start: { scale: "TDB", secondsSinceJ2000: epoch }, end: { scale: "TDB", secondsSinceJ2000: epoch + 500 },
    },
    bodyState(id, tdb, frame, center) {
      const elapsed = tdb.secondsSinceJ2000 - epoch;
      const states: Record<string, [Vec3, Vec3]> = {
        earth: [[20, elapsed, 0], [0, 1, 0]],
        moon: [[30, 10 + 2 * elapsed, 0], [0, 2, 0]],
        sun: [[149_597_890.7, elapsed, 0], [0, 1, 0]],
      };
      const [pos, vel] = states[id]!;
      const [origin, originVel] = center === "SSB" ? [[0, 0, 0], [0, 0, 0]] : states[center.bodyId]!;
      return { tdb, frame, center,
        posKm: [pos[0] - origin[0]!, pos[1] - origin[1]!, pos[2] - origin[2]!],
        velKmPerSec: [vel[0] - originVel[0]!, vel[1] - originVel[1]!, vel[2] - originVel[2]!],
      } satisfies ReturnType<EphemerisEvaluator["bodyState"]>;
    },
  };

  it("detects finite solar disc penumbra contacts with SRP disabled", async () => {
    const radiusM = 6_378_137;
    const script: MissionScript = {
      ...initial, origin: earth, initialState: { positionM: [-7e6, -8e6, 0], velocityMPerSec: [0, 1e5, 0], massKg: 100 },
      forceModel: { central: { muM3PerSec2: 0, radiusM } }, segments: [
        { id: "shadow", kind: "propagate", endS: 160, sampleStepS: 160, events: [{ kind: "eclipse", id: "penumbra" }] },
      ],
    };
    const run = await runMissionScript(script, { ephemeris });
    // Internal common tangent to the spherical Earth and Sun in their shared plane.
    const sin = (radiusM + 695_700_000) / 149_597_870_700;
    const edgeM = (radiusM + 7e6 * sin) / Math.sqrt(1 - sin ** 2);
    expect(run.events.map(({ kind, label }) => [kind, label])).toEqual([["eclipse-in", "penumbra"], ["eclipse-out", "penumbra"]]);
    run.events.forEach(({ tdb }, i) => {
      const contact = (8e6 + (i === 0 ? -edgeM : edgeM)) / 1e5;
      expect(tdb.secondsSinceJ2000 - script.epochTdbS).toBeCloseTo(contact, 5);
    });
    expect(run.segments[0]!.trajectory.samples.at(-1)!.vel).toEqual([0, 100, 0]);
  });

  it("translates position and velocity at SSB and body-centered boundaries", async () => {
    const run = await runMissionScript({ ...initial, segments: [
      { id: "initial", kind: "propagate", endS: 5 },
      { id: "to-earth", kind: "propagate", endS: 10, origin: earth },
      { id: "impulse", kind: "impulsive-burn", endS: 10, deltaVMPerSec: [0, 0, 0], ispS: 100 },
      { id: "to-moon", kind: "propagate", endS: 15, origin: moon },
      { id: "back-to-ssb", kind: "propagate", endS: 20 },
    ] }, { ephemeris });
    const trajectories = run.segments.map(segment => segment.trajectory);
    expect(trajectories.map(trajectory => trajectory.origin)).toEqual(["SSB", earth, earth, moon, "SSB"]);
    expect(trajectories[1]!.samples[0]!.pos).toEqual([-10, -4.99, 0]);
    expect(trajectories[1]!.samples[0]!.vel).toEqual([0, -0.998, 0]);
    expect(trajectories[3]!.samples[0]!.pos[1]).toBeCloseTo(-29.98, 12);
    expect(trajectories[3]!.samples[0]!.vel[1]).toBeCloseTo(-1.998, 12);
    expect(trajectories[4]!.samples[0]!.pos[1]).toBeCloseTo(0.03, 12);
    expect(trajectories[4]!.samples[0]!.vel[1]).toBeCloseTo(0.002, 12);
    expect(run.ephemerisRevision).toBe("linear-test");
  });

  it("uses the segment's force model and integrator on its archived sample schedule", async () => {
    const central = { muM3PerSec2: 1e9, radiusM: 0 };
    const integrator = { maxStepS: 0.5, relativeTolerance: 3e-13 };
    const sampleTimesS = [0, 1.5, 5];
    const run = await runMissionScript({ ...initial, integrator: { maxStepS: 3 }, segments: [
      { id: "override", kind: "propagate", endS: 5, sampleTimesS, forceModel: { central }, integrator },
    ] });
    const reference = integrateSpacecraftTrajectory({
      craftId: initial.id, frame: "ICRF", origin: "SSB", epochTdbSeconds: epoch,
      initialState: initial.initialState, sampleTimesS, integrator,
      model: { central, dryMassKg: 50, thrust: () => ({ thrustN: [0, 0, 0], ispS: 0 }) },
    });
    expect(run.segments[0]!.trajectory.samples).toEqual(reference.trajectory.samples);
    expect(run.segments[0]!.diagnostics).toEqual(reference.diagnostics);
  });

  it("integrates a delayed ignition and cutoff on the same F3 arc", async () => {
    const sampleTimesS = [0, 2, 3, 4.25, 6];
    const thrustN = [0, 98.0665, 0] as const;
    const coast = { thrustN: [0, 0, 0] as const, ispS: 0 };
    const run = await runMissionScript({ ...initial, spacecraft: { dryMassKg: 99.5 }, segments: [
      { id: "timed-burn", kind: "finite-burn", endS: 6, ignitionS: 1, cutoffS: 3, thrustN, ispS: 100, sampleTimesS },
    ] });
    const reference = integrateSpacecraftTrajectory({
      craftId: initial.id, frame: "ICRF", origin: "SSB", epochTdbSeconds: epoch,
      initialState: initial.initialState, sampleTimesS, maneuverTimesS: [1, 3],
      model: { central: initial.forceModel.central, dryMassKg: 99.5,
        thrust: time => time >= epoch + 1 && time < epoch + 3 ? { thrustN, ispS: 100 } : coast,
        attitude: () => attitudeForDirection(thrustN) },
    });
    expect(run.segments[0]!.trajectory.samples).toEqual(reference.trajectory.samples);
    expect(run.segments[0]!.diagnostics).toEqual(reference.diagnostics);
    expect(run.propellant.usedKg).toBeCloseTo(0.2, 12);
    expect(run.events.map(event => [event.kind, event.tdb.secondsSinceJ2000])).toEqual([
      ["burn-start", epoch + 1], ["burn-end", epoch + 3],
    ]);
  });

  it("rejects burn boundaries outside the segment", () => {
    expect(() => validateMissionScript({ ...initial, segments: [
      { id: "out-of-bounds", kind: "finite-burn", endS: 6, ignitionS: 1, cutoffS: 7, thrustN: [0, 1, 0], ispS: 100 },
    ] })).toThrow(/cutoff/i);
  });

  it.each([["prograde", 1], ["retrograde", -1]] as const)("uses the legacy %s steering and attitude law", async (steering, sign) => {
    const central = { muM3PerSec2: 1e9, radiusM: 0 };
    const sampleTimesS = [0, 1, 2, 3];
    const run = await runMissionScript({ ...initial, forceModel: { central }, segments: [
      { id: "guided", kind: "finite-burn", endS: 3, cutoffS: 2, thrustN: [5, 0, 0], ispS: 100,
        steering, attitude: "velocity", sampleTimesS },
    ] });
    const velocity = (state: Readonly<Float64Array>): Vec3 => [state[3]!, state[4]!, state[5]!];
    const direction = (state: Readonly<Float64Array>) => scale(unit(velocity(state)), sign);
    const reference = integrateSpacecraftTrajectory({
      craftId: initial.id, frame: "ICRF", origin: "SSB", epochTdbSeconds: epoch,
      initialState: initial.initialState, sampleTimesS, maneuverTimesS: [2],
      model: { central, dryMassKg: 50,
        thrust: (time, state) => time < epoch + 2 ? { thrustN: scale(direction(state), 5), ispS: 100 } : { thrustN: [0, 0, 0], ispS: 0 },
        attitude: (time, state) => attitudeForDirection(time < epoch + 2 ? direction(state) : velocity(state)),
      },
    });
    expect(run.segments[0]!.trajectory.samples).toEqual(reference.trajectory.samples);
  });

  it("uses the Sun ephemeris for F3 radiation pressure and binary shadow", async () => {
    const central = { muM3PerSec2: 0, radiusM: 100 };
    const radiationPressure = { areaM2: 50, coefficientOfReflectivity: 1.4 };
    const initialState = { ...initial.initialState, positionM: [-1_000, -150, 0] as const };
    const sampleTimesS = [0, 100, 200];
    const run = await runMissionScript({ ...initial, origin: earth, initialState, segments: [
      { id: "solar-pressure", kind: "propagate", endS: 200, sampleTimesS, forceModel: { central, radiationPressure } },
    ] }, { ephemeris });
    const reference = integrateSpacecraftTrajectory({
      craftId: initial.id, frame: "ICRF", origin: earth, epochTdbSeconds: epoch, initialState, sampleTimesS,
      model: { central, dryMassKg: 50, thrust: () => ({ thrustN: [0, 0, 0], ispS: 0 }),
        sun: { ...radiationPressure, positionAt: time => scale(ephemeris.bodyState("sun", {
          scale: "TDB", secondsSinceJ2000: time,
        }, "ICRF", earth).posKm, 1000) },
      },
    });
    expect(run.segments[0]!.trajectory).toEqual(reference.trajectory);
    expect(run.events.map(event => event.kind)).toContain("eclipse-in");
    expect(run.events.map(event => event.kind)).toContain("eclipse-out");
  });

  it("matches the F7 circular third-body calculation in kilometres before conversion to SI", async () => {
    const body = { id: "moon", muM3PerSec2: 4.9e16 };
    const distanceKm = 10_000.777;
    const sampleTimesS = [0, 12.5, 90];
    const run = await runMissionScript({ ...initial, origin: earth, forceModel: {
      ...initial.forceModel, thirdBodies: [body], circularThirdBody: {
        id: "moon", distanceM: distanceKm * 1000, timeUnitS: 50, axes: [[0.6, 0.8, 0], [-0.8, 0.6, 0]],
      },
    }, segments: [{ id: "circular", kind: "propagate", endS: 90, sampleTimesS }] });
    const reference = integrateSpacecraftTrajectory({
      craftId: initial.id, frame: "ICRF", origin: earth, epochTdbSeconds: epoch,
      initialState: initial.initialState, sampleTimesS,
      model: { central: initial.forceModel.central, dryMassKg: 50, thrust: () => ({ thrustN: [0, 0, 0], ispS: 0 }),
        thirdBodies: [{ ...body, stateAt: time => {
          const angle = (time - epoch) / 50;
          const sin = Math.sin(angle), cos = Math.cos(angle);
          const positionKm: Vec3 = [distanceKm * (cos * 0.6 - sin * 0.8), distanceKm * (cos * 0.8 + sin * 0.6), 0];
          const velocityKmPerSec: Vec3 = [distanceKm / 50 * (-sin * 0.6 - cos * 0.8), distanceKm / 50 * (-sin * 0.8 + cos * 0.6), 0];
          return { positionM: scale(positionKm, 1000), velocityMPerSec: scale(velocityKmPerSec, 1000) };
        } }],
      },
    });
    expect(run.ephemerisRevision).toBeNull();
    // The script uses its own reproducible trig evaluation. The original F7 calculation
    // here uses the host trig functions and can differ in the last bits of the Moon state.
    const samples = run.segments[0]!.trajectory.samples;
    expect(samples).toHaveLength(reference.trajectory.samples.length);
    for (const [index, sample] of samples.entries()) {
      const { pos, vel, ...unchanged } = reference.trajectory.samples[index]!;
      expect({ ...sample, pos, vel }).toEqual({ ...unchanged, pos, vel });
      expect(Math.hypot(...sample.pos.map((value, axis) => value - pos[axis]!))).toBeLessThan(1e-9);
      expect(Math.hypot(...sample.vel.map((value, axis) => value - vel[axis]!))).toBeLessThan(1e-9);
    }
  });
});
