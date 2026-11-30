/**
 * A11: same-instant shots with eclipse / ring shadows on and off.
 * jupiter: focuses Jupiter through 搜索 with the clock running, waits until a Galilean moon's
 * shadow axis (from the moon, away from the Sun) meets Jupiter on the hemisphere facing the
 * camera, then pauses. saturn: focuses Saturn and pauses at once (the ring shadow is always on).
 * Then toggles all eclipses through the dev probe and screenshots both states.
 * Run: BASE_URL=http://127.0.0.1:3001 PW_CHANNEL=chrome npx tsx scripts/a11/eclipse-shots.mts <label> [jupiter|saturn]
 * Writes output/playwright/a11/<label>-<body>-{on,off}.png (1440x900).
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const label = process.argv[2] ?? "shot";
const body = process.argv[3] === "saturn" ? "saturn" : "jupiter";
const bodyName = body === "saturn" ? "土星" : "木星";
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3001") + "/?dev=1&opening=0";
const outDir = "output/playwright/a11";
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
// tsx (esbuild keepNames) wraps nested functions in __name(); define it in the page
await page.addInitScript("globalThis.__name = (f) => f;");
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 120_000 });
await page.waitForTimeout(7000);
await page.getByRole("button", { name: "搜索", exact: true }).click();
await page.keyboard.type(bodyName);
await page.waitForTimeout(800);
const box = await page.evaluate((name) => {
  for (const el of Array.from(document.querySelectorAll("*"))) {
    if (el.children.length || el.textContent?.trim() !== name) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.left < 300) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return null;
}, bodyName);
if (!box) throw new Error(`no search result for ${bodyName}`);
await page.mouse.click(box.x, box.y);
await page.waitForTimeout(500);
await page.keyboard.press("Escape").catch(() => {});
await page.waitForTimeout(6000);
const found = body === "saturn"
  ? await page.evaluate(() => { document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]')?.click(); return { paused: true }; })
  : await page.evaluate(() => new Promise<unknown>((resolve) => {
  type E = { sun: number[]; bodyR: number; occ: number[][]; view: number[] };
  const probe = (window as unknown as { __atlasEclipseV1: (id: string) => E | null }).__atlasEclipseV1;
  const t0 = performance.now();
  const tick = () => {
    const e = probe("jupiter");
    if (e) {
      const sl = Math.hypot(e.sun[0], e.sun[1], e.sun[2]);
      const s = e.sun.map((v) => v / sl);
      for (const o of e.occ) {
        if (o[3] <= 0) continue;
        const along = o[0] * s[0] + o[1] * s[1] + o[2] * s[2];
        if (along <= 0) continue;
        const perp = [o[0] - along * s[0], o[1] - along * s[1], o[2] - along * s[2]];
        const b = Math.hypot(perp[0], perp[1], perp[2]);
        if (b > 0.75 * e.bodyR) continue;
        const t = along - Math.sqrt(e.bodyR ** 2 - b * b);
        const q = [0, 1, 2].map((k) => (o[k] - t * s[k]) / e.bodyR);
        const facing = q[0] * e.view[0] + q[1] * e.view[1] + q[2] * e.view[2];
        if (facing > 0.4) {
          document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]')?.click();
          resolve({ occluderRadiusKm: o[3], shadowPoint: q, facing });
          return;
        }
      }
    }
    if (performance.now() - t0 > 240_000) { resolve(null); return; }
    requestAnimationFrame(tick);
  };
  tick();
}));
console.log("shadow:", JSON.stringify(found));
if (!found) throw new Error("no shadow transit within 4 min");
await page.waitForTimeout(1500);
const set = (on: boolean) => page.evaluate(([b, v]) => (window as unknown as { __atlasEclipseV1: (id: string, on: boolean) => unknown }).__atlasEclipseV1(b as string, v as boolean), [body, on] as const);
await set(true);
await page.waitForTimeout(500);
await page.screenshot({ path: `${outDir}/${label}-${body}-on.png` });
await set(false);
await page.waitForTimeout(500);
await page.screenshot({ path: `${outDir}/${label}-${body}-off.png` });
await set(true);
await browser.close();
