/**
 * 美 5: same-instant Earth shots with the single-scattering atmosphere on and off.
 * Pauses the clock, focuses Earth through 搜索 (the app's focus camera), then toggles the
 * "earth-atmosphere" mesh through the dev probe and screenshots both states.
 * Run: BASE_URL=http://127.0.0.1:3001 PW_CHANNEL=chrome npx tsx scripts/m5/earth-atmosphere-shots.mts <label>
 * Writes output/playwright/m5/<label>-earth-{on,off}.png (1440x900).
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const label = process.argv[2] ?? "shot";
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3001") + "/";
const outDir = "output/playwright/m5";
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 120_000 });
await page.waitForTimeout(7000);
// the pause button lives in a collapsed panel; click it through the DOM
const paused = await page.evaluate(() => { const b = document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]'); b?.click(); return !!b; });
if (!paused) throw new Error("no pause button");
await page.getByRole("button", { name: "搜索", exact: true }).click();
await page.keyboard.type("地球");
await page.waitForTimeout(800);
const box = await page.evaluate(() => {
  for (const el of Array.from(document.querySelectorAll("*"))) {
    if (el.children.length || el.textContent?.trim() !== "地球") continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.left < 300) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return null;
});
if (!box) throw new Error("no search result for 地球");
await page.mouse.click(box.x, box.y);
await page.waitForTimeout(500);
await page.keyboard.press("Escape").catch(() => {});
await page.waitForTimeout(7000);
const toggle = (on: boolean) => page.evaluate((v) => (window as unknown as { __atlasSetVisibleV1: (n: string, v: boolean) => number }).__atlasSetVisibleV1("earth-atmosphere", v), on);
console.log("atmosphere meshes:", await toggle(true));
await page.waitForTimeout(500);
await page.screenshot({ path: `${outDir}/${label}-earth-on.png` });
await toggle(false);
await page.waitForTimeout(500);
await page.screenshot({ path: `${outDir}/${label}-earth-off.png` });
await browser.close();
