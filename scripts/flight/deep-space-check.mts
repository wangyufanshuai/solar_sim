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
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { checkMarkers, rawNewHorizons, rawVoyager, SNAPSHOT, SOURCES, type Snap } from "./deepSpaceCheckShared.mts";

const outDir = process.argv[2] ?? "docs/screenshots/f9-deep-space";
const baseUrl = process.env.ATLAS_BASE_URL ?? "http://127.0.0.1:3002";
mkdirSync(outDir, { recursive: true });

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
