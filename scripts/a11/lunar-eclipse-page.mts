/**
 * 美 7-b page check: the Moon in Earth's shadow during the 2000-01-21 total lunar eclipse (the
 * main page's clock starts at J2000 and cannot seek; this is the first total eclipse it reaches).
 *
 * Page: /?dev=1&opening=0, 1920×1200, everything but the Moon hidden (__atlasIsolateBodyV1: the atlas
 * enlarges bodies but keeps the Earth–Moon spacing, so the Moon is inside Earth's display sphere). A requestAnimationFrame watcher clicks 暂停 as soon as the
 * physics clock passes TARGET_JD (default 2451564.785). DE440 puts greatest eclipse at JD 2451564.70 TDB,
 * but the page's integrated Moon reaches it about 0.10 d later (≈ 2451564.80), so the default is set by
 * the page's own geometry; the reference is always evaluated at the paused instant. The Moon is focused through
 * 搜索 meanwhile. Camera (window.__atlasBodyViewV1): on the line from the Moon toward Earth's centre,
 * RADII display radii out, so the whole shadowed face is seen — same rule for both runs.
 * Measured: the linear HDR radiance before exposure and tone mapping (window.__atlasLinearV1) with
 * eclipses on and off at the same instant; per pixel the on/off ratio is the eclipse visibility
 * plus whatever light the eclipse does not touch (ambient fill), per channel.
 * Predicted: for each pixel the ray from the camera (matrices from __atlasRingShadowV1) meets the
 * Moon's display sphere; the point is placed at the same direction × the Moon's radius in km and
 * the renderer's CPU function eclipseVisibility (app/lib/eclipseShadow.ts) is evaluated with the
 * page's own Sun and Earth vectors and Earth as a refracting occluder.
 *
 * Usage: BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge [TARGET_JD=…] npx tsx scripts/a11/lunar-eclipse-page.mts <label>
 * Writes docs/screenshots/m7b-lunar-eclipse/<label>.jpg and <label>.json.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";
const require = createRequire(import.meta.url);
// ECLIPSE_MODULE: load the prediction from another copy (the "before" run swaps the app module)
const ecl = require(process.env.ECLIPSE_MODULE ?? "../../app/lib/eclipseShadow") as typeof import("../../app/lib/eclipseShadow");

type V = [number, number, number];
const label = process.argv[2] ?? "after";
const outDir = "docs/screenshots/m7b-lunar-eclipse";
const BASE = `${process.env.BASE_URL ?? "http://127.0.0.1:3002"}/?dev=1&opening=0`;
const TARGET_JD = Number(process.env.TARGET_JD ?? 2451564.785);
const RADII = 3.2;
const EV_SHIFT = 13;
const SUN_R_KM = ecl.BODY_RADIUS_KM.sun;
const norm = (a: V): V => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1200 } });
await page.addInitScript("globalThis.__name = (f) => f;");
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 120_000 });
await page.evaluate((target) => {
  const w = window as unknown as { __atlasRingShadowV1?: (id: string) => { positionsJdTdb: number } | null; __m7bPausedAt?: number };
  const tick = () => {
    const r = w.__atlasRingShadowV1?.("moon");
    if (r && r.positionsJdTdb >= target) {
      document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]')?.click();
      w.__m7bPausedAt = r.positionsJdTdb;
      return;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}, TARGET_JD);
await page.getByRole("button", { name: "搜索", exact: true }).click();
await page.keyboard.type("月球");
await page.waitForTimeout(800);
const hit = await page.evaluate(() => {
  for (const el of Array.from(document.querySelectorAll("*"))) {
    if (el.children.length || el.textContent?.trim() !== "月球") continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.left < 300) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return null;
}, undefined);
if (!hit) throw new Error("no search result for 月球");
await page.mouse.click(hit.x, hit.y);
await page.waitForTimeout(500);
await page.keyboard.press("Escape").catch(() => {});
await page.waitForFunction(() => (window as unknown as { __m7bPausedAt?: number }).__m7bPausedAt !== undefined, undefined, { timeout: 120_000 });
await page.waitForTimeout(1500);

type Axis = { occluderKm: number[] };
type Probe = { jdTdb: number; positionsJdTdb: number; sunKm: V; bodyRadiusKm: number; centre: V; displayR: number; projInv: number[]; camWorld: number[]; size: { width: number; height: number } };
const probe = () => page.evaluate(() => (window as unknown as { __atlasRingShadowV1: (id: string) => unknown }).__atlasRingShadowV1("moon")) as Promise<Probe>;
const eclState = () => page.evaluate(() => (window as unknown as { __atlasEclipseV1: (id: string) => unknown }).__atlasEclipseV1("moon")) as Promise<{ occ: number[][] }>;
let st = await eclState();
const earthSlot = st.occ.findIndex((o) => o[3] > 6000);
if (earthSlot < 0) throw new Error("no Earth occluder slot for the Moon");
const earthDir = norm(st.occ[earthSlot]!.slice(0, 3) as V);
await page.evaluate(({ dir, radii }) => (window as unknown as { __atlasBodyViewV1: (id: string, d: number[], r: number) => unknown }).__atlasBodyViewV1("moon", dir, radii), { dir: earthDir, radii: RADII });
// the atlas draws bodies enlarged but keeps the Earth–Moon spacing, so the Moon sits inside Earth's
// display sphere: hide every drawable outside atlas-body:moon (lights stay) to see its Earth-facing side
const hidden = await page.evaluate(() => (window as unknown as { __atlasIsolateBodyV1: (id: string) => number }).__atlasIsolateBodyV1("moon"));
await page.waitForTimeout(2500);
const p = await probe();
st = await eclState();
console.log("isolated: hid", hidden, "objects; moon display radius", p.displayR);
const earthKm = st.occ[earthSlot]!.slice(0, 3) as V;
const axis = (await page.evaluate(() => (window as unknown as { __atlasShadowAxisV1: (id: string) => unknown }).__atlasShadowAxisV1("moon"))) as { screen: { x: number; y: number; r: number }; shadows: Axis[] };

// linear radiance with eclipses on and off, same instant and camera
type Linear = { width: number; height: number; float: boolean; data: number[] };
const readLinear = (r: number[]) => page.evaluate((rr) => (window as unknown as { __atlasLinearV1: (r: number[]) => Promise<unknown> }).__atlasLinearV1(rr), r) as Promise<Linear>;
const size0 = await readLinear([0, 0, 1, 1]);
if (!size0.float) throw new Error("HDR buffer is not float; no linear readback");
const canvasPx = { w: size0.width, h: size0.height };
const k = canvasPx.w / p.size.width;
const box = { x0: Math.max(0, Math.floor(axis.screen.x - axis.screen.r - 2)), y0: Math.max(0, Math.floor(axis.screen.y - axis.screen.r - 2)) };
const bw = Math.min(p.size.width - box.x0, Math.ceil(2 * axis.screen.r + 4)), bh = Math.min(p.size.height - box.y0, Math.ceil(2 * axis.screen.r + 4));
const rect: [number, number, number, number] = [Math.round(box.x0 * k), Math.round(canvasPx.h - (box.y0 + bh) * k), Math.round(bw * k), Math.round(bh * k)];
const linear = () => readLinear(rect).then((r) => r.data);
const setEcl = (on: boolean, refraction?: boolean) => page.evaluate(({ on, refraction }) => (window as unknown as { __atlasEclipseV1: (id: string, on: boolean, r?: boolean) => unknown }).__atlasEclipseV1("moon", on, refraction), { on, refraction });
const exposure = await page.evaluate(() => (window as unknown as { __atlasExposureV1: () => unknown }).__atlasExposureV1());
await page.screenshot({ path: `${outDir}/${label}.jpg`, quality: 90 });
const on = await linear();
// same instant: Danjon shadow without refracted light (no effect on a build without the switch)
await setEcl(true, false);
await page.waitForTimeout(800);
const onNoRefraction = await linear();
await page.screenshot({ path: `${outDir}/${label}-no-refraction.jpg`, quality: 90 });
await setEcl(false, true);
await page.waitForTimeout(800);
const off = await linear();
await page.screenshot({ path: `${outDir}/${label}-eclipse-off.jpg`, quality: 90 });
await setEcl(true, true);
// display shots: the page's manual exposure leaves the umbra (~1e-4 of sunlight) black, so the same
// frame is also captured EV_SHIFT stops brighter, with and without the refracted light
const setEv = (ev: number | null) => page.evaluate((e) => (window as unknown as { __atlasExposureV1: (o: { ev: number | null }) => unknown }).__atlasExposureV1({ ev: e }), ev);
const ev = (exposure as { manualEv: number }).manualEv - EV_SHIFT;
await setEv(ev);
await page.waitForTimeout(800);
await page.screenshot({ path: `${outDir}/${label}-ev${EV_SHIFT}.jpg`, quality: 90 });
await setEcl(true, false);
await page.waitForTimeout(800);
await page.screenshot({ path: `${outDir}/${label}-ev${EV_SHIFT}-no-refraction.jpg`, quality: 90 });
await setEcl(true, true);
await setEv(null);

// prediction per CSS pixel of the box (sampled at buffer pixel centres)
const m4 = (e: number[], v: number[]) => [0, 1, 2, 3].map((r) => e[r]! * v[0]! + e[4 + r]! * v[1]! + e[8 + r]! * v[2]! + e[12 + r]! * v[3]!);
const unproject = (x: number, y: number, z: number): V => { const c = m4(p.camWorld, m4(p.projInv, [x, y, z, 1])); return [c[0]! / c[3]!, c[1]! / c[3]!, c[2]! / c[3]!]; };
const occ = [{ center: earthKm, radiusKm: ecl.EARTH_SHADOW_RADIUS_KM, refracts: true }];
const [RW, RH] = [rect[2], rect[3]];
type Px = { pred: [number, number, number]; ratio: [number, number, number]; ratioNoRefraction: number; onRgb: [number, number, number] };
const pixels: Px[] = [];
for (let j = 0; j < RH; j++) for (let i = 0; i < RW; i++) {
  const bx = rect[0] + i + 0.5, byGl = rect[1] + j + 0.5;
  const nx = (bx / canvasPx.w) * 2 - 1, ny = (byGl / canvasPx.h) * 2 - 1;
  const o = unproject(nx, ny, -1), f = unproject(nx, ny, 1);
  const d = norm([f[0] - o[0], f[1] - o[1], f[2] - o[2]]);
  const oc: V = [o[0] - p.centre[0], o[1] - p.centre[1], o[2] - p.centre[2]];
  const b = dot(oc, d), disc = b * b - (dot(oc, oc) - p.displayR * p.displayR);
  if (disc < 0) continue;
  const t = -b - Math.sqrt(disc);
  const q = norm([oc[0] + t * d[0], oc[1] + t * d[1], oc[2] + t * d[2]]);
  // keep pixels at least 3 px inside the limb (antialiasing, PSF)
  if (Math.sqrt(disc) < 3 * (p.displayR / axis.screen.r) * Math.abs(dot(d, d))) continue;
  const pk: V = [q[0] * p.bodyRadiusKm, q[1] * p.bodyRadiusKm, q[2] * p.bodyRadiusKm];
  const idx = 4 * (j * RW + i);
  const offRgb = [off[idx]!, off[idx + 1]!, off[idx + 2]!];
  if (Math.min(...offRgb) <= 0) continue;
  pixels.push({
    pred: ecl.eclipseVisibility(pk, p.sunKm, SUN_R_KM, occ),
    ratio: [on[idx]! / offRgb[0]!, on[idx + 1]! / offRgb[1]!, on[idx + 2]! / offRgb[2]!],
    ratioNoRefraction: onNoRefraction[idx]! / offRgb[0]!,
    onRgb: [on[idx]!, on[idx + 1]!, on[idx + 2]!],
  });
}
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)]! : NaN; };
const umbra = pixels.filter((x) => x.pred[0] < 0.01);
const summarise = (set: Px[]) => ({
  pixels: set.length,
  measuredRatioRgb: [0, 1, 2].map((c) => median(set.map((x) => x.ratio[c]!))),
  predictedRgb: [0, 1, 2].map((c) => median(set.map((x) => x.pred[c]!))),
  measuredRatioNoRefractionR: median(set.map((x) => x.ratioNoRefraction)),
  // colour of the light reaching the surface: on/off ratio per channel (the albedo cancels)
  measuredGoverR: median(set.map((x) => x.ratio[1] / x.ratio[0])),
  measuredBoverR: median(set.map((x) => x.ratio[2] / x.ratio[0])),
  predictedGoverR: median(set.map((x) => x.pred[1] / x.pred[0])),
  predictedBoverR: median(set.map((x) => x.pred[2] / x.pred[0])),
  medianRelErrR: median(set.map((x) => Math.abs(x.ratio[0] - x.pred[0]) / x.pred[0])),
  medianRelErrG: median(set.map((x) => Math.abs(x.ratio[1] - x.pred[1]) / x.pred[1])),
});
const deep = umbra.filter((x) => x.pred[0] < 2e-4);
const relErr = pixels.filter((x) => x.pred[0] > 1e-3).map((x) => Math.abs(x.ratio[0] - x.pred[0]) / x.pred[0]);
const result = {
  label, base: BASE, pausedAtJdTdb: p.positionsJdTdb, eclipseUniformsJdTdb: p.jdTdb, exposure, displayShotsEv100: ev, camera: { rule: "from the Moon toward Earth's centre", radii: RADII },
  moonScreen: axis.screen, sunKm: p.sunKm, earthKm,
  umbra: summarise(umbra), deepUmbra: summarise(deep),
  litAndPenumbra: { pixels: relErr.length, medianRelErrR: median(relErr), p90RelErrR: [...relErr].sort((a, b) => a - b)[Math.floor(relErr.length * 0.9)] ?? NaN },
};
writeFileSync(`${outDir}/${label}.json`, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
await browser.close();
