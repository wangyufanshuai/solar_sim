/**
 * Roadmap S8 ① and ②: pixel back-projection check of the two reference tabs of /flight/gr.
 *
 * The check does not import the page's helpers. It reads the fixtures from disk and rebuilds each
 * pixel map from what the page draws:
 *  - Cassini (#cassini): for every chart and zoom, the x and y maps come from the first and last
 *    axis tick lines (data-tick-x / data-tick-y; all other ticks must lie on that line). Every vertex
 *    of every curve is matched to its fixture row (data-first-index + vertex number) and projected
 *    through that map; vertices inside the plot must also cover every fixture row in the domain.
 *    The peak markers and the conjunction line are checked the same way.
 *  - Limb reference (#limb): the overview map centre is the drawn Sun, its scale is each elongation
 *    ring's radius / tan(ring angle); every star ring and dot is the fixture vector through a
 *    gnomonic projection written here (north up, east left). Each zoomed cell is checked with the
 *    scale from its scale bar and the centre definition (Sun, or the midpoint of the γ = 1 true and
 *    magnified directions), for both γ.
 * Pass: every error < 0.5 px (SVG user units, which are CSS px at the 560 px chart width used here);
 * the labels read exactly "258.4494 μs" and "1.751181073″" and match the fixture's own formatting.
 * Also saves screenshots of both tabs (desktop 1440×900 and phone 390×844), checks that the page
 * scrolls (it is its own scroll container) and that the phone layout has no horizontal overflow.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/s8-gr-pages-check.mts [baseUrl] [outDir]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "playwright";

const [base = "http://127.0.0.1:3003", outDir = "docs/screenshots/s8-gr"] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const TOL = 0.5;
type V3 = [number, number, number];
const cassini = JSON.parse(readFileSync("app/lib/flight/fixtures/cassini-shapiro-2002.json", "utf8"));
const limb = JSON.parse(readFileSync("app/lib/astro/fixtures/solar-deflection-reference.json", "utf8"));
const result: Record<string, unknown> = { base, tolerancePx: TOL };
let pass = true;
const fail = (msg: string) => { pass = false; console.log(`FAIL ${msg}`); };

// ---- independent maths -------------------------------------------------------------------------
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
function project(center: V3, pxPerTan: number, cx: number, cy: number, p: V3) {
  const c = unit(center);
  const east = unit([-c[1], c[0], 0]);
  const north: V3 = [c[1] * east[2] - c[2] * east[1], c[2] * east[0] - c[0] * east[2], c[0] * east[1] - c[1] * east[0]];
  const z = dot(p, c);
  return { x: cx - (dot(p, east) / z) * pxPerTan, y: cy - (dot(p, north) / z) * pxPerTan };
}
function fit(pairs: [number, number][]) {
  const [a, b] = [pairs[0]!, pairs[pairs.length - 1]!];
  const k = (b[1] - a[1]) / (b[0] - a[0]);
  const map = (v: number) => a[1] + (v - a[0]) * k;
  const tickErr = Math.max(...pairs.map(([v, p]) => Math.abs(map(v) - p)));
  return { map, tickErr };
}

/** Full-page screenshot: <main> is the scroll container (<body> is overflow: hidden), so it is
 * unrolled for the shot and restored afterwards. */
const UNROLL = (on: boolean) => `(() => { const m = document.querySelector("main"), d = document.documentElement, b = document.body;
  for (const [e, h] of [[m, "auto"], [d, "auto"], [b, "auto"]]) { e.style.height = ${on} ? h : ""; e.style.overflow = ${on} ? "visible" : ""; } })()`;
async function shot(page: Page, path: string) {
  await page.evaluate(UNROLL(true));
  await page.screenshot({ path, fullPage: true });
  await page.evaluate(UNROLL(false));
}

async function openTab(page: Page, id: string, testid: string) {
  await page.goto(`${base}/flight/gr#${id}`, { waitUntil: "load", timeout: 300_000 });
  await page.addStyleTag({ content: "nextjs-portal { display: none !important }" });
  await page.locator(`[data-testid="${testid}"] svg`).first().waitFor({ timeout: 120_000 });
  await page.waitForTimeout(500);
}

