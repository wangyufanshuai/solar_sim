/**
 * 美 3 (A9/A13) sky check in the default Atlas (?dev=1&opening=0, simulation paused, 1440×900 @1).
 *
 * 1. Same-camera screenshots: the default chart view (overview.png) and a north-up view of
 *    Orion (orion.png, all layers).
 * 2. Star positions: for 20 bright stars (Hipparcos J2000 α, δ), aim the camera at the star
 *    (window.__atlasSkyAimV1, celestial north up, fov 40°), project the star with the scene
 *    frame (window.__atlasSkyProjectV1) and save a 41×41 crop around that point with only the
 *    sky sphere drawn (sky-<name>.png) and with only the bright-star layer drawn
 *    (layer-<name>.png). scripts/a9-sky-measure.py finds the light centroid in each crop.
 * 3. Orion orientation: crop centres for Betelgeuse and Rigel in a north-up frame.
 * 4. Sky tiers: load time and width of each tier (window.__atlasSkyTiersV1).
 * Run: BASE_URL=http://127.0.0.1:3001 PW_CHANNEL=chrome npx tsx scripts/a9-sky-check.mts <label>
 * Writes output/playwright/a9-sky/<label>/.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const label = process.argv[2] ?? "shot";
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3001") + "/?dev=1&opening=0";
const outDir = `output/playwright/a9-sky/${label}`;
mkdirSync(outDir, { recursive: true });

export const STARS: Array<[string, number, number]> = [
  ["sirius", 101.2872, -16.7161], ["canopus", 95.988, -52.6957], ["arcturus", 213.9153, 19.1824],
  ["vega", 279.2347, 38.7837], ["capella", 79.1723, 45.998], ["rigel", 78.6345, -8.2016],
  ["procyon", 114.8255, 5.225], ["betelgeuse", 88.7929, 7.4071], ["achernar", 24.4285, -57.2368],
  ["hadar", 210.9559, -60.373], ["altair", 297.6958, 8.8683], ["acrux", 186.6496, -63.0991],
  ["aldebaran", 68.9802, 16.5093], ["antares", 247.3519, -26.432], ["spica", 201.2983, -11.1613],
  ["pollux", 116.329, 28.0262], ["fomalhaut", 344.4127, -29.6222], ["deneb", 310.358, 45.2803],
  ["mimosa", 191.9303, -59.6888], ["regulus", 152.093, 11.9672],
];

type W = Window & {
  __atlasSkyAimV1?: (ra: number, dec: number, fov?: number) => { skyTextureWidth: number; fov: number };
  __atlasSkyProjectV1?: (s: Array<[number, number]>) => Array<{ x: number; y: number; inFront: boolean }>;
  __atlasIsolateObjectV1?: (name: string | null) => number;
  __atlasSkyTiersV1?: Array<{ tier: number; width: number; atMs: number }>;
};

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 180_000 });
await page.waitForFunction(() => {
  const b = document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]');
  b?.click();
  return Boolean(b) || document.querySelector('button[aria-label="播放"]');
}, undefined, { timeout: 60_000 }).catch(() => {});
// wait for the largest sky tier (8k on desktop); the old sky has no tier hook, so time out
await page.waitForFunction(() => ((window as W).__atlasSkyTiersV1 ?? []).some((t) => t.width >= 8192), undefined, { timeout: 60_000 }).catch(() => {});
await page.waitForTimeout(4000);
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
await page.screenshot({ path: `${outDir}/overview.png` });
const tiers = await page.evaluate(() => (window as W).__atlasSkyTiersV1 ?? []);
const navStart = await page.evaluate(() => performance.timeOrigin);

// Orion, north up, all layers
await page.evaluate(() => (window as W).__atlasSkyAimV1?.(83.8, 1.5, 40));
await frames(); await page.waitForTimeout(600);
await page.screenshot({ path: `${outDir}/orion.png` });
const orion = await page.evaluate(() => (window as W).__atlasSkyProjectV1?.([[88.7929, 7.4071], [78.6345, -8.2016]]));
await page.evaluate(() => (window as W).__atlasIsolateObjectV1?.("icrs-sky"));
await frames(); await page.waitForTimeout(300);
await page.screenshot({ path: `${outDir}/orion-sky-only.png` });
await page.evaluate(() => (window as W).__atlasIsolateObjectV1?.(null));
await page.evaluate(() => (window as W).__atlasIsolateObjectV1?.("bright-star-catalog"));
await frames(); await page.waitForTimeout(300);
await page.screenshot({ path: `${outDir}/orion-layer-only.png` });
await page.evaluate(() => (window as W).__atlasIsolateObjectV1?.(null));

const stars: Array<{ name: string; ra: number; dec: number; x: number; y: number; skyTextureWidth: number }> = [];
for (const [name, ra, dec] of STARS) {
  const aim = await page.evaluate(([a, d]) => (window as W).__atlasSkyAimV1?.(a, d, 40), [ra, dec] as const);
  await frames(); await page.waitForTimeout(250);
  const [p] = (await page.evaluate(([a, d]) => (window as W).__atlasSkyProjectV1?.([[a, d]]), [ra, dec] as const)) ?? [];
  if (!p) break;
  const clip = { x: Math.round(p.x) - 20, y: Math.round(p.y) - 20, width: 41, height: 41 };
  for (const [layer, object] of [["sky", "icrs-sky"], ["layer", "bright-star-catalog"]] as const) {
    // ALL_LAYERS=1 (the pre-美3 tree has neither named object): crop the full composite instead
    await page.evaluate((o) => (window as W).__atlasIsolateObjectV1?.(o), process.env.ALL_LAYERS ? null : object);
    await frames(); await page.waitForTimeout(150);
    await page.screenshot({ path: `${outDir}/${layer}-${name}.png`, clip });
    await page.evaluate(() => (window as W).__atlasIsolateObjectV1?.(null));
  }
  stars.push({ name, ra, dec, x: p.x - clip.x, y: p.y - clip.y, skyTextureWidth: aim?.skyTextureWidth ?? 0 });
}
writeFileSync(`${outDir}/sky-check.json`, JSON.stringify({ label, viewport: [1440, 900], fovDeg: 40, tiers, navStart, orion, stars }, null, 1));
console.log(`${outDir}: ${stars.length} stars; tiers`, tiers);
await browser.close();
