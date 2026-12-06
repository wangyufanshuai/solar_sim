/**
 * Roadmap 美 11-a: builds the Moon close-up's maps from the LRO downloads (see
 * docs/handoff/m11a-moon-hapke.md for sources, sizes and SHA-256).
 * Usage: build-moon-lro-maps.mts <downloadDir> [outDir = public/textures/moon-lro]
 *
 * Inputs (all equirectangular):
 * - WAC_HAPKEPARAMMAP_643NM.IMG: PDS image, 4 label records of 1440 B, then 9 bands × 140 lines ×
 *   360 samples of little-endian float32 (W, B, C, BC0, HC, BS0, HS, THETA, PHI), line 1 at 69.5° N,
 *   sample 1 at 0.5° E (Sato et al. 2014).
 * - lroc_color_poles_4k.tif: NASA SVS CGI Moon Kit (LROC WAC colour), 4096 × 2048 sRGB, left edge
 *   180° W, top row north.
 * - ldem_16.tif: SVS CGI Moon Kit (LOLA), 5760 × 2880 float32 heights in km above 1737.4 km.
 *
 * Outputs:
 * - lroc-color-4k.webp: the colour map, re-encoded.
 * - lola-normal-2k.webp (lossless): surface normals in the local (east, north, up) frame, RGB = n / 2 + 1/2.
 *   Heights are box-averaged to 2048 × 1024 (≈ 5.3 km per pixel at the equator) and differenced
 *   centrally; east spacing R·cos(lat)·Δλ, floored at cos(lat) = 0.02 near the poles.
 * - moon-hapke-643nm.bin: float32 arrays, rows south to north, columns 0.5° E eastward:
 *   [w, b, c, Bs0] interleaved (360 × 140 × 4), hs (360 × 140), then the mean linear luminance of
 *   the colour map in 1° cells (360 × 180, rows from 89.5° S). The shader divides the colour map by
 *   the bilinear interpolation of that mean, so the fine detail averages to ≈ 1 over a Hapke tile.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const [dir, outDir = "public/textures/moon-lro"] = process.argv.slice(2);
assert.ok(dir, "Usage: build-moon-lro-maps.mts <downloadDir> [outDir]");
mkdirSync(outDir, { recursive: true });
const MOON_R_KM = 1737.4;

// Hapke parameters: south-to-north rows
const img = readFileSync(join(dir, "WAC_HAPKEPARAMMAP_643NM.IMG"));
const N = 360 * 140, band = (k: number, line: number, s: number) => img.readFloatLE(5760 + 4 * (k * N + line * 360 + s));
const rgba = new Float32Array(N * 4), hs = new Float32Array(N);
for (let row = 0; row < 140; row++) for (let s = 0; s < 360; s++) {
  const line = 139 - row, o = row * 360 + s;
  [0, 1, 2, 5].forEach((k, j) => { rgba[o * 4 + j] = band(k, line, s); });
  hs[o] = band(6, line, s);
  assert.ok(Number.isFinite(rgba[o * 4]!) && rgba[o * 4]! > 0, `w at ${line},${s}`);
}

// colour map and its 1° mean linear luminance (cell column = floor(east longitude), 0…359)
const color = await sharp(join(dir, "lroc_color_poles_4k.tif")).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: CW, height: CH } = color.info;
const lin = (v: number) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const sum = new Float64Array(360 * 180), count = new Float64Array(360 * 180);
for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
  const i = (y * CW + x) * 3, lum = 0.2126 * lin(color.data[i]!) + 0.7152 * lin(color.data[i + 1]!) + 0.0722 * lin(color.data[i + 2]!);
  const lonE = (((x + 0.5) / CW) * 360 + 180) % 360, lat = 90 - ((y + 0.5) / CH) * 180;
  const c = Math.min(179, Math.floor(lat + 90)) * 360 + Math.floor(lonE);
  sum[c] += lum; count[c]! += 1;
}
const mean = Float32Array.from(sum, (s, i) => s / count[i]!);
writeFileSync(join(outDir, "moon-hapke-643nm.bin"), Buffer.concat([rgba, hs, mean].map((a) => Buffer.from(a.buffer))));
await sharp(join(dir, "lroc_color_poles_4k.tif")).webp({ quality: 90 }).toFile(join(outDir, "lroc-color-4k.webp"));

// LOLA normals
const dem = await sharp(join(dir, "ldem_16.tif"), { limitInputPixels: false }).extractChannel(0).raw({ depth: "float" }).toBuffer({ resolveWithObject: true });
const DW = dem.info.width, DH = dem.info.height;
const h = new Float32Array(dem.data.buffer, dem.data.byteOffset, DW * DH);
const W = 2048, H = 1024, fx = DW / W, fy = DH / H;
// box mean over the source pixels whose index falls in each output texel; fx = 2.8125 is not an
// integer, so a texel gets 2 or 3 source columns (and rows) and is divided by its own count
const hd = new Float64Array(W * H), hn = new Float64Array(W * H);
for (let y = 0; y < DH; y++) for (let x = 0; x < DW; x++) {
  const c = Math.floor(y / fy) * W + Math.floor(x / fx);
  hd[c]! += h[y * DW + x]!; hn[c]! += 1;
}
for (let c = 0; c < W * H; c++) hd[c]! /= hn[c]!;
const nrm = Buffer.alloc(W * H * 3), dLat = Math.PI / H, dLon = (2 * Math.PI) / W;
for (let y = 0; y < H; y++) {
  const lat = Math.PI / 2 - (y + 0.5) * dLat, dxKm = 2 * MOON_R_KM * Math.max(0.02, Math.cos(lat)) * dLon, dyKm = 2 * MOON_R_KM * dLat;
  for (let x = 0; x < W; x++) {
    const at = (xx: number, yy: number) => hd[Math.min(H - 1, Math.max(0, yy)) * W + ((xx + W) % W)]!;
    const ge = (at(x + 1, y) - at(x - 1, y)) / dxKm, gn = (at(x, y - 1) - at(x, y + 1)) / dyKm;
    const l = Math.hypot(ge, gn, 1), i = (y * W + x) * 3;
    nrm[i] = Math.round((-ge / l / 2 + 0.5) * 255); nrm[i + 1] = Math.round((-gn / l / 2 + 0.5) * 255); nrm[i + 2] = Math.round((1 / l / 2 + 0.5) * 255);
  }
}
await sharp(nrm, { raw: { width: W, height: H, channels: 3 } }).webp({ lossless: true }).toFile(join(outDir, "lola-normal-2k.webp"));
console.log(JSON.stringify({ color: [CW, CH], dem: [DW, DH], normal: [W, H], dem0: h[0], meanRange: [Math.min(...mean), Math.max(...mean)] }));
