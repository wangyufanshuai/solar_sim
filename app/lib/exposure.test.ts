import { describe, expect, it } from "vitest";
import {
  adaptEv, evToExposure, exposureToEv, maskedLogAverage, meteredEv, EV_MAX, EV_MIN, METER_K, SCENE_LUMINANCE_UNIT, SOLAR_ILLUMINANCE_1AU_LUX,
} from "./exposure";
import { SUN_DISPLAY_IRRADIANCE, SUN_HALF_FLOAT_CAP, SUN_LIMB_U1_RGB, SUN_LIMB_U2_RGB, SUN_SURFACE_DISPLAY_RADIANCE } from "./sunPhotosphereMaterial";
import { DISPLAY_WHITE } from "../effects/autoExposurePass";

// three.js ACESFilmicToneMapping (RRTAndODTFit with its input/output matrices), grey input, green out
function acesGrey(x: number): number {
  const v = x / 0.6;
  const inM = [[0.59719, 0.35458, 0.04823], [0.076, 0.90834, 0.01566], [0.0284, 0.13383, 0.83777]];
  const outM = [[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]];
  const fit = (t: number) => (t * (t + 0.0245786) - 0.000090537) / (t * (0.983729 * t + 0.432951) + 0.238081);
  const ap = inM.map((r) => fit(v * (r[0] + r[1] + r[2])));
  const g = outM[1][0] * ap[0] + outM[1][1] * ap[1] + outM[1][2] * ap[2];
  return Math.min(1, Math.max(0, g));
}

describe("A8 exposure model", () => {
  it("calibrates scene units so a lit white Lambert surface has its 1 AU luminance", () => {
    const sceneL = (1 * SUN_DISPLAY_IRRADIANCE) / Math.PI;
    expect(sceneL * SCENE_LUMINANCE_UNIT).toBeCloseTo(SOLAR_ILLUMINANCE_1AU_LUX / Math.PI, 6);
  });

  it("EV and exposure invert; one EV halves the exposure", () => {
    for (const ev of [-2, 0, 8.5, 15, 22]) expect(exposureToEv(evToExposure(ev))).toBeCloseTo(ev, 12);
    expect(evToExposure(10) / evToExposure(11)).toBeCloseTo(2, 12);
  });

  it("the old fixed exposure 0.96 is the sunny-16 exposure (EV100 ≈ 15)", () => {
    expect(exposureToEv(0.96)).toBeGreaterThan(14.8);
    expect(exposureToEv(0.96)).toBeLessThan(15.2);
  });

  it("metering a uniform field exposes it to 12.5/120 regardless of its luminance", () => {
    for (const L of [1e-3, 0.3, 50]) expect(evToExposure(meteredEv(L)) * L).toBeCloseTo(METER_K / 120, 9);
    // +1 EV of compensation doubles the exposure
    expect(evToExposure(meteredEv(0.3, 1)) / evToExposure(meteredEv(0.3))).toBeCloseTo(2, 9);
  });

  it("masked log-average ignores pixels below the floor and is the geometric mean of the rest", () => {
    const px = [0, 0, 0, 1e-9, 0.5, 2, 0.5, 2];
    expect(maskedLogAverage(px, 1e-4)).toBeCloseTo(1, 12);
    expect(maskedLogAverage([0, 0], 1e-4)).toBeNull();
  });

  it("adaptation follows 1 − e^(−t/τ) and is independent of frame rate", () => {
    const tau = 0.8;
    let a = 10, b = 10;
    for (let i = 0; i < 60; i++) a = adaptEv(a, 14, 1 / 60, tau);
    for (let i = 0; i < 144; i++) b = adaptEv(b, 14, 1 / 144, tau);
    const want = 14 - 4 * Math.exp(-1 / tau);
    expect(a).toBeCloseTo(want, 10);
    expect(b).toBeCloseTo(want, 10);
  });

  it("Sun disc centre vs a white cloud matches the physical ratio, before and after ACES", () => {
    // physical reference in cd/m², independent of the display units: Sun at 1 AU, R☉ = 695 700 km
    const omega = Math.PI * (695_700 / 149_597_870.7) ** 2;
    const limbMean = 1 - SUN_LIMB_U1_RGB[1] / 3 - SUN_LIMB_U2_RGB[1] / 6;
    const albedo = 0.8;
    const sunCd = SOLAR_ILLUMINANCE_1AU_LUX / (omega * limbMean);
    const cloudCd = (albedo * SOLAR_ILLUMINANCE_1AU_LUX) / Math.PI;
    const cloudScene = (albedo * SUN_DISPLAY_IRRADIANCE) / Math.PI;
    expect(SUN_SURFACE_DISPLAY_RADIANCE / cloudScene / (sunCd / cloudCd) - 1).toBeLessThan(1e-12);
    expect(sunCd / cloudCd).toBeGreaterThan(7.0e4);
    // after exposure, the half-float cap and the display-white cap, then ACES: same display values as
    // the uncapped physical Sun over the whole auto-exposure range
    for (let ev = EV_MIN; ev <= EV_MAX; ev += 0.5) {
      const m = evToExposure(ev);
      const shown = acesGrey(Math.min(Math.min(SUN_SURFACE_DISPLAY_RADIANCE, SUN_HALF_FLOAT_CAP) * m, DISPLAY_WHITE));
      const physical = acesGrey((sunCd / SCENE_LUMINANCE_UNIT) * m);
      expect(Math.abs(shown - physical)).toBeLessThan(1e-3);
      expect(shown / acesGrey(cloudScene * m)).toBeCloseTo(physical / acesGrey(cloudScene * m), 3);
    }
  });
});
