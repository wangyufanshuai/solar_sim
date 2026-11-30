/**
 * Roadmap F7-c evidence for /flight/earth-moon (EarthMoonView.tsx):
 *  1. Screenshots, same camera per pair: rotating vs inertial frame, system view and Moon view, at the
 *     same model time; and the phone portrait layout (marker projections must land on screen).
 *  2. Marker positions: with the DOM hidden and the NRHO path off, the centroid of each marker's
 *     pixels (L1–L5 white dots, the craft's orange dot) against window.__earthMoonViewDebug.project,
 *     which projects the position computed in TypeScript (earthMoonDisplay.ts math) with the rendered
 *     camera. The scene places the same markers through three.js groups (rotation about z for the
 *     inertial frame), so agreement checks the drawn transform chain. Accept: < 0.5 px.
 *     L3 and L5 fall outside the Moon view and are skipped there.
 *  3. Frame behaviour: between two model times the Moon's projection stays put in the rotating frame
 *     and moves in the inertial one.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/f7c-earth-moon-check.mts [baseUrl] [outDir]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "playwright";
import sharp from "sharp";

const base = process.argv[2] ?? "http://localhost:3001";
const outDir = process.argv[3] ?? "docs/screenshots/f7c-earth-moon";
mkdirSync(outDir, { recursive: true });
const SHOT_DAYS = 2;
const MARKERS = ["L1", "L2", "L3", "L4", "L5", "craft"] as const;
type Marker = (typeof MARKERS)[number];

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

type Hook = { setDays: (d: number) => void; pause: () => void; project: (id: string) => [number, number]; frame: () => string };
const hook = <T,>(p: Page, fn: string) => p.evaluate(`(() => { const d = window.__earthMoonViewDebug; return ${fn}; })()`) as Promise<T>;

async function open(query: string) {
  await page.goto(`${base}/flight/earth-moon${query}`, { waitUntil: "networkidle", timeout: 300_000 });
  await page.waitForFunction(() => (window as unknown as { __earthMoonViewDebug?: Hook }).__earthMoonViewDebug !== undefined, undefined, { timeout: 60_000 });
  await hook(page, "d.pause()");
  await hook(page, `d.setDays(${SHOT_DAYS})`);
  await page.waitForTimeout(3000); // textures, damping
}
const click = (name: string) => page.getByRole("button", { name, exact: true }).evaluate((el) => (el as HTMLElement).click());
const setDays = async (d: number) => { await hook(page, `d.setDays(${d})`); await page.waitForTimeout(400); };

/** unweighted centroid of the marker-coloured pixels within `radius` px of `at` */
async function centroid(png: Buffer, at: [number, number], marker: Marker, radius = 7): Promise<{ x: number; y: number; n: number } | null> {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let sx = 0, sy = 0, n = 0;
  for (let y = Math.floor(at[1] - radius); y <= Math.ceil(at[1] + radius); y++) {
    for (let x = Math.floor(at[0] - radius); x <= Math.ceil(at[0] + radius); x++) {
      if (x < 0 || y < 0 || x >= info.width || y >= info.height) continue;
      const i = (y * info.width + x) * 3;
      const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
      const hit = marker === "craft" ? r > 120 && r > 1.6 * g && g > b : Math.min(r, g, b) > 110 && Math.max(r, g, b) - Math.min(r, g, b) < 40;
      if (hit) { sx += x + 0.5; sy += y + 0.5; n++; }
    }
  }
  return n ? { x: sx / n, y: sy / n, n } : null;
}

async function markerErrors(label: string) {
  await page.addStyleTag({ content: "body * { visibility: hidden !important } canvas { visibility: visible !important }" });
  await page.waitForTimeout(300);
  const png = await page.screenshot();
  writeFileSync(`${outDir}/check-${label}-canvas.png`, png);
  const rows: Record<string, unknown>[] = [];
  for (const id of MARKERS) {
    const p = await hook<[number, number]>(page, `d.project("${id}")`);
    if (p[0] < 8 || p[1] < 8 || p[0] > 1432 || p[1] > 892) { rows.push({ id, projected: p, skipped: "off screen" }); continue; }
    const c = await centroid(png, p, id);
    rows.push(c ? { id, projected: p, centroid: [c.x, c.y], pixels: c.n, errorPx: Math.hypot(c.x - p[0], c.y - p[1]) } : { id, projected: p, error: "no marker pixels" });
  }
  await page.evaluate(() => document.querySelectorAll("style").forEach((s) => { if (s.textContent?.startsWith("body * { visibility")) s.remove(); }));
  return rows;
}