// evaluated from strings: tsx's name-keeping helper (__name) does not exist in the page
const READ_CHART = (testid: string) => `(() => {
  const svg = document.querySelector('[data-testid="${testid}"]');
  const num = (el, a) => Number(el.getAttribute(a));
  return {
    xt: Array.from(svg.querySelectorAll("line[data-tick-x]")).map((l) => [num(l, "data-tick-x"), num(l, "x1")]),
    yt: Array.from(svg.querySelectorAll("line[data-tick-y]")).map((l) => [num(l, "data-tick-y"), num(l, "y1")]),
    plot: (() => { const r = svg.querySelector("clipPath rect"); return [num(r, "x"), num(r, "x") + num(r, "width")]; })(),
    lines: Array.from(svg.querySelectorAll("polyline[data-series]")).map((p) => ({
      series: p.getAttribute("data-series"), first: num(p, "data-first-index"),
      pts: p.getAttribute("points").trim().split(/\\s+/).map((s) => s.split(",").map(Number)),
    })),
    conj: (() => { const l = svg.querySelector('[data-testid^="gr-cassini-conj-"]'); return l ? num(l, "x1") : null; })(),
    peak: Array.from(svg.querySelectorAll('[data-testid="gr-cassini-peak"] circle')).map((c) => [num(c, "cx"), num(c, "cy")]),
    rendered: svg.getBoundingClientRect().width,
  };
})()`;

const COL = { "delay-g1": [2, 1], "delay-g0": [3, 1], "y-g1": [4, 1e10], "y-g0": [5, 1e10] } as Record<string, [number, number]>;

