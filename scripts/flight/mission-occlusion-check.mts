/**
 * Roadmap F10-v3 (third-body occlusion) evidence: in the workbench's orthographic 3D view on /flight/mission,
 * trajectory samples behind a drawn disc (the central body, the Moon, the Mars system barycentre disc) are drawn
 * as a faint dashed run, samples in front as before.
 *
 *   ATLAS_BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/flight/mission-occlusion-check.mts [--before]
 *
 * For Artemis I OPF and 2028 Earth–Mars, every origin group is read at the default camera with no cursor, then
 * with the cursor on each event. For every craft path the page marks its rows (data-row0..data-row1) and its class
 * (data-hidden). This script decides each row on its own:
 *   - craft positions come from the page's run (window.__missionDebug.trajectory(), the Worker output that
 *     f10-mission-check already ties bit for bit to Node);
 *   - each third body is evaluated from DE440s at the marker's TDB, relative to the group's origin;
 *   - both are projected with this script's own copy of the view (ICRF → ecliptic by the IAU 2006 obliquity,
 *     azimuth about the pole, tilt by elevation; depth towards the viewer);
 *   - a row is hidden when its screen distance from a disc centre ρ < R and its depth is below the sphere's front
 *     surface, centre depth + √(R² − ρ²). Radii: Moon 1737.4 km, Mars 3389.5 km (mean), the central body the
 *     script's force-model radius. The central disc counts only when the page draws it (data-include-body);
 *     a third body only when its disc is drawn (not an edge marker).
 * Pass: every row is in exactly one path, every row's class equals the script's, at least one hidden row in the
 * Artemis lunar flyby, and the marker reprojection stays < 0.5 px. `--before` only takes the same-camera shots.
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
const outDir = "docs/screenshots/f10-occlusion";
mkdirSync(outDir, { recursive: true });
const kernelPath = process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const kernel = before ? null : parseDe440Kernel(readFileSync(kernelPath));

const SCENE = 420, EDGE_R = 196;
const RADIUS_KM: Record<string, number> = { moon: 1737.4, "mars-barycenter": 3389.5 };
const OBLIQUITY = (84381.406 / 3600) * (Math.PI / 180);
/** Screen x, y and depth towards the viewer (km) of an ICRF vector for the camera at azimuth/elevation in degrees. */
function project(p: readonly number[], azDeg: number, elDeg: number): [number, number, number] {
  const ce = Math.cos(OBLIQUITY), se = Math.sin(OBLIQUITY);
  const x = p[0]!, y = ce * p[1]! + se * p[2]!, z = -se * p[1]! + ce * p[2]!;
  const a = azDeg * Math.PI / 180, e = elDeg * Math.PI / 180;
  const xr = Math.cos(a) * x + Math.sin(a) * y, yr = -Math.sin(a) * x + Math.cos(a) * y;
  return [xr, Math.sin(e) * yr + Math.cos(e) * z, Math.sin(e) * z - Math.cos(e) * yr];
}

type Marker = { body: string; leg: string; t: number; edge: boolean; x: number; y: number };
type Run = { leg: string; row0: number; row1: number; hidden: boolean };
type Scene = { origin: string; cx: number; cy: number; scale: number; az: number; el: number; includeBody: boolean; markers: Marker[]; runs: Run[] };
const readScene = (p: Page) => p.evaluate(`(() => {
  const svg = document.querySelector('[data-testid=mission-scene]');
  const n = (el, k) => Number(el.getAttribute(k));
  const markers = [...svg.querySelectorAll('[data-testid=mission-third-body-marker]')].map((g) => ({
    body: g.getAttribute('data-body'), leg: g.getAttribute('data-leg'), t: n(g, 'data-t'), edge: g.getAttribute('data-edge') === 'true',
    x: n(g, 'data-x'), y: n(g, 'data-y'),
  }));
  const runs = [...svg.querySelectorAll('[data-testid=mission-craft-run]')].map((el) => ({
    leg: el.getAttribute('data-leg'), row0: n(el, 'data-row0'), row1: n(el, 'data-row1'), hidden: el.getAttribute('data-hidden') === 'true',
  }));
  return { origin: svg.getAttribute('data-origin'), cx: n(svg, 'data-cx'), cy: n(svg, 'data-cy'), scale: n(svg, 'data-scale'),
    az: n(svg, 'data-az'), el: n(svg, 'data-el'), includeBody: svg.getAttribute('data-include-body') === 'true', markers, runs };
})()`) as Promise<Scene>;

type Leg = { id: string; centralRadiusKm: number; pos: number[][] };
const readLegs = (p: Page) => p.evaluate(`window.__missionDebug.trajectory()`) as Promise<Leg[]>;

function markerError(s: Scene, m: Marker) {
  const pos = kernel!.evaluateBodyRelative(m.body, s.origin, m.t).posKm;
  const [x, y] = project(pos, s.az, s.el);
  const px = SCENE / 2 + (x - s.cx) * s.scale, py = SCENE / 2 - (y - s.cy) * s.scale;
  if (!m.edge) return Math.hypot(m.x - px, m.y - py);
  const want = Math.atan2(py - SCENE / 2, px - SCENE / 2), got = Math.atan2(m.y - SCENE / 2, m.x - SCENE / 2);
  let d = Math.abs(want - got); if (d > Math.PI) d = 2 * Math.PI - d;
  return d * EDGE_R;
}

