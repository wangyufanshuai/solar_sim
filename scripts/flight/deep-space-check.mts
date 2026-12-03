/**
 * F9 /flight/deep-space acceptance (Voyager 1, Voyager 2, New Horizons):
 *   ATLAS_BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/flight/deep-space-check.mts [outDir]
 *
 * For each viewport (1440×1000 and 390×844) and craft it clicks every event and every flyby "跳到最近点" button, then
 *  - the cursor's TDB seconds must equal the fixture's event / closest-approach value exactly;
 *  - every drawn marker (craft, planets, end of the patched-conic segment, close-up craft, closest approach)
 *    and the moon in a close-up (Titan; Charon at Pluto; Pluto at Charon)
 *    is mapped back through the SVG's screen matrix and the plot frame to ecliptic km and compared with the position
 *    this script computes from the full, untrimmed fixture (same Hermite sampler, own projection): error < 0.5 px;
 *  - no horizontal overflow.
 * Same-camera screenshots: Voyager 2's panorama frame at the default clock (before) and at the Neptune closest
 * approach (after); the frame attributes must be identical.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import * as deepSpaceModule from "../../app/lib/flight/deepSpaceData";
import type { NewHorizonsData } from "../../app/lib/flight/newHorizonsData";
import type { VoyagerData } from "../../app/lib/flight/voyagerData";

// The app module is CommonJS under tsx here, so its named exports arrive on `default`.
const ds = ((deepSpaceModule as { default?: typeof deepSpaceModule }).default ?? deepSpaceModule);
const outDir = process.argv[2] ?? "docs/screenshots/f9-deep-space";
const baseUrl = process.env.ATLAS_BASE_URL ?? "http://127.0.0.1:3002";
mkdirSync(outDir, { recursive: true });
const rawVoyager = readFileSync(new URL("../../app/lib/flight/fixtures/voyager-flybys.json", import.meta.url));
const rawNewHorizons = readFileSync(new URL("../../app/lib/flight/fixtures/new-horizons-flybys.json", import.meta.url));
const voyager = JSON.parse(rawVoyager.toString("utf8")) as VoyagerData;
const newHorizons = JSON.parse(rawNewHorizons.toString("utf8")) as NewHorizonsData;
const sample = (table: deepSpaceModule.NodeTable, t: number) => ds.sampleDeepSpaceTable(table, ds.deepSpaceTdb(t));
type CraftId = "voyager-1" | "voyager-2" | "new-horizons";
type Source = {
  data: VoyagerData | NewHorizonsData;
  craft: { heliocentric: deepSpaceModule.NodeTable; patchedConicEndTdb?: { secondsSinceJ2000: number }; flybys: readonly deepSpaceModule.Flyby[] };
  /** Moon position in the close-up body's frame, or null when none is drawn. */
  moon: (body: string, t: number) => number[] | null;
};
const voyagerMoon = (body: string, t: number) => body === "saturn" ? sample(voyager.titanInSaturnFrame, t) : null;
const SOURCES: Record<CraftId, Source> = {
  "voyager-1": { data: voyager, craft: voyager.craft["voyager-1"], moon: voyagerMoon },
  "voyager-2": { data: voyager, craft: voyager.craft["voyager-2"], moon: voyagerMoon },
  "new-horizons": { data: newHorizons, craft: newHorizons.craft["new-horizons"], moon: (body, t) => {
    const charon = sample(newHorizons.plutoSystem.charonRelativeToPluto, t);
    return !charon ? null : body === "pluto" ? charon : body === "charon" ? charon.map((v) => -v) : null;
  } },
};
const projector = (m: VoyagerData["eclipticFromIcrf"]) => (p: readonly number[]): [number, number] =>
  [m[0][0] * p[0]! + m[0][1] * p[1]! + m[0][2] * p[2]!, m[1][0] * p[0]! + m[1][1] * p[1]! + m[1][2] * p[2]!];

// Passed as a string: tsx's keep-names helper (__name) does not exist inside the page.
const SNAPSHOT = `(() => {
  const center = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  const plot = (id) => {
    const svg = document.querySelector('[data-testid="' + id + '"]');
    if (!svg) return null;
    const c = svg.getScreenCTM();
    return { scale: Number(svg.dataset.scale), originX: Number(svg.dataset.originX), originY: Number(svg.dataset.originY),
      flyby: svg.dataset.flyby || null, ctm: [c.a, c.b, c.c, c.d, c.e, c.f] };
  };
  const one = (id) => { const el = document.querySelector('[data-testid="' + id + '"]'); return el ? center(el) : null; };
  return {
    t: Number(document.querySelector('[data-testid="ds-cursor"]').dataset.tdbSeconds),
    panorama: plot("ds-panorama"), closeup: plot("ds-closeup"),
    craft: one("ds-craft-marker"), end: one("ds-patched-end-marker"),
    planets: [...document.querySelectorAll('[data-testid="ds-planet-marker"]')].map((el) => ({ id: el.dataset.body, xy: center(el) })),
    closeCraft: one("ds-closeup-craft-marker"), closeCa: one("ds-closeup-ca-marker"),
    satellite: one("ds-closeup-satellite-marker"),
  };
})()`;
type Plot = { scale: number; originX: number; originY: number; flyby: string | null; ctm: number[] };
type Snap = { t: number; panorama: Plot; closeup: Plot | null; craft: number[] | null; end: number[] | null;
  planets: { id: string; xy: number[] }[]; closeCraft: number[] | null; closeCa: number[] | null; satellite: number[] | null };

