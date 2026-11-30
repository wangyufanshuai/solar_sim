/**
 * Roadmap A8 (sky): absolute photometric scale of the NASA SVS Deep Star Maps 2020 EXRs.
 *
 * For each named star of app/data/brightStarCatalog.ts (V known) the star layer
 * (hiptyc_2020_8k.exr) is summed in an aperture of radius APERTURE_DEG around the catalogue
 * position, minus the median of an annulus (local background), as
 *     S  = Σ Y          (per-texel sum)          and
 *     SΩ = Σ Y · Ω_texel (radiance-style sum, Ω_texel = (2π/W)(π/H) cos δ),
 * Y = Rec.709 luminance of the texel. Whichever of S, SΩ is independent of declination is the
 * map's flux unit. The scale k (lx per map unit) is the median of E_v(V)/S, with
 *     E_v(V) = 2.54e-6 lx · 10^(−0.4 V)        (V = 0 → 2.54e-6 lx; approximate zero point).
 * The Milky Way layer is then reported in mag/arcsec² at the galactic poles and in the brightest
 * region, as a check against published integrated-starlight surface brightness.
 *
 * Writes public/data/sky-photometry.json. Run:
 *   node --max-old-space-size=3000 --import tsx scripts/a9/sky-photometry.mts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { readExr } from "./exr.mts";

const APERTURE_DEG = 0.35;
const E0_LUX = 2.54e-6;
const lum = (d: Float32Array, k: number) => 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2];

const bsc = readFileSync("app/data/brightStarCatalog.ts", "utf8");
const stars = [...bsc.matchAll(/^\s*s\("([^"]+)",\s*"([^"]*)",\s*([-\d.]+),\s*([-\d.]+),\s*([-\d.]+),\s*([-\d.]+)\)/gm)]
  .map((m) => ({ name: m[2] || m[1], ra: Number(m[3]) * 15, dec: Number(m[4]), v: Number(m[5]) }));

const star = readExr(".cache/sky-sources/hiptyc_2020_8k.exr");
const W = star.width, H = star.height;
const dTheta = Math.PI / H, dPhi = (2 * Math.PI) / W;
/** decoded buffer: row 0 = δ −90°, u = 0.5 − α/360 */
const col = (ra: number) => ((((0.5 - ra / 360) % 1) + 1) % 1) * W - 0.5;
const row = (dec: number) => ((dec + 90) / 180) * H - 0.5;

function measure(img: { data: Float32Array }, ra: number, dec: number, radiusDeg: number) {
  const r = (Math.PI / 180);
  const cj = row(dec), ci = col(ra);
  const R = Math.ceil(((radiusDeg * 2) * r) / dTheta) + 1;
  const inner: number[] = [], ring: number[] = [];
  const sinD = Math.sin(dec * r), cosD = Math.cos(dec * r);
  for (let j = Math.max(0, Math.floor(cj - R)); j <= Math.min(H - 1, Math.ceil(cj + R)); j++) {
    const decJ = ((j + 0.5) / H) * 180 - 90;
    const cosJ = Math.cos(decJ * r);
    const span = Math.min(W / 2, Math.ceil(R / Math.max(cosJ, 1e-3)));
    for (let di = -span; di <= span; di++) {
      const i = ((Math.round(ci) + di) % W + W) % W;
      const raI = (0.5 - (i + 0.5) / W) * 360;
      const c = sinD * Math.sin(decJ * r) + cosD * cosJ * Math.cos((raI - ra) * r);
      const sep = Math.acos(Math.min(1, Math.max(-1, c))) / r;
      const y = lum(img.data, (j * W + i) * 4);
      if (sep <= radiusDeg) inner.push(y, cosJ);
      else if (sep <= radiusDeg * 2) ring.push(y);
    }
  }
  ring.sort((a, b) => a - b);
  const bg = ring.length ? ring[Math.floor(ring.length / 2)] : 0;
  let s = 0, so = 0;
  for (let k = 0; k < inner.length; k += 2) {
    s += inner[k] - bg;
    so += (inner[k] - bg) * dPhi * dTheta * inner[k + 1];
  }
  return { s, so };
}

const rows = stars.map((st) => ({ ...st, ...measure(star, st.ra, st.dec, APERTURE_DEG) }))
  .filter((x) => x.s > 0);
