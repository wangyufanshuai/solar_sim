import { describe, expect, it } from "vitest";
import type { TrajectoryEvent } from "../astro/contract";
import { exportMissionGmatScript, exportMissionOem, parseMissionOem } from "./missionOem";
import { runMissionScript } from "./missionRuntime";
import type { MissionScript } from "./missionScript";
import { importOem } from "./oemImport";

const mission: MissionScript = {
  id: "round-trip",
  revision: 3,
  epochTdbS: 700_000_000.0000001,
  frame: "ICRF",
  origin: { bodyId: "earth" },
  spacecraft: { dryMassKg: 80 },
  initialState: { positionM: [7_000_000, 100, 200], velocityMPerSec: [0, 7_500, 20], massKg: 100 },
  forceModel: { central: { muM3PerSec2: 3.986004418e14, radiusM: 6_378_137 } },
  integrator: { relativeTolerance: 1e-12, initialStepS: 0.5, maxStepS: 3 },
  segments: [
    { id: "coast", kind: "propagate", endS: 10, sampleTimesS: [0, 5.25, 10] },
    { id: "impulse", kind: "impulsive-burn", endS: 10, deltaVMPerSec: [0.1, -2, 0], ispS: 300 },
    { id: "finite-burn", kind: "finite-burn", endS: 20, thrustN: [0, 0, 12], ispS: 310, sampleStepS: 3 },
    { id: "arrival", kind: "propagate", endS: 22, sampleStepS: 20 },
  ],
};
const creationDateUtc = "2026-11-29T00:00:00Z";
const run = await runMissionScript(mission);

