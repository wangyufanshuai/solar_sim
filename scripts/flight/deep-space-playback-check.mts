/**
 * F9-d /flight/deep-space playback acceptance:
 *   ATLAS_BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/flight/deep-space-playback-check.mts [--before] [outDir]
 *
 * For each craft at 1440×1000 and 390×844:
 *  - stops: for every fixture event inside the archived heliocentric coverage, click it, step back two days,
 *    play at 1 day/s with "stop at events" on, and press play again after each stop until the clock reaches
 *    the event. Every stop must sit exactly (===) on a fixture event time, in order, and the last one on the target;
 *  - panorama playback: from the first archived day at 30 days/s, every animation frame for ~2 s records the
 *    cursor TDB, the tick's step and frame interval, and every marker. The clock must increase, each step must
 *    equal rate × min(frame, 100 ms), and every marker must reproject to the fixture position (< 0.5 px);
 *  - close-up playback: from the first flyby's closest approach at 1 hour/s, the same per-frame checks with the
 *    close-up craft and closest-approach markers;
 *  - no main-thread task over 50 ms during the two playback windows (PerformanceObserver "longtask");
 *  - no horizontal overflow.
 * Same-camera screenshots: Voyager 2's panorama panel at the default clock (before / after).
 * `--before` only takes that screenshot (used once before the change).
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { checkMarkers, SNAPSHOT, SOURCES, type CraftId, type Snap } from "./deepSpaceCheckShared.mts";

const before = process.argv.includes("--before");
const outDir = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "docs/screenshots/f9-deep-space-playback";
const baseUrl = process.env.ATLAS_BASE_URL ?? "http://127.0.0.1:3002";
mkdirSync(outDir, { recursive: true });
const DAY = 86_400;

type Frame = Snap & { wallMs: number; stepS: number; frameMs: number; playing: boolean };
// Records one snapshot per animation frame for `ms`, plus the long tasks seen meanwhile. Passed as a string:
// tsx's keep-names helper (__name) does not exist inside the page.
const RECORD = (ms: number) => `new Promise((resolve) => {
  const snap = () => ${SNAPSHOT};
  const frames = [], long = [];
  const obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push(Math.round(e.duration)); });
  obs.observe({ type: "longtask" });
  const t0 = performance.now();
  const tick = (now) => {
    const c = document.querySelector('[data-testid="ds-cursor"]').dataset;
    frames.push({ ...snap(), wallMs: now, stepS: Number(c.stepS), frameMs: Number(c.frameMs), playing: c.playing === "true" });
    if (now - t0 < ${ms}) requestAnimationFrame(tick); else { obs.disconnect(); resolve({ frames, long }); }
  };
  requestAnimationFrame(tick);
})`;

const cursorT = (page: Page) => page.getByTestId("ds-cursor").evaluate((el) => Number((el as HTMLElement).dataset.tdbSeconds));
const playing = (page: Page) => page.getByTestId("ds-cursor").evaluate((el) => (el as HTMLElement).dataset.playing === "true");

/** Per-frame checks on a recorded playback window; returns the worst marker error and the step summary. */
function checkFrames(craftId: CraftId, frames: Frame[], rate: number, label: string) {
  // the first recorded frame may predate the first tick, and frames between two React commits repeat a state
  const moving = frames.filter((f) => f.playing && f.stepS > 0);
  assert.ok(moving.length >= 10, `${label}: at least 10 playback frames (${moving.length})`);
  let maxPx = 0, maxStepRel = 0, prev = -Infinity;
  for (const f of moving) {
    assert.ok(f.t >= prev, `${label}: clock never goes back (${prev} → ${f.t})`);
    prev = f.t;
    const want = rate * Math.min(f.frameMs, 100) / 1000;
    maxStepRel = Math.max(maxStepRel, Math.abs(f.stepS - want) / want);
    for (const v of Object.values(checkMarkers(craftId, f))) maxPx = Math.max(maxPx, v);
  }
  assert.ok(maxStepRel < 1e-12, `${label}: step = rate × frame interval (rel ${maxStepRel})`);
  const span = moving.at(-1)!.t - moving[0]!.t, wall = (moving.at(-1)!.wallMs - moving[0]!.wallMs) / 1000;
  return { frames: moving.length, maxMarkerPx: maxPx, maxStepRelError: maxStepRel, advancedS: span, wallS: wall, effectiveRate: span / wall };
}