async function checkCassini(page: Page) {
  const out: Record<string, unknown> = {};
  await openTab(page, "cassini", "gr-cassini");
  const days: number[] = cassini.samples.map((r: number[]) => r[0]);
  for (const zoom of ["all", "10", "2"]) {
    await page.click(`[data-testid="gr-cassini-zoom-${zoom}"]`);
    await page.waitForTimeout(400);
    for (const chart of ["delay", "y"]) {
      const m = (await page.evaluate(READ_CHART(`gr-cassini-${chart}`))) as {
        xt: [number, number][]; yt: [number, number][]; plot: [number, number]; conj: number | null;
        lines: { series: string; first: number; pts: number[][] }[]; peak: number[][]; rendered: number;
      };
      const fx = fit(m.xt), fy = fit(m.yt);
      // the x domain is where the plot edges map back to
      const inv = (p: number) => m.xt[0]![0] + (p - m.xt[0]![1]) * ((m.xt[m.xt.length - 1]![0] - m.xt[0]![0]) / (m.xt[m.xt.length - 1]![1] - m.xt[0]![1]));
      const d0 = inv(m.plot[0]), d1 = inv(m.plot[1]);
      // in the plot = within the SVG's 0.01 px coordinate rounding of the plot edges (the full view ends exactly on the first and last rows)
      const inPlot = (x: number) => x >= m.plot[0] - 0.011 && x <= m.plot[1] + 0.011;
      const expectedRows = days.filter((d) => inPlot(fx.map(d))).length;
      const series: Record<string, unknown> = {};
      for (const line of m.lines) {
        const [col, unitScale] = COL[line.series]!;
        let maxErr = 0, n = 0, worst = -1;
        line.pts.forEach(([x, y], k) => {
          const row = cassini.samples[line.first + k];
          if (!inPlot(fx.map(row[0]))) return;
          const e = Math.hypot(fx.map(row[0]) - x!, fy.map(row[col] * unitScale) - y!);
          n++;
          if (e > maxErr) { maxErr = e; worst = line.first + k; }
        });
        series[line.series] = { verticesInPlot: n, expectedRows, maxErrPx: maxErr, worstRow: worst };
        if (!(maxErr < TOL)) fail(`cassini ${zoom} ${line.series} max ${maxErr.toFixed(4)} px`);
        if (n !== expectedRows) fail(`cassini ${zoom} ${line.series} drew ${n} of ${expectedRows} rows`);
      }
      const extra: Record<string, number> = { tickFitErrX: fx.tickErr, tickFitErrY: fy.tickErr };
      if (fx.tickErr > TOL || fy.tickErr > TOL) fail(`cassini ${zoom} ${chart} ticks are not linear`);
      if (m.conj != null) { extra.conjErrPx = Math.abs(fx.map(0) - m.conj); if (extra.conjErrPx >= TOL) fail(`cassini ${zoom} conj line`); }
      if (chart === "delay" && m.peak.length === 2) {
        const pd = (cassini.peakDelay.tdbSeconds - cassini.conjunction.tdbSeconds) / 86400;
        extra.peakG1ErrPx = Math.hypot(fx.map(pd) - m.peak[0]![0]!, fy.map(cassini.peakDelay.gamma1Us) - m.peak[0]![1]!);
        extra.peakG0ErrPx = Math.hypot(fx.map(pd) - m.peak[1]![0]!, fy.map(cassini.peakDelay.gamma0Us) - m.peak[1]![1]!);
        if (extra.peakG1ErrPx >= TOL || extra.peakG0ErrPx >= TOL) fail(`cassini ${zoom} peak marker`);
      }
      out[`${zoom}/${chart}`] = { domainDays: [d0, d1], renderedWidthPx: m.rendered, ...extra, series };
    }
  }
  const label = (await page.locator('[data-testid="gr-cassini-peak-label"]').textContent())?.trim();
  const readout = (await page.locator('[data-testid="gr-cassini-peak-readout"]').textContent())?.trim();
  const want = `${cassini.peakDelay.gamma1Us.toFixed(4)} μs`;
  out.peakLabel = { label, readout, fixtureFormatted: want, literal: "258.4494 μs" };
  if (label !== "258.4494 μs" || label !== want || readout !== want) fail(`cassini peak label "${label}" / "${readout}"`);
  // screenshots: full range and the ±2 d zoom with the crosshair on the delay peak
  await page.click('[data-testid="gr-cassini-zoom-all"]');
  await page.waitForTimeout(300);
  await shot(page, `${outDir}/cassini-all-1440.png`);
  await page.click('[data-testid="gr-cassini-zoom-2"]');
  await page.waitForTimeout(300);
  const box = (await page.locator('[data-testid="gr-cassini-delay"]').boundingBox())!;
  const pd = (cassini.peakDelay.tdbSeconds - cassini.conjunction.tdbSeconds) / 86400;
  await page.mouse.move(box.x + (56 + ((pd + 2) / 4) * (560 - 56 - 16)) * (box.width / 560), box.y + box.height / 2);
  await page.waitForTimeout(300);
  await shot(page, `${outDir}/cassini-2d-hover-1440.png`);
  return out;
}

const READ_LIMB = `(() => {
  const num = (el, a) => Number(el.getAttribute(a));
  const field = document.querySelector('[data-testid="gr-limb-field"]');
  const sun = field.querySelector('[data-testid="gr-limb-sun"]');
  const cells = Array.from(document.querySelectorAll('[data-testid^="gr-limb-cell-"]')).map((svg) => {
    const bar = svg.querySelector("[data-scale-arcsec]");
    return {
      id: svg.getAttribute("data-testid").slice("gr-limb-cell-".length), half: num(svg, "width") / 2,
      barArcsec: num(bar, "data-scale-arcsec"), barPx: num(bar, "x2") - num(bar, "x1"),
      marks: Array.from(svg.querySelectorAll("circle[data-kind]")).map((c) => ({ kind: c.getAttribute("data-kind"), gamma: c.getAttribute("data-gamma"), x: num(c, "cx"), y: num(c, "cy"), r: num(c, "r") })),
    };
  });
  return {
    sun: [num(sun, "cx"), num(sun, "cy"), num(sun, "r")],
    rings: Array.from(field.querySelectorAll("circle[data-elongation-deg]")).map((c) => [num(c, "data-elongation-deg"), num(c, "r")]),
    marks: Array.from(field.querySelectorAll("circle[data-kind]")).map((c) => ({ row: c.getAttribute("data-star-row"), kind: c.getAttribute("data-kind"), gamma: c.getAttribute("data-gamma"), x: num(c, "cx"), y: num(c, "cy") })),
    cells,
  };
})()`;

