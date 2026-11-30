/**
 * A5/A6 close-up check: from the default Atlas (?dev=1, simulation paused), double-click each
 * named body at its probed screen position (window.__atlasBodyScreenV1) to open its close-up,
 * wait for the camera to settle, and screenshot at 1440×900.
 * Run: BASE_URL=http://127.0.0.1:3001 PW_CHANNEL=chrome npx tsx scripts/a5-closeup-shots.mts <label> [earth jupiter ...]
 * Writes output/playwright/a5-closeup/<label>-<body>.png.
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const label = process.argv[2] ?? "shot";
const ids = process.argv.slice(3).length ? process.argv.slice(3) : ["earth", "jupiter", "mars"];
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3001") + "/?dev=1&opening=0";
const outDir = "output/playwright/a5-closeup";
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
for (const id of ids) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 180_000 });
  await page.waitForFunction(() => {
    const b = document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]');
    b?.click();
    return Boolean(b) || document.querySelector('button[aria-label="播放"]');
  }, undefined, { timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(12_000);
  const body = await page.evaluate((bodyId) => {
    const r = (window as unknown as { __atlasBodyScreenV1?: () => { bodies: Array<{ id: string; x: number; y: number }> } }).__atlasBodyScreenV1?.();
    return r?.bodies.find((b) => b.id === bodyId) ?? null;
  }, id);
  if (!body) { console.log(id, "not found"); await page.close(); continue; }
  await page.mouse.dblclick(body.x, body.y);
  await page.waitForTimeout(Number(process.env.SETTLE_MS ?? 12_000));
  await page.screenshot({ path: `${outDir}/${label}-${id}.png` });
  console.log(id, "at", Math.round(body.x), Math.round(body.y));
  await page.close();
}
await browser.close();