const median = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
const mad = (a: number[]) => { const m = median(a); return 1.4826 * median(a.map((x) => Math.abs(x - m))); };
// per-star zero points in magnitudes: m0 = V + 2.5 log10(sum)
const zpS = rows.map((x) => x.v + 2.5 * Math.log10(x.s));
const zpO = rows.map((x) => x.v + 2.5 * Math.log10(x.so));
// declination trend of each zero point (slope against log10 cos δ) shows which unit is right
const trend = (zp: number[]) => {
  const xs = rows.map((x) => Math.log10(Math.cos((x.dec * Math.PI) / 180)));
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = zp.reduce((a, b) => a + b, 0) / zp.length;
  let num = 0, den = 0;
  xs.forEach((x, i) => { num += (x - mx) * (zp[i] - my); den += (x - mx) ** 2; });
  return num / den;
};
for (const [lo, hi] of [[-2, 0.5], [0.5, 1.5], [1.5, 2.5], [2.5, 3.25], [3.25, 3.75], [3.75, 4.5]]) {
  const sel = rows.map((x, i) => [x.v, zpO[i], zpS[i]]).filter(([v]) => v >= lo && v < hi);
  if (sel.length) console.log(`V ${lo}..${hi}: n ${sel.length}, radiance zp ${median(sel.map((x) => x[1])).toFixed(2)} ± ${mad(sel.map((x) => x[1])).toFixed(2)}`);
}
// The unit is the one whose zero point does not depend on declination (texel solid angle ∝ cos δ).
const perTexel = Math.abs(trend(zpS)) < Math.abs(trend(zpO));
const zpAll = perTexel ? zpS : zpO;
// Scale from 1.5 ≤ V < 3.25: brighter stars are compressed in the map (below), fainter ones are
// confused with neighbours and the Milky Way in the aperture.
const CAL = [1.5, 3.25];
const calIdx = rows.map((x, i) => (x.v >= CAL[0] && x.v < CAL[1] ? i : -1)).filter((i) => i >= 0);
const zp = calIdx.map((i) => zpAll[i]);
const m0 = median(zp);
/** lx per map unit (per-texel flux) or cd/m² per map unit (radiance) */
const k = E0_LUX * 10 ** (-0.4 * m0);
// brightness compression: slope of (zero point) vs V for V < 3.25; 0 for a linear map
const fit = (() => {
  const sel = rows.map((x, i) => [x.v, zpAll[i]]).filter(([v]) => v < 3.25);
  const mx = sel.reduce((a, b) => a + b[0], 0) / sel.length, my = sel.reduce((a, b) => a + b[1], 0) / sel.length;
  let num = 0, den = 0;
  for (const [x, y] of sel) { num += (x - mx) * (y - my); den += (x - mx) ** 2; }
  return num / den;
})();
console.log(`stars ${rows.length}/${stars.length}, calibration set ${zp.length} (V ${CAL[0]}–${CAL[1]})`);
console.log(`zero point per-texel sum: robust σ ${mad(zpS).toFixed(3)}, trend vs log cos δ ${trend(zpS).toFixed(3)}`);
console.log(`zero point radiance sum:  robust σ ${mad(zpO).toFixed(3)}, trend vs log cos δ ${trend(zpO).toFixed(3)}`);
console.log(`unit: ${perTexel ? "flux per texel" : "radiance"}; zero point ${m0.toFixed(3)} ± ${mad(zp).toFixed(3)} mag; k = ${k.toExponential(4)}`);
console.log(`brightness compression: map magnitude changes by ${(1 - fit).toFixed(2)} per catalogue magnitude (V < 3.25)`);
const bright = rows.map((x, i) => ({ name: x.name, v: x.v, dmag: zpAll[i] - m0 })).sort((a, b) => a.v - b.v).slice(0, 8);
console.log("brightest stars, map − catalogue (mag):", bright.map((b) => `${b.name} ${b.v} ${(-b.dmag).toFixed(2)}`).join("; "));

