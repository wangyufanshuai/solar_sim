/**
 * 美 7-c acceptance: Jupiter's Galilean-moon shadows drawn from Codex's shadow ephemeris
 * (app/lib/astro/galileanShadowEphemeris.ts) on the running page.
 *
 * Each page load starts paused at a dev start epoch (`/?epoch=<UTC>`, Codex initial-epoch.md); the
 * epoch is the reference TDB minus 64.184 s (TT − TAI 32.184 s + 32 leap seconds in 2000; the
 * ~1.6 ms TDB − TT term is ignored) and the page reports the TDB it actually used.
 *
 * 1. Contact times. For each shadow-ingress / shadow-egress in `events` the page is loaded at
 *    t − 30 s and t + 30 s. At each instant the eclipse uniforms Jupiter's shader receives are read
 *    (window.__atlasShadowAxisV1("jupiter").shadows: the Sun → moon ray and its closest approach to
 *    Jupiter's centre, `impactKm`), and f = impactKm − 69 911 km. The contact is the zero of f by
 *    linear interpolation between the two instants (f changes by ~1 000 km/min and is close to linear
 *    over a minute; approximation). It is compared with the ephemeris event time, which uses the same
 *    definition (Codex: Sun → moon centre ray crossing the sphere's limb).
 * 2. Drawn position. The default page (clock from J2000, as users see it) is opened and Jupiter is
 *    focused through 搜索 (this also checks that selecting Jupiter fetches the ephemeris); then a
 *    requestAnimationFrame watcher pauses the clock once it passes the middle of the moon's next
 *    transit at least 0.25 d ahead. Camera (window.__atlasBodyViewV1): 3 display radii out along the
 *    surface normal at the shadow point, so the shadow is seen face-on (in 2000 the Sun is ~3° off
 *    Jupiter's equator and Ganymede's shadow falls near 50° latitude, close to the limb in the focus
 *    view, where the centroid below is biased). Captured with eclipses on and off. Darkening = luminance(off) − luminance(on); the drawn shadow is the darkening-weighted
 *    centroid of the connected region above 25 % of its peak nearest the predicted pixel (same method
 *    as shadow-position.mts; a foreshortened disc's centroid is taken as its centre, an approximation).
 *    The predicted pixel is the probe's projection of the uniforms' shadow axis; separately the
 *    uniforms' axis point (q × R_J) is compared in km with `shadowAxisSurfaceKm` from Codex's
 *    sampleGalileanShadows at the page's TDB, computed here in Node.
 *    The same instant and camera are captured once more with the ephemeris switched off (the N-body
 *    positions used before 美 7-c) for the before/after pair; reported: the shift of the drawn
 *    centroid and of the shadow axis point in km.
 *
 * Run: BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/a11/galilean-ephemeris-check.mts [outDir]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { createRequire } from "node:module";
import type { GalileanShadowEphemeris } from "../../app/lib/astro/galileanShadowEphemeris";

const require = createRequire(import.meta.url);
const { sampleGalileanShadows } = require("../../app/lib/astro/galileanShadowEphemeris") as typeof import("../../app/lib/astro/galileanShadowEphemeris");
const ephemeris = require("../../app/lib/astro/fixtures/galilean-shadow-ephemeris.json") as GalileanShadowEphemeris;
const outDir = process.argv[2] ?? "docs/screenshots/m7c-galilean-ephemeris";
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3002";
const R_J = 69911;
const TDB_MINUS_UTC_S = 64.184;
const MOON_R: Record<string, number> = { io: 1821.6, europa: 1560.8, ganymede: 2634.1 };
const J2000_UTC_MS = Date.UTC(2000, 0, 1, 12, 0, 0);
mkdirSync(outDir, { recursive: true });

type Shadow = { occluderRadiusKm: number; impactKm: number; behind: boolean; q: number[] | null; facing: number | null; px: { x: number; y: number } | null };
type Axis = { jdTdb: number | null; positionsJdTdb: number | null; bodyRadiusKm: number; screen: { x: number; y: number; r: number }; shadows: Shadow[]; galilean: { loaded: boolean; enabled: boolean } };

function utcFor(tdbSeconds: number) {
  return new Date(J2000_UTC_MS + (tdbSeconds - TDB_MINUS_UTC_S) * 1000).toISOString().replace(/\.(\d{3})Z$/, ".$1Z");
}

async function open(browser: Browser, tdbSeconds: number): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript("globalThis.__name = (f) => f;");
  await page.goto(`${BASE}/?dev=1&opening=0&epoch=${utcFor(tdbSeconds)}`, { waitUntil: "domcontentloaded" });
  await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 180_000 });
  // wait for the physics to sit at the epoch (DE440 initial state loaded)
  await page.waitForFunction((t) => {
    const a = (window as unknown as { __atlasShadowAxisV1?: (id: string) => { positionsJdTdb: number | null } | null }).__atlasShadowAxisV1?.("jupiter");
    return a?.positionsJdTdb != null && Math.abs((a.positionsJdTdb - 2451545) * 86400 - t) < 5;
  }, tdbSeconds, { timeout: 180_000, polling: 500 });
  return page;
}

const axisOf = (page: Page) => page.evaluate(() => (window as unknown as { __atlasShadowAxisV1: (id: string) => unknown }).__atlasShadowAxisV1("jupiter")) as Promise<Axis>;
const loadEphemeris = async (page: Page, on = true) => {
  await page.evaluate((v) => (window as unknown as { __atlasGalileanEphemerisV1: (on: boolean) => unknown }).__atlasGalileanEphemerisV1(v), on);
  await page.waitForFunction(() => (window as unknown as { __atlasShadowAxisV1: (id: string) => { galilean: { loaded: boolean } } }).__atlasShadowAxisV1("jupiter")?.galilean.loaded, undefined, { timeout: 60_000 });
  await page.waitForTimeout(400); // a few frames so the uniforms are refilled
};
const shadowOf = (a: Axis, moon: string) => a.shadows.find((s) => Math.abs(s.occluderRadiusKm - MOON_R[moon]!) < 1) ?? null;

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});

// 1. contact times
const cases = (["io", "europa", "ganymede"] as const).flatMap((moon) => {
  const ev = ephemeris.events.filter((e) => e.moonId === moon && e.kind.startsWith("shadow-"));
  const firstIngress = ev.findIndex((e) => e.kind === "shadow-ingress");
  return [ev[firstIngress]!, ev[firstIngress + 1]!];
});
// REUSE_TIMING=1: keep part 1 from the previous result in outDir (only part 2 is rerun)
const previous = process.env.REUSE_TIMING ? JSON.parse(readFileSync(`${outDir}/galilean-ephemeris-check.json`, "utf8")) as { timing: { diffS: number | null }[] } : null;
const timing: unknown[] & { diffS: number | null }[] = previous ? previous.timing : [];
for (const ev of previous ? [] : cases) {
  const rows = [];
  for (const dt of [-30, 30]) {
    const page = await open(browser, ev.tdbSecondsSinceJ2000 + dt);
    await loadEphemeris(page);
    const a = await axisOf(page);
    const s = shadowOf(a, ev.moonId);
    rows.push({ tdbS: (a.positionsJdTdb! - 2451545) * 86400, f: s ? s.impactKm - R_J : null, behind: s?.behind ?? null });
    await page.close();
  }
  const [a, b] = rows;
  const crossing = a!.f !== null && b!.f !== null && (a!.f > 0) !== (b!.f > 0) ? a!.tdbS + (b!.tdbS - a!.tdbS) * a!.f / (a!.f - b!.f) : null;
  const diffS = crossing === null ? null : crossing - ev.tdbSecondsSinceJ2000;
  timing.push({ moon: ev.moonId, kind: ev.kind, ephemerisTdbS: ev.tdbSecondsSinceJ2000, samples: rows, pageTdbS: crossing, diffS });
  console.log(ev.moonId, ev.kind, "diff s", diffS);
}

// 2. drawn position, mid-transit
async function capture(page: Page, tag: string) {
  const set = (on: boolean) => page.evaluate((v) => (window as unknown as { __atlasEclipseV1: (id: string, on: boolean) => unknown }).__atlasEclipseV1("jupiter", v), on);
  await set(true); await page.waitForTimeout(600);
  const on = await page.screenshot();
  await set(false); await page.waitForTimeout(600);
  const off = await page.screenshot();
  await set(true); await page.waitForTimeout(300);
  return { on, off, tag };
}

async function centroid(page: Page, on: Buffer, off: Buffer, pred: { x: number; y: number }) {
  return page.evaluate(async ({ on, off, pred }) => {
    const load = (b64: string) => new Promise<ImageData>((res) => {
      const img = new Image();
      img.onload = () => { const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const g = c.getContext("2d")!; g.drawImage(img, 0, 0); res(g.getImageData(0, 0, img.width, img.height)); };
      img.src = `data:image/png;base64,${b64}`;
    });
    const A = await load(on), B = await load(off);
    const w = A.width, h = A.height;
    const lum = (d: Uint8ClampedArray, i: number) => 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
    const dark = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) dark[i] = Math.max(0, lum(B.data, 4 * i) - lum(A.data, 4 * i));
    let peak = 0, seed = -1;
    const R0 = 60;
    for (let y = Math.max(0, Math.round(pred.y) - R0); y < Math.min(h, Math.round(pred.y) + R0); y++)
      for (let x = Math.max(0, Math.round(pred.x) - R0); x < Math.min(w, Math.round(pred.x) + R0); x++) {
        const v = dark[y * w + x]!; if (v > peak) { peak = v; seed = y * w + x; }
      }
    if (seed < 0 || peak < 4) return { found: false as const, peak };
    const thr = 0.25 * peak, seen = new Uint8Array(w * h), stack = [seed];
    seen[seed] = 1;
    let sw = 0, sx = 0, sy = 0, n = 0;
    while (stack.length) {
      const i = stack.pop()!, x = i % w, y = (i - x) / w, v = dark[i]!;
      sw += v; sx += v * x; sy += v * y; n++;
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        if (j < 0 || j >= w * h || seen[j] || dark[j]! < thr || Math.abs((j % w) - x) > 1) continue;
        seen[j] = 1; stack.push(j);
      }
    }
    return { found: true as const, peak, pixels: n, x: sx / sw + 0.5, y: sy / sw + 0.5 };
  }, { on: on.toString("base64"), off: off.toString("base64"), pred });
}

async function focusJupiter(page: Page) {
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await page.keyboard.type("木星");
  await page.waitForTimeout(800);
  const hit = await page.evaluate(() => {
    for (const el of Array.from(document.querySelectorAll("*"))) {
      if (el.children.length || el.textContent?.trim() !== "木星") continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.left < 300) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    return null;
  });
  if (!hit) throw new Error("no search result for 木星");
  await page.mouse.click(hit.x, hit.y);
  await page.waitForTimeout(500);
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(5000);
}

const positions = [];
for (const moon of ["io", "europa", "ganymede"] as const) {
  const ev = ephemeris.events.filter((e) => e.moonId === moon && e.kind.startsWith("shadow-"));
  // default page (no start epoch): the clock runs from J2000 as users see it
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const requests: string[] = [];
  page.on("request", (r) => { if (/galilean-shadow-ephemeris/.test(r.url())) requests.push(r.url()); });
  await page.addInitScript("globalThis.__name = (f) => f;");
  await page.goto(`${BASE}/?dev=1&opening=0`, { waitUntil: "domcontentloaded" });
  await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 180_000 });
  const loadedBeforeFocus = (await axisOf(page)).galilean.loaded;
  await focusJupiter(page);
  const loadedByFocus = (await axisOf(page)).galilean.loaded;
  // next transit whose middle is at least 0.25 d ahead of the running clock; pause there
  const nowS = ((await axisOf(page)).positionsJdTdb! - 2451545) * 86400;
  const i = ev.findIndex((e, k) => e.kind === "shadow-ingress" && ev[k + 1] && (e.tdbSecondsSinceJ2000 + ev[k + 1]!.tdbSecondsSinceJ2000) / 2 > nowS + 0.25 * 86400);
  if (i < 0) throw new Error(`no ${moon} transit left in the window after ${nowS} s`);
  const mid = (ev[i]!.tdbSecondsSinceJ2000 + ev[i + 1]!.tdbSecondsSinceJ2000) / 2;
  await page.evaluate((target) => {
    const w = window as unknown as { __atlasShadowAxisV1?: (id: string) => { positionsJdTdb: number | null } | null; __m7cPausedAt?: number };
    const tick = () => {
      const r = w.__atlasShadowAxisV1?.("jupiter");
      const pause = document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]');
      if (r?.positionsJdTdb != null && r.positionsJdTdb >= target && pause) { pause.click(); w.__m7cPausedAt = r.positionsJdTdb; return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, 2451545 + mid / 86400);
  await page.waitForFunction(() => (window as unknown as { __m7cPausedAt?: number }).__m7cPausedAt !== undefined, undefined, { timeout: 300_000 });
  await page.waitForTimeout(1500);
  await loadEphemeris(page, true);
  // camera along the surface normal at the shadow point (window.__atlasBodyViewV1), so the shadow is
  // seen face-on; the moon lies along the Sun ray, which is off that normal by the shadow's angle
  const q0 = shadowOf(await axisOf(page), moon)?.q;
  if (q0) {
    await page.evaluate(({ dir }) => (window as unknown as { __atlasBodyViewV1: (id: string, d: number[], r: number) => unknown }).__atlasBodyViewV1("jupiter", dir, 3), { dir: q0 });
    await page.waitForTimeout(1500);
  }
  const a = await axisOf(page);
  const s = shadowOf(a, moon);
  const tdbS = (a.positionsJdTdb! - 2451545) * 86400;
  const ref = sampleGalileanShadows(ephemeris, { scale: "TDB", secondsSinceJ2000: tdbS })!.moons.find((m) => m.moonId === moon)!.shadowAxisSurfaceKm;
  const pageKm = s?.q ? s.q.map((x) => x * R_J) : null;
  const axisDiffKm = ref && pageKm ? Math.hypot(pageKm[0]! - ref[0], pageKm[1]! - ref[1], pageKm[2]! - ref[2]) : null;
  const after = await capture(page, "after");
  const blobAfter = s?.px ? await centroid(page, after.on, after.off, s.px) : null;
  // before: same instant and camera, N-body positions (the page before 美 7-c)
  const setEphemeris = async (on: boolean) => {
    await page.evaluate((v) => (window as unknown as { __atlasGalileanEphemerisV1: (on: boolean) => unknown }).__atlasGalileanEphemerisV1(v), on);
    await page.waitForTimeout(500);
  };
  await setEphemeris(false);
  const b = await axisOf(page);
  const sb = shadowOf(b, moon);
  const before = await capture(page, "before");
  const blobBefore = sb?.px ? await centroid(page, before.on, before.off, sb.px) : null;
  // same-camera crops around the shadow (jpg evidence)
  if (s?.px) {
    const half = 150;
    const clip = { x: Math.max(0, Math.round(s.px.x) - half), y: Math.max(0, Math.round(s.px.y) - half), width: 2 * half, height: 2 * half };
    await page.screenshot({ path: `${outDir}/${moon}-before.jpg`, type: "jpeg", quality: 90, clip });
    await setEphemeris(true);
    await page.screenshot({ path: `${outDir}/${moon}-after.jpg`, type: "jpeg", quality: 90, clip });
  }
  await setEphemeris(true);
  const err = (blob: Awaited<ReturnType<typeof centroid>> | null, sh: Shadow | null) => blob?.found && sh?.px ? Math.hypot(blob.x - sh.px.x, blob.y - sh.px.y) : null;
  const row = {
    moon, pausedAtTdbS: tdbS, midTransitTdbS: mid, clockAtFocusTdbS: nowS, facing: s?.facing ?? null, camera: "__atlasBodyViewV1 along the shadow point's normal, 3 display radii", jupiterScreenRadiusPx: a.screen.r,
    fetch: { loadedBeforeFocus, loadedByFocus, requests: requests.length },
    uniformsVsCodexAxisKm: axisDiffKm,
    after: { predictedPx: s?.px ?? null, drawnPx: blobAfter?.found ? { x: blobAfter.x, y: blobAfter.y } : null, errorPx: err(blobAfter, s) },
    before: { predictedPx: sb?.px ?? null, drawnPx: blobBefore?.found ? { x: blobBefore.x, y: blobBefore.y } : null, errorPx: err(blobBefore, sb) },
    beforeToAfterShiftPx: blobAfter?.found && blobBefore?.found ? Math.hypot(blobAfter.x - blobBefore.x, blobAfter.y - blobBefore.y) : null,
    beforeToAfterAxisShiftKm: s?.q && sb?.q ? R_J * Math.hypot(s.q[0]! - sb.q[0]!, s.q[1]! - sb.q[1]!, s.q[2]! - sb.q[2]!) : null,
  };
  positions.push(row);
  console.log(JSON.stringify(row));
  await page.close();
}
await browser.close();

const worstTimingS = Math.max(...timing.map((t) => Math.abs(t.diffS ?? Infinity)));
const worstPx = Math.max(...positions.map((p) => p.after.errorPx ?? Infinity));
const result = { generatedAt: new Date().toISOString(), base: BASE, definition: "see header of scripts/a11/galilean-ephemeris-check.mts", timing, worstTimingS, positions, worstRenderErrorPx: worstPx, pass: worstTimingS < 1 && worstPx < 0.5 };
writeFileSync(`${outDir}/galilean-ephemeris-check.json`, JSON.stringify(result, null, 2) + "\n");
console.log("worst timing s", worstTimingS, "worst px", worstPx, "pass", result.pass);
