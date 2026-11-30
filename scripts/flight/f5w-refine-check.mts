/**
 * Roadmap F5-w evidence: click-to-refine on /flight/windows against Codex's worker validation, in
 * headless Edge/Chromium.
 *
 * 1. Click the cells 310 / 320 / 330 d of the 2028-11-30 departure (indices 2529 / 2530 / 2531). Each
 *    request must pass through queued (first one: kernel download) or computing and end converged;
 *    the refined C3, the Lambert C3 and the arrival residual the page received are compared with
 *    docs/handoff/f5-refinement-worker-validation.json, and the panel text must show the refined C3.
 * 2. The preview of the 320 d result: the drawn path, parsed back to AU, against the worker's daily
 *    trajectory samples (only the 0.01 px rounding of the path may differ); no moving planet dots.
 * 3. Clicking 310 d again must be a cache hit with the same value.
 * 4. Cancel: click 340 d, press cancel while it computes, wait 8 s — the state stays cancelled and no
 *    result for that cell lands (session table, panel, table column).
 *    Replace: click 350 d, then 360 d while the first computes — only 360 d lands.
 * 5. The heatmap fills are identical before and after all requests (the screening values are kept).
 * Screenshots: before any request, 320 d refined, cancelled.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/f5w-refine-check.mts [outDir] [baseUrl]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { eclipticXYAu } = require("../../app/components/flight/launchWindowPlot.ts") as typeof import("../../app/components/flight/launchWindowPlot");

const [outDir = "docs/handoff/screenshots/f5w", base = "http://127.0.0.1:3002"] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });

type Row = { cellIndex: number; timeOfFlightDays: number; refinedC3: number; lambertC3: number; arrivalPositionResidualKm: number; sampleCount: number };
const validation = JSON.parse(readFileSync("docs/handoff/f5-refinement-worker-validation.json", "utf8")) as { rows: Row[] };
const grid = JSON.parse(readFileSync("app/components/flight/data/f5-launch-windows.json", "utf8")) as { timeOfFlightDays: number[]; departureUtc: string[] };
const nt = grid.timeOfFlightDays.length, CELL_W = 6, CELL_H = 12;

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleErrors: string[] = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
page.on("pageerror", (e) => consoleErrors.push(String(e)));
await page.goto(`${base}/flight/windows`, { waitUntil: "networkidle" });
await page.evaluate("globalThis.__name = (f) => f;");
await page.getByTestId("window-heatmap").waitFor();
await page.waitForTimeout(800);
await page.screenshot({ path: `${outDir}/after-initial.png` });

const readFills = () => page.evaluate(`[...document.querySelectorAll('[data-testid="window-heatmap"] g[shape-rendering="crispEdges"] rect')].map((r) => r.getAttribute("fill")).join("|")`) as Promise<string>;
const fillsBefore = await readFills();
const hitBox = (await page.getByTestId("window-heatmap-hit").boundingBox())!;
const clickCell = async (index: number) => {
  const d = Math.floor(index / nt), t = index % nt;
  await page.mouse.click(hitBox.x + (d + 0.5) * CELL_W, hitBox.y + (nt - 1 - t + 0.5) * CELL_H);
  await page.mouse.move(5, 5);
};
const phase = () => page.getByTestId("window-refine-state").getAttribute("data-phase");
/** phases seen while waiting for the request to settle */
const settle = async (timeoutMs = 180_000) => {
  const seen: string[] = [];
  const t0 = Date.now();
  for (;;) {
    const p = (await phase()) ?? "";
    if (seen[seen.length - 1] !== p) seen.push(p);
    if (p === "done" || p === "failed" || p === "cancelled" || Date.now() - t0 > timeoutMs) return { seen, ms: Date.now() - t0 };
    await page.waitForTimeout(50);
  }
};
type Got = { cellIndex: number; status: string; cacheHit: boolean; refinedC3: number; lambertC3: number; residualKm: number; samples: number; iterations: number; revision: string };
const sessionResults = () => page.evaluate(`globalThis.__windowRefinement.refined().map((r) => ({
  cellIndex: r.cellIndex, status: r.status, cacheHit: r.cacheHit, refinedC3: r.result.refinedDepartureC3Km2PerSec2,
  lambertC3: r.result.lambertDepartureC3Km2PerSec2, residualKm: r.result.arrivalPositionErrorKm,
  samples: r.result.trajectory.samples.length, iterations: r.result.correctionIterations, revision: r.kernelRevision }))`) as Promise<Got[]>;
const lastResult = () => page.evaluate(`(() => { const s = globalThis.__windowRefinement.state(); return s.phase === "done" ? { cellIndex: s.result.cellIndex, status: s.result.status, cacheHit: s.result.cacheHit, elapsedMs: s.elapsedMs } : s; })()`) as Promise<Record<string, unknown>>;

