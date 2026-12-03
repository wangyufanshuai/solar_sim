/**
 * Roadmap F10-v3 (CC part) evidence: the workbench 3D view on /flight/mission draws the Worker's third-body
 * tracks (Moon, Mars system barycentre).
 *
 *   ATLAS_BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/flight/mission-third-body-check.mts [--before]
 *
 * For Artemis I OPF and 2028 Earth–Mars, every origin group is shown at the default camera, first with no
 * cursor (markers at the group's last sample) and then with the cursor set by clicking an event in that group.
 * Each third-body marker carries the TDB of the craft row it belongs to; this script evaluates DE440s itself
 * for that body relative to the group's origin at that epoch, projects it with its own copy of the view
 * rotation (ICRF → ecliptic by the IAU 2006 obliquity, azimuth about the pole, tilt by elevation), maps it
 * through the scene's fit (data-cx, data-cy, data-scale) and compares with the drawn marker:
 *   - in-frame markers: centre distance < 0.5 px;
 *   - edge markers (body outside the frame): the direction error times the 196 px marker radius < 0.5 px.
 * Apollo (circular-orbit Moon in its force model) must draw no Moon track. At 390 px the page must not overflow. `--before` only takes the
 * same-camera scene screenshots (used once before the change).
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium, type Page } from "playwright";

const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../../app/lib/astro/de440Spk.ts") as typeof import("../../app/lib/astro/de440Spk");

const before = process.argv.includes("--before");
const base = process.env.ATLAS_BASE_URL ?? "http://127.0.0.1:3002";
const outDir = "docs/screenshots/f10-third-body";
mkdirSync(outDir, { recursive: true });
const kernelPath = process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const kernel = before ? null : parseDe440Kernel(readFileSync(kernelPath));

const SCENE = 420, EDGE_R = 196;
const OBLIQUITY = (84381.406 / 3600) * (Math.PI / 180);
/** Screen x, y (km, y up) of an ICRF vector for the camera at azimuth/elevation in degrees. */
function project(p: readonly number[], azDeg: number, elDeg: number): [number, number] {
  const ce = Math.cos(OBLIQUITY), se = Math.sin(OBLIQUITY);
  const x = p[0]!, y = ce * p[1]! + se * p[2]!, z = -se * p[1]! + ce * p[2]!;
  const a = azDeg * Math.PI / 180, e = elDeg * Math.PI / 180;
  const xr = Math.cos(a) * x + Math.sin(a) * y, yr = -Math.sin(a) * x + Math.cos(a) * y;
  return [xr, Math.sin(e) * yr + Math.cos(e) * z];
}

type Marker = { body: string; leg: string; t: number; edge: boolean; x: number; y: number };
type Scene = { origin: string; cx: number; cy: number; scale: number; az: number; el: number; markers: Marker[]; tracks: string[] };
const readScene = (p: Page) => p.evaluate(`(() => {
  const svg = document.querySelector('[data-testid=mission-scene]');
  const n = (el, k) => Number(el.getAttribute(k));
  const markers = [...svg.querySelectorAll('[data-testid=mission-third-body-marker]')].map((g) => ({
    body: g.getAttribute('data-body'), leg: g.getAttribute('data-leg'), t: n(g, 'data-t'), edge: g.getAttribute('data-edge') === 'true',
    x: n(g, 'data-x'), y: n(g, 'data-y'),
  }));
  const tracks = [...svg.querySelectorAll('[data-testid=mission-third-body-track]')].map((el) => el.getAttribute('data-body') + '@' + el.getAttribute('data-leg'));
  return { origin: svg.getAttribute('data-origin'), cx: n(svg, 'data-cx'), cy: n(svg, 'data-cy'), scale: n(svg, 'data-scale'),
    az: n(svg, 'data-az'), el: n(svg, 'data-el'), markers, tracks };
})()`) as Promise<Scene>;

function markerError(s: Scene, m: Marker) {
  const center = s.origin === "ssb" ? "ssb" : s.origin;
  const pos = kernel!.evaluateBodyRelative(m.body, center, m.t).posKm;
  const [x, y] = project(pos, s.az, s.el);
  const px = SCENE / 2 + (x - s.cx) * s.scale, py = SCENE / 2 - (y - s.cy) * s.scale;
  if (!m.edge) return Math.hypot(m.x - px, m.y - py);
  // an edge marker sits on the 196 px circle in the direction of the body's projected position
  const want = Math.atan2(py - SCENE / 2, px - SCENE / 2), got = Math.atan2(m.y - SCENE / 2, m.x - SCENE / 2);
  let d = Math.abs(want - got); if (d > Math.PI) d = 2 * Math.PI - d;
  assert.ok(Math.abs(Math.hypot(m.x - SCENE / 2, m.y - SCENE / 2) - EDGE_R) < 1e-6, "edge marker on its circle");
  return d * EDGE_R;
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 1250 } });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
const waitDone = (p: Page) => p.waitForFunction(() => {
  const s = document.querySelector("[data-testid=mission-view]")?.getAttribute("data-status");
  return s === "done" || s === "error";
}, undefined, { timeout: 300_000 });

