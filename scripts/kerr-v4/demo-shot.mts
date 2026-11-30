/**
 * Same-camera screenshots of the standalone Kerr demo (no dev server needed):
 * builds nothing, just opens public/kerr-v4-demo.html from disk on the real GPU.
 * Poses are set through the page's own sliders, so every run uses identical cameras.
 *
 * Run: PW_CHANNEL=chrome npx tsx scripts/kerr-v4/demo-shot.mts <label> [outDir]
 * DEMO_URL=http://127.0.0.1:<port>/kerr-v4-demo.html (any static server on public/) loads it over http instead, so the
 * real catalogue sky is used (a file:// page keeps the procedural sky).
 * Writes <outDir>/<label>-demo-{default,i60,close,far}.png (1440x900).
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const label = process.argv[2] ?? "shot";
const outDir = process.argv[3] ?? "output/playwright/a1-kerr-art";
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("console", (m) => { if (m.type() === "error") console.log("console error:", m.text()); });
await page.goto(process.env.DEMO_URL ?? pathToFileURL(resolve("public/kerr-v4-demo.html")).href, { waitUntil: "load" });
console.log("sky:", await page.waitForFunction(() => document.documentElement.dataset.kerrSky, null, { timeout: 30000 }).then((h) => h.jsonValue()));
const settle = Number(process.env.SETTLE_MS ?? 5000);

const set = async (id: string, value: number) => {
  await page.evaluate(([i, v]) => {
    const el = document.getElementById(i as string) as HTMLInputElement;
    el.value = String(v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, [id, value] as const);
};

const poses: Array<[string, Record<string, number>]> = [
  ["default", {}],
  ["i60", { "in-incl": 60, "in-dist": 150 }],
  ["close", { "in-incl": 86, "in-dist": 60 }],
  ["far", { "in-incl": 83, "in-dist": 400 }],
];
for (const [name, sliders] of poses) {
  for (const [id, v] of Object.entries(sliders)) await set(id, v);
  await page.waitForTimeout(settle);
  await page.screenshot({ path: `${outDir}/${label}-demo-${name}.png` });
  console.log(name, await page.locator("#ro-frame").textContent());
}
await browser.close();
