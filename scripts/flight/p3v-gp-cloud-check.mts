/**
 * Roadmap P3-v evidence: the Starlink GP catalogue cloud on /flight?traj=starlink-gp.
 *
 * 1. Panel: the legend calls it an SGP4 snapshot replay with the element-epoch range and never live;
 *    at densities 500 / 2000 / all the counts satisfy drawn + stale + failed = requested and requested
 *    is 500 / 2000 / the catalogue size.
 * 2. Back-projection (clock paused, so the drawn points are the worker states themselves): screenshot
 *    the canvas with the points on and off (DOM hidden), take the difference, and for every isolated
 *    point (no other projected point within ISOLATION_PX, not behind the drawn Earth sphere) take the
 *    8-connected set of difference pixels at its projection (inside a window of ±CENTROID_RADIUS_PX)
 *    and the plain mean of their pixel centres. A 2.5 px point without multisampling covers a filled
 *    2–3 × 2–3 pixel rectangle; blobs that are not such a rectangle (a point partly hidden by another
 *    mark, or over a background of nearly its own colour) are left out. Pixel coverage quantises the
 *    measured centre to ±0.25 px per axis (≤ 0.35 px), which is part of the error reported. The
 *    projection is computed here in float64 from the worker's ICRF km (window.__flightGp.frame()),
 *    ECLIPTIC_FROM_ICRS and the camera matrices the page drew with (window.__flightGp.view()).
 *    Accept: the largest centroid offset < 0.5 px.
 * 3. Picking: click one isolated point; the readout shows its NORAD number and the spherical altitude
 *    |r| − 6378.137 km of the worker state (±0.05 km display rounding). Click empty canvas: cleared.
 * 4. Frame times: requestAnimationFrame intervals while playing at 60 s/s, per density and with the
 *    points switched off, at 1440×900 and in a mobile layout (375×812, DSF 3, touch, same GPU — an
 *    emulated phone layout, not a phone). Also the worker round trip and the clock lag of the drawn
 *    frame (drawn instant − worker frame instant, covered by the straight-line extrapolation).
 * 5. Same-camera screenshots: ?traj=starlink-tle (before) and ?traj=starlink-gp at each density.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/p3v-gp-cloud-check.mts <outDir> [baseUrl]
 * Set P3V_BYPASS_PSF=1 for the geometric control. Only the test browser replaces the PSF
 * composite with a pass-through. The point size, renderer, camera and worker stay the same.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium, type Browser, type Page } from "playwright";
import sharp from "sharp";
import { applyFlightOptions, domClick } from "./flightPage.mts";

const require = createRequire(import.meta.url);
const { ECLIPTIC_FROM_ICRS } = require("../../app/lib/skyFrame.ts") as typeof import("../../app/lib/skyFrame");

const [outDir = "docs/handoff/screenshots/p3v", base = "http://127.0.0.1:3002"] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });

const ISOLATION_PX = 6;
const CENTROID_RADIUS_PX = 3;
const NOISE = 12;
const EARTH_RENDER_KM = 6371;
const VIEW = { focus: "earth", distanceKm: 30000, fraction: 0.25, check: [], uncheck: [] };
const GPU_ARGS = ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"];

type Ctx = { viewport: { width: number; height: number }; deviceScaleFactor: number; isMobile: boolean; hasTouch: boolean };
const DESKTOP: Ctx = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false };
const MOBILE: Ctx = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

const consoleErrors: string[] = [];
const bad404: string[] = [];
let sky404 = 0;
const bypassPsf = process.env.P3V_BYPASS_PSF === "1";

async function open(url: string, ctx: Ctx): Promise<{ browser: Browser; page: Page }> {
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: GPU_ARGS });
  const context = await browser.newContext({ ...ctx, bypassCSP: true });
  if (bypassPsf) {
    await context.addInitScript(() => {
      const shaderSource = WebGL2RenderingContext.prototype.shaderSource;
      WebGL2RenderingContext.prototype.shaderSource = function (shader, source) {
        if (source.includes("tL0") && source.includes("outColor = vec4(c, f.a);")) {
          document.documentElement.dataset.p3vPsfBypassed = "true";
          source = source.replace("outColor = vec4(c, f.a);", "outColor = f;");
        }
        shaderSource.call(this, shader, source);
      };
    });
  }
  const page = await context.newPage();
  page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push(`pageerror ${e.message}`));
  page.on("response", (r) => {
    if (r.status() < 400) return;
    // Track package misses separately from unexpected fallback failures.
    if (r.url().includes("/api/atlas/content-packs/deep-sky/")) sky404++;
    else bad404.push(`${r.status()} ${r.url()}`);
  });
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 240_000 });
  await page.waitForFunction("window.__flightDebug !== undefined", undefined, { timeout: 120_000 });
  await page.evaluate("globalThis.__name = (f) => f;");
  await page.waitForTimeout(4000); // textures
  return { browser, page };
}

const waitReady = (page: Page) => page.waitForSelector('[data-testid="flight-gp"][data-phase="ready"]', { state: "attached", timeout: 180_000 });

type Counts = { drawn: number; stale: number; failed: number; requested: number };
const counts = (page: Page) => page.evaluate(`(() => { const d = document.querySelector('[data-testid="flight-gp-counts"]').dataset; return { drawn: +d.drawn, stale: +d.stale, failed: +d.failed, requested: +d.requested }; })()`) as Promise<Counts>;

async function setDensity(page: Page, d: 500 | 2000 | "all", expected: number): Promise<Counts> {
  const button = page.getByTestId(`flight-gp-density-${d}`);
  // already selected: no new request is sent, so wait only for a frame at this density
  const v0 = (await button.getAttribute("aria-pressed")) === "true" ? -1 : ((await page.evaluate("window.__flightGp.sync().version")) as number);
  if (v0 >= 0) await domClick(button);
  await page.waitForFunction(`(() => { const d = document.querySelector('[data-testid="flight-gp-counts"]').dataset; return +d.requested === ${expected} && window.__flightGp.sync().version > ${v0}; })()`, undefined, { timeout: 60_000 });
  await page.waitForTimeout(800);
  return counts(page);
}

const setPoints = (page: Page, on: boolean) => page.evaluate(`(() => { const c = document.querySelector('input[aria-label="星链目录点"]'); if (c.checked !== ${on}) c.click(); })()`);
const hideDom = (page: Page) => page.evaluate(`(() => { const s = document.createElement('style'); s.id = 'p3v-hide'; s.textContent = 'body * { visibility: hidden !important } canvas { visibility: visible !important }'; document.head.appendChild(s); })()`);
const showDom = (page: Page) => page.evaluate(`document.getElementById('p3v-hide')?.remove()`);

async function raw(buf: Buffer) {
  const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}

type View = { projection: number[]; viewInverse: number[]; cloudWorld: number[]; canvas: [number, number]; cameraWorld: number[]; kmPerUnit: number };
type Frame = { frameTdb: number; drawnTdb: number; drawn: number; index: number[]; posKm: number[]; ids: string[] };
/** column-major 4×4 times (x, y, z, 1) */
const mul4 = (m: number[], x: number, y: number, z: number) => [0, 1, 2, 3].map((i) => m[i]! * x + m[4 + i]! * y + m[8 + i]! * z + m[12 + i]!);

