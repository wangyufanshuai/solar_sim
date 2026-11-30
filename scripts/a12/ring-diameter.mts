/**
 * A12 acceptance: 230 GHz ring diameters of Sgr A* and M87* from the Kerr v4 float64 tracer
 * with the optically thin thin-disk model (app/lib/kerr-v4/kerrThinDisk.ts), compared with
 * the EHT measurements.
 *
 * Scale: θ_g = GM/(c²D). Masses and distances are independent of the EHT ring:
 *   Sgr A*: M = 4.297e6 M☉, D = 8.277 kpc — GRAVITY Collaboration 2022, A&A 657, L12
 *           (stellar orbits).
 *   M87*:   M = 6.6e9 M☉ at 17.9 Mpc (Gebhardt et al. 2011, ApJ 729, 119, stellar dynamics),
 *           rescaled to the EHT distance 16.8 Mpc (dynamical mass ∝ D) → 6.2e9 M☉.
 * Measured ring diameters: Sgr A* 51.8 ± 2.3 µas (EHT 2022, ApJL 930, L12);
 *   M87* 42 ± 3 µas (EHT 2019, ApJL 875, L1).
 * Images are blurred with a 20 µas FWHM circular Gaussian (EHT nominal resolution at 230 GHz)
 * and the ring diameter is measured with the REx-style fit in kerrThinDisk.ts.
 *
 * The camera is a static observer at D_cam = 10⁴ M; screen tangent × D_cam is the impact
 * parameter in units of M, i.e. the sky angle in units of θ_g (error O(M/D_cam) ≈ 1e-4).
 *
 * Run from next-web:  npx tsx scripts/a12/ring-diameter.mts [N=128]
 * Writes scripts/a12/ring-diameter-results.json.
 */
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { orbitCamera } = require("../../app/lib/kerr-v4/kerrCameraV4") as typeof import("../../app/lib/kerr-v4/kerrCameraV4");
const { defaultTraceOptions } = require("../../app/lib/kerr-v4/kerrReferenceTracer") as typeof import("../../app/lib/kerr-v4/kerrReferenceTracer");
const { traceThinDiskImage, thinDiskIntensity, gaussianBlur, fitRing } = require("../../app/lib/kerr-v4/kerrThinDisk") as typeof import("../../app/lib/kerr-v4/kerrThinDisk");

const G = 6.6743e-11, C = 299792458, MSUN = 1.98847e30, PC = 3.0856775814913673e16;
const MUAS = (Math.PI / 180 / 3600) * 1e-6;
const thetaG = (mSun: number, dPc: number) => (G * mSun * MSUN) / (C * C * dPc * PC) / MUAS;

const SOURCES = [
  // thetaGRelErr: 1σ fractional error of θ_g. Sgr A*: M ± 0.012e6, R0 ± 9 pc → 0.3 %.
  { id: "sgra", name: "Sgr A*", massSun: 4.297e6, distPc: 8277, thetaGRelErr: 0.003, ehtUas: 51.8, ehtErrUas: 2.3,
    // EHT 2022 Paper V disfavours i > 50°; scan a range
    inclinationsDeg: [10, 30, 50] },
  // M87*: dynamical M ∝ D, so θ_g is distance-free; Gebhardt's ± 0.4e9 → 6 %. (The gas-dynamical
  // mass, 3.5e9 at 17.9 Mpc, Walsh et al. 2013, is not used; it would halve θ_g.)
  { id: "m87", name: "M87*", massSun: 6.6e9 * (16.8 / 17.9), distPc: 16.8e6, thetaGRelErr: 0.4 / 6.6, ehtUas: 42, ehtErrUas: 3,
    // jet inclination ≈ 17° (Walker et al. 2018); the ring rotates clockwise on the sky (163° from the spin)
    inclinationsDeg: [17] },
];
const SPINS = [0, 0.5, 0.94];
const PROFILES = [2, 3, 4]; // J ∝ r^-p
const BEAM_UAS = 20;
const N = Number(process.argv[2] ?? 128);
const HALF_FOV_M = 12; // ±12 θ_g
const D_CAM = 1e4;