describe("F10-e mission OEM", () => {
  it("preserves segment IDs, boundaries, centers, Cartesian units and fractional TDB", () => {
    const message = exportMissionOem({ run, creationDateUtc, objectId: "ATLAS-F10E" });
    const decoded = parseMissionOem(message, run.scriptSha256);

    expect(decoded.craftId).toBe("ATLAS-F10E");
    expect(decoded.segments.map(segment => [segment.id, segment.kind])).toEqual(
      mission.segments.map(segment => [segment.id, segment.kind]),
    );
    expect(decoded.segments.map(segment => [segment.frame, segment.timeSystem, segment.center])).toEqual(
      Array(4).fill(["ICRF", "TDB", { bodyId: "earth" }]),
    );
    expect(decoded.segments.map(segment => segment.states)).toEqual(run.segments.map(({ trajectory }) =>
      trajectory.samples.map(({ tdb, pos, vel }) => ({ tdb, posKm: pos, velKmPerSec: vel })),
    ));
    const [before, impulse, after] = decoded.segments;
    expect(before!.states[0]!.posKm).toEqual([7000, 0.1, 0.2]);
    expect(before!.states[0]!.velKmPerSec).toEqual([0, 7.5, 0.02]);
    expect(before!.states[0]!.tdb.secondsSinceJ2000).toBe(mission.epochTdbS);
    expect(before!.usableEnd).toEqual(impulse!.usableStart);
    expect(impulse!.states).toHaveLength(1);
    expect(impulse!.states[0]!.velKmPerSec[1] - before!.states.at(-1)!.velKmPerSec[1]).toBeCloseTo(-0.002, 14);
    expect(after!.states[0]).toEqual(impulse!.states[0]);
    expect(importOem(message, "generic OEM reader").segments).toHaveLength(4);
  });

  it("writes ASCII header comments in CCSDS order and preserves source-order events and provenance", () => {
    const events = run.events.map(event => ({ ...event, label: `点火 ${event.label}\n详情 $& $$` }));
    const options = { run: { ...run, events, ephemerisRevision: "DE440 test revision" }, creationDateUtc };
    const message = exportMissionOem(options);
    expect(message).toBe(exportMissionOem({ ...options, run: { ...options.run, events: events.map(({ kind, ...event }) => ({ kind, ...event })) } }));
    expect(message).toMatch(/^CCSDS_OEM_VERS = 3\.0\nCOMMENT F10E-SCHEMA 1\n/u);
    expect(message).toContain("COMMENT F10E-UNITS position=km velocity=km/s");
    expect(message).not.toMatch(/[^\n -~]/u);
    const decoded = parseMissionOem(message.replaceAll("\n", "\r\n"));
    expect(decoded.events).toStrictEqual(events.map(({ tdb, kind, label, bodyId }) => ({
      tdb, kind, label, ...(bodyId === undefined ? {} : { bodyId }),
    })));
    expect(decoded.provenance).toEqual({
      missionId: mission.id, revision: 3, source: "integrated",
      sourceHash: run.scriptSha256, ephemerisRevision: "DE440 test revision",
    });
  });

  it("keeps different centers per segment when exporting a stitched mission", () => {
    const segments = run.segments.map((segment, index) => ({
      ...segment, trajectory: {
        ...segment.trajectory, origin: index < 2 ? { bodyId: "earth" } : index === 2 ? "SSB" as const : { bodyId: "mars-barycenter" },
      },
    }));
    const message = exportMissionOem({ run: { ...run, segments }, creationDateUtc });
    const decoded = parseMissionOem(message);
    expect(message).toContain("CENTER_NAME = MARS BARYCENTER\n");
    expect(decoded.segments.map(segment => segment.center)).toEqual([
      { bodyId: "earth" }, { bodyId: "earth" }, "SSB", { bodyId: "mars-barycenter" },
    ]);
    expect(decoded.segments[3]!.states).toStrictEqual(
      segments[3]!.trajectory.samples.map(({ tdb, pos, vel }) => ({ tdb, posKm: pos, velKmPerSec: vel })),
    );
    const legacy = message.replace("CENTER_NAME = MARS BARYCENTER", "CENTER_NAME = MARS-BARYCENTER");
    expect(parseMissionOem(legacy)).toStrictEqual(decoded);
    expect(importOem(legacy, "legacy mission OEM").segments[3]!.center).toEqual({ bodyId: "mars-barycenter" });
  });

  it("rotates ECLIPJ2000 state vectors before assigning the ICRF label", async () => {
    const eclipticRun = await runMissionScript({
      ...mission, frame: "ECLIPJ2000",
      initialState: { ...mission.initialState, positionM: [0, 7_000_000, 0] },
    });
    const state = parseMissionOem(exportMissionOem({ run: eclipticRun, creationDateUtc })).segments[0]!.states[0]!;
    expect(state.posKm[1]).toBeCloseTo(6422.374434484, 8);
    expect(state.posKm[2]).toBeCloseTo(2784.440091523, 8);
  });

  it.each([
    ["missing schema", /COMMENT F10E-SCHEMA 1\n/u, "", /schema/i],
    ["altered units", /position=km/u, "position=m", /units/i],
    ["invalid digest", new RegExp(run.scriptSha256, "u"), "1234", /hash/i],
    ["wrong frame", /REF_FRAME = ICRF/u, "REF_FRAME = TEME", /ICRF/u],
    ["wrong time scale", /TIME_SYSTEM = TDB/u, "TIME_SYSTEM = TT", /TDB/u],
    ["unknown center", /CENTER_NAME = EARTH/u, "CENTER_NAME = NOT-A-BODY", /body ID/i],
    ["invalid state", / 7000 0\.1 0\.2 /u, " NaN 0.1 0.2 ", /numeric/i],
    ["unknown event", /"kind":"burn-start"/u, '"kind":"teleport"', /event/i],
    ["misspelled event tag", /F10E-EVENT/u, "F10E-EVEN", /comment/i],
    ["missing segment descriptor", /COMMENT F10E-SEGMENT [^\n]*\n/u, "", /segment/i],
  ] as const)("rejects %s", (_name, pattern, replacement, error) => {
    const message = exportMissionOem({ run, creationDateUtc });
    expect(() => parseMissionOem(message.replace(pattern, replacement))).toThrow(error);
  });

  it("compares the declared source hash to a supplied expected hash", () => {
    const message = exportMissionOem({ run, creationDateUtc });
    expect(() => parseMissionOem(message, "f".repeat(64))).toThrow(/source hash/i);
  });

  it("rejects an event outside the exported time windows", () => {
    const event: TrajectoryEvent = { kind: "soi", tdb: { scale: "TDB", secondsSinceJ2000: mission.epochTdbS - 30 } };
    expect(() => exportMissionOem({ run: { ...run, events: [event] }, creationDateUtc })).toThrow(/outside/i);
  });

  it("rejects overlapping usable intervals while keeping shared endpoints legal", () => {
    const segments = [run.segments[0]!, { ...run.segments[0]!, id: "overlap" }];
    expect(() => exportMissionOem({ run: { ...run, events: [], segments }, creationDateUtc })).toThrow(/interval/i);
  });
});

