/**
 * Roadmap A9: builds the real-sky assets from local sources (no downloads).
 *
 * Inputs
 *  - .cache/sky-sources/milkyway_2020_8k.exr, hiptyc_2020_8k.exr — NASA SVS Deep Star Maps
 *    2020 (svs.gsfc.nasa.gov/4851), ICRS plate carrée. Orientation verified from the data:
 *    in the decoded buffer row 0 is δ = −90° and u = 0.5 − α/360 (α grows to the left).
 *  - tools/asset-cache/hygdata_v41.csv — HYG v4.1 (astronexus, CC BY-SA 4.0): Hipparcos +
 *    Yale BSC + Gliese, V magnitude, B−V, α/δ for epoch and equinox J2000. Every star with
 *    V ≤ 6.5 is used (the naked-eye sky).
 *  - app/data/brightStarCatalog.ts — 369 named stars; supplies names HYG lacks.
 *
 * Outputs
 *  - public/textures/sky/nasa_milkyway_2020_4k_balanced.jpg — app backdrop (Milky Way +
 *    Hipparcos/Tycho stars), 4096×2048, row 0 = δ +90°, u = 0.5 − α/360.
 *  - public/textures/sky/milkyway-icrs-linear-4k.jpg — diffuse Milky Way only, for the Kerr
 *    tracer: value = sqrt(L / L_ref), same orientation; L_ref in the JSON below.
 *  - public/data/sky-bright-stars-v1.json — merged catalogue: α, δ (deg), magnitude, T_eff.
 *
 * Run: node --max-old-space-size=3000 --import tsx scripts/a9/build-sky-assets.mts [--stars-only]
 * --stars-only rebuilds just the catalogue JSON and keeps the existing Milky Way L_ref.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readExr } from "./exr.mts";

const TMP = "output/a9-sky-build";
mkdirSync(TMP, { recursive: true });
const STARS_ONLY = process.argv.includes("--stars-only");
const STAR_FILE = "public/data/sky-bright-stars-v1.json";

// --- images ---------------------------------------------------------------------------
const W = 4096, H = 2048;
/** 2×2 box downsample of an 8192×4096 RGBA float EXR into RGB, flipped so row 0 = north. */
function downsample(path: string): Float32Array {
  const src = readExr(path);
  if (src.width !== 2 * W || src.height !== 2 * H) throw new Error(`unexpected size ${src.width}x${src.height}`);
  const out = new Float32Array(W * H * 3);
  for (let j = 0; j < H; j++) {
    const outRow = H - 1 - j;
    for (let i = 0; i < W; i++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let dj = 0; dj < 2; dj++) for (let di = 0; di < 2; di++) s += src.data[((2 * j + dj) * src.width + 2 * i + di) * 4 + c];
        out[(outRow * W + i) * 3 + c] = s / 4;
      }
    }
  }
  return out;
}
const percentile = (a: Float32Array, p: number) => {
  const step = Math.max(1, Math.floor(a.length / 2_000_000));
  const s: number[] = [];
  for (let i = 0; i < a.length; i += step) s.push(a[i]);
  s.sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};
function writeJpg(rgb8: Uint8Array, dest: string, quality: number) {
  const raw = `${TMP}/${dest.split("/").pop()}.rgb`;
  writeFileSync(raw, rgb8);
  execFileSync("python", ["-I", "-c", `import sys\nfrom PIL import Image\nImage.frombytes('RGB',(${W},${H}),open(sys.argv[1],'rb').read()).save(sys.argv[2],quality=${quality},subsampling=0)`, raw, dest]);
  rmSync(raw);
}

let lRef: number;
if (STARS_ONLY) lRef = (JSON.parse(readFileSync(STAR_FILE, "utf8")) as { milkyWay: { lRef: number } }).milkyWay.lRef;
else {
const milky = downsample(".cache/sky-sources/milkyway_2020_8k.exr");
lRef = percentile(milky, 0.999);
{
  const enc = new Uint8Array(W * H * 3);
  for (let k = 0; k < enc.length; k++) enc[k] = Math.round(255 * Math.min(1, Math.sqrt(Math.max(0, milky[k]) / lRef)));
  writeJpg(enc, "public/textures/sky/milkyway-icrs-linear-4k.jpg", 92);
}
{
  const stars = downsample(".cache/sky-sources/hiptyc_2020_8k.exr");
  // display composite (a presentation encoding): Milky Way at 0.2 × its 99.5th percentile plus
  // stars at 0.6, exponential shoulder 1 − e^(−l), sRGB; dark enough to sit behind orbit lines
  const mw = percentile(milky, 0.995);
  const enc = new Uint8Array(W * H * 3);
  const srgb = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
  for (let k = 0; k < enc.length; k++) {
    const l = (0.2 * milky[k]) / mw + 0.6 * stars[k];
    enc[k] = Math.round(255 * srgb(1 - Math.exp(-l)));
  }
  writeJpg(enc, "public/textures/sky/nasa_milkyway_2020_4k_balanced.jpg", 90);
}
}

