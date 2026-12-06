/**
 * 美 7-b page check: the Moon in Earth's shadow during the 2000-01-21 total lunar eclipse (the
 * main page's clock starts at J2000 and cannot seek; this is the first total eclipse it reaches).
 *
 * Page: /?dev=1&opening=0, 1920×1200, everything but the Moon hidden (__atlasIsolateBodyV1: the atlas
 * enlarges bodies but keeps the Earth–Moon spacing, so the Moon is inside Earth's display sphere). A
 * requestAnimationFrame watcher clicks 暂停 as soon as the physics clock passes TARGET_JD; the default
 * is DE440's geometric greatest eclipse of 2000-01-21 (computed below from de440s.bsp). The Moon is
 * focused through 搜索 meanwhile. The colour reference is always evaluated at the paused instant.
 * Greatest eclipse on the page (default run only): the watcher also records, every frame from
 * TARGET_JD − 0.2 d to TARGET_JD + 0.2 d (the clock is resumed after the shots), ρ = the distance of
 * the Moon's centre from the line through the Sun's and Earth's centres, from the page's double-precision
 * physics positions (__atlasShadowAxisV1("moon").physics). ρ² is fitted with a quadratic in time
 * (exact for straight-line relative motion; approximation) and its minimum is compared with DE440:
 * same geometric definition (all positions at one instant, as the renderer uses), minimum of ρ found
 * by golden-section search on DE440s positions (TT − TDB ignored).
 * Other dates: EPOCH=<UTC> opens the page at Codex's dev start epoch (`/?epoch=`, `next dev` only),
 * which starts paused there; TARGET_JD is then that instant in TDB and no greatest-eclipse fit is made. Camera (window.__atlasBodyViewV1): on the line from the Moon toward Earth's centre,
 * RADII display radii out, so the whole shadowed face is seen — same rule for both runs.
 * Measured: the linear HDR radiance before exposure and tone mapping (window.__atlasLinearV1) with
 * eclipses on and off at the same instant; per pixel the on/off ratio is the eclipse visibility
 * plus whatever light the eclipse does not touch (ambient fill), per channel.
 * Predicted: for each pixel the ray from the camera (matrices from __atlasRingShadowV1) meets the
 * Moon's display sphere; the point is placed at the same direction × the Moon's radius in km and
 * the renderer's CPU function eclipseVisibility (app/lib/eclipseShadow.ts) is evaluated with the
 * page's own Sun and Earth vectors and Earth as a refracting occluder.
 *
 * Usage: BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge [TARGET_JD=…] [EPOCH=<UTC>] npx tsx scripts/a11/lunar-eclipse-page.mts <label>
 * Writes docs/screenshots/m7b-lunar-eclipse/<label>.jpg and <label>.json.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";
const require = createRequire(import.meta.url);
// ECLIPSE_MODULE: load the prediction from another copy (the "before" run swaps the app module)
const ecl = require(process.env.ECLIPSE_MODULE ?? "../../app/lib/eclipseShadow") as typeof import("../../app/lib/eclipseShadow");

type V = [number, number, number];
const label = process.argv[2] ?? "after";
const outDir = "docs/screenshots/m7b-lunar-eclipse";
const EPOCH = process.env.EPOCH ?? null;
const BASE = `${process.env.BASE_URL ?? "http://127.0.0.1:3002"}/?dev=1&opening=0${EPOCH ? `&epoch=${EPOCH}` : ""}`;
// TDB − UTC = 32.184 s + leap seconds (32 in 2000, 37 from 2017); the ~1.6 ms TDB − TT term is ignored
const epochJdTdb = (iso: string) => {
  const ms = Date.parse(iso), leap = ms >= Date.UTC(2017, 0, 1) ? 37 : 32;
  return 2440587.5 + (ms / 1000 + 32.184 + leap) / 86400;
};

const RADII = 3.2;
const EV_SHIFT = 13;
const SUN_R_KM = ecl.BODY_RADIUS_KM.sun;
const norm = (a: V): V => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
mkdirSync(outDir, { recursive: true });

/** DE440 geometric greatest eclipse (minimum of ρ) near jd0, JD TDB */
function de440GreatestEclipse(jd0: number) {
  const { parseDe440Kernel } = require("../../app/lib/astro/de440Spk") as typeof import("../../app/lib/astro/de440Spk");
  const { De440EphemerisService } = require("../../app/lib/astro/de440Ephemeris") as typeof import("../../app/lib/astro/de440Ephemeris");
  const svc = new De440EphemerisService(parseDe440Kernel(readFileSync(process.env.DE440S ?? "D:/SolarSimData/ephemeris/de440s.bsp")));
  return { svc, ready: svc.prepareWindow({
    start: { scale: "TDB", secondsSinceJ2000: (jd0 - 2451545 - 1) * 86400 }, end: { scale: "TDB", secondsSinceJ2000: (jd0 - 2451545 + 1) * 86400 },
    bodyIds: ["sun", "earth", "moon"], frame: "ICRF", center: "SSB",
  }) };
}
const rho = (S: V, E: V, M: V) => {
  const a = norm([E[0] - S[0], E[1] - S[1], E[2] - S[2]]), v: V = [M[0] - E[0], M[1] - E[1], M[2] - E[2]], k = dot(v, a);
  return Math.hypot(v[0] - k * a[0], v[1] - k * a[1], v[2] - k * a[2]);
};
let de440: { jdTdb: number; rhoKm: number } | null = null;
if (!EPOCH) {
  const { ready } = de440GreatestEclipse(2451564.70);
  const w = await ready;
  const at = (jd: number) => {
    const t = { scale: "TDB" as const, secondsSinceJ2000: (jd - 2451545) * 86400 };
    const P = (id: string) => w.bodyState(id, t, "ICRF", "SSB").posKm as V;
    return rho(P("sun"), P("earth"), P("moon"));
  };
  let lo = 2451564.6, hi = 2451564.8;
  const g = (Math.sqrt(5) - 1) / 2;
  while ((hi - lo) * 86400 > 0.01) {
    const c = hi - g * (hi - lo), d = lo + g * (hi - lo);
    if (at(c) < at(d)) hi = d; else lo = c;
  }
  de440 = { jdTdb: (lo + hi) / 2, rhoKm: at((lo + hi) / 2) };
  console.log("DE440 geometric greatest eclipse JD TDB", de440.jdTdb, "rho km", de440.rhoKm);
}
const TARGET_JD = Number(process.env.TARGET_JD ?? (EPOCH ? epochJdTdb(EPOCH) : de440!.jdTdb));

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1200 } });
await page.addInitScript("globalThis.__name = (f) => f;");
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 120_000 });
// watcher: pause at TARGET_JD; record ρ from the page's physics positions every frame near it
await page.evaluate(({ target, record }) => {
  type Phys = { jdTdb: number; torn: boolean; sunKm: number[]; occluders: { id: string; km: number[] }[] };
  const w = window as unknown as {
    __atlasShadowAxisV1?: (id: string) => { physics: Phys | null } | null;
    __m7bPausedAt?: number; __m7bSamples: { jd: number; rhoKm: number }[]; __m7bStopAt?: number; __m7bDone?: boolean;
  };
  w.__m7bSamples = [];
  const rho = (ph: Phys) => {
    const E = ph.occluders.find((o) => o.id === "earth")?.km, S = ph.sunKm;
    if (!E) return NaN;
    // Moon at the origin: axis a = (E − S)/|E − S|, v = M − E = −E
    const a = [E[0]! - S[0]!, E[1]! - S[1]!, E[2]! - S[2]!], l = Math.hypot(a[0]!, a[1]!, a[2]!);
    const u = a.map((x) => x / l), v = [-E[0]!, -E[1]!, -E[2]!], k = v[0]! * u[0]! + v[1]! * u[1]! + v[2]! * u[2]!;
    return Math.hypot(v[0]! - k * u[0]!, v[1]! - k * u[1]!, v[2]! - k * u[2]!);
  };
  let last = NaN;
  const tick = () => {
    const ph = w.__atlasShadowAxisV1?.("moon")?.physics;
    if (ph && !ph.torn && ph.jdTdb !== last) {
      last = ph.jdTdb;
      if (record && Math.abs(ph.jdTdb - target) <= 0.2) w.__m7bSamples.push({ jd: ph.jdTdb, rhoKm: rho(ph) });
      const pause = document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]');
      // record the pause only once 暂停 could be clicked (it is absent while the search panel is open);
      // with a start epoch the page is already paused there
      if (w.__m7bPausedAt === undefined && ph.jdTdb >= target - 1e-5 && (pause || !record)) { pause?.click(); w.__m7bPausedAt = ph.jdTdb; }
      if (w.__m7bStopAt !== undefined && ph.jdTdb >= w.__m7bStopAt) { pause?.click(); w.__m7bDone = true; return; }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}, { target: TARGET_JD, record: !EPOCH });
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
// 美 11: the selected Moon switches to its Hapke surface when the LRO maps arrive; wait for it so
// every readback below sees the same shading (no-op on builds without the hook)
await page.waitForFunction(() => {
  const h = (window as unknown as { __atlasMoonHapkeV1?: () => { active: boolean } }).__atlasMoonHapkeV1;
  return !h || h().active;
}, undefined, { timeout: 60_000 });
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

// page greatest eclipse: resume, record to TARGET_JD + 0.2 d, fit ρ² = c0 + c1 t + c2 t² (t in days)
let greatest: unknown = null;
if (!EPOCH) {
  await page.evaluate((stop) => {
    (window as unknown as { __m7bStopAt: number }).__m7bStopAt = stop;
    document.querySelector<HTMLButtonElement>('button[aria-label="播放"]')?.click();
  }, TARGET_JD + 0.2);
  await page.waitForFunction(() => (window as unknown as { __m7bDone?: boolean }).__m7bDone === true, undefined, { timeout: 120_000 });
  const samples = (await page.evaluate(() => (window as unknown as { __m7bSamples: { jd: number; rhoKm: number }[] }).__m7bSamples)).filter((x) => Number.isFinite(x.rhoKm));
  const t0 = TARGET_JD;
  // least squares, normal equations for [1, t, t²]
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], bv = [0, 0, 0];
  for (const { jd, rhoKm } of samples) {
    const t = jd - t0, f = [1, t, t * t], y = rhoKm * rhoKm;
    for (let r = 0; r < 3; r++) { bv[r] += f[r]! * y; for (let c = 0; c < 3; c++) A[r]![c] += f[r]! * f[c]!; }
  }
  const det3 = (m: number[][]) => m[0]![0]! * (m[1]![1]! * m[2]![2]! - m[1]![2]! * m[2]![1]!) - m[0]![1]! * (m[1]![0]! * m[2]![2]! - m[1]![2]! * m[2]![0]!) + m[0]![2]! * (m[1]![0]! * m[2]![1]! - m[1]![1]! * m[2]![0]!);
  const D0 = det3(A), coef = [0, 1, 2].map((k) => det3(A.map((row, r) => row.map((v, c) => (c === k ? bv[r]! : v)))) / D0);
  const tMin = -coef[1]! / (2 * coef[2]!);
  const rhoMin = Math.sqrt(Math.max(0, coef[0]! + coef[1]! * tMin + coef[2]! * tMin * tMin));
  const fitRms = Math.sqrt(samples.reduce((s2, { jd, rhoKm }) => { const t = jd - t0; return s2 + (Math.sqrt(Math.max(0, coef[0]! + coef[1]! * t + coef[2]! * t * t)) - rhoKm) ** 2; }, 0) / samples.length);
  const steps = samples.slice(1).map((x, k) => (x.jd - samples[k]!.jd) * 86400);
  greatest = {
    definition: "minimum over time of the Moon centre's distance from the Sun–Earth centre line; page: quadratic fit of ρ² to per-frame physics samples within ±0.2 d; DE440: golden-section on de440s.bsp, same geometric definition",
    samples: samples.length, medianStepS: [...steps].sort((a, b) => a - b)[Math.floor(steps.length / 2)] ?? null, fitRmsKm: fitRms,
    pageJdTdb: t0 + tMin, pageRhoKm: rhoMin, de440JdTdb: de440!.jdTdb, de440RhoKm: de440!.rhoKm,
    pageMinusDe440S: (t0 + tMin - de440!.jdTdb) * 86400, pageMinusDe440RhoKm: rhoMin - de440!.rhoKm,
  };
  console.log("greatest eclipse", JSON.stringify(greatest));
}
const relErr = pixels.filter((x) => x.pred[0] > 1e-3).map((x) => Math.abs(x.ratio[0] - x.pred[0]) / x.pred[0]);
const result = {
  label, base: BASE, pausedAtJdTdb: p.positionsJdTdb, eclipseUniformsJdTdb: p.jdTdb, exposure, displayShotsEv100: ev, camera: { rule: "from the Moon toward Earth's centre", radii: RADII },
  moonScreen: axis.screen, sunKm: p.sunKm, earthKm,
  umbra: summarise(umbra), deepUmbra: summarise(deep),
  litAndPenumbra: { pixels: relErr.length, medianRelErrR: median(relErr), p90RelErrR: [...relErr].sort((a, b) => a - b)[Math.floor(relErr.length * 0.9)] ?? NaN },
  greatestEclipse: greatest,
};
writeFileSync(`${outDir}/${label}.json`, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
await browser.close();
