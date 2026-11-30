/**
 * Roadmap A1 (Kerr art round 2) same-camera screenshots.
 *  - atlas:  default Orbit Atlas route → 工具 → "Kerr 黑洞 · 光线追踪", wait for the camera
 *            fly-in and the settled full-resolution trace, capture; then the same scripted
 *            orbit drag and capture again.
 *  - demo:   /kerr-v4-demo.html at its default pose (a 0.9, i 83°, D 110 M, fov 20°).
 * Run with the dev server on :3001:  PW_CHANNEL=chrome npx tsx scripts/a1-kerr-art-shots.mts <label>
 * Writes output/playwright/a1-kerr-art/<label>-{atlas-0,atlas-1,demo}.png (1440x900).
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const label = process.argv[2] ?? "shot";
const outDir = "output/playwright/a1-kerr-art";
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3001";
const settle = Number(process.env.SETTLE_MS ?? 6000);

if (!process.env.SKIP_ATLAS) {
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 120_000 });
  await page.getByRole("button", { name: "工具", exact: true }).click({ timeout: 120_000 });
  await page.getByRole("button", { name: "Kerr 黑洞 · 光线追踪" }).click({ timeout: 30_000 });
  await page.waitForTimeout(settle);
  await page.screenshot({ path: `${outDir}/${label}-atlas-0.png` });
  console.log("kerr sky:", await page.evaluate(() => document.documentElement.dataset.kerrSky ?? "unset"));
  await page.mouse.move(900, 600);
  await page.mouse.down();
  await page.mouse.move(1060, 560, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${outDir}/${label}-atlas-1.png` });
  console.log("atlas");
}

await page.goto(`${BASE}/kerr-v4-demo.html`, { waitUntil: "load" });
await page.waitForTimeout(settle);
await page.screenshot({ path: `${outDir}/${label}-demo.png` });
console.log("demo");
await browser.close();