/** Expected screen point of an ecliptic (x, y) in km, through the plot frame and the SVG's screen matrix. */
function screen(plot: Plot, xy: [number, number]): [number, number] {
  const [a, b, c, d, e, f] = plot.ctm as [number, number, number, number, number, number];
  const vx = plot.originX + xy[0] * plot.scale, vy = plot.originY - xy[1] * plot.scale;
  return [a * vx + c * vy + e, b * vx + d * vy + f];
}
const err = (shown: number[] | null, expected: [number, number]) => {
  assert.ok(shown, "marker drawn");
  return Math.hypot(shown[0]! - expected[0], shown[1]! - expected[1]);
};

function checkMarkers(craftId: CraftId, s: Snap) {
  const { data, craft, moon } = SOURCES[craftId];
  const ecl = projector(data.eclipticFromIcrf);
  const out: Record<string, number> = {};
  const state = sample(craft.heliocentric, s.t);
  if (state) out.craft = err(s.craft, screen(s.panorama, ecl(state)));
  else assert.equal(s.craft, null, "no craft marker outside the archived coverage");
  if (craft.patchedConicEndTdb) out.patchedConicEnd = err(s.end, screen(s.panorama, ecl(sample(craft.heliocentric, craft.patchedConicEndTdb.secondsSinceJ2000)!)));
  else assert.equal(s.end, null, "no patched-conic marker for this craft");
  const planets = data.planets as Record<string, { heliocentric: deepSpaceModule.NodeTable }>;
  for (const planet of s.planets) out[planet.id] = err(planet.xy, screen(s.panorama, ecl(sample(planets[planet.id]!.heliocentric, s.t)!)));
  if (s.closeup) {
    const flyby = craft.flybys.find((f) => f.id === s.closeup!.flyby)!;
    const local = (t: number) => sample(flyby.bodyCentered.minute, t) ?? sample(flyby.bodyCentered.hourly, t);
    out.closeUpCraft = err(s.closeCraft, screen(s.closeup, ecl(local(s.t)!)));
    out.closestApproach = err(s.closeCa, screen(s.closeup, ecl(local(flyby.closestApproachTdb.secondsSinceJ2000)!)));
    // The frozen closest-approach state itself, not only the resampled one.
    out.closestApproachFrozen = err(s.closeCa, screen(s.closeup, ecl(flyby.closestApproachState)));
    const moonState = moon(flyby.body, s.t);
    if (moonState) out.moon = err(s.satellite, screen(s.closeup, ecl(moonState)));
    else assert.equal(s.satellite, null, "no moon marker outside its table");
  }
  for (const [k, v] of Object.entries(out)) assert.ok(v < 0.5, `${craftId} t=${s.t} ${k}: ${v} px ≥ 0.5`);
  return out;
}

const report = { generated: "scripts/flight/deep-space-check.mts", baseUrl,
  fixtureSha256: { voyager: createHash("sha256").update(rawVoyager).digest("hex"), newHorizons: createHash("sha256").update(rawNewHorizons).digest("hex") }, pass: false, maxErrorPx: 0, results: [] as Record<string, unknown>[], error: null as string | null };