/** Compare the page's runs with this script's own per-row decision. */
function occlusion(s: Scene, legs: Leg[]) {
  const spheres: { c: [number, number, number]; r: number; body: string }[] = [];
  const shownLegs = [...new Set(s.runs.map((r) => r.leg))];
  if (s.includeBody) {
    const first = legs.find((l) => l.id === shownLegs[0])!;
    spheres.push({ c: [0, 0, 0], r: first.centralRadiusKm, body: s.origin });
  }
  for (const m of s.markers) if (!m.edge) {
    spheres.push({ c: project(kernel!.evaluateBodyRelative(m.body, s.origin, m.t).posKm, s.az, s.el), r: RADIUS_KM[m.body]!, body: m.body });
  }
  let rows = 0, hidden = 0, mismatches = 0, minMarginKm = Infinity;
  const hiddenBy: Record<string, number> = {};
  for (const id of shownLegs) {
    const leg = legs.find((l) => l.id === id)!;
    const runs = s.runs.filter((r) => r.leg === id).sort((a, b) => a.row0 - b.row0);
    // coverage: rows 0..n-1 each in exactly one run
    let next = 0;
    for (const r of runs) { assert.equal(r.row0, next, `${id}: runs contiguous`); next = r.row1 + 1; }
    assert.equal(next, leg.pos.length, `${id}: runs cover every row`);
    for (const r of runs) for (let i = r.row0; i <= r.row1; i++) {
      const p = project(leg.pos[i]!, s.az, s.el);
      let mine = false;
      for (const sp of spheres) {
        const rho = Math.hypot(p[0] - sp.c[0], p[1] - sp.c[1]);
        if (rho < sp.r) {
          const front = sp.c[2] + Math.sqrt(sp.r * sp.r - rho * rho);
          minMarginKm = Math.min(minMarginKm, Math.abs(sp.r - rho), Math.abs(p[2] - front));
          if (p[2] < front) { mine = true; hiddenBy[sp.body] = (hiddenBy[sp.body] ?? 0) + 1; break; }
        } else minMarginKm = Math.min(minMarginKm, rho - sp.r);
      }
      rows++; if (mine) hidden++;
      if (mine !== r.hidden) mismatches++;
    }
  }
  return { rows, hidden, hiddenBy, mismatches, runs: s.runs.length, spheres: spheres.map((sp) => sp.body), minMarginKm };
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

const report = { generated: new Date().toISOString(), base, pass: false, maxMarkerErrorPx: 0, rows: 0, hiddenRows: 0, mismatches: 0,
  flybyHidden: 0, checks: [] as unknown[], errors };
const phase = before ? "before" : "after";
try {
  for (const preset of ["artemis-opf", "earth-mars-2028"]) {
    await page.goto(`${base}/flight/mission?preset=${preset}`, { waitUntil: "domcontentloaded", timeout: 300_000 });
    await waitDone(page);
    assert.equal(await page.locator("[data-testid=mission-view]").getAttribute("data-status"), "done", `${preset} ran`);
    const legs = before ? [] : await readLegs(page);
    const check = async (label: string, shot: boolean) => {
      const group = await page.locator("[data-testid=mission-groups] button[aria-pressed=true]").getAttribute("data-group");
      if (shot) await page.getByTestId("mission-scene").screenshot({ path: join(outDir, `${phase}-${preset}-${label}.jpg`), quality: 90 });
      if (before) return;
      const s = await readScene(page);
      assert.equal(s.az, -60); assert.equal(s.el, 35);
      const markers = s.markers.map((m) => ({ body: m.body, edge: m.edge, errorPx: markerError(s, m) }));
      for (const m of markers) report.maxMarkerErrorPx = Math.max(report.maxMarkerErrorPx, m.errorPx);
      const o = occlusion(s, legs);
      report.rows += o.rows; report.hiddenRows += o.hidden; report.mismatches += o.mismatches;
      if (preset === "artemis-opf") report.flybyHidden += o.hiddenBy.moon ?? 0;
      report.checks.push({ preset, group, label, markers, ...o });
    };
    const groups = await page.locator("[data-testid=mission-groups] button[data-group]").evaluateAll((bs) => bs.map((b) => b.getAttribute("data-group")!));
    for (const group of groups) {
      await page.locator(`[data-testid=mission-groups] button[data-group="${group}"]`).click();
      await page.waitForTimeout(150);
      await check(`${group}`, preset === "artemis-opf");
    }
    const rows = page.locator("[data-testid=mission-events] tr[data-event]");
    for (let i = 0, n = await rows.count(); i < n; i++) {
      await rows.nth(i).click();
      await page.waitForTimeout(100);
      await check(`event${i}`, preset === "artemis-opf");
    }
  }
  assert.deepEqual(errors, [], "page and console errors");
  if (!before) {
    assert.equal(report.mismatches, 0, `${report.mismatches} rows classified differently from the page`);
    assert.ok(report.flybyHidden > 0, "Artemis: some rows hidden by the Moon");
    assert.ok(report.maxMarkerErrorPx < 0.5, `max marker error ${report.maxMarkerErrorPx} px`);
  }
  report.pass = true;
} catch (e) {
  report.errors.push(String(e instanceof Error ? e.stack ?? e.message : e));
} finally {
  await browser.close();
  if (!before) writeFileSync(join(outDir, "check.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ pass: report.pass, rows: report.rows, hidden: report.hiddenRows, mismatches: report.mismatches,
    flybyHidden: report.flybyHidden, maxMarkerErrorPx: report.maxMarkerErrorPx, checks: report.checks.length, errors: report.errors.slice(0, 2) }));
  process.exitCode = report.pass ? 0 : 1;
}
