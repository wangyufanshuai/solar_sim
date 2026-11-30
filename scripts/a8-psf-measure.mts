/**
 * Roadmap A8 余项: the diffraction PSF as implemented on this GPU against the analytic band-averaged
 * Airy PSF. Opens the atlas (dev server), calls the dev hook window.__atlasPsfV1, which renders one
 * point source through DiffractionPsfPass into a float target and bins the result into the rings of
 * the fit (diffractionPsf.ts). Two source positions (even / odd mip-block phase).
 *
 * Run:  PW_CHANNEL=msedge npx tsx scripts/a8-psf-measure.mts   → output/playwright/a8-ev-psf/psf-gpu.json
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3002";
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
await page.goto(`${BASE}/?opening=0`, { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 240_000 });
await page.waitForFunction(() => typeof (window as any).__atlasPsfV1 === "function", null, { timeout: 120_000 });

type Ch = { radii: number[]; target: number[]; model: number[]; measured: number[] | null };
const result: Record<string, unknown> = {};
for (const at of [[512, 512], [515, 513]] as [number, number][]) {
  const r = (await page.evaluate((a) => (window as any).__atlasPsfV1({ size: 1024, at: a }), at)) as { channels: Ch[]; weights: number[][]; sigmas: number[]; bandCentreF: number[] };
  const summary = r.channels.map((ch, c) => {
    if (!ch.measured) return null;
    let eeT = 0, eeM = 0, eeG = 0, worstEE = 0, worstEEfit = 0;
    const rows = ch.radii.map((rad, b) => {
      eeT += ch.target[b]; eeM += ch.model[b]; eeG += ch.measured![b];
      worstEE = Math.max(worstEE, Math.abs(eeG - eeT));
      worstEEfit = Math.max(worstEEfit, Math.abs(eeM - eeT));
      return { r: +rad.toFixed(2), target: ch.target[b], fit: ch.model[b], gpu: ch.measured![b], gpuRel: ch.measured![b] / ch.target[b] - 1, fitRel: ch.model[b] / ch.target[b] - 1 };
    });
    return { channel: "RGB"[c], F: r.bandCentreF[c], totalGpu: eeG, maxEEErrorGpu: worstEE, maxEEErrorFit: worstEEfit, rows };
  });
  result[`at_${at.join("_")}`] = summary;
  for (const s of summary) if (s) {
    const pick = s.rows.filter((row) => [0.5, 1.5, 2.5, 3.5, 5.5, 10.5, 20.5].includes(row.r) || row.r > 24.5);
    console.log(`at ${at} ${s.channel}: F=${s.F.toFixed(2)} total=${s.totalGpu.toFixed(4)} maxΔEE gpu=${s.maxEEErrorGpu.toFixed(4)} fit=${s.maxEEErrorFit.toFixed(4)}`);
    console.log("   " + pick.map((row) => `${row.r}:${(row.gpuRel * 100).toFixed(0)}%`).join(" "));
  }
}
mkdirSync("output/playwright/a8-ev-psf", { recursive: true });
writeFileSync("output/playwright/a8-ev-psf/psf-gpu.json", JSON.stringify(result, null, 1));
await browser.close();
