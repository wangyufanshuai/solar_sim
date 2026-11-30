/**
 * Roadmap 美 3 (A9/A13): progressive tiers of the overview sky backdrop, from the same local
 * NASA SVS Deep Star Maps 2020 EXRs and the same display encoding as
 * `nasa_milkyway_2020_4k_balanced.jpg` (scripts/a9/build-sky-assets.mts), so the three tiers
 * differ only in resolution:
 *
 *   l = 0.2 · L_mw / P99.5(L_mw at 4k) + 0.6 · L_stars,   encoded = sRGB(1 − e^(−l))
 *
 * (a presentation encoding: linear sky radiance scaled, then an exponential shoulder.)
 * The 1k tier is a 4×4 box average of l at 4k (averaged before the shoulder); the 8k tier is the
 * EXRs at native resolution. Orientation for all tiers: ICRS plate carrée, row 0 = δ +90°,
 * u = 0.5 − α/360.
 *
 * Outputs: public/textures/sky/sky-icrs-display-1k.jpg (1024×512), sky-icrs-display-8k.jpg
 * (8192×4096). Also re-encodes the 4k tier in memory and reports its difference from the
 * committed 4k file as a consistency check.
 * Run: node --max-old-space-size=3000 --import tsx scripts/a9/build-sky-tiers.mts
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readExr } from "./exr.mts";

const TMP = "output/a9-sky-tiers";
mkdirSync(TMP, { recursive: true });

/** RGB float plane flipped so row 0 = north, optionally box-downsampled by `f`. */
function plane(src: { width: number; height: number; data: Float32Array }, f: number): { w: number; h: number; rgb: Float32Array } {
  const w = src.width / f, h = src.height / f;
  const out = new Float32Array(w * h * 3);
  for (let j = 0; j < h; j++) {
    const outRow = h - 1 - j;
    for (let i = 0; i < w; i++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let dj = 0; dj < f; dj++) for (let di = 0; di < f; di++) s += src.data[((f * j + dj) * src.width + f * i + di) * 4 + c];
        out[(outRow * w + i) * 3 + c] = s / (f * f);
      }
    }
  }
  return { w, h, rgb: out };
}
const percentile = (a: Float32Array, p: number) => {
  const step = Math.max(1, Math.floor(a.length / 2_000_000));
  const s: number[] = [];
  for (let i = 0; i < a.length; i += step) s.push(a[i]);
  s.sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};
const srgb = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
function encode(l: Float32Array): Uint8Array {
  const enc = new Uint8Array(l.length);
  for (let k = 0; k < l.length; k++) enc[k] = Math.round(255 * srgb(1 - Math.exp(-l[k])));
  return enc;
}
function writeJpg(rgb8: Uint8Array, w: number, h: number, dest: string, quality: number) {
  const raw = `${TMP}/${dest.split("/").pop()}.rgb`;
  writeFileSync(raw, rgb8);
  execFileSync("python", ["-I", "-c", `import sys\nfrom PIL import Image\nImage.frombytes('RGB',(${w},${h}),open(sys.argv[1],'rb').read()).save(sys.argv[2],quality=${quality},subsampling=0,optimize=True,progressive=True)`, raw, dest]);
  rmSync(raw);
  console.log(dest, w, "×", h, (statSync(dest).size / 1024).toFixed(0), "KB");
}

const milkySrc = readExr(".cache/sky-sources/milkyway_2020_8k.exr");
const mw = percentile(plane(milkySrc, 2).rgb, 0.995); // same reference as the committed 4k tier
const milky8 = plane(milkySrc, 1).rgb;
const stars8 = plane(readExr(".cache/sky-sources/hiptyc_2020_8k.exr"), 1).rgb;
const W8 = 8192, H8 = 4096;
const l8 = new Float32Array(milky8.length);
for (let k = 0; k < l8.length; k++) l8[k] = (0.2 * milky8[k]) / mw + 0.6 * stars8[k];

/** box-average a linear plane by f */
function shrink(src: Float32Array, w: number, h: number, f: number): Float32Array {
  const ow = w / f, oh = h / f, out = new Float32Array(ow * oh * 3);
  for (let j = 0; j < oh; j++) for (let i = 0; i < ow; i++) for (let c = 0; c < 3; c++) {
    let s = 0;
    for (let dj = 0; dj < f; dj++) for (let di = 0; di < f; di++) s += src[((f * j + dj) * w + f * i + di) * 3 + c];
    out[(j * ow + i) * 3 + c] = s / (f * f);
  }
  return out;
}
const l4 = shrink(l8, W8, H8, 2);
const l1 = shrink(l4, 4096, 2048, 4);

// consistency: re-encoded 4k vs the committed file
{
  const enc4 = encode(l4);
  const raw = `${TMP}/check4k.rgb`;
  writeFileSync(raw, enc4);
  const out = execFileSync("python", ["-I", "-c", "import sys\nfrom PIL import Image\nimport numpy as np\na=np.frombuffer(open(sys.argv[1],'rb').read(),dtype=np.uint8).astype(float)\nb=np.asarray(Image.open(sys.argv[2]).convert('RGB'),dtype=float).ravel()\nprint('4k re-encode vs committed: mean |diff| %.3f /255, p99.9 %.1f' % (abs(a-b).mean(), np.percentile(abs(a-b),99.9)))", raw, "public/textures/sky/nasa_milkyway_2020_4k_balanced.jpg"]).toString();
  console.log(out.trim());
  rmSync(raw);
}
writeJpg(encode(l1), 1024, 512, "public/textures/sky/sky-icrs-display-1k.jpg", 88);
writeJpg(encode(l8), W8, H8, "public/textures/sky/sky-icrs-display-8k.jpg", 90);
rmSync(TMP, { recursive: true, force: true });
