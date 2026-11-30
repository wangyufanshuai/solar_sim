/**
 * Roadmap A8 余项 (Kerr in the shared EV pipeline, diffraction PSF instead of bloom): same-camera
 * screenshots of three views, taken before and after the change with the same script.
 *
 *   solar  default Orbit Atlas overview, opening camera move off (?opening=0), scene-default EV
 *   kerr   工具 → Kerr 黑洞 · 光线追踪, still frame after SETTLE_MS
 *   star   the same overview at manual EV100 = STAR_EV (default −8): the physical star sky and Milky
 *          become visible, bright stars are point sources and the Sun is far above display white
 *
 * Run (dev server on :3002):  PW_CHANNEL=msedge npx tsx scripts/a8-ev-psf-shots.mts <label> [views]
 * Writes output/playwright/a8-ev-psf/<label>-<view>.png (1440×900, deviceScaleFactor 1).
 * `views` is a comma list (default solar,kerr,star). One browser at a time (memory).
 */
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright";

const label = process.argv[2] ?? "shot";
const views = (process.argv[3] ?? "solar,kerr,star").split(",");
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3002";
const outDir = "output/playwright/a8-ev-psf";
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});

async function open(url: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 240_000 });
  await page.waitForTimeout(8000);
  return page;
}

async function setEv(page: Page, ev: number) {
  await page.getByRole("button", { name: /图层/ }).first().click();
  const slider = page.getByLabel("曝光 EV100");
  await slider.waitFor({ timeout: 20_000 });
  await slider.fill(String(ev));
  await page.getByRole("button", { name: /图层/ }).first().click();
}

for (const view of views) {
  const page = await open(`${BASE}/?opening=0${view === "kerr" ? "&dev=1" : ""}`);
  if (view === "kerr") {
    await page.getByRole("button", { name: /^工具/ }).click();
    await page.getByRole("button", { name: "Kerr 黑洞 · 光线追踪" }).click();
    await page.waitForTimeout(Number(process.env.SETTLE_MS ?? 14000));
  } else if (view === "star") {
    await setEv(page, Number(process.env.STAR_EV ?? -8));
    await page.waitForTimeout(4000);
  } else {
    await page.waitForTimeout(4000);
  }
  const file = `${outDir}/${label}-${view}.png`;
  await page.screenshot({ path: file });
  console.log(file);
  await page.close();
}
await browser.close();