// --- star catalogue ---------------------------------------------------------------------
/** Ballesteros (2012) blackbody fit: T = 4600 K (1/(0.92 (B−V) + 1.7) + 1/(0.92 (B−V) + 0.62)). */
const teffFromBV = (bv: number) => 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
type Star = { name?: string; ra: number; dec: number; mag: number; teff: number };
/** Minimal CSV row splitter for HYG (fields may be double-quoted, no embedded quotes). */
const splitCsv = (line: string) => [...line.matchAll(/("([^"]*)"|[^,]*)(,|$)/g)].slice(0, -1).map((m) => m[2] ?? m[1]);
const hygLines = readFileSync("tools/asset-cache/hygdata_v41.csv", "utf8").split(/\r?\n/).filter(Boolean);
const head = splitCsv(hygLines[0]);
const col = (name: string) => head.indexOf(name);
const [cHip, cProper, cRa, cDec, cMag, cCi, cSpect] = ["hip", "proper", "ra", "dec", "mag", "ci", "spect"].map(col);
/**
 * B−V when HYG has none (a few dozen stars): typical value for the spectral class letter
 * (approximation, roughly mid-class dwarfs); unknown class → solar 0.65.
 */
const BV_BY_CLASS: Record<string, number> = { O: -0.32, B: -0.16, A: 0.15, F: 0.45, G: 0.65, K: 1.1, M: 1.55 };
const bvFromSpect = (sp: string) => BV_BY_CLASS[sp.replace(/^(sd|d|g)/, "").charAt(0)] ?? 0.65;
type HygStar = Star & { hip: boolean; noBv: boolean };
const hyg: HygStar[] = [];
for (const line of hygLines.slice(1)) {
  const f = splitCsv(line);
  const mag = Number(f[cMag]);
  if (f[cProper] === "Sol" || f[cMag] === "" || !(mag <= 6.5)) continue;
  const ci = f[cCi].trim();
  const bv = ci === "" ? bvFromSpect(f[cSpect]) : Number(ci);
  hyg.push({ name: f[cProper] || undefined, ra: Number(f[cRa]) * 15, dec: Number(f[cDec]), mag, teff: teffFromBV(bv), hip: f[cHip] !== "", noBv: ci === "" });
}
const r = Math.PI / 180;
const sepArcsec = (a: Star, b: Star) => {
  const c = Math.sin(a.dec * r) * Math.sin(b.dec * r) + Math.cos(a.dec * r) * Math.cos(b.dec * r) * Math.cos((a.ra - b.ra) * r);
  return Math.acos(Math.min(1, c)) / r * 3600;
};
// Gliese components without a Hipparcos number that sit within 15″ of a Hipparcos star are
// dropped: Hipparcos photometry of such pairs (e.g. Capella, Castor) already includes their
// light, so keeping them would double-count the flux.
const hipStars = hyg.filter((s) => s.hip);
const stars: HygStar[] = [];
let blended = 0;
for (const s of hyg) {
  if (!s.hip && hipStars.some((h) => sepArcsec(s, h) < 15)) { blended++; continue; }
  stars.push(s);
}
// names: HYG proper names, else the brightStarCatalog name of a star within 0.1° and 0.5 mag
const bsc = readFileSync("app/data/brightStarCatalog.ts", "utf8");
let named = 0;
for (const m of bsc.matchAll(/^\s*s\("([^"]+)",\s*"([^"]*)",\s*([-\d.]+),\s*([-\d.]+),\s*([-\d.]+),\s*([-\d.]+)\)/gm)) {
  const b: Star = { ra: Number(m[3]) * 15, dec: Number(m[4]), mag: Number(m[5]), teff: 0 };
  const match = stars.find((s) => Math.abs(s.mag - b.mag) < 0.5 && sepArcsec(s, b) < 360);
  if (match && !match.name && m[2]) { match.name = m[2]; named++; }
}
const noBv = stars.filter((s) => s.noBv).length;
stars.sort((a, b) => a.mag - b.mag);
writeFileSync(
  STAR_FILE,
  JSON.stringify({
    version: "sky-bright-stars-v1",
    frame: "ICRS, epoch and equinox J2000 (HYG v4.1; proper motion ignored)",
    magnitude: "V (Hipparcos / Yale BSC via HYG v4.1), all stars with V ≤ 6.5",
    teff: `Ballesteros (2012) from B−V; ${noBv} stars without B−V use a per-spectral-class B−V (approximation)`,
    sources: ["tools/asset-cache/hygdata_v41.csv (HYG v4.1, CC BY-SA 4.0; Gliese components within 15″ of a Hipparcos star dropped)", "app/data/brightStarCatalog.ts (names only)"],
    milkyWay: { file: "/textures/sky/milkyway-icrs-linear-4k.jpg", encoding: "value = sqrt(L / lRef)", lRef, orientation: "row 0 = dec +90; u = 0.5 - ra/360" },
    columns: ["raDeg", "decDeg", "mag", "teffK", "name"],
    stars: stars.map((s) => [+s.ra.toFixed(5), +s.dec.toFixed(5), +s.mag.toFixed(3), Math.round(s.teff), s.name ?? null]),
  }),
);
console.log(`stars: ${stars.length} (V ≤ 6.5; ${stars.filter((s) => s.name).length} named, ${named} names from brightStarCatalog, ${noBv} without B−V, ${blended} blended components dropped); lRef ${lRef}`);
rmSync(TMP, { recursive: true, force: true });