/** projected canvas px of each drawn row, float64, and whether the drawn Earth sphere hides it */
function projectAll(f: Frame, v: View) {
  const m = ECLIPTIC_FROM_ICRS, [W, H] = v.canvas;
  const earth = mul4(v.cloudWorld, 0, 0, 0), cam = v.cameraWorld, rE = EARTH_RENDER_KM / v.kmPerUnit;
  const out: { sx: number; sy: number; hidden: boolean }[] = [];
  for (let r = 0; r < f.drawn; r++) {
    const [x, y, z] = [f.posKm[3 * r]!, f.posKm[3 * r + 1]!, f.posKm[3 * r + 2]!];
    const e = [(m[0] * x + m[1] * y + m[2] * z) / v.kmPerUnit, (m[3] * x + m[4] * y + m[5] * z) / v.kmPerUnit, (m[6] * x + m[7] * y + m[8] * z) / v.kmPerUnit];
    const w = mul4(v.cloudWorld, e[0]!, e[1]!, e[2]!);
    const c = mul4(v.viewInverse, w[0]!, w[1]!, w[2]!);
    const clip = mul4(v.projection, c[0]!, c[1]!, c[2]!);
    const sx = ((clip[0]! / clip[3]! + 1) / 2) * W, sy = ((1 - clip[1]! / clip[3]!) / 2) * H;
    // camera → point segment against the sphere
    const d = [w[0]! - cam[0]!, w[1]! - cam[1]!, w[2]! - cam[2]!], len = Math.hypot(d[0]!, d[1]!, d[2]!);
    const u = d.map((q) => q / len), tc = (earth[0]! - cam[0]!) * u[0]! + (earth[1]! - cam[1]!) * u[1]! + (earth[2]! - cam[2]!) * u[2]!;
    let hidden = clip[3]! <= 0;
    if (tc > 0 && tc < len) {
      const p = [cam[0]! + u[0]! * tc - earth[0]!, cam[1]! + u[1]! * tc - earth[1]!, cam[2]! + u[2]! * tc - earth[2]!];
      if (Math.hypot(p[0]!, p[1]!, p[2]!) < rE) hidden = true;
    }
    out.push({ sx, sy, hidden });
  }
  return out;
}

