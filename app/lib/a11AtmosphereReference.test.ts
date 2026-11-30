import { describe, expect, it } from "vitest";
import artifact from "../data/a11AtmosphereReference.json";
import { A11_ATMOSPHERE_PROFILES, A11_SUN_ANGLES_DEG, A11_TANGENT_ALTITUDES_KM, profileSingleScattering } from "./a11AtmosphereReference";

describe("A11 atmosphere references", () => {
  it("publishes converged radiance and parameter provenance for every limb and horizon case", () => {
    expect(artifact.profiles.map(table => table.profile.id)).toEqual(A11_ATMOSPHERE_PROFILES.map(profile => profile.id));
    for (const table of artifact.profiles) {
      const profile = A11_ATMOSPHERE_PROFILES.find(profile => profile.id === table.profile.id)!;
      const expectedRows = A11_TANGENT_ALTITUDES_KM[profile.id].length * A11_SUN_ANGLES_DEG.length;
      expect(table.radianceRows).toHaveLength(expectedRows);
      expect(table.convergenceRows).toHaveLength(expectedRows);
      for (const key of Object.keys(profile)) {
        if (typeof profile[key as keyof typeof profile] === "number" || key === "rayleighScattering") {
          expect(profile.parameterNotes[key]).toBeTruthy();
        }
      }
      for (const row of table.convergenceRows) {
        expect(row.maxRelativeChange).toBeLessThan(0.01);
        expect(row.doubledSamples.every(Number.isFinite)).toBe(true);
      }
      const { daytime, sunset } = table.horizonRedness;
      expect(daytime.maxRelativeChange).toBeLessThan(0.01);
      expect(sunset.maxRelativeChange).toBeLessThan(0.01);
      expect(sunset.redToBlue).toBeGreaterThan(daytime.redToBlue);
    }
  });

  it("integrates a positive, wavelength-dependent second scattering order on Earth", () => {
    const earth = artifact.earthMultipleVsSingle;
    expect(earth.limb).toHaveLength(42);
    expect(earth.horizon).toHaveLength(2);
    for (const row of [...earth.limb, ...earth.horizon]) {
      expect(row.maxRelativeChange).toBeLessThan(0.01);
      expect(row.maxSecondOrderRelativeChange).toBeLessThan(0.01);
      expect(row.secondOrder.every(value => Number.isFinite(value) && value >= 0)).toBe(true);
      expect(row.multipleScatteringEstimate).toEqual(row.singleScattering.map((value, i) => value + row.secondOrder[i]));
    }
    const twilight = earth.limb.find(row => row.tangentAltitudeKm === 20 && row.sunAngleDeg === 100)!;
    expect(twilight.secondOrder.every(value => value > 0)).toBe(true);
    expect(twilight.relativeIncrease[0]).not.toBe(twilight.relativeIncrease[2]);
  });

  it("has zero radiance in a shell without scattering", () => {
    const earth = A11_ATMOSPHERE_PROFILES[0]!;
    const emptyAir = { ...earth, rayleighScattering: [0, 0, 0] as const, mieScattering: 0, mieExtinction: 0 };
    expect(profileSingleScattering(emptyAir, [earth.groundRadiusKm + 10, 0, 100_000], [0, 0, -1], [1, 0, 0])).toEqual([0, 0, 0]);
  });
});
