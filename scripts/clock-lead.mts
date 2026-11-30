/**
 * Main scene: does the time display belong to the positions drawn in the same frame?
 *
 * Opens the main scene (?dev=1&opening=0), lets it play at the default speed and records
 * `SECONDS` seconds of frames with window.__atlasFrameClockV1 (AtlasBodyScreenProbe). Per frame
 * the probe reads the worker's completed-step count and calendar at the start of the frame (before
 * the integrator and the bodies) and the step count and the clock (simDaysRef, what the time
 * display shows) at the first scene render. lead = clock − time of the drawn positions, in
 * seconds, over the frames in which no worker step was published between those two reads (the
 * drawn positions are then known); the other frames are counted as ambiguous.
 *
 * Run: BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/clock-lead.mts <out.json>
 */
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";

const out = process.argv[2] ?? "output/clock-lead.json";
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3002") + "/?dev=1&opening=0";
const SECONDS = 60;

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript("globalThis.__name = (f) => f;"); // tsx keepNames wrapper
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 120_000 });
await page.waitForTimeout(7000);
await page.evaluate(() => document.querySelector<HTMLButtonElement>('button[aria-label="播放"]')?.click());
await page.waitForTimeout(2000);

type Row = { seqStart: number; posDays: number; seqRender: number; clockDays: number };
const clock = (n?: number) => page.evaluate((n) => (window as unknown as { __atlasFrameClockV1: (n?: number) => unknown }).__atlasFrameClockV1(n), n);
await clock(1_000_000);
await page.waitForTimeout(SECONDS * 1000);
const rows = (await clock()) as Row[];
await browser.close();

const known = rows.filter((r) => r.seqStart === r.seqRender);
const lead = known.map((r) => (r.clockDays - r.posDays) * 86400);
const steps = rows.slice(1).map((r, i) => (r.clockDays - rows[i]!.clockDays) * 86400).filter((x) => x > 0);
const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
const q = (xs: number[], p: number) => { const s = sorted(xs); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))]! : null; };
const result = {
  generatedAt: new Date().toISOString(),
  page: BASE,
  definition: "see header of scripts/clock-lead.mts",
  frames: rows.length,
  framesAmbiguous: rows.length - known.length,
  clockStepS: { median: q(steps, 0.5), max: steps.length ? Math.max(...steps) : null },
  leadS: { min: lead.length ? Math.min(...lead) : null, median: q(lead, 0.5), p90: q(lead, 0.9), max: lead.length ? Math.max(...lead) : null },
  framesClockAhead: lead.filter((x) => x > 1e-3).length,
  framesClockBehind: lead.filter((x) => x < -1e-3).length,
  framesEqual: lead.filter((x) => Math.abs(x) <= 1e-3).length,
};
writeFileSync(out, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
