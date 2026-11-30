import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SCENE_LUMINANCE_UNIT, evToExposure } from "./exposure";
import {
  SKY_CD_PER_DECODED_UNIT,
  SKY_SCENE_PER_DECODED_UNIT,
  STAR_PSF_SIGMA_PX,
  V0_ILLUMINANCE_LUX,
  centrePixelSolidAngle,
  starSceneIlluminance,
  unitLuminance,
} from "./skyPhotometry";

const photometry = JSON.parse(readFileSync("public/data/sky-photometry.json", "utf8")) as {
  e0Lux: number;
  displayTiers: { cdPerDecodedUnit: number };
  milkyWaySurfaceBrightnessV: { ngp: number; sagittariusCloud: number };
};

/** the fragment shader's PSF summed over the pixel centres of one sprite, star at sub-pixel offset (ox, oy) */
function spriteSum(sigma: number, ox: number, oy: number): number {
  const size = Math.ceil(6 * sigma) + 1;
  let sum = 0;
  for (let j = -size; j <= size; j++) for (let i = -size; i <= size; i++) {
    const px = i + 0.5 - ox, py = j + 0.5 - oy; // pixel centre relative to the star
    if (Math.abs(px) > size / 2 || Math.abs(py) > size / 2) continue; // outside the point sprite
    const r2 = px * px + py * py;
    if (r2 > 9 * sigma * sigma) continue;
    sum += Math.exp(-0.5 * r2 / (sigma * sigma)) / (2 * Math.PI * sigma * sigma);
  }
  return sum;
}

describe("A8 sky photometry", () => {
  it("uses the constants measured by scripts/a9/sky-photometry.mts", () => {
    expect(V0_ILLUMINANCE_LUX).toBe(photometry.e0Lux);
    expect(SKY_CD_PER_DECODED_UNIT).toBeCloseTo(photometry.displayTiers.cdPerDecodedUnit, 6);
    expect(SKY_SCENE_PER_DECODED_UNIT * SCENE_LUMINANCE_UNIT).toBeCloseTo(SKY_CD_PER_DECODED_UNIT, 12);
  });

  it("star illuminance follows the magnitude scale (reference: Sirius ≈ 9.8e-6 lx, approximate)", () => {
    expect(starSceneIlluminance(0) * SCENE_LUMINANCE_UNIT).toBeCloseTo(2.54e-6, 12);
    expect(starSceneIlluminance(0) / starSceneIlluminance(5)).toBeCloseTo(100, 9);
    const sirius = starSceneIlluminance(-1.46) * SCENE_LUMINANCE_UNIT;
    expect(Math.abs(sirius / 9.8e-6 - 1)).toBeLessThan(0.05);
  });

  it("a star sprite deposits its illuminance (radiance × pixel solid angle summed) within 3 %", () => {
    for (const dpr of [1, 1.5, 2]) {
      const sigma = STAR_PSF_SIGMA_PX * dpr;
      for (const [ox, oy] of [[0, 0], [0.5, 0.5], [0.25, -0.4], [-0.5, 0.1]]) {
        const s = spriteSum(sigma, ox, oy);
        expect(Math.abs(s - 1), `σ ${sigma} offset ${ox},${oy}: ${s}`).toBeLessThan(0.03);
      }
    }
  });

  it("centre pixel solid angle is (2 tan(fov/2) / H)²", () => {
    const fov = (50 * Math.PI) / 180;
    const p5 = 1 / Math.tan(fov / 2);
    expect(centrePixelSolidAngle(p5, 800)).toBeCloseTo((2 * Math.tan(fov / 2) / 800) ** 2, 15);
  });

  it("colours are scaled to unit Rec.709 luminance", () => {
    const [r, g, b] = unitLuminance(1, 0.6, 0.3);
    expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeCloseTo(1, 12);
  });

  it("the physical sky is black at the sunlit exposure and visible at night exposures", () => {
    // Milky Way surface brightness (mag/arcsec²) → cd/m²: 10.8e4 · 10^(−0.4 μ) (approximate V conversion)
    const cd = (mu: number) => 1.08e5 * 10 ** (-0.4 * mu);
    const scene = (mu: number) => cd(mu) / SCENE_LUMINANCE_UNIT;
    expect(scene(photometry.milkyWaySurfaceBrightnessV.sagittariusCloud) * evToExposure(15)).toBeLessThan(1e-6);
    expect(scene(photometry.milkyWaySurfaceBrightnessV.sagittariusCloud) * evToExposure(-10)).toBeGreaterThan(0.05);
    // a V = 1 star on a 50° / 800 px view: centre radiance × exposure at EV 15 stays far below display black
    const omega = centrePixelSolidAngle(1 / Math.tan((25 * Math.PI) / 180), 800);
    const peak = starSceneIlluminance(1) / (2 * Math.PI * STAR_PSF_SIGMA_PX ** 2) / omega;
    expect(peak * evToExposure(15)).toBeLessThan(1e-3);
    expect(peak * evToExposure(0)).toBeGreaterThan(0.1); // ≈ 0.2: bright stars appear from about EV 3 down
  });
});