const browser = await chromium.launch({ headless: !process.env.PW_HEADED, channel: process.env.PW_CHANNEL || undefined });
try {
  for (const vp of [{ name: "desktop", width: 1440, height: 1000 }, { name: "phone", width: 390, height: 844 }]) {
    for (const craftId of ["voyager-2", "voyager-1", "new-horizons"] as const) {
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
      assert.match(await page.getByTestId("ds-mission-note").innerText(), craftId === "new-horizons" ? /PLU058/ : /拼接圆锥曲线/);

      const shoot = vp.name === "desktop" && craftId === "voyager-2";
      const panel = page.locator("section", { has: page.getByTestId("ds-panorama") });
      const first = await page.evaluate(SNAPSHOT) as Snap;
      result.default = { t: first.t, markers: checkMarkers(craftId, first) };
      if (shoot) await panel.screenshot({ path: join(outDir, "before-panorama-default.jpg"), quality: 90, animations: "disabled" });
      if (vp.name === "desktop" && craftId === "new-horizons") await panel.screenshot({ path: join(outDir, "before-panorama-nh-default.jpg"), quality: 90, animations: "disabled" });

      const jumps: Record<string, unknown>[] = [];
      const targets = [
        ...SOURCES[craftId].data.events.filter((e) => e.craft === craftId).map((e) => ({ sel: `[data-testid="ds-event"][data-event-id="${e.id}"]`, id: e.id, t: e.tdb.secondsSinceJ2000 })),
        ...SOURCES[craftId].craft.flybys.map((f) => ({ sel: `[data-testid="ds-flyby-jump"][data-flyby="${f.id}"]`, id: `jump:${f.id}`, t: f.closestApproachTdb.secondsSinceJ2000 })),
      ];
      for (const target of targets) {
        await page.locator(target.sel).click();
        await page.waitForFunction((t) => Number(document.querySelector<HTMLElement>('[data-testid="ds-cursor"]')?.dataset.tdbSeconds) === t, target.t);
        const s = await page.evaluate(SNAPSHOT) as Snap;
        assert.equal(s.t, target.t, `${target.id}: jump time equals the fixture exactly`);
        assert.deepEqual([s.panorama.scale, s.panorama.originX, s.panorama.originY], [first.panorama.scale, first.panorama.originX, first.panorama.originY], "panorama frame fixed");
        const flybyId = target.id.replace("jump:", "");
        if (SOURCES[craftId].craft.flybys.some((f) => f.id === flybyId)) assert.equal(s.closeup?.flyby, flybyId, `${target.id}: close-up shows that flyby`);
        const jumpFlyby = SOURCES[craftId].craft.flybys.find((f) => f.id === flybyId);
        let outOfPlaneKm: number | null = null;
        if (jumpFlyby) {
          // Ecliptic z of the frozen closest-approach state, against the close-up readout (printed to 0.1 km).
          const m = SOURCES[craftId].data.eclipticFromIcrf, p = jumpFlyby.closestApproachState;
          const z = m[2][0] * p[0]! + m[2][1] * p[1]! + m[2][2] * p[2]!;
          outOfPlaneKm = Number((await page.getByTestId("ds-closeup-out-of-plane").innerText()).replace(/[^0-9.-]/g, ""));
          assert.ok(Math.abs(outOfPlaneKm - z) <= 0.051, `${target.id}: out-of-plane readout ${outOfPlaneKm} vs ${z}`);
        }
        jumps.push({ id: target.id, t: s.t, closeup: s.closeup?.flyby ?? null, outOfPlaneKm, markers: checkMarkers(craftId, s) });
        if (shoot && target.id === "v2-neptune") {
          await panel.screenshot({ path: join(outDir, "after-panorama-neptune.jpg"), quality: 90, animations: "disabled" });
          await page.locator("section", { has: page.getByTestId("ds-closeup") }).screenshot({ path: join(outDir, "after-closeup-neptune.jpg"), quality: 90, animations: "disabled" });
        }
        const closeShots: Record<string, string> = { "v1-saturn": "after-closeup-v1-saturn-titan.jpg", "nh-pluto": "after-closeup-nh-pluto-charon.jpg",
          "nh-charon": "after-closeup-nh-charon-pluto.jpg", "nh-arrokoth": "after-closeup-nh-arrokoth.jpg" };
        if (vp.name === "desktop" && closeShots[target.id]) {
          await page.locator("section", { has: page.getByTestId("ds-closeup") }).screenshot({ path: join(outDir, closeShots[target.id]!), quality: 90, animations: "disabled" });
        }
        if (vp.name === "desktop" && target.id === "nh-pluto") await panel.screenshot({ path: join(outDir, "after-panorama-nh-pluto.jpg"), quality: 90, animations: "disabled" });
      }
      result.jumps = jumps;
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
      if (vp.name === "phone") {
        await page.getByTestId("deep-space-view").evaluate((el) => el.scrollTo(0, 0));
        await page.screenshot({ path: join(outDir, `phone-${craftId}-top.jpg`), quality: 85 });
      }
      assert.deepEqual(errors, [], "no page or console errors");
      await context.close();
    }
  }
  const all = report.results.flatMap((r) => [r.default, ...(r.jumps as unknown[])] as { markers: Record<string, number> }[]);
  report.maxErrorPx = Math.max(...all.flatMap((j) => Object.values(j.markers)));
  report.pass = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack ?? error.message : String(error);
} finally {
  await browser.close();
  writeFileSync(join(outDir, "check.json"), JSON.stringify(report, null, 1) + "\n");
  console.log(JSON.stringify({ pass: report.pass, maxErrorPx: report.maxErrorPx, runs: report.results.length, error: report.error?.split("\n")[0] ?? null }));
  if (!report.pass) process.exitCode = 1;
}
