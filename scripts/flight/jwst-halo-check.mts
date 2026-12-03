/**
 * F9 acceptance: node --import tsx scripts/flight/jwst-halo-check.mts <outDir> <baseUrl>
 * PW_CHANNEL selects Chromium / msedge as in adjacent checks. Requires a running site.
 * Reads the frozen comparison fixture independently; browser probes are structured closures
 * compatible with production CSP. Screenshots toggle only the reference line, in a fixed frame.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import type { JwstHaloData } from "../../app/lib/flight/jwstHaloData";

const [outDir, baseUrl] = process.argv.slice(2);
assert.ok(outDir && baseUrl, "Usage: node --import tsx scripts/flight/jwst-halo-check.mts <outDir> <baseUrl>");
mkdirSync(outDir, { recursive: true });
const fixture = readFileSync(new URL("../../app/lib/flight/fixtures/jwst-l2-reference.json", import.meta.url));
const data = JSON.parse(fixture.toString("utf8")) as JwstHaloData;
const rows = data.comparison.nodes;
const residualMaxKm = Math.ceil(data.comparison.maxErrorKm / 50_000) * 50_000;
const report = {
  generated: "scripts/flight/jwst-halo-check.mts", baseUrl,
  fixtureSha256: createHash("sha256").update(fixture).digest("hex"),
  pass: false, results: [] as Record<string, unknown>[], error: null as string | null,
};
// Date is used for Gregorian label arithmetic only; these seconds remain on the TDB scale.
const tdbLabel = (i: number) => new Date(Date.UTC(2000, 0, 1, 12) +
  (data.reference.startTdb.secondsSinceJ2000 + i * data.reference.stepS) * 1000)
  .toISOString().slice(0, 19).replace("T", " ") + " TDB";

async function snapshot(page: Page) {
  return page.evaluate(() => {
    const svg = document.querySelector<SVGSVGElement>('[data-testid="jwst-orbit-plot"]')!;
    const matrix = svg.getScreenCTM()!;
    const cursor = document.querySelector<HTMLElement>('[data-testid="jwst-cursor"]')!;
    const residual = document.querySelector<HTMLElement>('[data-testid="jwst-residual-value"]')!;
    const model = document.querySelector<SVGCircleElement>('[data-testid="jwst-model-marker"]')!.getBoundingClientRect();
    const reference = document.querySelector<SVGCircleElement>('[data-testid="jwst-reference-marker"]')!.getBoundingClientRect();
    return {
      projection: svg.dataset.projection,
      frame: { scale: Number(svg.dataset.scale), originX: Number(svg.dataset.originX), originY: Number(svg.dataset.originY), viewBox: svg.getAttribute("viewBox") },
      matrix: { a: matrix.a, b: matrix.b, c: matrix.c, d: matrix.d, e: matrix.e, f: matrix.f },
      model: [model.left + model.width / 2, model.top + model.height / 2],
      reference: [reference.left + reference.width / 2, reference.top + reference.height / 2],
      index: Number(cursor.dataset.index), tdbSeconds: Number(cursor.dataset.tdbSeconds), date: cursor.textContent,
      residualKm: Number(residual.dataset.residualKm), residualText: residual.textContent,
      referenceVisibility: document.querySelector('[data-testid="jwst-reference-path"]')!.getAttribute("visibility"),
    };
  });
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>;
function checkMarkers(s: Snapshot, i: number) {
  assert.equal(s.index, i, "cursor index");
  assert.equal(s.date, tdbLabel(i), "TDB calendar label");
  assert.equal(s.tdbSeconds, data.reference.startTdb.secondsSinceJ2000 + i * data.reference.stepS, "exact epoch");
  assert.equal(s.residualKm, rows[i]![6], "unrounded frozen residual");
  assert.equal(s.residualText, `${rows[i]![6]} km`, "visible residual preserves the frozen value");
  assert.ok(Number.isFinite(s.frame.scale) && s.frame.scale > 0, "finite positive plot scale");
  const { a, b, c, d, e, f } = s.matrix;
  const det = a * d - b * c;
  assert.ok(Number.isFinite(det) && det !== 0, "invertible displayed SVG transform");
  assert.ok(Math.abs(Math.hypot(a, b) - Math.hypot(c, d)) < 1e-9 && Math.abs(a * c + b * d) < 1e-9, "equal-scale screen axes");
  const axis = s.projection === "XY" ? 1 : 2;
  return (["model", "reference"] as const).map((kind, k) => {
    const [sx, sy] = s[kind] as [number, number];
    const vx = (d * (sx - e) - c * (sy - f)) / det;
    const vy = (-b * (sx - e) + a * (sy - f)) / det;
    const backProjectedKm = [(vx - s.frame.originX) / s.frame.scale, (s.frame.originY - vy) / s.frame.scale];
    const frozenKm = [rows[i]![k * 3]!, rows[i]![k * 3 + axis]!];
    const dx = (backProjectedKm[0]! - frozenKm[0]!) * s.frame.scale;
    const dy = -(backProjectedKm[1]! - frozenKm[1]!) * s.frame.scale;
    const errorPx = Math.hypot(a * dx + c * dy, b * dx + d * dy);
    assert.ok(errorPx < 0.1, `${s.projection} ${kind} row ${i}: back-projection ${errorPx} CSS px < 0.1`);
    return { kind, frozenKm, backProjectedKm, errorPx };
  });
}

let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  assert.equal(report.fixtureSha256, "a12d7f740ead88d7a18e9753b484db520cf0e0c77fc97e435262b74316bbd0ea", "accepted frozen fixture");
  assert.equal(rows.length, 1749);
  assert.equal(data.comparison.phaseFitNodeCount, 366);
  browser = await chromium.launch({ headless: true, channel: process.env.PW_CHANNEL || undefined });
  for (const vp of [{ name: "desktop", width: 1440, height: 1000 }, { name: "phone", width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, isMobile: vp.name === "phone", hasTouch: vp.name === "phone" });
    const page = await context.newPage();
    const pageErrors: string[] = [], consoleErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
    const samples: Record<string, unknown>[] = [], screenshots: Record<string, unknown>[] = [];
    const result: Record<string, unknown> = { viewport: vp, pageErrors, consoleErrors, samples, screenshots };
    report.results.push(result);
    try {
      const response = await page.goto(new URL("/flight/jwst", baseUrl).href, { waitUntil: "load", timeout: 120_000 });
      result.status = response?.status();
      assert.equal(response?.status(), 200, "route HTTP 200");
      assert.equal(new URL(page.url()).pathname, "/flight/jwst", "route was not redirected");
      await page.waitForFunction(() => document.querySelector('[data-testid="jwst-view"]')?.getAttribute("data-ready") === "true");
      await page.evaluate(async () => { await document.fonts.ready; });
      assert.match(await page.getByTestId("jwst-approximation").innerText(), /圆型 CR3BP 近似/);
      assert.match(await page.getByTestId("jwst-source").innerText(), /NASA\/JPL Horizons（重建星历）/);
      assert.match(await page.getByTestId("jwst-source").innerText(), /历史重建轨迹/);
      const slider = page.getByTestId("jwst-date-slider");
      assert.equal(await slider.getAttribute("min"), "0");
      assert.equal(await slider.getAttribute("max"), String(rows.length - 1));
      assert.equal(await slider.getAttribute("step"), "1");

      // Exercise native keyboard navigation, then use labelled date shortcuts at the fit boundary.
      await slider.focus();
      for (const [key, i] of [["Home", 0], ["ArrowRight", 1], ["End", rows.length - 1], ["ArrowLeft", rows.length - 2]] as const) {
        await slider.press(key);
        await page.waitForFunction((index) => Number(document.querySelector<HTMLElement>('[data-testid="jwst-cursor"]')?.dataset.index) === index, i);
        const s = await snapshot(page);
        samples.push({ key, index: i, date: s.date, residualKm: s.residualKm, markers: checkMarkers(s, i) });
      }

      let sharedFrame: Snapshot["frame"] | undefined;
      for (const projection of ["XY", "XZ"] as const) {
        await page.getByTestId(`jwst-projection-${projection}`).click();
        assert.equal(await page.getByTestId(`jwst-projection-${projection}`).getAttribute("aria-pressed"), "true");
        for (const [label, i] of [["首日", 0], ["拟合末日", 365], ["留出首日", 366], ["末日", rows.length - 1]] as const) {
          await page.getByRole("button", { name: label, exact: true }).click();
          const s = await snapshot(page);
          assert.equal(s.projection, projection);
          if (sharedFrame) assert.deepEqual(s.frame, sharedFrame, "axes invariant across dates and projections");
          else sharedFrame = s.frame;
          assert.equal(await slider.getAttribute("aria-valuetext"), tdbLabel(i));
          samples.push({ projection, index: i, date: s.date, residualKm: s.residualKm, markers: checkMarkers(s, i) });
        }
        assert.ok(sharedFrame, "displayed plot frame is available");
        // Check every plotted daily vertex, not only the selected markers.
        const polylines = await page.evaluate(() => ({
          model: document.querySelector<SVGPolylineElement>('[data-testid="jwst-model-path"]')!.getAttribute("points")!,
          reference: document.querySelector<SVGPolylineElement>('[data-testid="jwst-reference-path"]')!.getAttribute("points")!,
          residual: document.querySelector<SVGPolylineElement>('[data-testid="jwst-residual-path"]')!.getAttribute("points")!,
          residualBox: (() => {
            const rect = document.querySelector<SVGRectElement>('[data-testid="jwst-residual-plot"] rect')!;
            return {
              x: Number(rect.getAttribute("x")), y: Number(rect.getAttribute("y")),
              width: Number(rect.getAttribute("width")), height: Number(rect.getAttribute("height")),
            };
          })(),
        }));
        for (const [kind, offset] of [["model", 0], ["reference", 3]] as const) {
          const points = polylines[kind].split(" ").map((p) => p.split(",").map(Number));
          assert.equal(points.length, rows.length, `${kind}: all epochs plotted`);
          const axis = projection === "XY" ? 1 : 2;
          for (const [i, point] of points.entries()) {
            assert.ok(Math.abs(point[0]! - (sharedFrame.originX + rows[i]![offset]! * sharedFrame.scale)) < 1e-8);
            assert.ok(Math.abs(point[1]! - (sharedFrame.originY - rows[i]![offset + axis]! * sharedFrame.scale)) < 1e-8);
          }
        }
        const errorPoints = polylines.residual.split(" ").map((p) => p.split(",").map(Number));
        assert.equal(errorPoints.length, rows.length, "all-epochs residual curve");
        const box = polylines.residualBox as { x: number; y: number; width: number; height: number };
        for (const [i, p] of errorPoints.entries()) {
          assert.ok(Math.abs(p[0]! - (box.x + i / (rows.length - 1) * box.width)) < 1e-8);
          const backKm = (box.y + box.height - p[1]!) / box.height * residualMaxKm;
          assert.ok(Math.abs(backKm - rows[i]![6]) < 1e-6, `residual row ${i}`);
        }

        await page.getByRole("button", { name: "拟合末日", exact: true }).click();
        const frame = page.getByTestId("jwst-evidence-frame");
        const toggle = page.getByTestId("jwst-reference-toggle");
        await toggle.check();
        await frame.scrollIntoViewIfNeeded();
        const before = await snapshot(page);
        const beforeFile = `${vp.name}-${projection.toLowerCase()}-before-reference-visible.png`;
        await frame.screenshot({ path: join(outDir, beforeFile), animations: "disabled" });
        await toggle.uncheck();
        await frame.scrollIntoViewIfNeeded();
        const afterFile = `${vp.name}-${projection.toLowerCase()}-after-reference-hidden.png`;
        await frame.screenshot({ path: join(outDir, afterFile), animations: "disabled" });
        const after = await snapshot(page);
        assert.equal(before.referenceVisibility, "visible");
        assert.equal(after.referenceVisibility, "hidden");
        assert.deepEqual(after.frame, before.frame, "same-view screenshot frame");
        assert.equal(after.index, before.index, "same epoch in screenshot pair");
        checkMarkers(after, 365);
        screenshots.push({ projection, index: 365, date: before.date, frame: before.frame, before: beforeFile, after: afterFile });
        await toggle.check();
      }
      result.overflow = await page.evaluate(() => {
        const root = document.querySelector<HTMLElement>('[data-testid="jwst-view"]')!;
        return {
          documentPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
          mainPx: Math.max(0, root.scrollWidth - root.clientWidth),
          outside: Array.from(root.querySelectorAll("*")).filter((el) => {
            if (el.closest("svg")) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && (r.left < -0.5 || r.right > window.innerWidth + 0.5);
          }).map((el) => ({ tag: el.tagName, testId: el.getAttribute("data-testid") })),
        };
      });
      assert.deepEqual(result.overflow, { documentPx: 0, mainPx: 0, outside: [] }, "no horizontal overflow, including at 390 px");
      await page.getByTestId("jwst-view").evaluate((el) => el.scrollTo(0, 0));
      await page.screenshot({ path: join(outDir, `${vp.name}-page.png`), animations: "disabled" });
      assert.deepEqual(pageErrors, [], "no uncaught page errors");
      assert.deepEqual(consoleErrors, [], "no console errors");
    } finally { await context.close(); }
  }
  report.pass = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  writeFileSync(join(outDir, "jwst-halo-check.json"), JSON.stringify(report, null, 2) + "\n");
}
console.log(`${report.pass ? "PASS" : "FAIL"}: ${join(outDir, "jwst-halo-check.json")}`);
