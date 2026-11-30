/**
 * Roadmap F10-v2 evidence for /flight/mars (MarsMissionView.tsx).
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/f10-mars-check.mts [baseUrl] [outDir] [--before]
 *
 * --before: the heliocentric transfer preview of /flight/windows (the same 2028-11-30 window, same
 *   camera: 420 px, ±1.75 AU, ecliptic north) on day SHOT_DAY, as it is before this page exists.
 * Otherwise:
 *  1. The same element on /flight/mars (2028 mission, heliocentric view) on the same day, side by side
 *     with the before shot; and screenshots of the near-Mars view, the B-plane panel, and both cruise
 *     comparisons.
 *  2. Marker positions: with the trajectory lines off, the centroid of the craft's orange pixels (and
 *     Earth's blue, Mars's green in the heliocentric view) against window.__marsViewDebug.project (the
 *     TypeScript state through the drawn scale), at several mission times in both views. Accept < 0.5 px.
 *  3. Events: the event buttons against the fixture's milestones (kind and time) and against the
 *     playback's eventsAt at each event's time; clicking one moves the clock to that time.
 *  4. B plane: each printed value against Codex's report, as the same JavaScript number and string.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "playwright";
import sharp from "sharp";

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const before = process.argv.includes("--before");
const base = args[0] ?? "http://127.0.0.1:3002";
const outDir = args[1] ?? "docs/screenshots/f10-mars";
mkdirSync(outDir, { recursive: true });
const SHOT_DAY = 160;
const DAY = 86400;

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const hook = <T,>(p: Page, fn: string) => p.evaluate(`(() => { const d = window.__marsViewDebug; return ${fn}; })()`) as Promise<T>;

if (before) {
  // Wait for the route controls below; Next can prefetch links after hydration.
  await page.goto(`${base}/flight/windows`, { waitUntil: "domcontentloaded", timeout: 300_000 });
  await page.waitForSelector("[data-testid=window-transfer]", { timeout: 120_000 });
  await page.locator('input[aria-label="转移时间"]').evaluate((el, v) => {
    const input = el as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, String(v));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, SHOT_DAY);
  await page.waitForTimeout(500);
  await page.locator("[data-testid=window-transfer]").screenshot({ path: `${outDir}/before-helio-day${SHOT_DAY}.png` });
  await page.screenshot({ path: `${outDir}/before-windows-page.png` });
  await browser.close();
  process.exit(0);
}

const fixture = JSON.parse(readFileSync("app/lib/flight/fixtures/earth-mars-2028.json", "utf8")) as {
  milestones: { kind: string; tdb: { secondsSinceJ2000: number } }[];
};
const report = JSON.parse(readFileSync("docs/handoff/f8-earth-mars-2028-report.json", "utf8")) as { bPlane: Record<string, number> };
const ms = (kind: string) => fixture.milestones.find((m) => m.kind === kind)!.tdb.secondsSinceJ2000;
const t0 = ms("departure-ignition");

async function open(query = "") {
  await page.goto(`${base}/flight/mars${query ? `?${query}` : ""}`, { waitUntil: "domcontentloaded", timeout: 300_000 });
  await page.waitForFunction(() => typeof (window as unknown as { __marsViewDebug?: { seconds?: unknown } }).__marsViewDebug?.seconds === "function" ||
    !!document.querySelector("[data-testid=mars-bplane-panel],[data-testid=mars-cruise-panel]"), undefined, { timeout: 120_000 });
  await page.waitForTimeout(500);
}

const result: Record<string, unknown> = { shotDay: SHOT_DAY, viewport: [1440, 1000] };

// 1. same-camera screenshots
await open();
await hook(page, "d.pause()");
await hook(page, `d.setTime(${t0 + SHOT_DAY * DAY})`);
await page.waitForTimeout(300);
await page.locator("[data-testid=mars-scene]").screenshot({ path: `${outDir}/after-helio-day${SHOT_DAY}.png` });
await page.screenshot({ path: `${outDir}/after-mission-page.png` });
const beforePng = `${outDir}/before-helio-day${SHOT_DAY}.png`;
try {
  const [b, a] = [await sharp(beforePng).metadata(), await sharp(`${outDir}/after-helio-day${SHOT_DAY}.png`).metadata()];
  const gap = 12, w = b.width! + gap + a.width!, h = Math.max(b.height!, a.height!);
  await sharp({ create: { width: w, height: h, channels: 3, background: "#000000" } })
    .composite([{ input: beforePng, left: 0, top: 0 }, { input: `${outDir}/after-helio-day${SHOT_DAY}.png`, left: b.width! + gap, top: 0 }])
    .jpeg({ quality: 90 }).toFile(`${outDir}/before-left-after-right-helio-day${SHOT_DAY}.jpg`);
} catch (e) { result.sideBySide = `skipped: ${String(e)}`; }
await hook(page, `d.setView("mars")`);
await hook(page, `d.setTime(${ms("capture-ignition") + 80})`);
await page.waitForTimeout(300);
await page.screenshot({ path: `${outDir}/after-near-mars-capture.png` });

// 2. markers
type Marker = "craft" | "earth" | "mars";
async function centroid(png: Buffer, at: [number, number], marker: Marker, radius = 7) {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let sx = 0, sy = 0, n = 0;
  for (let y = Math.floor(at[1] - radius); y <= Math.ceil(at[1] + radius); y++) {
    for (let x = Math.floor(at[0] - radius); x <= Math.ceil(at[0] + radius); x++) {
      if (x < 0 || y < 0 || x >= info.width || y >= info.height) continue;
      const i = (y * info.width + x) * 3;
      const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
      const hit = marker === "craft" ? r > 150 && g < 130 && b < 90 && r > 1.6 * g
        : marker === "earth" ? b > 180 && b > 1.3 * r && b > 1.1 * g
          : g > 120 && g > 1.3 * r && g > 1.15 * b;
      if (hit) { sx += x + 0.5; sy += y + 0.5; n++; }
    }
  }
  return n ? { x: sx / n, y: sy / n, n } : null;
}
await open();
await hook(page, "d.pause()");
await page.getByLabel("轨迹线").uncheck();
const markers: Record<string, unknown[]> = {};
const TIMES: Record<"helio" | "mars", number[]> = {
  helio: [t0 + 0.5 * DAY, t0 + 60 * DAY, t0 + 160 * DAY, t0 + 250 * DAY, ms("b-plane-estimate") - DAY],
  mars: [ms("capture-ignition") - 1800, ms("capture-ignition") + 80, ms("capture-cutoff") + 3000, ms("capture-cutoff") + 12000, ms("one-design-period") - 600],
};
for (const view of ["helio", "mars"] as const) {
  await hook(page, `d.setView("${view}")`);
  const rows: unknown[] = [];
  for (const t of TIMES[view]) {
    await hook(page, `d.setTime(${t})`);
    await page.waitForTimeout(250);
    const png = await page.screenshot();
    const ids: Marker[] = view === "helio" ? ["craft", "earth", "mars"] : ["craft"];
    const proj = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await hook<[number, number] | null>(page, `d.project("${id}")`)])));
    for (const id of ids) {
      const p = proj[id] as [number, number];
      // a planet dot under the craft is covered by it
      if (id !== "craft" && Math.hypot(p[0] - proj.craft[0], p[1] - proj.craft[1]) < 14) { rows.push({ t, id, projected: p, skipped: "under the craft" }); continue; }
      const c = await centroid(png, p, id);
      rows.push(c ? { t, id, projected: p, centroid: [c.x, c.y], pixels: c.n, errorPx: Math.hypot(c.x - p[0], c.y - p[1]) } : { t, id, projected: p, error: "no marker pixels" });
    }
  }
  markers[view] = rows;
}
result.markers = markers;
const errs = Object.values(markers).flat().map((r) => (r as { errorPx?: number }).errorPx).filter((e): e is number => e !== undefined);
const missing = Object.values(markers).flat().filter((r) => (r as { error?: string }).error).length;
result.maxMarkerErrorPx = Math.max(...errs);
result.markersMeasured = errs.length;

// 3. events
await page.getByLabel("轨迹线").check();
const ticks = await page.locator("[data-mars-event]").evaluateAll((els) => els.map((el) => ({ kind: el.getAttribute("data-mars-event")!, timeS: Number(el.getAttribute("data-time-s")) })));
const eventRows: Record<string, unknown>[] = [];
for (let i = 0; i < Math.max(ticks.length, fixture.milestones.length); i++) {
  const tick = ticks[i], ref = fixture.milestones[i];
  const atTick = tick ? await hook<string[]>(page, `d.eventsAt(${tick.timeS})`) : [];
  let clockS: number | null = null;
  if (tick) {
    await page.locator(`[data-mars-event="${tick.kind}"]`).first().click();
    await page.waitForTimeout(200);
    clockS = await hook<number>(page, "d.seconds()");
  }
  eventRows.push({
    kind: tick?.kind, fixtureKind: ref?.kind, timeS: tick?.timeS, fixtureTimeS: ref?.tdb.secondsSinceJ2000,
    timeErrorS: tick && ref ? Math.abs(tick.timeS - ref.tdb.secondsSinceJ2000) : null, eventsAtTick: atTick, clockAfterClickS: clockS,
    ok: !!tick && !!ref && tick.kind === ref.kind && tick.timeS === ref.tdb.secondsSinceJ2000 && atTick.includes(tick.kind) && clockS === tick.timeS,
  });
}
result.events = eventRows;
await page.locator('[data-mars-event="capture-cutoff"]').click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${outDir}/after-capture-cutoff-panel.png` });

// 4. B plane digits
await open("tab=bplane");
const shown = await page.locator("[data-mars-bplane]").evaluateAll((els) => els.map((el) => ({ key: el.getAttribute("data-mars-bplane")!, value: el.getAttribute("data-value")!, text: el.textContent ?? "" })));
const bRows = shown.map((r) => ({ ...r, report: String(report.bPlane[r.key]), ok: r.value === String(report.bPlane[r.key]) && Number(r.value) === report.bPlane[r.key] && r.text.startsWith(r.value) }));
result.bPlane = bRows;
result.dispersionPoints = await page.locator("[data-testid=mars-dispersion-svg] circle").count();
await page.screenshot({ path: `${outDir}/after-bplane-panel.png` });
for (const m of ["mars2020", "tianwen-1"]) {
  await open(`tab=cruise&mission=${m}`);
  await page.screenshot({ path: `${outDir}/after-cruise-${m}.png` });
}

writeFileSync(`${outDir}/f10-mars-check.json`, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ maxMarkerErrorPx: result.maxMarkerErrorPx, markersMeasured: errs.length, missing, events: eventRows.map((r) => [r.kind, r.ok]), bPlane: bRows.map((r) => [r.key, r.ok]), dispersionPoints: result.dispersionPoints }, null, 2));
await browser.close();
const failures = [
  (result.maxMarkerErrorPx as number) >= 0.5 && "marker centroid ≥ 0.5 px from its projection",
  errs.length < 15 && `only ${errs.length} markers measured`,
  missing > 0 && `${missing} markers without pixels`,
  eventRows.some((r) => !r.ok) && "event list differs from the playback events",
  bRows.length < 5 && "B-plane values missing", bRows.some((r) => !r.ok) && "B-plane value differs from the report",
  result.dispersionPoints !== 256 && "dispersion scatter is not 256 points",
].filter(Boolean);
if (failures.length) { console.error("FAIL:", failures.join("; ")); process.exitCode = 1; }
