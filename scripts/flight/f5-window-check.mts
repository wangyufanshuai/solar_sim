/**
 * Roadmap F5-v evidence: /flight/windows checked against Codex's F5 files, in headless Edge/Chromium.
 *
 * 1. Heatmap: one rect per grid cell (131 × 33); every fill equals c3Color() of the C3 read straight
 *    from docs/handoff/f5-earth-mars-grid.json (unsolved cells must use the hatch pattern); the white
 *    ring sits on the grid file's `best` cell.
 * 2. Hover over the best cell and over one other cell: the tooltip shows that cell's C3 / v∞.
 * 3. Click a non-best cell: orange ring on it, the "no refined trajectory" note appears. Since F5-w the
 *    click also starts a refinement; it is cancelled at once so the preview stays the best cell's
 *    precomputed transfer for step 4 (scripts/flight/f5w-refine-check.mts covers refinement).
 * 4. Transfer preview: the drawn path, parsed back to AU, against the refined trajectory samples
 *    (eclipticXYAu of each sample; the only allowed difference is the 0.01 px rounding of the path);
 *    the slider at mid-transfer moves the craft / Earth / Mars dots to the projected sample positions.
 * Screenshots: initial page, hover tooltip, non-best selection, slider at mid-transfer.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/f5-window-check.mts [outDir] [baseUrl]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { c3Color, eclipticXYAu } = require("../../app/components/flight/launchWindowPlot.ts") as typeof import("../../app/components/flight/launchWindowPlot");

const [outDir = "docs/handoff/screenshots/f5", base = "http://127.0.0.1:3002"] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });

type SrcCell = { departureUtc: string; timeOfFlightDays: number; status: string; c3Km2PerSec2?: number; departureVInfKmPerSec?: number; arrivalVInfKmPerSec?: number };
const src = JSON.parse(readFileSync("docs/handoff/f5-earth-mars-grid.json", "utf8")) as { best: SrcCell; grid: { cells: SrcCell[] } };
const tr = JSON.parse(readFileSync("app/components/flight/data/f5-earth-mars-transfer.json", "utf8")) as { craft: { posKm: number[][] }; earthAtCraftEpochs: number[][]; marsAtCraftEpochs: number[][] };
const deps = [...new Set(src.grid.cells.map((c) => c.departureUtc))].sort();
const tofs = [...new Set(src.grid.cells.map((c) => c.timeOfFlightDays))].sort((a, b) => a - b);
const nd = deps.length, nt = tofs.length, CELL_W = 6, CELL_H = 12, H = nt * CELL_H;
const cellAt = (d: number, t: number) => src.grid.cells.find((c) => c.departureUtc === deps[d] && c.timeOfFlightDays === tofs[t])!;

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleErrors: string[] = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
page.on("pageerror", (e) => consoleErrors.push(String(e)));
await page.goto(`${base}/flight/windows`, { waitUntil: "networkidle" });
await page.evaluate("globalThis.__name = (f) => f;");
await page.getByTestId("window-heatmap").waitFor();
await page.waitForTimeout(800);
await page.screenshot({ path: `${outDir}/windows-initial.png` });

// 1. fills and best ring
const fills = await page.evaluate(`[...document.querySelectorAll('[data-testid="window-heatmap"] g[shape-rendering="crispEdges"] rect')].map((r) => [Number(r.getAttribute("x")), Number(r.getAttribute("y")), r.getAttribute("fill")])`) as [number, number, string][];
let fillMismatch = 0, posMismatch = 0, hatched = 0;
const expectedHatched = src.grid.cells.filter((c) => c.status !== "ok").length;
fills.forEach(([x, y, fill], k) => {
  const d = Math.floor(k / nt), t = k % nt, c = cellAt(d, t);
  if (x !== d * CELL_W || y !== H - (t + 1) * CELL_H) posMismatch++;
  const want = c.status === "ok" ? c3Color(c.c3Km2PerSec2!) : "url(#no-solution)";
  if (fill === "url(#no-solution)") hatched++;
  if (fill !== want) fillMismatch++;
});
const bestD = deps.indexOf(src.best.departureUtc), bestT = tofs.indexOf(src.best.timeOfFlightDays);
const ringBox = await page.getByTestId("window-best").evaluate((r) => [Number(r.getAttribute("x")), Number(r.getAttribute("y"))]) as [number, number];
const bestRingOk = ringBox[0] === bestD * CELL_W - 2 && ringBox[1] === H - (bestT + 1) * CELL_H - 2;

// 2. hover tooltip
const hit = page.getByTestId("window-heatmap-hit");
const hitBox = (await hit.boundingBox())!;
const cellCentre = (d: number, t: number) => ({ x: hitBox.x + (d + 0.5) * CELL_W, y: hitBox.y + (nt - 1 - t + 0.5) * CELL_H });
const hoverText = async (d: number, t: number) => {
  const p = cellCentre(d, t);
  await page.mouse.move(p.x, p.y);
  await page.getByTestId("window-tooltip").waitFor();
  return (await page.getByTestId("window-tooltip").textContent()) ?? "";
};
const cellNumbers = (c: SrcCell) => [c.c3Km2PerSec2!, c.departureVInfKmPerSec!, c.arrivalVInfKmPerSec!].map((v) => v.toFixed(3));
const bestTip = await hoverText(bestD, bestT);
await page.screenshot({ path: `${outDir}/windows-hover-best.png` });
const otherD = 20, otherT = 5, other = cellAt(otherD, otherT);
const otherTip = await hoverText(otherD, otherT);
const hover = {
  best: { text: bestTip, ok: cellNumbers(src.best).every((s) => bestTip.includes(s)) && bestTip.includes(src.best.departureUtc.slice(0, 10)) },
  other: { cell: [other.departureUtc, other.timeOfFlightDays], text: otherTip, ok: cellNumbers(other).every((s) => otherTip.includes(s)) && otherTip.includes(other.departureUtc.slice(0, 10)) },
};

// 3. click a non-best cell
const p = cellCentre(otherD, otherT);
await page.mouse.click(p.x, p.y);
await page.mouse.move(5, 5);
await page.getByTestId("window-refine-cancel").click();
await page.waitForTimeout(300);
const selRing = await page.getByTestId("window-selected").evaluate((r) => [Number(r.getAttribute("x")), Number(r.getAttribute("y"))]) as [number, number];
const selectedText = (await page.getByTestId("window-selected-text").textContent()) ?? "";
const selection = {
  ringOk: selRing[0] === otherD * CELL_W - 2 && selRing[1] === H - (otherT + 1) * CELL_H - 2,
  textOk: cellNumbers(other).every((s) => selectedText.includes(s)),
  notRefinedShown: await page.getByTestId("window-not-refined").isVisible(),
};
await page.screenshot({ path: `${outDir}/windows-selected-other.png` });

// 4. transfer path against the refined samples
const PREVIEW = 420, SPAN_AU = 1.75, pxPerAu = PREVIEW / 2 / SPAN_AU;
const toAu = (x: number, y: number) => [(x - PREVIEW / 2) / pxPerAu, (PREVIEW / 2 - y) / pxPerAu];
const parsePath = (d: string) => [...d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map((m) => toAu(Number(m[1]), Number(m[2])));
const drawn = parsePath(await page.getByTestId("window-transfer-path").getAttribute("d") ?? "");
let maxPathErrAu = 0;
tr.craft.posKm.forEach((pos, i) => {
  const [x, y] = eclipticXYAu(pos), q = drawn[i];
  maxPathErrAu = Math.max(maxPathErrAu, q ? Math.hypot(q[0]! - x, q[1]! - y) : Infinity);
});
const mid = Math.floor((tr.craft.posKm.length - 1) / 2);
await page.getByLabel("转移时间", { exact: true }).evaluate((el, v) => {
  const input = el as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, v);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}, String(mid));
await page.waitForTimeout(300);
const dotErrPx = async (testid: string, pos: number[]) => {
  const [cx, cy] = await page.getByTestId(testid).evaluate((c) => [Number(c.getAttribute("cx")), Number(c.getAttribute("cy"))]) as [number, number];
  const [x, y] = eclipticXYAu(pos);
  return Math.hypot(cx - (PREVIEW / 2 + x * pxPerAu), cy - (PREVIEW / 2 - y * pxPerAu));
};
const slider = {
  index: mid,
  dayLabel: await page.getByTestId("window-day").textContent(),
  flownPoints: parsePath(await page.getByTestId("window-transfer-path").getAttribute("d") ?? "").length,
  craftDotErrPx: await dotErrPx("window-craft-now", tr.craft.posKm[mid]!),
  earthDotErrPx: await dotErrPx("window-earth-now", tr.earthAtCraftEpochs[mid]!),
  marsDotErrPx: await dotErrPx("window-mars-now", tr.marsAtCraftEpochs[mid]!),
};
await page.screenshot({ path: `${outDir}/windows-slider-mid.png` });
await browser.close();

const report = {
  page: `${base}/flight/windows`, viewport: "1440x900",
  heatmap: { rects: fills.length, expected: nd * nt, positionMismatches: posMismatch, fillMismatches: fillMismatch, hatched, expectedHatched, bestRingOk, best: [src.best.departureUtc, src.best.timeOfFlightDays, src.best.c3Km2PerSec2] },
  hover, selection,
  transfer: { samples: tr.craft.posKm.length, drawnPoints: drawn.length, maxPathErrAu, maxPathErrKm: maxPathErrAu * 149_597_870.7, pathRoundingBoundAu: Math.SQRT2 * 0.005 / pxPerAu },
  slider, consoleErrors,
};
const pass = fills.length === nd * nt && posMismatch === 0 && fillMismatch === 0 && hatched === expectedHatched && bestRingOk
  && hover.best.ok && hover.other.ok && selection.ringOk && selection.textOk && selection.notRefinedShown
  && drawn.length === tr.craft.posKm.length && maxPathErrAu <= report.transfer.pathRoundingBoundAu
  && slider.flownPoints === mid + 1 && Math.max(slider.craftDotErrPx, slider.earthDotErrPx, slider.marsDotErrPx) < 1e-9 && consoleErrors.length === 0;
writeFileSync(`${outDir}/f5-window-check.json`, JSON.stringify({ pass, ...report }, null, 2) + "\n");
console.log(JSON.stringify({ pass, ...report }, null, 2));
if (!pass) process.exitCode = 1;