const report = { generated: "scripts/flight/deep-space-playback-check.mts", baseUrl, pass: false, maxErrorPx: 0, maxLongTaskMs: 0,
  results: [] as Record<string, unknown>[], error: null as string | null };
const browser = await chromium.launch({ headless: !process.env.PW_HEADED, channel: process.env.PW_CHANNEL || undefined });
try {
  for (const vp of [{ name: "desktop", width: 1440, height: 1000 }, { name: "phone", width: 390, height: 844 }]) {
    for (const craftId of ["voyager-2", "voyager-1", "new-horizons"] as const) {
      if (before && (vp.name !== "desktop" || craftId !== "voyager-2")) continue;
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, isMobile: vp.name === "phone", hasTouch: vp.name === "phone" });
      const page: Page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
      const result: Record<string, unknown> = { viewport: vp.name, craft: craftId, errors };
      report.results.push(result);
      const response = await page.goto(`${baseUrl}/flight/deep-space?mission=${craftId}`, { waitUntil: "load", timeout: 180_000 });
      assert.equal(response?.status(), 200);
      await page.waitForFunction(() => document.querySelector('[data-testid="deep-space-view"]')?.getAttribute("data-ready") === "true", undefined, { timeout: 120_000 });
      await page.evaluate(async () => { await document.fonts.ready; });
      const panel = page.locator("section", { has: page.getByTestId("ds-panorama") });
      if (vp.name === "desktop" && craftId === "voyager-2") {
        await panel.screenshot({ path: join(outDir, `${before ? "before" : "after"}-panorama-default.jpg`), quality: 90, animations: "disabled" });
      }
      if (before) { await context.close(); continue; }

      const { craft, data } = SOURCES[craftId];
      const table = craft.heliocentric;
      const start = table.startTdb.secondsSinceJ2000, end = start + (table.nodes.length - 1) * table.stepS;
      const eventTimes = data.events.filter((e) => e.craft === craftId).map((e) => ({ id: e.id, t: e.tdb.secondsSinceJ2000 }))
        .sort((a, b) => a.t - b.t);
      const t0 = await cursorT(page);
      assert.equal(t0, start, "default clock at the first archived day");
      assert.equal(await playing(page), false, "nothing plays on load");

      // 1. stops at events
      await page.getByTestId("ds-rate").selectOption("1d");
      if (!(await page.getByTestId("ds-stop-at-events").isChecked())) await page.getByTestId("ds-stop-at-events").check();
      const stops: Record<string, unknown>[] = [];
      for (const target of eventTimes.filter((e) => e.t > start + 2 * DAY && e.t <= end)) {
        await page.locator(`[data-testid="ds-event"][data-event-id="${target.id}"]`).click();
        await page.waitForFunction((t) => Number(document.querySelector<HTMLElement>('[data-testid="ds-cursor"]')?.dataset.tdbSeconds) === t, target.t);
        await page.getByRole("button", { name: "前一日" }).click();
        await page.getByRole("button", { name: "前一日" }).click();
        const from = await cursorT(page);
        assert.ok(from < target.t - DAY && from >= target.t - 3 * DAY, `${target.id}: start 1–3 days before (${(target.t - from) / DAY} d)`);
        const seen: { id: string; t: number }[] = [];
        for (let k = 0; k < 4; k++) {
          await page.getByTestId("ds-play").click();
          await page.waitForFunction(() => document.querySelector<HTMLElement>('[data-testid="ds-cursor"]')?.dataset.playing === "false", undefined, { timeout: 15_000 });
          const t = await cursorT(page);
          const status = await page.getByTestId("ds-play-status").evaluate((el) => ({ reason: (el as HTMLElement).dataset.stopReason, event: (el as HTMLElement).dataset.stopEvent }));
          assert.equal(status.reason, "event", `${target.id}: stopped by an event`);
          const hit = eventTimes.find((e) => e.t === t);
          assert.ok(hit, `${target.id}: stop at ${t} is exactly a fixture event`);
          assert.equal(status.event, hit.id, "status names the event");
          seen.push(hit);
          if (t >= target.t) break;
        }
        assert.equal(seen.at(-1)?.t, target.t, `${target.id}: reached the target event exactly`);
        stops.push({ target: target.id, startDaysBefore: (target.t - from) / DAY, stops: seen.map((s) => s.id) });
      }
      result.stops = stops;

      // 2. panorama playback at 30 days/s from the first archived day
      await page.getByTestId("ds-stop-at-events").uncheck();
      await page.getByTestId("ds-date-slider").fill("0");
      await page.waitForFunction((t) => Number(document.querySelector<HTMLElement>('[data-testid="ds-cursor"]')?.dataset.tdbSeconds) === t, start);
      await page.getByTestId("ds-rate").selectOption("30d");
      await page.getByTestId("ds-play").click();
      const pano = await page.evaluate(RECORD(2000)) as { frames: Frame[]; long: number[] };
      await page.getByTestId("ds-play").click();
      result.panoramaPlayback = { ...checkFrames(craftId, pano.frames, 30 * DAY, `${craftId} panorama`), longTasksMs: pano.long };
      if (vp.name === "desktop" && craftId === "voyager-2") await panel.screenshot({ path: join(outDir, "after-panorama-paused.jpg"), quality: 90, animations: "disabled" });

      // 3. close-up playback at 1 hour/s through the first flyby's closest approach
      const flyby = craft.flybys[0]!;
      await page.locator(`[data-testid="ds-flyby-jump"][data-flyby="${flyby.id}"]`).click();
      await page.waitForFunction((t) => Number(document.querySelector<HTMLElement>('[data-testid="ds-cursor"]')?.dataset.tdbSeconds) === t, flyby.closestApproachTdb.secondsSinceJ2000);
      await page.getByTestId("ds-rate").selectOption("1h");
      await page.getByTestId("ds-play").click();
      const close = await page.evaluate(RECORD(1500)) as { frames: Frame[]; long: number[] };
      await page.getByTestId("ds-play").click();
      assert.ok(close.frames.every((f) => !f.playing || f.closeup?.flyby === flyby.id), "close-up stays on the flyby");
      result.closeUpPlayback = { flyby: flyby.id, ...checkFrames(craftId, close.frames, 3600, `${craftId} close-up`), longTasksMs: close.long };

      result.overflow = await page.evaluate(() => {
        const root = document.querySelector<HTMLElement>('[data-testid="deep-space-view"]')!;
        return {
          documentPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
          mainPx: Math.max(0, root.scrollWidth - root.clientWidth),
          outside: Array.from(root.querySelectorAll("*")).filter((el) => {
            if (el.closest("svg")) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && (r.left < -0.5 || r.right > window.innerWidth + 0.5);
          }).map((el) => el.tagName + (el.getAttribute("data-testid") ? `[${el.getAttribute("data-testid")}]` : "")),
        };
      });
      assert.deepEqual(result.overflow, { documentPx: 0, mainPx: 0, outside: [] }, `${vp.name} ${craftId}: no horizontal overflow`);
      if (vp.name === "phone" && craftId === "voyager-2") await panel.screenshot({ path: join(outDir, "phone-voyager-2-controls.jpg"), quality: 85 });
      assert.deepEqual(errors, [], "no page or console errors");
      await context.close();
    }
  }
  if (!before) {
    const windows = report.results.flatMap((r) => [r.panoramaPlayback, r.closeUpPlayback] as { maxMarkerPx: number; longTasksMs: number[] }[]);
    report.maxErrorPx = Math.max(...windows.map((w) => w.maxMarkerPx));
    report.maxLongTaskMs = Math.max(0, ...windows.flatMap((w) => w.longTasksMs));
    assert.ok(report.maxErrorPx < 0.5, `max marker error ${report.maxErrorPx} px`);
    assert.equal(report.maxLongTaskMs, 0, "no main-thread task over 50 ms while playing");
  }
  report.pass = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack ?? error.message : String(error);
} finally {
  await browser.close();
  if (!before) writeFileSync(join(outDir, "check.json"), JSON.stringify(report, null, 1) + "\n");
  console.log(JSON.stringify({ pass: report.pass, maxErrorPx: report.maxErrorPx, maxLongTaskMs: report.maxLongTaskMs, runs: report.results.length, error: report.error?.split("\n")[0] ?? null }));
  if (!report.pass) process.exitCode = 1;
}
