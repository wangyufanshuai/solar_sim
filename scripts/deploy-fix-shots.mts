/**
 * Same-camera screenshots for the deployment fixes (A5): default overview on
 * desktop and phone, and the Kerr studio opened from 工具 → Kerr 黑洞.
 * Run: BASE_URL=http://127.0.0.1:3001 QUERY=?dev=0 PW_CHANNEL=chrome npx tsx scripts/deploy-fix-shots.mts <label>
 * Writes output/playwright/deploy-fixes/<label>-{desktop,phone,kerr}.png and
 * prints the canvas drawing-buffer size against the CSS size and DPR.
 */
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright";

const label = process.argv[2] ?? "shot";
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3001") + "/" + (process.env.QUERY ?? "");
const outDir = "output/playwright/deploy-fixes";
mkdirSync(outDir, { recursive: true });
const settle = Number(process.env.SETTLE_MS ?? 12000);

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});

async function open(page: Page) {
  const t0 = Date.now();
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 180_000 });
  console.log(`  shell after ${Date.now() - t0} ms`);
  await page.waitForTimeout(settle);
  const canvas = await page.evaluate(() => {
    const c = document.querySelector("canvas");
    return c && { buffer: [c.width, c.height], css: [c.clientWidth, c.clientHeight], dpr: devicePixelRatio };
  });
  console.log("  canvas", JSON.stringify(canvas));
}

{
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
  await open(page);
  await page.screenshot({ path: `${outDir}/${label}-desktop.png` });
  console.log("desktop");
  await page.getByRole("button", { name: /^工具/ }).click();
  await page.getByRole("button", { name: "Kerr 黑洞 · 光线追踪" }).click();
  await page.waitForTimeout(settle);
  await page.screenshot({ path: `${outDir}/${label}-kerr.png` });
  console.log("kerr");
  await page.close();
}
{
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await open(page);
  await page.screenshot({ path: `${outDir}/${label}-phone.png` });
  console.log("phone");
  await page.close();
}
await browser.close();
