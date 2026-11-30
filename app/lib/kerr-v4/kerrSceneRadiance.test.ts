import { describe, expect, it } from "vitest";
import { evToExposure, SCENE_LUMINANCE_UNIT } from "../exposure";
import { SUN_DISPLAY_IRRADIANCE, SUN_SOLID_ANGLE_1AU } from "../sunPhotosphereMaterial";
import { blackbodyLuminanceCdM2, KERR_SCENE_RADIANCE_SCALE, KERR_TRACE_TO_SCENE } from "./kerrSceneRadiance";

// three.js ACESFilmicToneMapping (Hill's RRT+ODT fit after the 1/0.6 pre-scale), grey input
const IN = [[0.59719, 0.35458, 0.04823], [0.076, 0.90834, 0.01566], [0.0284, 0.13383, 0.83777]];
const OUT = [[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]];
const rrt = (v: number) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
function threeAces(x: number): number {
  const v = IN.map((r) => rrt((r[0] + r[1] + r[2]) * (x / 0.6)));
  return Math.min(1, Math.max(0, OUT[1][0] * v[0] + OUT[1][1] * v[1] + OUT[1][2] * v[2]));
}
const narkowicz = (x: number) => Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));

describe("Kerr trace in scene luminance units (A8 余项)", () => {
  it("blackbody luminance agrees with the scene's Sun calibration", () => {
    // disc-mean luminance of the scene photosphere: E_v / Ω☉
    const sunMean = (SUN_DISPLAY_IRRADIANCE / SUN_SOLID_ANGLE_1AU) * SCENE_LUMINANCE_UNIT;
    const bb = blackbodyLuminanceCdM2(5772);
    expect(Math.abs(bb / sunMean - 1)).toBeLessThan(0.03);
    expect(bb).toBeGreaterThan(1.8e9);
    expect(bb).toBeLessThan(1.9e9);
  });

  it("luminance rises steeply with temperature (Wien side)", () => {
    expect(blackbodyLuminanceCdM2(3000) / blackbodyLuminanceCdM2(6500)).toBeLessThan(0.02);
    expect(blackbodyLuminanceCdM2(10500) / blackbodyLuminanceCdM2(6500)).toBeGreaterThan(4);
    expect(KERR_TRACE_TO_SCENE).toBeGreaterThan(8e4);
    expect(KERR_TRACE_TO_SCENE).toBeLessThan(8.5e4);
  });

  it("at the scene-default EV 15 the filtered disk is displayed as by the old Kerr-only ACES", () => {
    // old: Narkowicz ACES of 0.5·trace (KERR_V4_CINEMATIC.exposure); new: three ACES of m(EV 15)·scale·trace
    const m = evToExposure(15) * KERR_SCENE_RADIANCE_SCALE;
    let worst = 0;
    for (let lg = -6; lg <= 3; lg += 0.1) {
      const x = 2 ** lg;
      worst = Math.max(worst, Math.abs(threeAces(m * x) - narkowicz(0.5 * x)));
    }
    expect(worst).toBeLessThan(0.02);
  });
});
