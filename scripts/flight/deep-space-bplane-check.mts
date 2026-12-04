/**
 * F9-d /flight/deep-space B-plane acceptance:
 *   ATLAS_BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/flight/deep-space-bplane-check.mts [--before] [outDir]
 *
 * For each craft at 1440×1000 and 390×844, every flyby's "跳到最近点" is clicked and then:
 *  - this script recomputes B·T and B·R from the fixture's own minute table at the B-plane reference epoch
 *    (Hermite sample, then the two-body hyperbola: h = r × v, eccentricity vector, incoming asymptote
 *    Ŝ = ê/e + √(e² − 1)/e · (ĥ × ê), T = unit(Ŝ × ecliptic north), R = Ŝ × T, B = (|h|/v∞) · Ŝ × ĥ) and must
 *    agree with the fixture's bTKm / bRKm to < 1 km;
 *  - the drawn aim point, mapped through the B-plane SVG's frame and screen matrix, must sit within 0.5 px of the
 *    recomputed (B·T, B·R), with T to the right and R downward;
 *  - the v∞, |B|, capture radius and two-body periapsis readouts must equal this script's values at the printed
 *    precision; a flyby without a B plane in the fixture (Arrokoth) must say so and draw none;
 *  - no horizontal overflow, no page or console errors.
 * Same-camera screenshots: the close-up frame at Voyager 2's Neptune, New Horizons' Pluto and Arrokoth closest
 * approach (before / after), plus the new B-plane block after.
 * `--before` only takes those screenshots (used once before the change).
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { sample, SOURCES, type CraftId } from "./deepSpaceCheckShared.mts";

const before = process.argv.includes("--before");
const outDir = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "docs/screenshots/f9-deep-space-bplane";
const baseUrl = process.env.ATLAS_BASE_URL ?? "http://127.0.0.1:3002";
mkdirSync(outDir, { recursive: true });

type V = number[];
const cross = (a: V, b: V) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
const dot = (a: V, b: V) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const len = (a: V) => Math.sqrt(dot(a, a));
const unit = (a: V) => a.map((x) => x / len(a));

/** Independent B-plane of the inbound two-body hyperbola through the fixture state at the reference epoch. */
function recompute(craftId: CraftId, flybyId: string) {
  const { craft, data } = SOURCES[craftId];
  const f = craft.flybys.find((x) => x.id === flybyId)!;
  const bp = f.bPlane!;
  const mu = bp.gmKm3PerSec2, s = sample(f.bodyCentered.minute, bp.referenceTdb.secondsSinceJ2000)!;
  const r = s.slice(0, 3), v = s.slice(3, 6), rn = len(r);
  const h = cross(r, v), vInf2 = dot(v, v) - 2 * mu / rn, vInf = Math.sqrt(vInf2);
  const eVec = cross(v, h).map((x, i) => x / mu - r[i]! / rn), e = len(eVec), eHat = unit(eVec), p = cross(unit(h), eHat);
  const S = eHat.map((x, i) => x / e + Math.sqrt(e * e - 1) / e * p[i]!);
  const T = unit(cross(S, data.eclipticFromIcrf[2] as V)), R = cross(S, T);
  const b = len(h) / vInf, B = cross(S, unit(h)).map((x) => x * b);
  const radius = f.bodyRadiusKm;
  return {
    bT: dot(B, T), bR: dot(B, R), b, vInf,
    periapsisKm: mu / vInf2 * (Math.sqrt(1 + (b * vInf2 / mu) ** 2) - 1),
    captureKm: radius === null ? null : radius * Math.sqrt(1 + 2 * mu / (radius * vInf2)),
    fixture: { bT: bp.bTKm, bR: bp.bRKm }, closestApproachKm: f.closestApproachKm,
  };
}