async function checkLimb(page: Page) {
  const out: Record<string, unknown> = {};
  await openTab(page, "limb", "gr-limb");
  const sunDir = limb.sunDirectionIcrf as V3;
  const DEG = Math.PI / 180, AS = DEG / 3600;
  const byRow = new Map<string, any>(limb.stars.map((s: any) => [String(s.catalogRow), s]));
  for (const gamma of [1, 0]) {
    await page.click(`[data-testid="gr-limb-gamma-${gamma}"]`);
    await page.waitForTimeout(300);
    const m = (await page.evaluate(READ_LIMB)) as {
      sun: number[]; rings: [number, number][]; marks: { row: string | null; kind: string; gamma: string | null; x: number; y: number }[];
      cells: { id: string; half: number; barArcsec: number; barPx: number; marks: { kind: string; gamma: string | null; x: number; y: number; r: number }[] }[];
    };
    const scales = m.rings.map(([deg, r]) => r / Math.tan(deg * DEG));
    const pxPerTan = scales.reduce((a, b) => a + b, 0) / scales.length;
    const ringSpread = Math.max(...m.rings.map(([deg, r]) => Math.abs(pxPerTan * Math.tan(deg * DEG) - r)));
    const sunRErr = Math.abs(pxPerTan * Math.tan(limb.solarAngularRadiusRad) - m.sun[2]!);
    let maxErr = 0, n = 0;
    for (const mk of m.marks) {
      let dir: V3;
      if (mk.kind === "limb-magnified") dir = limb.limb[mk.gamma === "1" ? "gr" : "newtonian"].magnifiedDirectionIcrf;
      else {
        const s = byRow.get(mk.row!);
        dir = mk.kind === "true" ? s.gr.trueDirectionIcrf : s[mk.gamma === "1" ? "gr" : "newtonian"].magnifiedDirectionIcrf;
        if (mk.kind === "magnified" && Number(mk.gamma) !== gamma) fail(`limb overview dot drawn for γ ${mk.gamma} while γ ${gamma} is selected`);
      }
      const e = project(sunDir, pxPerTan, m.sun[0]!, m.sun[1]!, dir);
      maxErr = Math.max(maxErr, Math.hypot(e.x - mk.x, e.y - mk.y));
      n++;
    }
    if (n !== 21) fail(`limb overview has ${n} marks (want 10 rings + 10 dots + 1 limb dot)`);
    if (!(maxErr < TOL) || ringSpread >= TOL || sunRErr >= TOL) fail(`limb overview γ ${gamma}: ${maxErr.toFixed(4)} px, rings ${ringSpread.toFixed(4)}, sun r ${sunRErr.toFixed(4)}`);
    // cells
    let cellMax = 0, cellMarks = 0;
    for (const c of m.cells) {
      const cellPxPerTan = c.barPx / Math.tan(c.barArcsec * AS);
      const rays = c.id === "limb" ? limb.limb : byRow.get(c.id);
      const center: V3 = c.id === "limb" ? sunDir : unit([0, 1, 2].map((i) => rays.gr.trueDirectionIcrf[i] + rays.gr.magnifiedDirectionIcrf[i]) as V3);
      for (const mk of c.marks) {
        let dir: V3;
        if (mk.kind === "sun") dir = sunDir;
        else if (mk.kind === "true") dir = rays.gr.trueDirectionIcrf;
        else dir = rays[mk.gamma === "1" ? "gr" : "newtonian"].magnifiedDirectionIcrf;
        const e = project(center, cellPxPerTan, c.half, c.half, dir);
        const err = Math.hypot(e.x - mk.x, e.y - mk.y);
        if (mk.kind === "sun") {
          const rErr = Math.abs(cellPxPerTan * Math.tan(limb.solarAngularRadiusRad) - mk.r);
          cellMax = Math.max(cellMax, rErr);
        }
        cellMax = Math.max(cellMax, err);
        cellMarks++;
      }
    }
    if (m.cells.length !== 11) fail(`limb has ${m.cells.length} cells (want 11)`);
    if (!(cellMax < TOL)) fail(`limb cells γ ${gamma}: ${cellMax.toFixed(4)} px`);
    out[`gamma${gamma}`] = { overviewMarks: n, overviewMaxErrPx: maxErr, ringFitSpreadPx: ringSpread, sunRadiusErrPx: sunRErr, cells: m.cells.length, cellMarks, cellMaxErrPx: cellMax };
    console.log(`limb γ ${gamma}: overview ${n} marks max ${maxErr.toFixed(4)} px; cells ${m.cells.length} (${cellMarks} marks) max ${cellMax.toFixed(4)} px`);
    await shot(page, `${outDir}/limb-gamma${gamma}-1440.png`);
  }
  const v1 = (await page.locator('[data-testid="gr-limb-ref-value"]').textContent())?.trim();
  const v0 = (await page.locator('[data-testid="gr-limb-ref-value0"]').textContent())?.trim();
  out.limbLabel = { gamma1: v1, gamma0: v0, fixtureFormatted: `${limb.limb.gr.deflectionArcsec.toFixed(9)}″` };
  if (v1 !== "1.751181073″" || v1 !== `${limb.limb.gr.deflectionArcsec.toFixed(9)}″`) fail(`limb label "${v1}"`);
  if (v0 !== "0.875590536″" || v0 !== `${limb.limb.newtonian.deflectionArcsec.toFixed(9)}″`) fail(`limb γ0 label "${v0}"`);
  return out;
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await desk.newPage();
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
result.cassini = await checkCassini(page);
for (const [k, v] of Object.entries(result.cassini as Record<string, any>)) {
  if (v?.series) console.log(`cassini ${k}: ${Object.entries(v.series).map(([s, r]: [string, any]) => `${s} ${r.verticesInPlot}/${r.expectedRows} max ${r.maxErrPx.toFixed(4)} px`).join(", ")}`);
}
console.log(`cassini peak label: ${JSON.stringify((result.cassini as any).peakLabel)}`);
result.limb = await checkLimb(page);
console.log(`limb label: ${JSON.stringify((result.limb as any).limbLabel)}`);
await desk.close();

const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const pp = await phone.newPage();
pp.on("pageerror", (e) => errors.push(String(e)));
for (const [id, testid] of [["cassini", "gr-cassini"], ["limb", "gr-limb"]] as const) {
  await openTab(pp, id, testid);
  // <body> is overflow: hidden in the atlas layout; the page scrolls inside <main>
  const overflow = (await pp.evaluate(`Math.max(document.documentElement.scrollWidth - innerWidth, (() => { const m = document.querySelector("main"); return m.scrollWidth - m.clientWidth; })())`)) as number;
  // the end of the tab must be reachable: scroll <main> to the bottom and see that it moved
  const scroll = (await pp.evaluate(`(() => { const m = document.querySelector("main"); m.scrollTop = 1e7; const r = { scrollTop: m.scrollTop, scrollHeight: m.scrollHeight, clientHeight: m.clientHeight }; m.scrollTop = 0; return r; })()`)) as { scrollTop: number; scrollHeight: number; clientHeight: number };
  const reachable = scroll.scrollHeight <= scroll.clientHeight || scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 1;
  (result as any)[`phone-${id}`] = { horizontalOverflowPx: overflow, ...scroll, bottomReachable: reachable };
  if (overflow > 0) fail(`phone ${id} overflows by ${overflow} px`);
  if (!reachable) fail(`phone ${id}: the bottom of the tab cannot be scrolled to`);
  await shot(pp, `${outDir}/${id}-390.png`);
}
await phone.close();
await browser.close();
result.pageErrors = errors;
if (errors.length) fail(`page errors: ${errors.join(" | ").slice(0, 400)}`);
result.pass = pass;
writeFileSync(`${outDir}/s8-gr-pages-check.json`, JSON.stringify(result, null, 2) + "\n");
console.log(pass ? "PASS" : "FAIL");
if (!pass) process.exitCode = 1;
