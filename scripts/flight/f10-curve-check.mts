import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Locator } from "playwright";

// Check the rendered SVG against the original report columns, including gaps and segment boundaries.
const [base = "http://127.0.0.1:3002", out = "docs/screenshots/f10-comparison"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
type Segment = { segmentId: string; rows: (number | null)[][] };
type Fixture = { columns: string[]; comparisons: { id: string; series: Segment[] }[] };
type Track = { kind: string; column: number; series: Segment[] };
const load = (name: string) => JSON.parse(readFileSync(join("app/lib/flight/fixtures", name + ".json"), "utf8"));
const gmat = load("gmat-reference-curves") as Fixture;
const cases = load("mission-reference-curves") as Fixture;
const earthMars = load("earth-mars-reference-curves") as Fixture;
const coast = load("artemis-coast-comparison") as { epochTdbS: number; rows: number[][]; summary: { hours: number; rowIndex: number }[] };
const paths = (fixture: Fixture, caseId: string, kind: string, field: string): Track => ({
  kind, column: fixture.columns.indexOf(field), series: fixture.comparisons.find(({ id }) => id === caseId)!.series,
});
const coastSeries = [{ segmentId: "coast", rows: coast.rows }];
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const reports: { id: string; points: number; maxPx: number }[] = [];

async function check(panel: Locator, id: string, tracks: Track[]) {
  let maxPx = 0;
  let points = 0;
  for (const track of tracks) {
    assert.ok(track.column > 0);
    const maxM = Math.max(...track.series.flatMap(({ rows }) => rows.flatMap(row => row[track.column] == null ? [] : [row[track.column]!])));
    assert.equal(Number(await panel.locator(`[data-residual-max="${track.kind}"]`).getAttribute("data-metres")), maxM);
    const startS = track.series[0]!.rows[0]![0];
    const endS = track.series.at(-1)!.rows.at(-1)![0];
    assert.ok(startS != null && endS != null);
    for (const segment of track.series) {
      const path = panel.locator(`[data-residual="${track.kind}"][data-segment="${segment.segmentId}"]`);
      const visible = segment.rows.filter(row => row[track.column] != null);
      assert.equal(await path.count(), visible.length ? 1 : 0, id + " " + segment.segmentId);
      if (!visible.length) continue;
      const observed = await path.evaluate(el => {
        const svg = (el as unknown as SVGPathElement).ownerSVGElement!;
        const grid = svg.querySelectorAll("g > line");
        const bottom = grid[0]!;
        const top = grid[2]!;
        const box = svg.viewBox.baseVal;
        const bounds = svg.getBoundingClientRect();
        return {
          d: el.getAttribute("d")!, maxM: Number(svg.getAttribute("data-max-m")), startS: Number(svg.getAttribute("data-start-s")),
          endS: Number(svg.getAttribute("data-end-s")), left: Number(bottom.getAttribute("x1")), right: Number(bottom.getAttribute("x2")),
          bottom: Number(bottom.getAttribute("y1")), top: Number(top.getAttribute("y1")),
          scaleX: bounds.width / box.width, scaleY: bounds.height / box.height,
        };
      });
      assert.equal(observed.startS, startS);
      assert.equal(observed.endS, endS);
      const actual = [...observed.d.matchAll(/([ML])(-?[\d.]+),(-?[\d.]+)/g)];
      assert.equal(actual.length, visible.length);
      let continuous = false;
      let i = 0;
      for (const row of segment.rows) {
        const value = row[track.column];
        if (value == null) { continuous = false; continue; }
        const [, command, rawX, rawY] = actual[i++]!;
        assert.equal(command, continuous ? "L" : "M");
        continuous = true;
        const x = observed.left + (row[0]! - startS) / (endS - startS) * (observed.right - observed.left);
        const y = observed.bottom - value / observed.maxM * (observed.bottom - observed.top);
        maxPx = Math.max(maxPx, Math.hypot((Number(rawX) - x) * observed.scaleX, (Number(rawY) - y) * observed.scaleY));
        points++;
      }
    }
  }
  assert.ok(maxPx < 0.5 && points > 0, id);
  reports.push({ id, points, maxPx });
}

async function open(preset: string, firstKind: string) {
  await page.goto(base + "/flight/mission?preset=" + preset, { waitUntil: "domcontentloaded", timeout: 120_000 });
  const panel = page.getByTestId("mission-error-comparison");
  await panel.locator("summary").click({ timeout: 120_000 });
  await panel.locator(`[data-residual-max="${firstKind}"]`).waitFor({ timeout: 120_000 });
  return panel;
}

try {
  const apollo = "apollo-free-return";
  await check(await open(apollo, "independent"), apollo, [paths(cases, apollo, "independent", "positionVsIndependentM")]);
  const tcm = "mars2020-tcm3";
  await check(await open(tcm, "independent"), tcm, [
    paths(cases, tcm, "independent", "positionVsIndependentM"), paths(cases, tcm, "archive", "positionVsArchiveM"),
  ]);
  const opf = "artemis-opf";
  const art = await open(opf, "gmat");
  await check(art, opf, [paths(gmat, opf, "gmat", "positionVsGmatM"),
    paths(gmat, opf, "archive", "positionVsArchiveM"), paths(gmat, opf, "gmat-archive", "gmatVsArchiveM")]);
  await art.getByLabel("对照场景").selectOption("artemis-coast");
  for (const [kind, column] of [["point-mass", 1], ["j2", 2], ["8x8", 3]] as const) {
    await art.getByLabel("受力模型").selectOption(kind);
    await check(art, "artemis-coast-" + kind, [
      { kind, column, series: coastSeries }, { kind: "gmat-archive", column: 4, series: coastSeries },
      ...(kind === "point-mass" ? [{ kind: "gmat", column: 5, series: coastSeries }] : []),
    ]);
    for (const { hours, rowIndex } of coast.summary) {
      assert.equal(Number(await art.locator(`[data-hour="${hours}"]`).getAttribute("data-metres")), coast.rows[rowIndex]![column]);
    }
    await art.screenshot({ path: join(out, "artemis-coast-" + kind + ".jpg") });
  }
  const thrust = page.getByTestId("thrust-opf");
  await thrust.fill(String(Number(await thrust.inputValue()) * 1.05));
  await thrust.press("Enter");
  await art.waitFor({ state: "detached" });
  await page.getByTestId("mission-run").click();
  await page.locator('[data-testid="mission-view"][data-status="done"]').waitFor();
  assert.equal(await art.count(), 0, "Edited result must not inherit frozen reference curves");
  const mars = "earth-mars-2028";
  const transfer = await open(mars, "gmat");
  await check(transfer, mars, [paths(gmat, mars, "gmat", "positionVsGmatM"), paths(earthMars, mars, "independent", "positionVsIndependentM")]);
  await transfer.getByLabel("对照场景").selectOption("earth-mars-optimum");
  await check(transfer, "earth-mars-optimum", [paths(earthMars, "earth-mars-2028-window-optimum", "independent", "positionVsIndependentM")]);
  await transfer.screenshot({ path: join(out, "earth-mars-optimum.jpg") });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0);
  await transfer.screenshot({ path: join(out, "phone-earth-mars-optimum.jpg") });
  const result = { base, totalPoints: reports.reduce((sum, row) => sum + row.points, 0), maxPx: Math.max(...reports.map(row => row.maxPx)), checks: reports };
  writeFileSync(join(out, "check.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
}
