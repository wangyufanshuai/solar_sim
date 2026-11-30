/**
 * Roadmap X2-v (step 3): same-camera screenshots of /fiction/signals in headless Edge/Chromium at
 * 1440×900. Usage: npx tsx scripts/fiction/x2v-climate-shots.mts <outDir> <label> [base]
 * Shots: the X2-b 12-year replay at t = 11.3 (the page's default camera), and, when the page has the
 * X2-c dataset switch, the Hanhai 10,000-year replay at t = 11.3, 2600 and 10000.
 * Writes PNGs only (gitignored); montages are made separately.
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const [outDir = "output/x2v-step3", label = "after", base = "http://127.0.0.1:3002"] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
await page.goto(`${base}/fiction/signals`, { waitUntil: "load" });
await page.waitForFunction(() => (window as any).__fictionSignals?.ready?.(), null, { timeout: 120_000 });
const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 400)))));

await page.evaluate(() => (window as any).__fictionSignals.setT(11.3));
await settle();
await page.screenshot({ path: `${outDir}/${label}-x2b-t11.3.png` });

const hasDataset = await page.evaluate(() => typeof (window as any).__fictionSignals.setDataset === "function");
if (hasDataset) {
  await page.evaluate(() => (window as any).__fictionSignals.setDataset("hanhai"));
  await page.waitForFunction(() => {
    const s = (window as any).__fictionSignals?.state?.();
    return s?.dataset === "hanhai" && s?.ready === true;
  }, null, { timeout: 120_000 });
  for (const t of [11.3, 2600, 10000]) {
    await page.evaluate((x) => (window as any).__fictionSignals.setT(x), t);
    await settle();
    await page.screenshot({ path: `${outDir}/${label}-hanhai-t${t}.png` });
  }
}
await browser.close();
console.log(JSON.stringify({ outDir, label, hanhai: hasDataset }));