describe("F10-e GMAT export", () => {
  it("emits repeatable explicit state, point masses, integrator, mass and ICRF burn models", () => {
    const script = { ...mission, forceModel: { ...mission.forceModel, thirdBodies: [{ id: "moon", muM3PerSec2: 4.902800118e12 }] } };
    const options = { outputFileName: "mission.csv", ephemerisSpkPath: "D:/data/de440s.bsp" };
    const gmat = exportMissionGmatScript(script, options);
    expect(gmat).toBe(exportMissionGmatScript(script, options));
    expect(gmat).toContain("MissionVehicle.DateFormat = TDBModJulian;");
    expect(gmat).toContain("MissionICRF.Origin = Earth;");
    expect(gmat).toContain("MissionVehicle.X = 7000;");
    expect(gmat).toContain("MissionVehicle.VY = 7.5;");
    expect(gmat).toContain("MissionVehicle.DryMass = 80;");
    expect(gmat).toContain("MissionTank.FuelMass = 20;");
    expect(gmat).toContain("MissionForces.PrimaryBodies = {};");
    expect(gmat).toContain("MissionForces.PointMasses = {Earth, Luna};");
    expect(gmat).toContain("Luna.Mu = 4902.800118;");
    expect(gmat).toContain("SolarSystem.SPKFilename = 'D:/data/de440s.bsp';");
    expect(gmat).toContain("MissionProp.Type = PrinceDormand78;");
    expect(gmat).toContain("MissionProp.MaxStep = 3;");
    expect(gmat).toContain("Impulse1.Element2 = -0.002;");
    expect(gmat).toContain("Impulse1.DecrementMass = true;");
    expect(gmat).toContain("FiniteBurnEngine1.ThrustDirection3 = 1;");
    expect(gmat).toContain("FiniteBurnEngine1.C1 = 12;");
    expect(gmat).toContain("FiniteBurnEngine1.K1 = 310;");
    expect(gmat).toContain("MissionOutput.Filename = 'mission.csv';");
    expect(gmat).toContain("MissionOutput MissionLeg MissionVehicle.TDBModJulian MissionVehicle.MissionICRF.X");
  });

  it("propagates to requested irregular and uniform sample epochs and keeps the point-in-time impulse", () => {
    const gmat = exportMissionGmatScript(mission);
    const sequence = gmat.split("BeginMissionSequence;\n")[1]!;
    const propagate = /^Propagate .*\.TDBModJulian = ([\d.]+),/gmu;
    const offsets = [...sequence.matchAll(propagate)].map(match => (Number(match[1]) - 21545) * 86_400 - mission.epochTdbS);
    expect(offsets).toHaveLength(7);
    offsets.forEach((offset, index) => expect(offset).toBeCloseTo([5.25, 10, 13, 16, 19, 20, 22][index]!, 5));
    expect(sequence.match(/^Report MissionOutput /gmu)).toHaveLength(11);
    expect(sequence.indexOf("Maneuver Impulse1")).toBeLessThan(sequence.indexOf("BeginFiniteBurn FiniteBurn1"));
    expect(sequence.indexOf("EndFiniteBurn FiniteBurn1")).toBeGreaterThan(sequence.indexOf("BeginFiniteBurn FiniteBurn1"));
  });

  it.each([
    ["active zonals", { ...mission.forceModel, central: { ...mission.forceModel.central, j2: 0.001 } }, /zonal|harmonic/i],
    ["a selected harmonic field", { ...mission.forceModel, gravityField: { body: "earth" } }, /harmonic/i],
    ["exponential drag", { ...mission.forceModel, atmosphere: {
      areaM2: 5, dragCoefficient: 2.2, referenceDensityKgPerM3: 1e-10, referenceAltitudeM: 400_000, scaleHeightM: 50_000,
    } }, /drag/i],
    ["regularized third body", { ...mission.forceModel, thirdBodies: [{ id: "moon", muM3PerSec2: 4.9e12, distanceSofteningM: 100 }] }, /soften|regular/i],
  ] as const)("rejects %s that would change the dynamics", (_name, forceModel, error) => {
    expect(() => exportMissionGmatScript({ ...mission, forceModel })).toThrow(error);
  });

  it("keeps coast mass and zero-command samples without attaching a burn or tank", () => {
    const gmat = exportMissionGmatScript({
      ...mission, initialState: { ...mission.initialState, massKg: mission.spacecraft.dryMassKg },
      segments: [
        { id: "zero-dv", kind: "impulsive-burn", endS: 0, deltaVMPerSec: [0, 0, 0], ispS: 300 },
        { id: "zero-thrust", kind: "finite-burn", endS: 10, thrustN: [0, 0, 0], ispS: 300, sampleStepS: 5 },
      ],
    });
    expect(gmat).not.toMatch(/Create (ChemicalTank|ImpulsiveBurn|FiniteBurn) /u);
    expect(gmat.match(/^Report MissionOutput /gmu)).toHaveLength(4);
  });

});

