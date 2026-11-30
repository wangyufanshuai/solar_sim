/**
 * Roadmap A8: does the Kerr studio show the tracer's radiance through exactly one display transform?
 *
 * Opens the default Atlas (?dev=1 so the probe is installed), enters 工具 → Kerr 黑洞, waits for the
 * still frame, takes a screenshot, then asks the running KerrRendererV4 for its own linear HDR
 * radiance and diagnostic output (status, r_emit, g) at a quarter of the canvas resolution for the
 * same camera (window.__kerrProbeV4).
 *
 * Expected display, output "tonemapped" = sRGB(ACES_fit(HDR)), the Kerr pipeline's own single tone
 * map; output "linear-hdr" (A8 余项, the default) = sRGB(three ACES(HDR · sceneScale · m(EV))), the
 * scene pipeline's exposure and tone map (window.__atlasExposureV1 gives the EV). Bloom / PSF is
 * left out of the expectation, so expected values are slightly off next to the brightest disk.
 * Measured display = the screenshot, averaged in linear light over each 4×4 block.
 *
 * Reported (disk pixels only, UI panels masked out):
 *   clippedMeasured / clippedExpected  fraction of disk pixels with max(R,G,B) ≥ 250/255
 *   whiteMeasured / whiteExpected      fraction washed to white: min(R,G,B) ≥ 200/255
 *   dopplerMeasured / dopplerExpected  mean displayed luminance of the most- vs least-boosted
 *                                      decile (by g) at 6 M ≤ r_emit ≤ 12 M
 *   blockLumaRatio                     median over disk blocks of measured / expected luminance
 * Run: BASE_URL=http://127.0.0.1:3001 PW_CHANNEL=chrome npx tsx scripts/a8-kerr-exposure.mts <label>
 * Writes output/playwright/a8-kerr/<label>.png and <label>.json.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { chromium } from "playwright";

const label = process.argv[2] ?? "shot";
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3001") + "/?dev=1";
const outDir = "output/playwright/a8-kerr";
mkdirSync(outDir, { recursive: true });
const W = 1440, H = 900, S = 4, PW = W / S, PH = H / S;

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 180_000 });
await page.waitForTimeout(6000);
await page.getByRole("button", { name: /^工具/ }).click();
await page.getByRole("button", { name: "Kerr 黑洞 · 光线追踪" }).click();
await page.waitForTimeout(Number(process.env.SETTLE_MS ?? 12000));
const png = await page.screenshot({ path: `${outDir}/${label}.png` });
const probe = (await page.evaluate(([w, h]) => {
  const win = window as unknown as { __kerrProbeV4?: (w: number, h: number) => Record<string, unknown> | null; __atlasExposureV1?: () => { manualEv: number; auto: boolean } };
  const p = win.__kerrProbeV4?.(w, h);
  return p ? { ...p, exposure: win.__atlasExposureV1?.() ?? null } : null;
}, [PW, PH])) as null | {
  diag: number[]; hdr: number[]; settings: Record<string, number>; output: string; toneMapping: number; toneMappingExposure: number;
  sceneScale?: number; exposure: { manualEv: number; auto: boolean } | null;
};
await browser.close();
if (!probe) throw new Error("no Kerr probe (dev mode off or Kerr studio not mounted)");

const { data: shot, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
const ch = info.channels;
const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const aces = (x: number) => Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
const srgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
// three.js ACESFilmicToneMapping (exposure already applied by the caller)
const IN = [[0.59719, 0.35458, 0.04823], [0.076, 0.90834, 0.01566], [0.0284, 0.13383, 0.83777]];
const OUT = [[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]];
const rrt = (v: number) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
const threeAces = (c: number[]) => {
  const x = c.map((v) => v / 0.6);
  const v = IN.map((r) => rrt(r[0] * x[0] + r[1] * x[1] + r[2] * x[2]));
  return OUT.map((r) => Math.min(1, Math.max(0, r[0] * v[0] + r[1] * v[1] + r[2] * v[2])));
};
const linearOut = probe.output === "linear-hdr";
// scene multiplier of app/lib/exposure.ts: unit / (1.2 · 2^EV), unit = 1.27e5 lx / 3.4
const evMul = probe.exposure ? 1.27e5 / 3.4 / (1.2 * 2 ** probe.exposure.manualEv) : NaN;
const expectedRgb = (i: number) => {
  const c = [probe.hdr[i], probe.hdr[i + 1], probe.hdr[i + 2]];
  return linearOut ? threeAces(c.map((v) => v * (probe.sceneScale ?? 1) * evMul)) : c.map(aces);
};

// UI panels in the 1440×900 Kerr view: top navigator and toolbar, left workbench button, bottom dock, studio card.
const masked = (x: number, y: number) => y < 150 || y > 830 || (x > 1090 && y > 740) || (x < 200 && y < 190);

type Px = { r: number; g: number; measuredY: number; expectedY: number; clippedM: number; clippedE: boolean; whiteM: number; whiteE: boolean };
const disk: Px[] = [];
for (let py = 0; py < PH; py++) {
  for (let px = 0; px < PW; px++) {
    // render targets are bottom-up
    const i = ((PH - 1 - py) * PW + px) * 4;
    if (probe.diag[i] !== 1) continue;
    const x0 = px * S, y0 = py * S;
    if (masked(x0 + S / 2, y0 + S / 2)) continue;
    let R = 0, G = 0, B = 0, clipped = 0, white = 0;
    for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++) {
      const j = ((y0 + dy) * W + (x0 + dx)) * ch;
      R += lin(shot[j]); G += lin(shot[j + 1]); B += lin(shot[j + 2]);
      if (Math.max(shot[j], shot[j + 1], shot[j + 2]) >= 250) clipped++;
      if (Math.min(shot[j], shot[j + 1], shot[j + 2]) >= 200) white++;
    }
    const n = S * S;
    const e = expectedRgb(i);
    disk.push({
      r: probe.diag[i + 1], g: probe.diag[i + 2],
      measuredY: lum(R / n, G / n, B / n), expectedY: lum(e[0], e[1], e[2]),
      clippedM: clipped / n, clippedE: Math.max(...e.map(srgb)) >= 250 / 255,
      whiteM: white / n, whiteE: Math.min(...e.map(srgb)) >= 200 / 255,
    });
  }
}
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
const median = (a: number[]) => { const b = [...a].sort((p, q) => p - q); return b[Math.floor(b.length / 2)] ?? NaN; };
const band = disk.filter((p) => p.r >= 6 && p.r <= 12).sort((a, b) => a.g - b.g);
const dec = Math.max(1, Math.floor(band.length / 10));
const lo = band.slice(0, dec), hi = band.slice(-dec);
const result = {
  label,
  output: probe.output, toneMapping: probe.toneMapping, toneMappingExposure: probe.toneMappingExposure,
  exposure: probe.settings.exposure, luminanceGamma: probe.settings.luminanceGamma,
  sceneScale: probe.sceneScale ?? null, ev100: probe.exposure?.manualEv ?? null, autoExposure: probe.exposure?.auto ?? null,
  diskBlocks: disk.length, bandBlocks: band.length,
  gRange: [lo[0]?.g, hi[hi.length - 1]?.g],
  clippedMeasured: mean(disk.map((p) => p.clippedM)),
  clippedExpected: mean(disk.map((p) => (p.clippedE ? 1 : 0))),
  whiteMeasured: mean(disk.map((p) => p.whiteM)),
  whiteExpected: mean(disk.map((p) => (p.whiteE ? 1 : 0))),
  dopplerMeasured: mean(hi.map((p) => p.measuredY)) / mean(lo.map((p) => p.measuredY)),
  dopplerExpected: mean(hi.map((p) => p.expectedY)) / mean(lo.map((p) => p.expectedY)),
  blockLumaRatio: median(disk.filter((p) => p.expectedY > 0.01).map((p) => p.measuredY / p.expectedY)),
};
writeFileSync(`${outDir}/${label}.json`, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
