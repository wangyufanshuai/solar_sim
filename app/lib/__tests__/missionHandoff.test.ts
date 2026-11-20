import { describe, expect, it } from "vitest";
import {
  createMissionHandoffV1,
  decodeMissionHandoff,
  encodeMissionHandoff,
  missionHandoffToMechSpaceLink,
  missionHandoffToJson,
  parseMissionHandoff,
  parseMissionHandoffJson,
} from "../missionHandoff";

function frame() {
  return createMissionHandoffV1({
    source: {
      app: "solar-sim",
      commit: "abc1234",
      solver: "lvlh-two-body-rk4-v1",
      model: "propagated",
    },
    mission: { profileId: "artemis-ii", label: "Artemis II" },
    epochUtc: "2026-11-20T00:00:00.000Z",
    missionTimeS: 123.5,
    target: {
      orbit: {
        altitudeM: 400_000,
        eccentricity: 0.001,
        inclinationRad: 0.5,
        raanRad: 1.1,
        argPeriRad: 0.2,
        meanAnomalyRad: 2.2,
      },
    },
    sun: { directionEci: [0.3, -0.4, 0.5], eclipse: false, eclipseModel: "conical" },
    relative: {
      gate: "contact-10m",
      positionM: [0, -2, 1],
      velocityMS: [0.01, 0, -0.01],
      tiltRad: 0.02,
      yawRad: -0.03,
    },
  });
}

describe("mission-handoff v1", () => {
  it("round-trips JSON and base64url while preserving SI fields", () => {
    const original = frame();
    const json = missionHandoffToJson(original);
    const restoredFromJson = parseMissionHandoffJson(json);
    const restoredFromLink = decodeMissionHandoff(encodeMissionHandoff(original));

    expect(restoredFromJson).toEqual(original);
    expect(restoredFromLink).toEqual(original);
    expect(restoredFromLink.target.orbit.altitudeM).toBe(400_000);
    expect(restoredFromLink.relative?.velocityMS).toEqual([0.01, 0, -0.01]);
    expect(encodeMissionHandoff(original)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("rejects missing fields, non-finite values, and unsupported versions", () => {
    const original = frame();
    const missingSource = structuredClone(original) as Record<string, unknown>;
    delete (missingSource.source as Record<string, unknown>).solver;
    expect(() => parseMissionHandoff(missingSource)).toThrow(/source\.solver/);

    const nonFinite = structuredClone(original);
    nonFinite.target.orbit.altitudeM = Number.NaN;
    expect(() => parseMissionHandoff(nonFinite)).toThrow(/altitudeM/);

    const wrongVersion = { ...original, version: 2 };
    expect(() => parseMissionHandoff(wrongVersion)).toThrow(/version/);
  });

  it("rejects invalid units and zero sun direction", () => {
    const negativeAltitude = structuredClone(frame());
    negativeAltitude.target.orbit.altitudeM = 0;
    expect(() => parseMissionHandoff(negativeAltitude)).toThrow(/altitudeM/);

    const invalidEccentricity = structuredClone(frame());
    invalidEccentricity.target.orbit.eccentricity = 1;
    expect(() => parseMissionHandoff(invalidEccentricity)).toThrow(/eccentricity/);

    const zeroSun = structuredClone(frame());
    zeroSun.sun.directionEci = [0, 0, 0];
    expect(() => parseMissionHandoff(zeroSun)).toThrow(/directionEci/);
  });

  it("generates the MechSpace handoff query parameter", () => {
    const link = missionHandoffToMechSpaceLink(frame(), "http://localhost:4187/");
    const url = new URL(link);
    expect(url.origin).toBe("http://localhost:4187");
    expect(url.searchParams.get("handoff")).toBe(encodeMissionHandoff(frame()));
  });
});
