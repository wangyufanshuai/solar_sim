/**
 * Launch-scene captures for the 美 4 sky change (same camera before/after).
 *
 * Opens the overview with ?dev=1&opening=0, clicks 发射 → 点火发射 (default mission), and
 * screenshots the launch scene at fixed times after ignition. The launch director drives the
 * camera from mission time, so equal times give the same camera up to frame-timing jitter.
 *
 * Run: BASE_URL=http://127.0.0.1:3001 PW_CHANNEL=chrome npx tsx scripts/a5-launch-shots.mts <label>
 * Writes output/playwright/a5-launch/<label>-t<seconds>s.png.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const label = process.argv[2] ?? "shot";
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3001") + "/?dev=1&opening=0";
const times = (process.env.TIMES ?? "3,12,30").split(",").map(Number);
const outDir = "output/playwright/a5-launch";
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(BASE);
await page.waitForTimeout(Number(process.env.SETTLE_MS ?? 12000));
await page.getByRole("button", { name: /发射/ }).first().click();
await page.waitForTimeout(2000);
await page.getByRole("button", { name: "点火发射" }).first().click();
const t0 = Date.now();
for (const t of times) {
  const wait = t * 1000 - (Date.now() - t0);
  if (wait > 0) await page.waitForTimeout(wait);
  await page.screenshot({ path: `${outDir}/${label}-t${t}s.png` });
}
console.log(`${outDir}/${label}-t{${times.join(",")}}s.png`);
await browser.close();
