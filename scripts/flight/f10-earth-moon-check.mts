/**
 * Roadmap F10-v1 evidence for /flight/earth-moon with the mission picker (EarthMoonView.tsx).
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/f10-earth-moon-check.mts [baseUrl] [outDir] [--before]
 *
 * --before: only the same-camera screenshots, taken from the page as it is (the NRHO, no picker).
 * Otherwise:
 *  1. The same screenshots with the free return selected (system view rotating and inertial, Moon view
 *     rotating), at SHOT_DAYS.
 *  2. Marker positions: with the DOM hidden and the trajectory line off, the centroid of the craft's
 *     green pixels and the L points' white pixels against window.__earthMoonViewDebug.project (the
 *     TypeScript state through the rendered camera), at several model times. Accept: < 0.5 px.
 *  3. Events: the timeline ticks drawn on the page against the fixture's event list (kind and time to
 *     the millisecond) and against the page's playback `eventsAt` at each tick's own time; clicking a
 *     tick moves the clock to that time.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import sharp from "sharp";
import type { ArtemisReplay } from "../../app/lib/flight/artemisReplay";

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const before = process.argv.includes("--before");
const orion = process.argv.includes("--orion");
const base = args[0] ?? "http://localhost:3002";
const outDir = args[1] ?? "docs/screenshots/f10-earth-moon";
mkdirSync(outDir, { recursive: true });
const SHOT_DAYS = 2;
const VIEWS = [
  { id: "rotating-system", query: "" },
  { id: "inertial-system", query: "frame=inertial" },
  { id: "rotating-moon", query: "view=moon" },
] as const;

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const hook = <T,>(p: Page, fn: string) => p.evaluate(`(() => { const d = window.__earthMoonViewDebug; return ${fn}; })()`) as Promise<T>;

async function open(query: string, mission: string | null) {
  const q = [query, mission ? `mission=${mission}` : ""].filter(Boolean).join("&");
  // Wait for the route controls below; Next can prefetch links after hydration.
  await page.goto(`${base}/flight/earth-moon${q ? `?${q}` : ""}`, { waitUntil: "domcontentloaded", timeout: 300_000 });
  await page.waitForFunction(() => (window as unknown as { __earthMoonViewDebug?: unknown }).__earthMoonViewDebug !== undefined, undefined, { timeout: 60_000 });
  if (mission) await page.waitForFunction((expected) =>
    (window as unknown as { __earthMoonViewDebug?: { mission?: () => string } }).__earthMoonViewDebug?.mission?.() === expected,
  mission, { timeout: 60_000 });
  await hook(page, "d.pause()");
  await hook(page, `d.setDays(${SHOT_DAYS})`);
  await page.waitForTimeout(3000); // textures, damping
}

const prefix = before ? "before" : "after";
for (const v of orion ? [] : VIEWS) {
  await open(v.query, before ? null : "free-return");
  if (!before) {
    const text = await page.getByTestId("apollo-interpolation").innerText();
    if (!text.includes("30 s") || !text.includes("0.0745 m") || !text.includes("1.94e-7")) {
      throw new Error("Apollo display is missing its current interpolation evidence: " + text);
    }
  }
  await page.screenshot({ path: `${outDir}/${prefix}-${v.id}.png` });
}
if (before) { await browser.close(); process.exit(0); }

type Marker = "craft" | "orion" | "L1" | "L2" | "L4" | "L5";
async function centroid(png: Buffer, at: [number, number], marker: Marker, radius = 7) {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let sx = 0, sy = 0, n = 0;
  for (let y = Math.floor(at[1] - radius); y <= Math.ceil(at[1] + radius); y++) {
    for (let x = Math.floor(at[0] - radius); x <= Math.ceil(at[0] + radius); x++) {
      if (x < 0 || y < 0 || x >= info.width || y >= info.height) continue;
      const i = (y * info.width + x) * 3;
      const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
      const hit = marker === "craft" ? g > 90 && g > 1.4 * r && g > 1.15 * b
        : marker === "orion" ? r > 170 && r > 1.18 * g && g > 1.18 * b && b < 145
        : Math.min(r, g, b) > 110 && Math.max(r, g, b) - Math.min(r, g, b) < 40;
      if (hit) { sx += x + 0.5; sy += y + 0.5; n++; }
    }
  }
  return n ? { x: sx / n, y: sy / n, n } : null;
}

if (orion) {
  const require = createRequire(import.meta.url);
  const { createArtemisPlayback } = require("../../app/lib/flight/flightPlayback.ts") as typeof import("../../app/lib/flight/flightPlayback");
  const source = JSON.parse(readFileSync(join(process.env.SOLAR_SIM_ARTEMIS_DIR ?? "D:/SolarSimData/missions/artemis-i", "artemis-i-replay.json"), "utf8")) as ArtemisReplay;
  const archive = createArtemisPlayback(source);
  await open("", "artemis");
  assert.equal(archive.events.length, 15);
  const rows = [];
  for (const { source, timeS } of archive.events) {
    const tick = page.locator(`[data-earth-moon-event="${source.id}"]`);
    assert.equal(await tick.count(), 1);
    assert.equal(Number(await tick.getAttribute("data-tdb-s")), timeS);
    assert.equal(await tick.getAttribute("data-coverage"), source.coverage);
    const elapsedS = Number(await tick.getAttribute("data-time-s"));
    assert.deepEqual(await hook<string[]>(page, `d.eventsAt(${elapsedS})`), archive.eventsAt(timeS).map(({ source }) => source.id));
    await tick.click();
    await page.waitForFunction((time) => {
      const debug = (window as unknown as { __earthMoonViewDebug?: { seconds(): number } }).__earthMoonViewDebug;
      return debug !== undefined && Math.abs(debug.seconds() - time) < 1e-6;
    }, elapsedS);
    assert.equal((await hook(page, 'd.worldOf("craft")')) !== null, archive.stateAt(timeS) !== null);
    rows.push({ id: source.id, timeS, coverage: source.coverage });
  }
  await page.locator('[data-earth-moon-event="outbound-closest-approach"]').click();
  await page.screenshot({ path: join(outDir, "orion-timeline.jpg") });
  const pixels = [];
  for (const { id, query } of VIEWS) {
    await open(query, "artemis");
    await page.locator('[data-earth-moon-event="outbound-closest-approach"]').click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(outDir, `orion-${id}.jpg`) });
    await page.getByLabel("Orion 执飞轨迹").uncheck();
    const nrho = page.getByLabel(/NRHO 参考轨道/);
    if (await nrho.count()) await nrho.uncheck();
    await page.addStyleTag({ content: "body * { visibility: hidden !important } canvas { visibility: visible !important }" });
    for (const event of ["outbound-closest-approach", "return-closest-approach"]) {
      await page.locator(`[data-earth-moon-event="${event}"]`).evaluate((el) => (el as HTMLElement).click());
      await page.waitForTimeout(400);
      const projected = await hook<[number, number]>(page, 'd.project("craft")');
      const centre = await centroid(await page.screenshot(), projected, "orion", 5);
      assert.ok(centre, `Orion marker missing in ${id} at ${event}`);
      pixels.push({ view: id, event, projected, errorPx: Math.hypot(centre.x - projected[0], centre.y - projected[1]) });
    }
  }
  const maxMarkerErrorPx = Math.max(...pixels.map(row => row.errorPx));
  const report = { base, events: rows, pixels, maxMarkerErrorPx };
  writeFileSync(join(outDir, "artemis-earth-moon-check.json"), JSON.stringify(report, null, 2) + "\n");
  await browser.close();
  assert.ok(maxMarkerErrorPx < 0.5, `Orion marker centroid error ${maxMarkerErrorPx} px`);
  console.log(JSON.stringify({ events: rows.length, projectedMarkers: pixels.length, maxMarkerErrorPx }));
  process.exit(0);
}

const result: Record<string, unknown> = { shotDays: SHOT_DAYS, viewport: [1440, 900] };
const markers: Record<string, unknown[]> = {};
const MARKER_DAYS = [0.6, 1.5, 2.8655, 4.2, 5.5];
for (const v of VIEWS) {
  await open(v.query, "free-return");
  await page.getByLabel("自由返回轨道").uncheck();
  await page.addStyleTag({ content: "body * { visibility: hidden !important } canvas { visibility: visible !important }" });
  const rows: unknown[] = [];
  for (const days of MARKER_DAYS) {
    await hook(page, `d.setDays(${days})`);
    await page.waitForTimeout(400);
    const png = await page.screenshot();
    if (days === MARKER_DAYS[2]) writeFileSync(`${outDir}/check-${v.id}-canvas.png`, png);
    for (const id of (days === MARKER_DAYS[0] ? ["craft", "L1", "L2", "L4", "L5"] : ["craft"]) as Marker[]) {
      const p = await hook<[number, number]>(page, `d.project("${id}")`);
      if (p[0] < 8 || p[1] < 8 || p[0] > 1432 || p[1] > 892) { rows.push({ days, id, projected: p, skipped: "off screen" }); continue; }
      const c = await centroid(png, p, id);
      rows.push(c ? { days, id, projected: p, centroid: [c.x, c.y], pixels: c.n, errorPx: Math.hypot(c.x - p[0], c.y - p[1]) } : { days, id, projected: p, error: "no marker pixels" });
    }
  }
  markers[v.id] = rows;
}
result.markers = markers;
const errs = Object.values(markers).flat().map((r) => (r as { errorPx?: number }).errorPx).filter((e): e is number => e !== undefined);
result.maxMarkerErrorPx = Math.max(...errs);
result.markersMeasured = errs.length;

// 3. events
const fixture = JSON.parse(readFileSync("app/lib/flight/fixtures/apollo-free-return.json", "utf8")) as { events: { kind: string; timeS: number }[] };
await open("", "free-return");
const ticks = await page.locator("[data-earth-moon-event]").evaluateAll((els) => els.map((el) => ({
  kind: el.getAttribute("data-earth-moon-event")!, timeS: Number(el.getAttribute("data-time-s")), text: el.textContent ?? "",
})));
const eventRows: Record<string, unknown>[] = [];
for (let i = 0; i < Math.max(ticks.length, fixture.events.length); i++) {
  const tick = ticks[i], ref = fixture.events[i];
  const atTick = tick ? await hook<string[]>(page, `d.eventsAt(${tick.timeS})`) : [];
  let clockS: number | null = null;
  if (tick) {
    await page.locator(`[data-earth-moon-event="${tick.kind}"]`).first().evaluate((el) => (el as HTMLElement).click());
    await page.waitForTimeout(200);
    clockS = await hook<number>(page, "d.seconds()");
  }
  eventRows.push({
    kind: tick?.kind, fixtureKind: ref?.kind, timeS: tick?.timeS, fixtureTimeS: ref?.timeS,
    timeErrorS: tick && ref ? Math.abs(tick.timeS - ref.timeS) : null,
    eventsAtTick: atTick, clockAfterClickS: clockS,
    ok: !!tick && !!ref && tick.kind === ref.kind && Math.abs(tick.timeS - ref.timeS) < 1e-3 && atTick.includes(tick.kind) &&
      clockS !== null && Math.abs(clockS - tick.timeS) < 1e-3,
  });
}
result.events = eventRows;
await page.locator("[data-earth-moon-event]").nth(1).evaluate((el) => (el as HTMLElement).click());
await page.waitForTimeout(600);
await page.screenshot({ path: `${outDir}/after-perilune-panel.png` });

writeFileSync(`${outDir}/f10-earth-moon-check.json`, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ maxMarkerErrorPx: result.maxMarkerErrorPx, markersMeasured: result.markersMeasured, events: eventRows.map((r) => [r.kind, r.ok]) }, null, 2));
await browser.close();
const failures = [
  (result.maxMarkerErrorPx as number) >= 0.5 && "marker centroid ≥ 0.5 px from its projection",
  errs.length < 15 && `only ${errs.length} markers measured`,
  eventRows.some((r) => !r.ok) && "timeline ticks differ from the playback events",
].filter(Boolean);
if (failures.length) { console.error("FAIL:", failures.join("; ")); process.exitCode = 1; }
