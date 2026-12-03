/**
 * Roadmap A4 leftover, Orion journey auto-advance. Same camera as a4-journey-shots.mts: selects Orion
 * (搜索 → canonical constellations → constellation:Ori), starts the five-stop journey and captures stop 0.
 * If the auto-advance switch exists, it turns it on and, without touching anything else, records when each
 * stop becomes "ready" and when the journey leaves it, so the measured dwell can be compared with
 * OBSERVATION_JOURNEY_DWELL_S; then it checks that the journey stays at the last stop.
 * Run with a dev server on :3001 (or set ATLAS_BASE_URL; PW_HEADED=1 for a real window):  PW_CHANNEL=msedge npx tsx scripts/a4-journey-autoplay-check.mts <label> [outDir]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import * as autoplayModule from "../app/lib/observationJourneyAutoplay";

// The app module is CommonJS under tsx here, so its named exports arrive on `default`.
const autoplay = ((autoplayModule as { default?: typeof autoplayModule }).default ?? autoplayModule);
const OBSERVATION_JOURNEY_DWELL_S = autoplay.OBSERVATION_JOURNEY_DWELL_S;
const label = process.argv[2] ?? "shot";
const outDir = process.argv[3] ?? "docs/screenshots/a4-journey-autoplay";
mkdirSync(outDir, { recursive: true });
const JOURNEY = '[data-mainline-a-journey="orion-clouds-and-stars"]';

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  headless: !process.env.PW_HEADED,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors: string[] = [];
page.on("pageerror", (error) => errors.push(error.message));

await page.goto(process.env.ATLAS_BASE_URL ?? "http://127.0.0.1:3001/", { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 180_000 });
await page.locator('button[aria-label="搜索"]').click({ timeout: 180_000 });
const objects = page.locator("#universe-object-browser");
await objects.waitFor();
await objects.locator('[data-mainline-a-constellation-shortcut="canonical"]').click();
await objects.locator('[data-celestial-catalog-entry-id="constellation:Ori"]').press("Enter");
if (await objects.count()) await objects.getByRole("button", { name: "收起对象浏览器" }).press("Enter");
await page.waitForFunction(() => document.querySelector("[data-atlas-app-shell]")?.getAttribute("data-celestial-catalog-selected-id") === "constellation:Ori");
await page.waitForTimeout(6000);
await page.locator('[data-mainline-a-journey-start="orion-clouds-and-stars"]').press("Enter");
await page.locator(`${JOURNEY}[data-mainline-a-journey-status="ready"][data-mainline-a-journey-index="0"]`).waitFor({ timeout: 20_000 });
await page.waitForTimeout(1500);
const panel = page.locator(`aside${JOURNEY}`);
await page.screenshot({ path: `${outDir}/${label}-stop-0.jpg`, quality: 88 });
await panel.screenshot({ path: `${outDir}/${label}-panel-0.jpg`, quality: 92 });

const toggle = panel.locator("[data-mainline-a-journey-autoplay]");
// Every change of (index, status) with its time since the switch was turned on.
const log: { ms: number; index: number; status: string | null; request?: string | null; countdown?: string | null }[] = [];
let stayedAtLast: boolean | null = null;
const frameGaps: { ms: number; gapMs: number }[] = [];
if (await toggle.count()) {
  const read = () => panel.evaluate((el) => ({ status: el.getAttribute("data-mainline-a-journey-status"), index: Number(el.getAttribute("data-mainline-a-journey-index")) }));
  // Record transitions in the page (MutationObserver on the panel's attributes), so short states are not missed by polling.
  // Passed as a string: tsx's keep-names helper (__name) does not exist inside the page.
  await page.evaluate(`(() => {
    const el = document.querySelector('aside${JOURNEY}');
    const t0 = performance.now();
    window.__journeyLog = [];
    let last = "";
    const note = () => {
      const entry = { index: Number(el.getAttribute("data-mainline-a-journey-index")), status: el.getAttribute("data-mainline-a-journey-status"),
        request: el.getAttribute("data-mainline-a-journey-request"),
        countdown: el.querySelector("[data-mainline-a-journey-autoplay]")?.getAttribute("data-mainline-a-journey-countdown") ?? null };
      const key = JSON.stringify(entry);
      if (key !== last) { last = key; window.__journeyLog.push({ ms: Math.round(performance.now() - t0), ...entry }); }
    };
    new MutationObserver(note).observe(el, { attributes: true, subtree: true });
    note();
    // Main-thread health: gaps between animation frames longer than 100 ms.
    window.__frameGaps = [];
    let prev = performance.now();
    const frame = (now) => { if (now - prev > 100) window.__frameGaps.push({ ms: Math.round(prev - t0), gapMs: Math.round(now - prev) }); prev = now; requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
  })()`);
  await toggle.press("Enter");
  const t0 = Date.now();
  let shotCountdown = false;
  while (Date.now() - t0 < 5 * (OBSERVATION_JOURNEY_DWELL_S + 15) * 1000) {
    const s = await read();
    if (s.index === 1 && s.status === "ready" && !shotCountdown) {
      await page.waitForTimeout(2000);
      await panel.screenshot({ path: `${outDir}/${label}-panel-1-countdown.jpg`, quality: 92 });
      shotCountdown = true;
    }
    if (s.index === 4 && s.status === "ready") break;
    await page.waitForTimeout(100);
  }
  log.push(...await page.evaluate("window.__journeyLog") as typeof log);
  frameGaps.push(...await page.evaluate("window.__frameGaps") as typeof frameGaps);
  await page.waitForTimeout((OBSERVATION_JOURNEY_DWELL_S + 3) * 1000);
  const end = await read();
  stayedAtLast = end.index === 4 && end.status === "ready";
}
// Dwell = time a stop stayed "ready" before the journey left it. Stop 0 is timed from before the switch press, so it
// is reported but not judged. The headless page can stall its main thread for seconds (WebGL on this machine), and
// timers cannot fire during a stall, so the criterion is: never early, and any time beyond the dwell is covered by
// frame gaps (> 100 ms) that overlap the stop, plus 0.3 s for timer and render latency.
const measured = log.flatMap((entry, i) => {
  if (entry.status !== "ready" || entry.index >= 4 || (i > 0 && log[i - 1].status === "ready" && log[i - 1].index === entry.index)) return [];
  const left = log.slice(i + 1).find((next) => next.index !== entry.index || next.status !== "ready");
  if (!left) return [];
  const stallS = frameGaps.reduce((sum, g) => sum + Math.max(0, Math.min(left.ms, g.ms + g.gapMs) - Math.max(entry.ms, g.ms)), 0) / 1000;
  const dwellS = (left.ms - entry.ms) / 1000;
  return [{ index: entry.index, dwellS, stallS, ok: dwellS >= OBSERVATION_JOURNEY_DWELL_S - 0.05 && dwellS - OBSERVATION_JOURNEY_DWELL_S <= stallS + 0.3 }];
});
const pass = log.length === 0 ? null
  : measured.length === 4 && measured.filter((m) => m.index > 0).every((m) => m.ok) && stayedAtLast === true && errors.length === 0;
writeFileSync(`${outDir}/${label}-check.json`, JSON.stringify({ dwellS: OBSERVATION_JOURNEY_DWELL_S, log, measured, frameGaps, stayedAtLast, errors, pass }, null, 1) + "\n");
console.log(JSON.stringify({ measured, stayedAtLast, errors: errors.length, pass }));
await browser.close();
