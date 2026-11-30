/**
 * Roadmap X2-v (step 3) acceptance: the Hanhai 10,000-year replay on /fiction/signals, headless
 * Edge/Chromium at 1440×900. Usage: npx tsx scripts/fiction/x2v-climate-check.mts [outJson] [base]
 *
 * Expected values are computed here, not read back from the page's helpers:
 * - climate: hourglass-climate.json read directly; the node for t is the one at floor(t / 2) · 2 years
 *   (uniform 2-year nodes, "latest node at or before t"), indexed in the full series, which since
 *   X2-d starts at -3,670 years; curves are checked over the replay window 0..10,000 years; the
 *   receiver's band is the agent's latitudeBandIndex;
 * - civilization state: Codex's loadHanhaiCivilizationDemo() run in Node (the rule engine is the
 *   reference); the frame for t is the latest snapshot with time ≤ t;
 * - predictability: hourglass-predictability.json read directly (fine runs).
 * Checks
 * 1. Same t everywhere: for several t the bottom readout and the HUD climate rows equal the expected
 *    node, temperature, irradiance, frame, energy, water and action exactly.
 * 2. Cursor: its x equals plotLeft + (t − t0) / (t1 − t0) · plotWidth (< 0.01 px), from the SVG's
 *    own data attributes.
 * 3. Curves: each path (band temperature, three irradiances, energy, water) is parsed and compared
 *    vertex by vertex with an M4 selection rebuilt here from the data (per pixel column: first, min,
 *    max, last sample), mapped with the row's domain (linear, or log10 for irradiance); ≤ 0.005 px
 *    (2-decimal path). So no node is outside the stroke and no drawn vertex is invented.
 * 4. Horizon chart: each bar's P10 / median / P90 equal the fixture summary and sit at
 *    left + log10(v / 10) / 4 · (right − left) (< 0.01 px); the crossed counts at t equal the number
 *    of directions whose 1 AU crossing ≤ t.
 * 5. Wavefront list: the HUD lists exactly the emissions with 0 < t − t_emit ≤ 30 ly.
 * 6. Seed replay: "重跑" in the browser reproduces every frame hash of the fixture (5,001 frames).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "playwright";

const [outJson = "docs/handoff/screenshots/x2v/x2v-climate-check.json", base = "http://127.0.0.1:3002"] = process.argv.slice(2);
const climate = JSON.parse(readFileSync("app/lib/fiction/fixtures/hourglass-climate.json", "utf8"));
const horizon = JSON.parse(readFileSync("app/lib/fiction/fixtures/hourglass-predictability.json", "utf8"));
const mod: any = await import("../../app/lib/fiction/sim/fictionCivilizationReplay");
const { loadHanhaiCivilizationDemo } = mod.loadHanhaiCivilizationDemo ? mod : mod.default;
const replay = await loadHanhaiCivilizationDemo();
const RECEIVER = "fiction:civ/receiver";
const band: number = replay.agents.find((a: any) => a.id === RECEIVER).latitudeBandIndex;
const step: number = climate.nodeStepJulianYears;
// since X2-d the climate series starts in the history (-3,670 years); the panel draws the replay
// window, while node indices (engine state and readout) count from the series' first node
const replayT0: number = replay.snapshots[0].timeJulianYears, replayT1: number = replay.snapshots.at(-1).timeJulianYears;
const nodeOffset: number = climate.nodes.findIndex((n: any) => n.elapsedJulianYears === replayT0);
const windowNodes: any[] = climate.nodes.filter((n: any) => n.elapsedJulianYears >= replayT0 && n.elapsedJulianYears <= replayT1);

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.addInitScript("globalThis.__name = (f) => f;");
await page.goto(`${base}/fiction/signals`, { waitUntil: "load" });
await page.waitForFunction("globalThis.__fictionSignals?.ready?.()", undefined, { timeout: 120_000 });
await page.evaluate("globalThis.__fictionSignals.setDataset('hanhai')");
await page.waitForFunction("(() => { const s = globalThis.__fictionSignals?.state?.(); return s?.dataset === 'hanhai' && s?.ready === true && !!document.querySelector('[data-testid=hanhai-svg]'); })()", undefined, { timeout: 120_000 });
const settle = (p: Page) => p.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 150))))");
const attrs = (sel: string) => page.evaluate((s) => { const e = document.querySelector(s) as HTMLElement | SVGElement | null; return e ? { ...(e as HTMLElement).dataset } : null; }, sel);

// 1, 2, 4, 5 at several times
const times = [0, 1, 11.3, 13.3, 999.99, 2600, 2601.9, 7777.7, 10000];
const t0 = replayT0, t1 = replayT1;
const runs = horizon.runs.filter((r: any) => r.tolerance === "fine");
const perTime: any[] = [];
let worstCursor = 0, worstBar = 0;
for (const t of times) {
  await page.evaluate((x) => (globalThis as any).__fictionSignals.setT(x), t);
  await settle(page);
  const ro = (await attrs("[data-testid=hanhai-readout]"))!;
  const hud = await attrs("[data-testid=civ-climate]");
  const node = nodeOffset + Math.min(Math.floor((t - t0) / step + 1e-9), windowNodes.length - 1);
  const n = climate.nodes[node];
  let k = 0;
  while (k + 1 < replay.snapshots.length && replay.snapshots[k + 1].timeJulianYears <= t) k++;
  const st = replay.snapshots[k].states.find((s: any) => s.id === RECEIVER);
  const climateOk = Number(ro.node) === node && Number(ro.nodeTime) === n.elapsedJulianYears && Number(ro.temperature) === n.temperatureK[band] &&
    ro.irradiance === n.irradianceWm2ByStar.join(",") && hud !== null && Number(hud.node) === node && Number(hud.temperature) === n.temperatureK[band];
  const stateOk = Number(ro.frame) === k && Number(ro.energy) === st.energy && Number(ro.water) === st.water && ro.action === (st.action ?? "");
  const svg = (await attrs("[data-testid=hanhai-svg]"))!;
  const cursor = (await attrs("[data-testid=hanhai-cursor]"))!;
  const expX = Number(svg.plotLeft) + ((t - t0) / (t1 - t0)) * Number(svg.plotWidth);
  worstCursor = Math.max(worstCursor, Math.abs(Number(cursor.x) - expX));
  // 4. horizon
  const hsvg = (await attrs("[data-testid=horizon-svg]"))!;
  const L = Number(hsvg.left), R = Number(hsvg.right);
  const lx = (v: number) => L + (Math.log10(v / 10) / 4) * (R - L);
  let barsOk = true;
  for (let i = 0; i < horizon.initialErrorAu.length; i++) {
    const run = runs.find((r: any) => r.initialErrorAu === horizon.initialErrorAu[i]);
    for (const th of [0.1, 1]) {
      const key = th === 1 ? "1.0" : "0.1";
      const b = (await attrs(`[data-testid="horizon-bar-${i}-${th}"]`))!;
      const s = run.summary;
      if (Number(b.p10) !== s.p10YearsByThreshold[key] || Number(b.median) !== s.medianYearsByThreshold[key] || Number(b.p90) !== s.p90YearsByThreshold[key]) barsOk = false;
      worstBar = Math.max(worstBar, Math.abs(Number(b.x10) - lx(s.p10YearsByThreshold[key])), Math.abs(Number(b.xmed) - lx(s.medianYearsByThreshold[key])), Math.abs(Number(b.x90) - lx(s.p90YearsByThreshold[key])));
    }
  }
  const crossed = await page.evaluate(() => [...document.querySelectorAll("[data-testid=horizon-crossed] [data-error]")].map((e) => [Number((e as HTMLElement).dataset.error), Number((e as HTMLElement).dataset.crossed)]));
  const crossedOk = crossed.every(([e, c]) => {
    const run = runs.find((r: any) => r.initialErrorAu === e);
    return c === run.passages.filter((p: any) => p.firstCrossingYearsByThreshold["1.0"] !== null && p.firstCrossingYearsByThreshold["1.0"] <= t).length;
  }) && crossed.length === horizon.initialErrorAu.length;
  // 5. wavefront list
  const listed = await page.evaluate(() => document.querySelectorAll("[data-testid^=signals-front-]").length);
  const expectedListed = replay.signalReplay.emissions.filter((e: any) => { const r = t - e.emittedAtJulianYears; return r > 0 && r <= 30; }).length;
  perTime.push({ t, node, frame: k, climateOk, stateOk, barsOk, crossedOk, crossed, listed, expectedListed, listOk: listed === expectedListed });
}

// 3. curves
const curveCheck = await page.evaluate(() => {
  const svg = document.querySelector("[data-testid=hanhai-svg]") as SVGSVGElement;
  const paths = [...svg.querySelectorAll("path[data-testid^=hanhai-line-]")].map((p) => ({
    id: (p as SVGPathElement).dataset.testid!, d: p.getAttribute("d")!, ...(p as SVGPathElement).dataset,
  }));
  return { left: Number(svg.dataset.plotLeft), width: Number(svg.dataset.plotWidth), paths };
});
const series: Record<string, { xs: number[]; ys: number[]; log: boolean }> = {
  "hanhai-line-temp": { xs: windowNodes.map((n: any) => n.elapsedJulianYears), ys: windowNodes.map((n: any) => n.temperatureK[band]), log: false },
  "hanhai-line-energy": { xs: replay.snapshots.map((s: any) => s.timeJulianYears), ys: replay.snapshots.map((s: any) => s.states.find((x: any) => x.id === RECEIVER).energy), log: false },
  "hanhai-line-water": { xs: replay.snapshots.map((s: any) => s.timeJulianYears), ys: replay.snapshots.map((s: any) => s.states.find((x: any) => x.id === RECEIVER).water), log: false },
};
climate.starIds.forEach((_: string, k: number) => {
  series[`hanhai-line-irr-${k}`] = { xs: windowNodes.map((n: any) => n.elapsedJulianYears), ys: windowNodes.map((n: any) => n.irradianceWm2ByStar[k]), log: true };
});
const curves: any[] = [];
for (const p of curveCheck.paths) {
  const ref = series[p.id];
  if (!ref) continue;
  const y0 = Number(p.y0), y1 = Number(p.y1), top = Number(p.top), h = Number(p.height);
  const f = (v: number) => (ref.log ? Math.log10(Math.max(v, y0)) : v);
  const fy = (v: number) => top + h - ((f(v) - f(y0)) / (f(y1) - f(y0))) * h;
  // same arithmetic as a linear map r0 + (x − d0)·k, so a sample on a column boundary is binned identically
  const kx = curveCheck.width / (t1 - t0);
  const fx = (x: number) => curveCheck.left + (x - t0) * kx;
  const pts = [...p.d.matchAll(/[ML]([-\d.]+) ([-\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  // independent M4: per pixel column the samples with the column's min and max value, plus its first and last
  const cols = new Map<number, number[]>();
  ref.xs.forEach((x, i) => { const c = Math.floor(fx(x)); const a = cols.get(c); if (a) a.push(i); else cols.set(c, [i]); });
  const keep: number[] = [];
  let colMinMaxOk = true;
  for (const idx of [...cols.values()]) {
    let lo = idx[0]!, hi = idx[0]!;
    for (const i of idx) { if (ref.ys[i]! < ref.ys[lo]!) lo = i; if (ref.ys[i]! > ref.ys[hi]!) hi = i; }
    keep.push(...[...new Set([idx[0]!, lo, hi, idx.at(-1)!])].sort((a, b) => a - b));
    // the kept set reaches the column's true extremes
    const vals = idx.map((i) => ref.ys[i]!);
    if (ref.ys[lo] !== Math.min(...vals) || ref.ys[hi] !== Math.max(...vals)) colMinMaxOk = false;
  }
  // the path is written with 2 decimals, so each vertex may differ by ≤ 0.005 px
  let worst = 0;
  const sameCount = keep.length === pts.length;
  if (sameCount) keep.forEach((i, n) => { worst = Math.max(worst, Math.abs(pts[n]![0]! - fx(ref.xs[i]!)), Math.abs(pts[n]![1]! - fy(ref.ys[i]!))); });
  curves.push({ id: p.id, points: pts.length, expectedPoints: keep.length, samples: ref.xs.length, columns: cols.size, sameCount, colMinMaxOk, maxDeviationPx: sameCount ? worst : null });
}

// 6. seed replay
await page.click("[data-testid=civ-rerun]");
await page.waitForFunction("document.querySelector('[data-testid=civ-compare]')?.dataset.allMatch !== ''", undefined, { timeout: 120_000 });
const rerun = await page.evaluate(() => ({
  allMatch: (document.querySelector("[data-testid=civ-compare]") as HTMLElement).dataset.allMatch,
  text: document.querySelector("[data-testid=civ-compare]")!.textContent, hash: document.querySelector("[data-testid=civ-final-hash]")!.textContent,
  source: document.querySelector("[data-testid=civ-run-source]")!.textContent,
}));
await browser.close();

const result = {
  base, viewport: "1440x900", band, climateNodes: climate.nodes.length, nodeOffset, frames: replay.snapshots.length, fixtureFinalHash: replay.snapshots.at(-1).stateHashAfter,
  perTime, cursorMaxErrorPx: worstCursor, horizonMaxErrorPx: worstBar, curves, rerun, errors,
  ok: perTime.every((x) => x.climateOk && x.stateOk && x.barsOk && x.crossedOk && x.listOk) && worstCursor < 0.01 && worstBar < 0.01 &&
    curves.length === 6 && curves.every((c) => c.sameCount && c.colMinMaxOk && c.maxDeviationPx !== null && c.maxDeviationPx <= 0.0051) &&
    rerun.allMatch === "true" && rerun.hash === replay.snapshots.at(-1).stateHashAfter && errors.length === 0,
};
writeFileSync(outJson, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ ok: result.ok, cursorMaxErrorPx: worstCursor, horizonMaxErrorPx: worstBar, curves: curves.map((c) => [c.id, c.points, c.expectedPoints, c.maxDeviationPx]), rerun, perTime: perTime.map((x) => [x.t, x.climateOk, x.stateOk, x.barsOk, x.crossedOk, x.listOk]), errors }));