const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b), q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
  return { n: s.length, mean: s.reduce((a, b) => a + b, 0) / Math.max(1, s.length), p50: q(0.5), p95: q(0.95), max: s[s.length - 1]! };
};

async function backProjection(page: Page, label: string) {
  const f = (await page.evaluate("window.__flightGp.frame()")) as Frame;
  const v = (await page.evaluate("window.__flightGp.view()")) as View;
  const rect = (await page.evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left, r.top]; })()")) as [number, number];
  await hideDom(page);
  await page.waitForTimeout(400);
  const on = await raw(await page.screenshot());
  await setPoints(page, false);
  await page.waitForTimeout(800);
  const off = await raw(await page.screenshot());
  await setPoints(page, true);
  await showDom(page);
  await page.waitForTimeout(600);
  writeFileSync(`${outDir}/backproj-${label}-on.png`, await sharp(on.data, { raw: { width: on.w, height: on.h, channels: 3 } }).png().toBuffer());
  writeFileSync(`${outDir}/backproj-${label}-off.png`, await sharp(off.data, { raw: { width: off.w, height: off.h, channels: 3 } }).png().toBuffer());

  const proj = projectAll(f, v);
  const [W, H] = v.canvas;
  // isolation via a coarse grid
  const cell = ISOLATION_PX, grid = new Map<string, number[]>();
  proj.forEach((p, i) => { const k = `${Math.floor(p.sx / cell)},${Math.floor(p.sy / cell)}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push(i); });
  const isolated = (i: number) => {
    const p = proj[i]!, gx = Math.floor(p.sx / cell), gy = Math.floor(p.sy / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const j of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
      if (j !== i && Math.hypot(proj[j]!.sx - p.sx, proj[j]!.sy - p.sy) < ISOLATION_PX) return false;
    }
    return true;
  };
  const rows: { row: number; id: string; sx: number; sy: number; cx: number; cy: number; weight: number; blobPx: number; otherPx: number; complete: boolean; err: number }[] = [];
  for (let i = 0; i < proj.length; i++) {
    const p = proj[i]!;
    if (p.hidden || p.sx < 8 || p.sy < 8 || p.sx > W - 8 || p.sy > H - 8 || !isolated(i)) continue;
    const px = rect[0] + p.sx, py = rect[1] + p.sy;
    const diff = (x: number, y: number) => {
      const k = 3 * (y * on.w + x);
      return Math.abs(on.data[k]! - off.data[k]!) + Math.abs(on.data[k + 1]! - off.data[k + 1]!) + Math.abs(on.data[k + 2]! - off.data[k + 2]!);
    };
    // the point's pixels: the 8-connected set of above-noise difference pixels around the projected
    // position, grown inside the window; other difference pixels in the window are counted, not used
    const x0 = Math.floor(px) - CENTROID_RADIUS_PX, y0 = Math.floor(py) - CENTROID_RADIUS_PX, n = 2 * CENTROID_RADIUS_PX + 1;
    const inBlob = new Uint8Array(n * n);
    const seeds: [number, number][] = [];
    for (let y = Math.floor(py - 1); y <= Math.floor(py + 1); y++) for (let x = Math.floor(px - 1); x <= Math.floor(px + 1); x++) if (diff(x, y) >= NOISE) seeds.push([x, y]);
    for (const [x, y] of seeds) inBlob[(y - y0) * n + (x - x0)] = 1;
    while (seeds.length) {
      const [x, y] = seeds.pop()!;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy, j = (Y - y0) * n + (X - x0);
        if (X < x0 || Y < y0 || X >= x0 + n || Y >= y0 + n || inBlob[j] || diff(X, Y) < NOISE) continue;
        inBlob[j] = 1; seeds.push([X, Y]);
      }
    }
    // a point covers whole pixels with one colour: its centre is the plain mean of the covered pixel
    // centres (a difference-weighted mean would lean towards pixels over dark sky, since over a bright
    // background the same point changes a pixel less)
    let sw = 0, sx = 0, sy = 0, blobPx = 0, otherPx = 0, bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
    for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) {
      const wgt = diff(x, y);
      if (wgt < NOISE) continue;
      if (!inBlob[(y - y0) * n + (x - x0)]) { otherPx++; continue; }
      sw += wgt; sx += x + 0.5; sy += y + 0.5; blobPx++;
      bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y);
    }
    if (blobPx === 0) continue;
    const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1;
    // complete coverage: a filled 2–3 × 2–3 rectangle (pixels where the background already had the
    // point's colour, or another mark covers the point, leave holes and the point is left out)
    const complete = blobPx === bw * bh && bw >= 2 && bw <= 3 && bh >= 2 && bh <= 3;
    const cx = sx / blobPx, cy = sy / blobPx;
    rows.push({ row: i, id: f.ids[i]!, sx: px, sy: py, cx, cy, weight: sw, blobPx, otherPx, complete, err: Math.hypot(cx - px, cy - py) });
  }
  const full = rows.filter((r) => r.complete);
  const err = stats(full.map((r) => r.err));
  return {
    label, drawn: f.drawn, paused: f.frameTdb === f.drawnTdb, visibleProjected: proj.filter((p) => !p.hidden).length,
    isolatedFound: rows.length, measured: full.length, errorPx: err,
    blobsOverNinePixels: rows.filter(row => row.blobPx > 9).length,
    windowsWithOtherDiffPx: full.filter((r) => r.otherPx > 0).length,
    worst: [...full].sort((a, b) => b.err - a.err).slice(0, 3), dpr: v.canvas,
  };
}

async function rafIntervals(page: Page, ms: number) {
  return page.evaluate(`new Promise((resolve) => {
    const t = [], lag = [], rt = new Set();
    const s0 = performance.now();
    const step = (now) => {
      t.push(now);
      const g = window.__flightGp?.sync();
      if (g && g.frameTdb !== null && Number.isFinite(g.drawnTdb)) { lag.push(g.drawnTdb - g.frameTdb); if (g.roundTripMs !== null) rt.add(g.roundTripMs); }
      if (now - s0 < ${ms}) requestAnimationFrame(step); else resolve({ dt: t.slice(1).map((x, i) => x - t[i]), lag, rt: [...rt] });
    };
    requestAnimationFrame(step);
  })`) as Promise<{ dt: number[]; lag: number[]; rt: number[] }>;
}

async function frameTimes(page: Page, total: number) {
  const out: Record<string, unknown> = {};
  await domClick(page.getByRole("button", { name: "播放", exact: true }));
  for (const [d, n] of [[500, 500], [2000, 2000], ["all", total]] as const) {
    await setDensity(page, d, n);
    await page.waitForTimeout(1500);
    const r = await rafIntervals(page, 6000);
    out[String(d)] = { frameMs: stats(r.dt), fps: 1000 / stats(r.dt).mean, roundTripMs: stats(r.rt), lagSimS: stats(r.lag.map(Math.abs)) };
  }
  await setPoints(page, false);
  await page.waitForTimeout(1500);
  const off = await rafIntervals(page, 6000);
  out.pointsOff = { frameMs: stats(off.dt), fps: 1000 / stats(off.dt).mean };
  await setPoints(page, true);
  await domClick(page.getByRole("button", { name: "暂停", exact: true }));
  await page.waitForTimeout(800);
  return out;
}

const renderer = (page: Page) => page.evaluate(`(() => { const g = document.createElement('canvas').getContext('webgl2'); const e = g.getExtension('WEBGL_debug_renderer_info'); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER); })()`) as Promise<string>;

const report: Record<string, unknown> = {};
const checks: Record<string, boolean> = {};

// ---------- before: the TLE replay at the same camera ----------
{
  const { browser, page } = await open(`${base}/flight?traj=starlink-tle`, DESKTOP);
  await applyFlightOptions(page, VIEW);
  await page.screenshot({ path: `${outDir}/before-starlink-tle.png` });
  await browser.close();
}

// ---------- desktop ----------
{
  const { browser, page } = await open(`${base}/flight?traj=starlink-gp`, DESKTOP);
  await waitReady(page);
  report.renderer = await renderer(page);
  await applyFlightOptions(page, VIEW);
  report.psfBypassed = await page.evaluate(() => document.documentElement.dataset.p3vPsfBypassed === "true");
  if (bypassPsf && !report.psfBypassed) throw new Error("Diffraction PSF control did not match the composite shader");
  const st = (await page.evaluate("window.__flightGp.status()")) as { objects: number; epochFirstUtc: string; epochLastUtc: string; manifest: { revision: string } };
  const total = st.objects;
  const legend = (await page.getByTestId("flight-gp-legend").textContent()) ?? "";
  report.legend = legend;
  checks.legend = legend.includes("SGP4 快照回放") && legend.includes("根数历元") && legend.includes(st.epochFirstUtc.slice(0, 10))
    && legend.includes(st.manifest.revision) && !/实时|live/i.test(legend.replace("不是实时位置", ""));

  const densities: Record<string, unknown> = {};
  const pixel: Record<string, unknown> = {};
  for (const [d, n] of [[500, 500], [2000, 2000], ["all", total]] as const) {
    const c = await setDensity(page, d, n);
    densities[String(d)] = c;
    checks[`counts-${d}`] = c.requested === n && c.drawn + c.stale + c.failed === n;
    await page.screenshot({ path: `${outDir}/after-starlink-gp-${d}.png` });
    const bp = await backProjection(page, String(d));
    pixel[String(d)] = bp;
    checks[`backprojection-${d}`] = bp.paused && bp.measured >= 20 && bp.errorPx.max < 0.5;
  }
  report.densities = densities;
  report.backProjection = pixel;

  // ---------- picking at 500 ----------
  await setDensity(page, 500, 500);
  const f = (await page.evaluate("window.__flightGp.frame()")) as Frame;
  const view = (await page.evaluate("window.__flightGp.view()")) as View;
  const proj = projectAll(f, view);
  const rect = (await page.evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left, r.top]; })()")) as [number, number];
  const onCanvas = (x: number, y: number) => page.evaluate(`document.elementFromPoint(${x}, ${y})?.tagName === 'CANVAS'`) as Promise<boolean>;
  let pick: Record<string, unknown> | null = null;
  // Test picking even if pixel-centroid sampling found no usable sprites.
  const [width, height] = view.canvas;
  const pickCandidates = proj.flatMap((p, row) => {
    const inside = p.sx > 8 && p.sx < width - 8 && p.sy > 8 && p.sy < height - 8;
    if (!inside || p.hidden || proj.some((q, i) => i !== row && Math.hypot(q.sx - p.sx, q.sy - p.sy) < 10)) return [];
    return [{ row, id: f.ids[row]!, x: rect[0] + p.sx, y: rect[1] + p.sy }];
  });
  for (const c of pickCandidates) {
    if (!(await onCanvas(c.x, c.y))) continue;
    await page.mouse.click(c.x, c.y);
    await page.waitForTimeout(500);
    const sel = await page.evaluate(`(() => { const e = document.querySelector('[data-testid="flight-gp-selected"]'); return e ? { norad: e.dataset.norad, text: e.textContent, alt: document.querySelector('[data-testid="flight-gp-altitude"]')?.textContent ?? null } : null; })()`) as { norad: string; text: string; alt: string | null } | null;
    const p = f.posKm.slice(3 * c.row, 3 * c.row + 3);
    const expectedAlt = Math.hypot(p[0]!, p[1]!, p[2]!) - 6378.137;
    const shownAlt = sel?.alt ? Number(/高度 ([\d.]+) km/.exec(sel.alt)?.[1]) : NaN;
    pick = { clicked: c, readout: sel, expectedAltKm: expectedAlt, shownAltKm: shownAlt };
    checks.pickNorad = sel?.norad === c.id && (sel?.text.includes(`NORAD ${c.id}`) ?? false) && (sel?.text.includes("根数历元") ?? false);
    checks.pickAltitude = Math.abs(shownAlt - expectedAlt) <= 0.051;
    // the readout sits low in the left panel: bring it into view for the screenshot
    await page.evaluate(`document.querySelector('[data-testid="flight-gp-selected"]')?.scrollIntoView({ block: "center" })`);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${outDir}/after-starlink-gp-picked.png` });
    break;
  }
  if (!pick) {
    checks.pickNorad = false;
    checks.pickAltitude = false;
  }
  report.pick = pick;
  // empty canvas: ≥ 40 px from every projected point
  let cleared: boolean | null = null;
  outer: for (let y = 160; y < 860; y += 37) for (let x = 300; x < 1180; x += 41) {
    if (proj.some((p) => Math.hypot(rect[0] + p.sx - x, rect[1] + p.sy - y) < 40) || !(await onCanvas(x, y))) continue;
    await page.mouse.click(x, y);
    await page.waitForTimeout(500);
    cleared = (await page.locator('[data-testid="flight-gp-selected"]').count()) === 0;
    report.emptyClick = { x, y, cleared };
    break outer;
  }
  checks.emptyClickClears = cleared === true;

  report.frameTimesDesktop = await frameTimes(page, total);
  await browser.close();
}

