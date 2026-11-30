/**
 * Solar-system same-camera screenshots: default Orbit Atlas overview, then each body
 * focused through 搜索 → <name> (the app's own focus camera, so poses repeat).
 * Run: BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=chrome npx tsx scripts/a6-solar-shots.mts <label>
 * Writes output/playwright/a6-solar/<label>-{overview,<body>}.png (1440x900).
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const label = process.argv[2] ?? "shot";
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3001") + "/";
const bodies = (process.env.BODIES ?? "太阳,地球,木星,土星").split(",");
const outDir = "output/playwright/a6-solar";
mkdirSync(outDir, { recursive: true });
const settle = Number(process.env.SETTLE_MS ?? 7000);

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const open = async () => {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 120_000 });
  await page.waitForTimeout(settle);
};
if (!process.env.SKIP_OVERVIEW) {
  await open();
  await page.screenshot({ path: `${outDir}/${label}-overview.png` });
  console.log("overview");
}
for (const body of bodies) {
  await open();
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await page.keyboard.type(body);
  await page.waitForTimeout(800);
  // the search result list sits in the left drawer; scene labels with the same text are on the canvas
  const box = await page.evaluate((name) => {
    for (const el of Array.from(document.querySelectorAll("*"))) {
      if (el.children.length || el.textContent?.trim() !== name) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.left < 300) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    return null;
  }, body);
  if (!box) throw new Error(`no search result for ${body}`);
  await page.mouse.click(box.x, box.y);
  await page.waitForTimeout(500);
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(settle);
  await page.screenshot({ path: `${outDir}/${label}-${body}.png` });
  console.log(body);
}
await browser.close();