const READ = `(() => {
  const svg = document.querySelector('[data-testid="ds-bplane"]');
  const none = document.querySelector('[data-testid="ds-bplane-none"]');
  if (!svg) return { svg: null, none: !!none };
  const c = svg.getScreenCTM();
  const aim = svg.querySelector('[data-testid="ds-bplane-aim"]').getBoundingClientRect();
  const text = (id) => document.querySelector('[data-testid="' + id + '"]')?.textContent ?? null;
  return { none: !!none, svg: { flyby: svg.dataset.flyby, scale: Number(svg.dataset.scale), originX: Number(svg.dataset.originX), originY: Number(svg.dataset.originY),
    ctm: [c.a, c.b, c.c, c.d, c.e, c.f] }, aim: [aim.left + aim.width / 2, aim.top + aim.height / 2],
    vInf: text("ds-bplane-vinf"), b: text("ds-bplane-b"), capture: text("ds-bplane-capture"), periapsis: text("ds-bplane-periapsis") };
})()`;
type Read = { none: boolean; svg: { flyby: string; scale: number; originX: number; originY: number; ctm: number[] } | null;
  aim: number[]; vInf: string; b: string; capture: string | null; periapsis: string };
// The page prints with zh-CN grouping; strip it before comparing numbers.
const parse = (s: string | null) => s === null ? null : Number(s.replace(/[^0-9.\-]/g, ""));
const round = (x: number, d: number) => Number(x.toFixed(d));

const report = { generated: "scripts/flight/deep-space-bplane-check.mts", baseUrl, pass: false, maxAimErrorPx: 0, maxFixtureDiffKm: 0,
  results: [] as Record<string, unknown>[], error: null as string | null };
