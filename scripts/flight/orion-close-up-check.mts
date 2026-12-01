/**
 * Roadmap 美 10-b acceptance. Usage: orion-close-up-check.mts <outDir> <before|after> [baseUrl].
 * Both passes shoot /flight/earth-moon?mission=artemis at 1440×900, 60 s into the outbound powered
 * flyby, with the default camera (asserted equal through the craft marker's screen position).
 * `before` runs against a build without the close-up inset. `after` also checks:
 * - each burn in the inset's list starts and ends at the archive's burn-start / -end events;
 * - the plume is off 1 s before ignition, on 1 s after it, at mid-burn and 1 s before cutoff, off
 *   1 s after cutoff;
 * - reprojection: 1 s after each cutoff (plume off), the inset is shot with the model shown and
 *   hidden, with the Moon and Earth backdrop off and a mid-grey background, so unlit faces count too;
 *   the bounding box of the differing pixels (any channel > 2; pixel centres) minus the bounding box
 *   of the model's projected vertices (craftScreenBox of the close-up's debug hook).
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";

const [outDir, mode, base = "http://127.0.0.1:3002"] = process.argv.slice(2);
assert.ok(outDir && (mode === "before" || mode === "after"), "Usage: orion-close-up-check.mts <outDir> <before|after> [baseUrl]");
mkdirSync(outDir, { recursive: true });
const out = (f: string) => join(outDir, f);

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  /** evaluate `window.<expr>` (the page's debug hooks), then let `waitMs` of frames render */
  const call = async <T,>(expr: string, waitMs = 0) => { const r = await page.evaluate(`window.${expr}`); await page.waitForTimeout(waitMs); return r as T; };
  // uncaught errors only; console and HTTP errors on this page are f7c-earth-moon-check's job
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/flight/earth-moon?mission=artemis`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForSelector("[data-earth-moon-event][data-tdb-s]", { timeout: 120_000 });
  const events = await page.$$eval("[data-earth-moon-event][data-tdb-s]", (els) => els.map((e) => ({
    id: e.getAttribute("data-earth-moon-event")!, tdbS: Number(e.getAttribute("data-tdb-s")), timeS: Number(e.getAttribute("data-time-s")) })));
  const startS = events[0]!.tdbS - events[0]!.timeS, tdbOf = (id: string) => events.find((e) => e.id === id)!.tdbS;
  const setAt = (tdbS: number) => call(`__earthMoonViewDebug.setDays(${(tdbS - startS) / 86400}); window.__earthMoonViewDebug.pause()`, 700);
  if (mode === "after") await page.waitForFunction(() => "__orionCloseUpDebug" in window && document.querySelectorAll("[data-burn-id]").length > 0, null, { timeout: 120_000 });
  await setAt(tdbOf("outbound-powered-flyby") + 60);
  const craftPx = await call<number[]>(`__earthMoonViewDebug.project("craft")`);
  await page.screenshot({ path: out(`${mode}-main-opf.png`) });
  writeFileSync(out(`${mode}.json`), JSON.stringify({ base, craftPx }) + "\n");

  if (mode === "after") {
    assert.deepEqual(craftPx.map((v) => v.toFixed(3)), (JSON.parse(readFileSync(out("before.json"), "utf8")).craftPx as number[]).map((v) => v.toFixed(3)), "same main camera");
    const burns = await page.$$eval("[data-burn-id]", (els) => els.map((e) => ({ id: e.getAttribute("data-burn-id")!, startS: Number(e.getAttribute("data-start-s")), endS: Number(e.getAttribute("data-end-s")) })));
    assert.equal(burns.length, 4);
    const canvas = page.getByTestId("orion-close-up-canvas"), checks = [], reprojection = [];
    for (const b of burns) {
      assert.deepEqual([b.startS, b.endS], [tdbOf(b.id), tdbOf(`${b.id}-end`)], `${b.id} interval`);
      const mid = (b.startS + b.endS) / 2;
      for (const [t, expected] of [[b.startS - 1, false], [b.startS + 1, true], [mid, true], [b.endS - 1, true], [b.endS + 1, false]] as const) {
        await setAt(t);
        const { plumeOn } = await call<{ plumeOn: boolean }>("__orionCloseUpDebug.state()");
        checks.push({ burn: b.id, tdbS: t, plumeOn, expected });
        assert.equal(plumeOn, expected, `${b.id} plume at ${t}`);
        if (t === mid) await canvas.screenshot({ path: out(`closeup-${b.id}.png`) });
      }
      // now at b.endS + 1, plume off: model shown / hidden at the same camera
      await call("__orionCloseUpDebug.setBackground(0x808080)", 400);
      const shown = await canvas.screenshot(), predicted = await call<number[]>("__orionCloseUpDebug.craftScreenBox()");
      await call("__orionCloseUpDebug.setCraftVisible(false)", 400);
      const hidden = await canvas.screenshot();
      await call("__orionCloseUpDebug.setCraftVisible(true); window.__orionCloseUpDebug.setBackground(null)");
      const [a, h] = await Promise.all([shown, hidden].map((f) => sharp(f).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
      const box = [Infinity, Infinity, -Infinity, -Infinity], w = a!.info.width;
      for (let i = 0; i < a!.data.length; i += 3) {
        if (Math.max(...[0, 1, 2].map((c) => Math.abs(a!.data[i + c]! - h!.data[i + c]!))) <= 2) continue;
        const x = ((i / 3) % w) + 0.5, y = Math.floor(i / 3 / w) + 0.5;
        box[0] = Math.min(box[0]!, x); box[1] = Math.min(box[1]!, y); box[2] = Math.max(box[2]!, x); box[3] = Math.max(box[3]!, y);
      }
      reprojection.push({ burn: b.id, predicted, measured: box, errorPx: box.map((v, i) => v - predicted[i]!) });
    }
    const [left, right] = await Promise.all(["before", "after"].map((m) => sharp(out(`${m}-main-opf.png`)).resize(720, 450).toBuffer()));
    await sharp({ create: { width: 1440, height: 450, channels: 3, background: "#000" } }).composite([{ input: left!, left: 0, top: 0 }, { input: right!, left: 720, top: 0 }]).jpeg({ quality: 92 }).toFile(out("before-after-main-opf.jpg"));
    writeFileSync(out("orion-close-up-check.json"), JSON.stringify({ base, burns, checks, reprojection }, null, 2) + "\n");
    console.log(JSON.stringify(reprojection.map((r) => ({ burn: r.burn, errorPx: r.errorPx.map((v) => +v.toFixed(2)) }))));
  } else console.log("before: main shot");
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