// 1. the three validated cells
const cells: Record<string, unknown>[] = [];
for (const row of validation.rows.slice().sort((a, b) => a.cellIndex - b.cellIndex)) {
  await clickCell(row.cellIndex);
  const { seen, ms } = await settle();
  const state = await lastResult();
  const got = (await sessionResults()).find((r) => r.cellIndex === row.cellIndex);
  const panel = (await page.getByTestId("window-refine-state").textContent()) ?? "";
  const shownC3 = await page.getByTestId("window-refined-c3").textContent().catch(() => null);
  const diff = got && {
    refinedC3: Math.abs(got.refinedC3 - row.refinedC3),
    lambertC3: Math.abs(got.lambertC3 - row.lambertC3),
    residualKm: Math.abs(got.residualKm - row.arrivalPositionResidualKm),
  };
  cells.push({
    cellIndex: row.cellIndex, timeOfFlightDays: row.timeOfFlightDays, phasesSeen: seen, waitMs: ms, state, got, expected: row, diff,
    shownC3, panelShowsC3: shownC3 === row.refinedC3.toFixed(3),
    ok: !!got && got.status === "converged" && seen.includes("done") && (seen.includes("computing") || seen.includes("queued"))
      && diff!.refinedC3 <= 1e-9 && diff!.lambertC3 <= 1e-9 && diff!.residualKm <= 1e-6 && got.samples === row.sampleCount
      && shownC3 === row.refinedC3.toFixed(3) && panel.includes("de440s"),
  });
  if (row.timeOfFlightDays === 320) {
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${outDir}/after-refined-320d.png` });
  }
}

// 2. the preview of the 320 d result (re-select it; this is a cache hit)
await clickCell(2530);
await settle();
const PREVIEW = 420, SPAN_AU = 1.75, pxPerAu = PREVIEW / 2 / SPAN_AU;
const toAu = (x: number, y: number) => [(x - PREVIEW / 2) / pxPerAu, (PREVIEW / 2 - y) / pxPerAu];
const parsePath = (d: string) => [...d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map((m) => toAu(Number(m[1]), Number(m[2])));
const drawn = parsePath(await page.getByTestId("window-transfer-path").getAttribute("d") ?? "");
const daily = await page.evaluate(`(() => {
  const r = globalThis.__windowRefinement.refined().find((x) => x.cellIndex === 2530);
  const s = r.result.trajectory.samples, t0 = s[0].tdb.secondsSinceJ2000;
  return s.filter((p, i) => i === s.length - 1 || Math.round(p.tdb.secondsSinceJ2000 - t0) % 86400 === 0).map((p) => [...p.pos]);
})()`) as number[][];
let maxPathErrAu = 0;
daily.forEach((pos, i) => {
  const [x, y] = eclipticXYAu(pos), q = drawn[i];
  maxPathErrAu = Math.max(maxPathErrAu, q ? Math.hypot(q[0]! - x, q[1]! - y) : Infinity);
});
const preview = {
  title: await page.getByTestId("window-preview-title").textContent(),
  dailyPoints: daily.length, drawnPoints: drawn.length, maxPathErrAu, maxPathErrKm: maxPathErrAu * 149_597_870.7,
  pathRoundingBoundAu: Math.SQRT2 * 0.005 / pxPerAu,
  noPlanetsNote: await page.getByTestId("window-no-planets").isVisible(),
  earthDot: await page.getByTestId("window-earth-now").count(), marsDot: await page.getByTestId("window-mars-now").count(),
  notRefinedNote: await page.getByTestId("window-not-refined").count(),
};
const previewOk = !!preview.title?.includes("worker 本次计算") && daily.length === 321 && drawn.length === daily.length
  && maxPathErrAu <= preview.pathRoundingBoundAu && preview.noPlanetsNote && preview.earthDot === 0 && preview.marsDot === 0 && preview.notRefinedNote === 0;

// 3. cache hit
await clickCell(2529);
const cacheSettle = await settle();
const cacheState = await lastResult();
const cache = { ...cacheSettle, state: cacheState, ok: cacheState.cacheHit === true && cacheState.cellIndex === 2529 };

// 4. cancel and replace
const before = (await sessionResults()).map((r) => r.cellIndex);
await clickCell(2532);
await page.getByTestId("window-refine-cancel").waitFor();
const phaseAtCancel = await phase();
await page.getByTestId("window-refine-cancel").click();
await page.waitForTimeout(8000);
await page.screenshot({ path: `${outDir}/after-cancelled.png` });
const cancel = {
  phaseAtCancel, phaseAfter8s: await phase(), state: await page.evaluate("globalThis.__windowRefinement.state()"),
  landed: (await sessionResults()).some((r) => r.cellIndex === 2532),
  panelC3: await page.getByTestId("window-refined-c3").count(),
  ok: false,
};
cancel.ok = phaseAtCancel === "computing" && cancel.phaseAfter8s === "cancelled" && !cancel.landed && cancel.panelC3 === 0;

await clickCell(2533);
await page.waitForTimeout(500);
const replacedPhase = await phase();
await clickCell(2534);
const replaceSettle = await settle();
const after = (await sessionResults()).map((r) => r.cellIndex);
const replace = {
  firstPhase: replacedPhase, ...replaceSettle, state: await lastResult(), cellsBefore: before, cellsAfter: after,
  ok: replacedPhase === "computing" && after.includes(2534) && !after.includes(2533) && !after.includes(2532),
};

// table column: refined values for the session's converged cells that are in the table
const tableRefined = await page.evaluate(`[...document.querySelectorAll('[data-testid="window-table-refined"]')].map((td) => td.textContent).filter((t) => t !== "—")`) as string[];

// 5. heatmap untouched
const fillsAfter = await readFills();
await browser.close();

const report = {
  page: `${base}/flight/windows`, viewport: "1440x900", cells, preview: { ...preview, ok: previewOk }, cache, cancel, replace, tableRefined,
  heatmapUnchanged: fillsBefore === fillsAfter, heatmapRects: fillsBefore.split("|").length, consoleErrors,
};
const pass = cells.every((c) => c.ok) && previewOk && cache.ok && cancel.ok && replace.ok && report.heatmapUnchanged && consoleErrors.length === 0;
writeFileSync(`${outDir}/f5w-refine-check.json`, JSON.stringify({ pass, ...report }, null, 2) + "\n");
console.log(JSON.stringify({ pass, ...report }, null, 2));
if (!pass) process.exitCode = 1;