const report: { generated: string; base: string; pass: boolean; maxErrorPx: number; checks: unknown[]; errors: string[] } =
  { generated: new Date().toISOString(), base, pass: false, maxErrorPx: 0, checks: [], errors };
try {
  for (const preset of ["artemis-opf", "earth-mars-2028", "apollo-free-return"]) {
    await page.goto(`${base}/flight/mission?preset=${preset}`, { waitUntil: "domcontentloaded", timeout: 300_000 });
    await waitDone(page);
    assert.equal(await page.locator("[data-testid=mission-view]").getAttribute("data-status"), "done", `${preset} ran`);
    const groups = await page.locator("[data-testid=mission-groups] button[data-group]").evaluateAll((bs) => bs.map((b) => b.getAttribute("data-group")!));
    for (const group of groups) {
      await page.locator(`[data-testid=mission-groups] button[data-group="${group}"]`).click();
      await page.waitForTimeout(150);
      const scene = page.getByTestId("mission-scene");
      if (preset !== "apollo-free-return") await scene.screenshot({ path: join(outDir, `${before ? "before" : "after"}-${preset}-${group}.jpg`), quality: 90 });
      if (before) continue;
      const s = await readScene(page);
      assert.equal(s.az, -60); assert.equal(s.el, 35);
      if (preset === "apollo-free-return") {
        assert.ok(!s.tracks.some((t) => t.startsWith("moon@")) && !s.markers.some((m) => m.body === "moon"), "no DE440 Moon over a circular-orbit Moon");
        report.checks.push({ preset, group, tracks: s.tracks, markers: s.markers.length });
        continue;
      }
      assert.ok(s.markers.length > 0, `${preset}/${group}: third-body markers drawn`);
      // no event clicked yet on this load, so no cursor: markers sit at the group's last row
      assert.equal(await page.getByTestId("mission-cursor-dot").count(), 0, "no cursor before any event click");
      const noCursor = s.markers.map((m) => ({ ...m, errorPx: markerError(s, m) }));
      report.checks.push({ preset, group, cursor: null, tracks: s.tracks, markers: noCursor });
      for (const m of noCursor) report.maxErrorPx = Math.max(report.maxErrorPx, m.errorPx);
    }
    if (before || preset === "apollo-free-return") continue;
    // cursor: every event row; a click moves the cursor there and switches to the event's group
    const rows = page.locator("[data-testid=mission-events] tr[data-event]");
    const shot = new Set<string>();
    for (let i = 0, n = await rows.count(); i < n; i++) {
      await rows.nth(i).click();
      await page.waitForTimeout(100);
      const group = await page.locator("[data-testid=mission-groups] button[aria-pressed=true]").getAttribute("data-group");
      assert.equal(await page.getByTestId("mission-cursor-dot").count(), 1, `${preset} event ${i}: cursor dot`);
      const c = await readScene(page);
      const markers = c.markers.map((m) => ({ ...m, errorPx: markerError(c, m) }));
      assert.ok(markers.length > 0, `${preset} event ${i}: markers at the cursor`);
      report.checks.push({ preset, group, cursor: i, tracks: c.tracks, markers });
      for (const m of markers) report.maxErrorPx = Math.max(report.maxErrorPx, m.errorPx);
      if (group && !shot.has(group)) {
        shot.add(group);
        await page.getByTestId("mission-scene").screenshot({ path: join(outDir, `after-${preset}-${group}-cursor.jpg`), quality: 90 });
      }
    }
  }
  if (!before) {
    // 390 px: the scene and its third-body note must not widen the page
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/flight/mission?preset=earth-mars-2028`, { waitUntil: "domcontentloaded", timeout: 300_000 });
    await waitDone(page);
    await page.locator("[data-testid=mission-groups] button[data-group=sun]").click();
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok((await page.getByTestId("mission-third-body-note").count()) === 1, "third-body note at 390 px");
    assert.equal(overflow, 0, "no horizontal overflow at 390 px");
    await page.getByTestId("mission-scene").screenshot({ path: join(outDir, "phone-earth-mars-2028-sun.jpg"), quality: 85 });
    report.checks.push({ phone: 390, overflowPx: overflow });
  }
  assert.deepEqual(errors, [], "page and console errors");
  if (!before) assert.ok(report.maxErrorPx < 0.5, `max marker error ${report.maxErrorPx} px`);
  report.pass = true;
} catch (e) {
  report.errors.push(String(e instanceof Error ? e.stack ?? e.message : e));
} finally {
  await browser.close();
  if (!before) writeFileSync(join(outDir, "check.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ pass: report.pass, maxErrorPx: report.maxErrorPx, checks: report.checks.length, errors: report.errors.slice(0, 2) }));
  process.exitCode = report.pass ? 0 : 1;
}
