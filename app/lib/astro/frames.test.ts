import { describe, expect, it } from "vitest";
import { ECLIPTIC_FROM_ICRS, mul } from "../skyFrame";
import { inertialFrameQuaternion, transformInertialState, transformInertialVector } from "./frames";

describe("F1 inertial frames", () => {
  it("places the ecliptic north pole on +Z and agrees with the sky frame", () => {
    const obliquity = 84381.448 * Math.PI / (180 * 3600);
    const pole: [number, number, number] = [0, -Math.sin(obliquity), Math.cos(obliquity)];
    const ecliptic = transformInertialVector(pole, "ICRF", "ECLIPJ2000");
    expect(Math.hypot(ecliptic[0], ecliptic[1], ecliptic[2] - 1)).toBeLessThan(1e-15);
    const scene = mul(ECLIPTIC_FROM_ICRS, pole);
    expect(Math.hypot(...scene.map((value, index) => value - ecliptic[index]))).toBeLessThan(3e-12);
  });

  it("preserves velocity, reference centre and epoch through a round trip", () => {
    const original = {
      tdb: { scale: "TDB", secondsSinceJ2000: 721879253.184 },
      frame: "ICRF", center: { bodyId: "earth" },
      posKm: [384400, -7100, 900], velKmPerSec: [0.1, 1, -0.2],
    } as const;
    const roundTrip = transformInertialState(transformInertialState(original, "ECLIPJ2000"), "ICRF");
    expect(roundTrip.tdb).toEqual(original.tdb);
    expect(roundTrip.center).toEqual(original.center);
    expect(Math.hypot(...roundTrip.posKm.map((value, index) => value - original.posKm[index]))).toBeLessThan(1e-10);
    expect(Math.hypot(...roundTrip.velKmPerSec.map((value, index) => value - original.velKmPerSec[index]))).toBeLessThan(1e-15);
    expect(Math.hypot(...inertialFrameQuaternion("ICRF", "ECLIPJ2000"))).toBeCloseTo(1, 15);
  });
});
