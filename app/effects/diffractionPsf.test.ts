import { describe, expect, it } from "vitest";
import { airyEncircledEnergy, airyIntensity, besselJ0, besselJ1, fitDiffractionPsf, nnls, SCENE_PSF_CAMERA } from "./diffractionPsf";

describe("diffraction PSF (A8 余项)", () => {
  it("Bessel functions and the Airy pattern", () => {
    expect(Math.abs(besselJ0(2.404825557695773))).toBeLessThan(1e-7);
    expect(Math.abs(besselJ1(3.831705970207512))).toBeLessThan(1e-7);
    expect(besselJ1(1.841183781340659)).toBeCloseTo(0.5818652242, 7);
    const F = 1.1;
    // first dark ring at 1.22 F holds 83.8 % of the energy; unit energy over the plane
    expect(airyIntensity((3.831705970207512 * F) / Math.PI, F)).toBeLessThan(1e-12);
    expect(airyEncircledEnergy((3.831705970207512 * F) / Math.PI, F)).toBeCloseTo(0.8378, 3);
    let e = 0;
    for (let r = 0.0005; r < 400; r += 0.001) e += airyIntensity(r, F) * 2 * Math.PI * r * 0.001;
    expect(e).toBeCloseTo(airyEncircledEnergy(400, F), 3);
    // the wing: energy outside r → 2F/(π² r)
    expect((1 - airyEncircledEnergy(300, F)) / ((2 * F) / (Math.PI ** 2 * 300))).toBeCloseTo(1, 1);
  });

  it("NNLS keeps weights non-negative", () => {
    const x = nnls([[1, 0], [0, 1], [1, 1]], [2, -1, 1]);
    expect(x[1]).toBe(0);
    expect(x[0]).toBeCloseTo(1.5, 10);
  });

  it("the Gaussian mixture follows the band-averaged Airy PSF and conserves energy", () => {
    const fit = fitDiffractionPsf(SCENE_PSF_CAMERA);
    expect(fit.bandCentreF[1]).toBeCloseTo(1.1, 6); // f/8, 4 µm, 550 nm
    for (let c = 0; c < 3; c++) {
      const w = fit.weights[c], rep = fit.report[c];
      expect(Math.min(...w)).toBeGreaterThanOrEqual(0);
      expect(Math.abs(w.reduce((s, v) => s + v, 0) - 1)).toBeLessThan(1e-3);
      expect(rep.maxEncircledEnergyError).toBeLessThan(0.035);
      // ring-energy error: ≤ 20 % at the first dark/bright rings (r ≤ 3.5 px, no rings in a Gaussian
      // sum), ≤ 10 % from 4 px to 150 px, ≤ 30 % out to the truncation radius (≈ 340 px)
      rep.radii.forEach((r, b) => {
        const rel = Math.abs(rep.model[b] / rep.target[b] - 1);
        if (r <= 3.5) expect(rel).toBeLessThan(0.2);
        else if (r <= 150) expect(rel).toBeLessThan(0.1);
        else if (r <= 340) expect(rel).toBeLessThan(0.3);
      });
    }
    // longer wavelength → wider PSF: less energy stays in the pixel
    expect(fit.weights[0][0]).toBeLessThan(fit.weights[1][0]);
    expect(fit.weights[1][0]).toBeLessThan(fit.weights[2][0]);
  });
});