const result: Record<string, unknown> = { shotDays: SHOT_DAYS, viewport: [1440, 900] };

// 1. screenshots, same camera per frame pair
for (const view of ["system", "moon"] as const) {
  await open(view === "moon" ? "?view=moon" : "");
  await page.screenshot({ path: `${outDir}/after-rotating-${view}.png` });
  await click("惯性系");
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${outDir}/after-inertial-${view}.png` });
}

// 1b. phone portrait (390×844): the system and both orbit ends must land below the panel, inside the screen
const phone: Record<string, unknown> = {};
await page.setViewportSize({ width: 390, height: 844 });
for (const view of ["system", "moon"] as const) {
  await open(view === "moon" ? "?view=moon" : "");
  await page.screenshot({ path: `${outDir}/after-phone-${view}.png` });
  const ids = view === "system" ? ["earth", "moon", "L1", "L2", "L3", "L4", "L5"] : ["moon", "L1", "L2"];
  const panelBottom = await page.getByTestId("earth-moon-panel").evaluate((el) => el.getBoundingClientRect().bottom);
  const pts = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await hook<[number, number]>(page, `d.project("${id}")`)] as const)));
  phone[view] = { panelBottom, points: pts, allOnScreen: Object.values(pts).every(([x, y]) => x > 0 && x < 390 && y > 0 && y < 844) };
}
result.phone = phone;
await page.setViewportSize({ width: 1440, height: 900 });

// 2. marker centroids, NRHO path hidden so its line does not pull the craft centroid
const checks: Record<string, unknown> = {};
for (const frame of ["rotating", "inertial"] as const) {
  for (const view of ["system", "moon"] as const) {
    await open(`?frame=${frame}${view === "moon" ? "&view=moon" : ""}`);
    await page.getByLabel("NRHO 轨道").uncheck();
    await page.waitForTimeout(400);
    checks[`${frame}-${view}`] = await markerErrors(`${frame}-${view}`);
  }
}
result.markers = checks;
const errs = Object.values(checks).flatMap((rows) => (rows as { errorPx?: number }[]).map((r) => r.errorPx).filter((e): e is number => e !== undefined));
result.maxMarkerErrorPx = Math.max(...errs);
result.markersMeasured = errs.length;

// 3. the Moon between two model times, system view
const moonTrack: Record<string, unknown> = {};
for (const frame of ["rotating", "inertial"] as const) {
  await open(frame === "inertial" ? "?frame=inertial" : "");
  await setDays(0);
  const a = await hook<[number, number]>(page, `d.project("moon")`);
  await setDays(5);
  const b = await hook<[number, number]>(page, `d.project("moon")`);
  moonTrack[frame] = { day0: a, day5: b, movedPx: Math.hypot(b[0] - a[0], b[1] - a[1]) };
}
result.moonTrack = moonTrack;

// 4. /flight header link (its same-camera before/after shots come from screenshot-flight.mts)
await page.goto(`${base}/flight`, { waitUntil: "networkidle", timeout: 300_000 });
result.flightLink = await page.getByTestId("flight-earth-moon-link").getAttribute("href");

writeFileSync(`${outDir}/f7c-earth-moon-check.json`, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ maxMarkerErrorPx: result.maxMarkerErrorPx, markersMeasured: result.markersMeasured, moonTrack, flightLink: result.flightLink }, null, 2));
await browser.close();
const moved = (f: string) => (moonTrack[f] as { movedPx: number }).movedPx;
const failures = [
  (result.maxMarkerErrorPx as number) >= 0.5 && "marker centroid ≥ 0.5 px from its projection",
  errs.length < 20 && `only ${errs.length} markers measured`,
  moved("rotating") > 0.5 && "Moon moves in the rotating frame",
  moved("inertial") < 50 && "Moon does not move in the inertial frame",
  result.flightLink !== "/flight/earth-moon" && "missing /flight link",
  !(phone.system as { allOnScreen: boolean }).allOnScreen && "phone system view leaves markers off screen",
].filter(Boolean);
if (failures.length) { console.error("FAIL:", failures.join("; ")); process.exitCode = 1; }