// ---------- mobile layout ----------
{
  const { browser, page } = await open(`${base}/flight?traj=starlink-gp`, MOBILE);
  await waitReady(page);
  const st = (await page.evaluate("window.__flightGp.status()")) as { objects: number };
  report.mobileCanvas = await page.evaluate("(() => { const c = document.querySelector('canvas'); return { css: [c.clientWidth, c.clientHeight], backing: [c.width, c.height], dpr: devicePixelRatio }; })()");
  await page.screenshot({ path: `${outDir}/mobile-starlink-gp.png` });
  report.frameTimesMobile = await frameTimes(page, st.objects);
  const c = await counts(page);
  checks.mobileCounts = c.requested === st.objects && c.drawn + c.stale + c.failed === c.requested;
  await browser.close();
}

report.consoleErrors = consoleErrors;
report.unexpectedHttpErrors = bad404;
report.deepSky404 = sky404;
checks.noConsoleErrors = consoleErrors.length === 0 && bad404.length === 0 && sky404 === 0;
report.checks = checks;
report.pass = Object.values(checks).every(Boolean);
writeFileSync(`${outDir}/p3v-gp-cloud-check.json`, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ checks, pass: report.pass, renderer: report.renderer, backProjection: report.backProjection, frameTimesDesktop: report.frameTimesDesktop, frameTimesMobile: report.frameTimesMobile }, null, 1));
if (!report.pass) process.exitCode = 1;