const browser = await chromium.launch({ headless: !process.env.PW_HEADED, channel: process.env.PW_CHANNEL || undefined });
try {
  for (const vp of [{ name: "desktop", width: 1440, height: 1000 }, { name: "phone", width: 390, height: 844 }]) {
    for (const craftId of ["voyager-2", "voyager-1", "new-horizons"] as const) {
      if (before && vp.name !== "desktop") continue;
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, isMobile: vp.name === "phone", hasTouch: vp.name === "phone" });
      const page: Page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
      const result: Record<string, unknown> = { viewport: vp.name, craft: craftId, errors };
      report.results.push(result);
      const response = await page.goto(`${baseUrl}/flight/deep-space?mission=${craftId}`, { waitUntil: "load", timeout: 180_000 });
      assert.equal(response?.status(), 200);
      await page.waitForFunction(() => document.querySelector('[data-testid="deep-space-view"]')?.getAttribute("data-ready") === "true", undefined, { timeout: 120_000 });
      await page.evaluate(async () => { await document.fonts.ready; });

      const flybys: Record<string, unknown>[] = [];
      for (const f of SOURCES[craftId].craft.flybys) {
        await page.locator(`[data-testid="ds-flyby-jump"][data-flyby="${f.id}"]`).click();
        await page.waitForFunction((t) => Number(document.querySelector<HTMLElement>('[data-testid="ds-cursor"]')?.dataset.tdbSeconds) === t, f.closestApproachTdb.secondsSinceJ2000);
        const shot = { "v2-neptune": "closeup-v2-neptune.jpg", "nh-pluto": "closeup-nh-pluto.jpg", "nh-arrokoth": "closeup-nh-arrokoth.jpg" }[f.id];
        if (vp.name === "desktop" && shot) {
          // the close-up frame is the same camera before and after; the B-plane block exists only after
          await page.getByTestId("ds-closeup").screenshot({ path: join(outDir, `${before ? "before" : "after"}-${shot}`), quality: 90, animations: "disabled" });
          if (!before) await (f.bPlane ? page.getByTestId("ds-bplane-panel") : page.getByTestId("ds-bplane-none"))
            .screenshot({ path: join(outDir, `after-bplane-${shot.replace("closeup-", "")}`), quality: 90, animations: "disabled" });
        }
        if (before) continue;
        const shown = await page.evaluate(READ) as Read;
        if (!f.bPlane) {
          assert.ok(shown.none && !shown.svg, `${f.id}: no B plane in the fixture, none drawn, and the page says so`);
          flybys.push({ id: f.id, bPlane: null });
          continue;
        }
        assert.ok(shown.svg, `${f.id}: B plane drawn`);
        assert.equal(shown.svg.flyby, f.id);
        const x = recompute(craftId, f.id);
        const fixtureDiffKm = Math.max(Math.abs(x.bT - x.fixture.bT), Math.abs(x.bR - x.fixture.bR));
        assert.ok(fixtureDiffKm < 1, `${f.id}: recomputed B·T, B·R vs fixture ${fixtureDiffKm} km`);
        const [a, b, c, d, e, ff] = shown.svg.ctm as [number, number, number, number, number, number];
        const vx = shown.svg.originX + x.bT * shown.svg.scale, vy = shown.svg.originY + x.bR * shown.svg.scale; // R downward
        const aimErrorPx = Math.hypot(shown.aim[0]! - (a * vx + c * vy + e), shown.aim[1]! - (b * vx + d * vy + ff));
        assert.ok(aimErrorPx < 0.5, `${f.id}: aim point ${aimErrorPx} px`);
        assert.equal(parse(shown.vInf), round(x.vInf, 3), `${f.id}: v∞ readout`);
        assert.equal(parse(shown.b), round(x.b, 0), `${f.id}: |B| readout`);
        assert.equal(parse(shown.periapsis), round(x.periapsisKm, 1), `${f.id}: two-body periapsis readout`);
        if (x.captureKm === null) assert.equal(shown.capture, null, `${f.id}: no capture radius without a body radius`);
        else assert.equal(parse(shown.capture), round(x.captureKm, 0), `${f.id}: capture radius readout`);
        report.maxAimErrorPx = Math.max(report.maxAimErrorPx, aimErrorPx);
        report.maxFixtureDiffKm = Math.max(report.maxFixtureDiffKm, fixtureDiffKm);
        flybys.push({ id: f.id, aimErrorPx, fixtureDiffKm, bTKm: x.bT, bRKm: x.bR, vInfKmS: x.vInf, bKm: x.b, captureKm: x.captureKm,
          periapsisKm: x.periapsisKm, closestApproachKm: x.closestApproachKm, periapsisMinusClosestKm: x.periapsisKm - x.closestApproachKm });
      }
      result.flybys = flybys;
      if (!before) {
        result.overflow = await page.evaluate(() => {
          const root = document.querySelector<HTMLElement>('[data-testid="deep-space-view"]')!;
          return {
            documentPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
            mainPx: Math.max(0, root.scrollWidth - root.clientWidth),
            outside: Array.from(root.querySelectorAll("*")).filter((el) => {
              if (el.closest("svg")) return false;
              const r = el.getBoundingClientRect();
              return r.width > 0 && (r.left < -0.5 || r.right > window.innerWidth + 0.5);
            }).map((el) => el.tagName + (el.getAttribute("data-testid") ? `[${el.getAttribute("data-testid")}]` : "")),
          };
        });
        assert.deepEqual(result.overflow, { documentPx: 0, mainPx: 0, outside: [] }, `${vp.name} ${craftId}: no horizontal overflow`);
        if (vp.name === "phone" && craftId === "voyager-2") {
          await page.getByTestId("ds-bplane-panel").screenshot({ path: join(outDir, "phone-v2-neptune-bplane.jpg"), quality: 85 });
        }
      }
      assert.deepEqual(errors, [], "no page or console errors");
      await context.close();
    }
  }
  report.pass = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack ?? error.message : String(error);
} finally {
  await browser.close();
  if (!before) writeFileSync(join(outDir, "check.json"), JSON.stringify(report, null, 1) + "\n");
  console.log(JSON.stringify({ pass: report.pass, maxAimErrorPx: report.maxAimErrorPx, maxFixtureDiffKm: report.maxFixtureDiffKm, runs: report.results.length, error: report.error?.split("\n")[0] ?? null }));
  if (!report.pass) process.exitCode = 1;
}