// Milky Way layer in the same unit: surface brightness μ (mag/arcsec²)
const mw = readExr(".cache/sky-sources/milkyway_2020_8k.exr");
const ARCSEC2_PER_SR = (180 / Math.PI * 3600) ** 2;
function sb(raDeg: number, decDeg: number, boxDeg: number) {
  const vals: number[] = [];
  const cj = Math.round(row(decDeg)), ci = Math.round(col(raDeg));
  const n = Math.round((boxDeg * Math.PI / 180) / dTheta);
  for (let j = cj - n; j <= cj + n; j++) for (let i = ci - n; i <= ci + n; i++) {
    const jj = Math.min(H - 1, Math.max(0, j)), ii = ((i % W) + W) % W;
    vals.push(lum(mw.data, (jj * W + ii) * 4));
  }
  const v = median(vals);
  const omega = perTexel ? dPhi * dTheta * Math.cos(decDeg * Math.PI / 180) : 1;
  const radiance = (k * v) / omega; // cd/m²
  return { cdm2: radiance, mu: -2.5 * Math.log10(radiance / (E0_LUX * ARCSEC2_PER_SR)) };
}
// north galactic pole (192.86, +27.13), south (12.86, −27.13), Sagittarius star cloud (~271.0, −29.5)
const ngp = sb(192.86, 27.13, 2), sgp = sb(12.86, -27.13, 2), sgr = sb(271.0, -29.5, 1);
console.log(`Milky Way layer: NGP μ = ${ngp.mu.toFixed(2)}, SGP μ = ${sgp.mu.toFixed(2)}, Sgr cloud μ = ${sgr.mu.toFixed(2)} mag/arcsec² (V)`);

// total sky (stars + Milky Way) integrated over the sphere, as an equivalent magnitude
let tot = 0;
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const kk = (j * W + i) * 4;
  const w = perTexel ? 1 : dPhi * dTheta * Math.cos((((j + 0.5) / H) * 180 - 90) * Math.PI / 180);
  tot += (lum(star.data, kk) + lum(mw.data, kk)) * w;
}
const totalLux = k * tot;
console.log(`whole sky (stars + Milky Way): ${totalLux.toExponential(3)} lx over 4π, V_total = ${(-2.5 * Math.log10(totalLux / E0_LUX)).toFixed(2)}`);

// Decoding the shipped display tiers (scripts/a9/build-sky-tiers.mts): the JPEG stores
// sRGB(1 − e^(−l)), l = 0.2·mw/P + 0.6·stars, P = 99.5th percentile of the 4k Milky Way values.
// Calibrating on the Milky Way term: radiance (cd/m²) = l · k·P/0.2. The star term then comes out
// at 3P × its calibrated radiance.
const P = (() => {
  const W4 = 4096, H4 = 2048, out = new Float32Array(W4 * H4 * 3);
  for (let j = 0; j < H4; j++) for (let i = 0; i < W4; i++) for (let c = 0; c < 3; c++) {
    let t = 0;
    for (let dj = 0; dj < 2; dj++) for (let di = 0; di < 2; di++) t += mw.data[((2 * j + dj) * W + 2 * i + di) * 4 + c];
    out[((H4 - 1 - j) * W4 + i) * 3 + c] = t / 4;
  }
  const step = Math.max(1, Math.floor(out.length / 2_000_000));
  const v: number[] = [];
  for (let i = 0; i < out.length; i += step) v.push(out[i]);
  v.sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.floor(0.995 * v.length))];
})();
const cdPerL = (k * P) / 0.2;
console.log(`display tiers: P99.5 = ${P}, radiance per decoded unit l = ${cdPerL.toExponential(4)} cd/m²; texture stars at ${(3 * P).toFixed(3)} × (${(2.5 * Math.log10(1 / (3 * P))).toFixed(2)} mag fainter)`);

writeFileSync("public/data/sky-photometry.json", JSON.stringify({
  source: "NASA SVS Deep Star Maps 2020 (svs.gsfc.nasa.gov/4851), hiptyc_2020_8k.exr + milkyway_2020_8k.exr",
  method: "aperture photometry (radius 0.35°, annulus background) of brightStarCatalog.ts stars with 1.5 ≤ V < 3.25 on the star layer; scripts/a9/sky-photometry.mts",
  e0Lux: E0_LUX,
  unit: perTexel ? "flux per 8k texel" : "radiance",
  cdPerMapUnit: k,
  zeroPointMag: m0,
  zeroPointRobustSigmaMag: mad(zp),
  calibrationStars: zp.length,
  brightnessCompression: 1 - fit,
  milkyWaySurfaceBrightnessV: { ngp: ngp.mu, sgp: sgp.mu, sagittariusCloud: sgr.mu },
  wholeSkyLux: totalLux,
  displayTiers: { p995: P, cdPerDecodedUnit: cdPerL, starTermFactor: 3 * P },
}, null, 2) + "\n");