type Row = { source: string; spin: number; inclinationDeg: number; p: number; diameterThetaG: number; diameterUas: number; blurredDiameterUas: number; spreadUas: number; fc: number; ring: boolean; sigmaUas: number; withinEht: boolean };
const rows: Row[] = [];
const started = performance.now();
const cache = new Map<string, ReturnType<typeof traceThinDiskImage>>();
for (const src of SOURCES) {
  const tg = thetaG(src.massSun, src.distPc);
  console.log(`${src.name}: θ_g = ${tg.toFixed(3)} µas, EHT ${src.ehtUas} ± ${src.ehtErrUas} µas = ${(src.ehtUas / tg).toFixed(2)} ± ${(src.ehtErrUas / tg).toFixed(2)} θ_g`);
  for (const spin of SPINS) for (const inc of src.inclinationsDeg) {
    const key = `${spin}/${inc}`;
    let img = cache.get(key);
    if (!img) {
      const cam = orbitCamera(spin, D_CAM, (inc * Math.PI) / 180, 0, 2 * Math.atan(HALF_FOV_M / D_CAM), 1);
      const opts = { ...defaultTraceOptions(D_CAM, 50), rtol: 1e-9, atol: 1e-11 };
      const t0 = performance.now();
      img = traceThinDiskImage(cam, N, N, opts, 50);
      cache.set(key, img);
      console.log(`  traced a=${spin} i=${inc}° ${N}×${N} in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    }
    const pxM = (2 * HALF_FOV_M) / N; // θ_g per pixel
    for (const p of PROFILES) {
      const I = thinDiskIntensity(img, (r) => r ** -p);
      const raw = fitRing(I, N, N);
      const blurred = fitRing(gaussianBlur(I, N, N, BEAM_UAS / tg / pxM / 2.3548), N, N);
      const dUas = blurred.diameter * pxM * tg;
      // combined 1σ: EHT measurement ⊕ θ_g scale error of the model diameter
      const sigma = Math.hypot(src.ehtErrUas, src.thetaGRelErr * dUas);
      // a blurred image without a central depression (f_C ≥ 0.5) has no ring to measure
      const ring = blurred.fc < 0.5;
      const row: Row = {
        source: src.id, spin, inclinationDeg: inc, p,
        diameterThetaG: +(raw.diameter * pxM).toFixed(3),
        diameterUas: +(raw.diameter * pxM * tg).toFixed(2),
        blurredDiameterUas: +dUas.toFixed(2),
        spreadUas: +(blurred.radiusSpread * pxM * tg).toFixed(2),
        fc: +blurred.fc.toFixed(3), ring, sigmaUas: +sigma.toFixed(2),
        withinEht: ring && Math.abs(dUas - src.ehtUas) <= sigma,
      };
      rows.push(row);
      console.log(`    p=${p}: d = ${row.diameterThetaG} θ_g = ${row.diameterUas} µas; blurred ${ring ? `${row.blurredDiameterUas} µas, f_C ${row.fc}` : `no ring (f_C ${row.fc})`}; EHT ${src.ehtUas} ± ${sigma.toFixed(1)} → ${row.withinEht ? "within" : "outside"}`);
    }
  }
}
const summary = SOURCES.map((s) => {
  const r = rows.filter((x) => x.source === s.id);
  const d = r.filter((x) => x.ring).map((x) => x.blurredDiameterUas);
  return { source: s.name, thetaGUas: +thetaG(s.massSun, s.distPc).toFixed(4), massSun: s.massSun, distPc: s.distPc, eht: [s.ehtUas, s.ehtErrUas], modelRangeUas: [Math.min(...d), Math.max(...d)], unblurredRangeThetaG: [Math.min(...r.map((x) => x.diameterThetaG)), Math.max(...r.map((x) => x.diameterThetaG))], ringCount: d.length, within: r.filter((x) => x.withinEht).map((x) => `a=${x.spin} i=${x.inclinationDeg} p=${x.p}`), withinCount: r.filter((x) => x.withinEht).length, total: r.length };
});
console.log(JSON.stringify(summary, null, 1));
writeFileSync("scripts/a12/ring-diameter-results.json", JSON.stringify({
  generatedAt: new Date().toISOString(), elapsedSeconds: +((performance.now() - started) / 1000).toFixed(1),
  model: "optically thin equatorial thin disk, Keplerian outside ISCO + Cunningham plunge inside, I = Σ g³ r^-p, horizon to 50 M",
  imageN: N, halfFovThetaG: HALF_FOV_M, beamFwhmUas: BEAM_UAS, cameraDistanceM: D_CAM, summary, rows,
}, null, 2) + "\n");