describe("F10-e provenance and per-leg GMAT configuration", () => {
  it("uses exact interval steps and preserves the active center's state when aligning the TDB clock", () => {
    const gmat = exportMissionGmatScript(mission, { clock: "tdb", ephemerisSpkPath: "de440s.bsp" });
    expect(gmat).toContain("fixed ICRF");
    const sequence = gmat.split("BeginMissionSequence;")[1]!;
    expect(sequence).toMatch(/For MissionStep = 1:\d+;\nPropagate MissionFixedProp\d+\(MissionVehicle\);\nEndFor;/u);
    expect(sequence).toMatch(/ClockStateX = MissionVehicle\.MissionICRF\.X;[^]*MissionVehicle\.TDBModJulian = [\d.]+;\nMissionVehicle\.MissionICRF\.X = ClockStateX;/u);
    expect(sequence).not.toMatch(/Propagate .*StopTolerance/u);
  });

  it("rejects a staged dry-mass change that would alter the propagated mass", () => {
    expect(() => exportMissionGmatScript({ ...mission, segments: [{ id: "stage", kind: "propagate", endS: 10,
      events: [{ id: "discard", kind: "staging", timeS: 5, massDropKg: 2 }],
    }] })).toThrow(/dry-mass staging/u);
  });
  it("rejects a changed declared hash with otherwise valid syntax", () => {
    const message = exportMissionOem({ run, creationDateUtc });
    const altered = message.replace(run.scriptSha256, "f".repeat(64));
    expect(() => parseMissionOem(altered)).toThrow(/hash|provenance/i);
  });

  it("propagates through the interior ignition and cutoff of a retrograde burn", () => {
    const gmat = exportMissionGmatScript({
      ...mission,
      segments: [{
        id: "steered", kind: "finite-burn", endS: 10, ignitionS: 2, cutoffS: 7,
        thrustN: [12, 0, 0], steering: "retrograde", ispS: 310, sampleTimesS: [0, 4, 10],
      }],
    });
    expect(gmat).toContain("FiniteBurnEngine1.Axes = VNB;");
    expect(gmat).toContain("FiniteBurnEngine1.Origin = Earth;");
    expect(gmat).toContain("FiniteBurnEngine1.ThrustDirection1 = -1;");
    const steps = gmat.split("BeginMissionSequence;\n")[1]!.split("\n");
    const burnSteps = steps.flatMap((line, index) => {
      if (!/^(Begin|End)FiniteBurn /u.test(line)) return [];
      const target = Number(/TDBModJulian = ([\d.]+)/u.exec(steps[index - 1]!)?.[1]);
      return [(target - 21545) * 86_400 - mission.epochTdbS];
    });
    expect(burnSteps).toHaveLength(2);
    expect(burnSteps[0]).toBeCloseTo(2, 5);
    expect(burnSteps[1]).toBeCloseTo(7, 5);
    expect(steps.filter(line => line.startsWith("Report MissionOutput "))).toHaveLength(3);
  });

  it("exports a new center with its per-leg point masses, step size and reported frame", () => {
    const gmat = exportMissionGmatScript({
      ...mission,
      segments: [
        mission.segments[0]!,
        {
          id: "heliocentric", kind: "propagate", endS: 30, origin: { bodyId: "sun" },
          forceModel: {
            central: { muM3PerSec2: 1.3271244004127942e20, radiusM: 695_700_000 },
            thirdBodies: [{ id: "earth", muM3PerSec2: mission.forceModel.central.muM3PerSec2 }],
          },
          integrator: { maxStepS: 15 },
        },
      ],
    }, { ephemerisSpkPath: "de440s.bsp" });
    expect(gmat).toContain("MissionICRF2.Origin = Sun;");
    expect(gmat).toContain("MissionForces2.PointMasses = {Sun, Earth};");
    expect(gmat).toContain("MissionProp2.MaxStep = 15;");
    expect(gmat).toContain("Propagate MissionProp2(MissionVehicle)");
    expect(gmat).toContain("MissionVehicle.MissionICRF2.X");
  });

  it("rejects active force models that the point-mass translator cannot reproduce", () => {
    const forceModel = { ...mission.forceModel, radiationPressure: { areaM2: 1, coefficientOfReflectivity: 1.2 } };
    expect(() => exportMissionGmatScript({
      ...mission, segments: [{ id: "srp", kind: "propagate", endS: 10, forceModel }],
    })).toThrow(/radiation pressure/i);
  });

  it("selects the SPK barycenter ID while keeping physical centers distinct", () => {
    const forceModel = {
      ...mission.forceModel, thirdBodies: [{ id: "mars-barycenter", muM3PerSec2: 4.28283758e13 }],
    };
    const gmat = exportMissionGmatScript({ ...mission, forceModel }, { ephemerisSpkPath: "D:/data/de440s.bsp" });
    expect(gmat).toContain("Mars.NAIFId = 4;");
    expect(gmat).toContain("MissionForces.PointMasses = {Earth, Mars};");
    expect(() => exportMissionGmatScript({
      ...mission, forceModel: {
        ...forceModel, thirdBodies: [...forceModel.thirdBodies, { id: "mars", muM3PerSec2: 4.28283758e13 }],
      },
    })).toThrow(/physical.*barycenter|barycenter.*physical/i);
  });
});
