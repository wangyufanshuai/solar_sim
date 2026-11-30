/**
 * 美 7 / A11 acceptance: where Io's shadow is drawn on Jupiter, against an ephemeris.
 *
 * Two error terms, measured on the running page (main scene, ?dev=1):
 *
 * 1. Event times vs JPL Horizons. Every frame the page's own simulation state is read through
 *    window.__atlasShadowAxisV1("jupiter").physics: Sun and Io in km relative to Jupiter straight
 *    from the physics positions, with the JD those positions belong to (the probe also returns the
 *    clock JD and the clock − positions difference is reported; it is sampled when the call is
 *    made, after the frame was drawn, see scripts/clock-lead.mts for the per-frame measurement). With the same definition as scripts/a11/io-shadow-timing.mts (shadow axis
 *    parallel to the Sun direction seen from Jupiter; ingress / egress when its distance from
 *    Jupiter's centre crosses R = 69 911 km with Io on the sunward side), crossings are found by
 *    linear interpolation of that distance between frames and compared with
 *    scripts/a11/horizons-io-shadow-events.json. Unlike io-shadow-timing.mts this exercises the
 *    page's own integration (its step follows the playback speed), not a separate offline run.
 *
 * 2. Drawn position vs the scene's own geometry. During an Io transit with the shadow on the
 *    camera-facing hemisphere (q·view > 0.4) the clock is paused and the page is captured with
 *    eclipses on and off. Darkening = luminance(off) − luminance(on); the shadow's drawn position
 *    is the darkening-weighted centroid of the connected region (darkening > 25 % of its peak)
 *    nearest the predicted pixel. The predicted pixel is the true shadow axis (Sun centre → Io
 *    centre) meeting the physical sphere, placed on the display sphere by direction and projected
 *    (AtlasBodyScreenProbe). The centroid of a foreshortened disc is taken as its centre, which is
 *    an approximation (bias grows towards the limb, hence the 0.4 facing limit).
 *
 * Pixel → km uses the scale at the disc centre, R_J / r_px (approximation: true on-surface
 * distances are larger by 1/cos of the viewing angle). A timing error Δt moves the shadow along
 * its track by about v·Δt with v the shadow's speed relative to Jupiter's centre, taken here as
 * Io's circular speed √(GM_J / |r_Io|) (approximation; the Sun direction is nearly fixed).
 *
 * Run: BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/a11/shadow-position.mts [outDir]
 * Writes <outDir>/shadow-position.json and on / off / crop PNGs (default docs/handoff/screenshots/m7).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "playwright";

const outDir = process.argv[2] ?? "docs/handoff/screenshots/m7";
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3002") + "/?dev=1&opening=0";
const R_J = 69911;
const GM_JUPITER_KM3_S2 = 126_686_534;
const IO_RADIUS_KM = 1821.6;
const FACING_MIN = 0.4;
mkdirSync(outDir, { recursive: true });

type Ref = { kind: "ingress" | "egress"; jdTdb: number };
const reference = (JSON.parse(readFileSync("scripts/a11/horizons-io-shadow-events.json", "utf8")) as { events: Ref[] }).events;
const refEnd = Math.max(...reference.map((e) => e.jdTdb)) + 0.05;

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript("globalThis.__name = (f) => f;"); // tsx keepNames wrapper
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 120_000 });
await page.waitForTimeout(7000);

// focus Jupiter through 搜索 (as scripts/a11/eclipse-shots.mts)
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
}, undefined);
if (!hit) throw new Error("no search result for 木星");
await page.mouse.click(hit.x, hit.y);
await page.waitForTimeout(500);
await page.keyboard.press("Escape").catch(() => {});
await page.waitForTimeout(4000);

type Sample = { jd: number; f: number | null; leadS: number | null };
type WatchResult = { samples: Sample[]; stoppedAt: number | null; reason: string };

/**
 * Runs in the page every animation frame: records (jd, axis distance − R) for Io, and pauses the
 * clock when `pauseOnFacing` and Io's shadow is on the camera-facing hemisphere, or returns when
 * jd passes `untilJd`.
 */
async function watch(p: Page, opts: { untilJd: number; pauseOnFacing: boolean; timeoutMs: number }): Promise<WatchResult> {
  return p.evaluate(({ untilJd, pauseOnFacing, timeoutMs, ioR, facingMin, rJ }) => new Promise<WatchResult>((resolve) => {
    type Sh = { occluderRadiusKm: number; facing: number | null; q: number[] | null };
    type Ph = { jdTdb: number; torn: boolean; sunKm: number[]; occluders: { id: string; km: number[] }[] };
    type Ax = { jdTdb: number | null; physics: Ph | null; shadows: Sh[] };
    const probe = (window as unknown as { __atlasShadowAxisV1: (id: string) => Ax | null }).__atlasShadowAxisV1;
    const samples: Sample[] = [];
    const start = performance.now();
    let lastJd = -Infinity;
    const tick = () => {
      const a = probe("jupiter");
      const ph = a?.physics;
      if (a && ph && !ph.torn && ph.jdTdb !== lastJd) {
        lastJd = ph.jdTdb;
        const ioP = ph.occluders.find((o) => o.id === "io");
        let f: number | null = null;
        if (ioP) {
          // parallel-ray axis along the Sun direction seen from Jupiter (same as io-shadow-timing.mts)
          const S = ph.sunKm, O = ioP.km;
          const sl = Math.hypot(S[0]!, S[1]!, S[2]!);
          const s = [S[0]! / sl, S[1]! / sl, S[2]! / sl];
          const along = O[0]! * s[0]! + O[1]! * s[1]! + O[2]! * s[2]!;
          if (along > 0) {
            const perp = Math.hypot(O[0]! - along * s[0]!, O[1]! - along * s[1]!, O[2]! - along * s[2]!);
            f = perp - rJ;
          }
        }
        const lead = a.jdTdb !== null ? (a.jdTdb - ph.jdTdb) * 86400 : null;
        const io = a.shadows.find((x) => Math.abs(x.occluderRadiusKm - ioR) < 1);
        if (pauseOnFacing && io && io.q && io.facing !== null && io.facing > facingMin) {
          samples.push({ jd: ph.jdTdb, f, leadS: lead });
          document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]')?.click();
          resolve({ samples, stoppedAt: ph.jdTdb, reason: "facing" });
          return;
        }
        samples.push({ jd: ph.jdTdb, f, leadS: lead });
        if (ph.jdTdb > untilJd) { resolve({ samples, stoppedAt: ph.jdTdb, reason: "until" }); return; }
      }
      if (performance.now() - start > timeoutMs) { resolve({ samples, stoppedAt: null, reason: "timeout" }); return; }
      requestAnimationFrame(tick);
    };
    tick();
  }), { ...opts, ioR: IO_RADIUS_KM, facingMin: FACING_MIN, rJ: R_J });
}

const startJd = await page.evaluate(() => (window as unknown as { __atlasShadowAxisV1: (id: string) => { physics: { jdTdb: number } | null } | null }).__atlasShadowAxisV1("jupiter")?.physics?.jdTdb ?? null);
console.log("simulation JD at start:", startJd);
if (startJd === null) throw new Error("no physics time from __atlasShadowAxisV1");

// phase 1: run until the first camera-facing Io transit (pauses there)
const first = await watch(page, { untilJd: Infinity, pauseOnFacing: true, timeoutMs: 600_000 });
console.log("phase 1:", first.reason, first.stoppedAt);
if (first.reason !== "facing") throw new Error("no camera-facing Io transit within 10 min");
await page.waitForTimeout(1500);

// phase 2: same-instant captures with eclipses on and off
type Ax = { jdTdb: number; physics: { jdTdb: number } | null; bodyRadiusKm: number; screen: { x: number; y: number; r: number }; shadows: { occluderKm: number[]; occluderRadiusKm: number; facing: number | null; px: { x: number; y: number } | null; q: number[] | null }[] };
const axis = await page.evaluate(() => (window as unknown as { __atlasShadowAxisV1: (id: string) => unknown }).__atlasShadowAxisV1("jupiter")) as Ax;
const setEclipses = (on: boolean) => page.evaluate((v) => (window as unknown as { __atlasEclipseV1: (id: string, on: boolean) => unknown }).__atlasEclipseV1("jupiter", v), on);
await setEclipses(true);
await page.waitForTimeout(600);
const onPng = await page.screenshot({ path: `${outDir}/io-shadow-on.png` });
await setEclipses(false);
await page.waitForTimeout(600);
const offPng = await page.screenshot({ path: `${outDir}/io-shadow-off.png` });
await setEclipses(true);

const io = axis.shadows.find((s) => Math.abs(s.occluderRadiusKm - IO_RADIUS_KM) < 1);
// the render check needs the shadow on the disc at the captured instant; when it is not (the
// positions moved on after the pause), the event times below are still measured and the reason is recorded
const captureError = !io?.px ? `Io shadow axis does not meet Jupiter at the captured instant (paused at positions JD ${first.stoppedAt}, captured clock JD ${axis.jdTdb}, positions JD ${axis.physics?.jdTdb ?? null})` : null;
if (captureError) console.log(captureError);

// darkening map and blob centroid, computed in the page on a canvas
const blob = captureError ? { found: false as const, peak: 0 } : await page.evaluate(async ({ on, off, pred }) => {
  const load = (b64: string) => new Promise<ImageData>((res) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = img.width; c.height = img.height;
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      res(g.getImageData(0, 0, img.width, img.height));
    };
    img.src = `data:image/png;base64,${b64}`;
  });
  const A = await load(on), B = await load(off);
  const w = A.width, h = A.height;
  const lum = (d: Uint8ClampedArray, i: number) => 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
  const dark = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) dark[i] = Math.max(0, lum(B.data, 4 * i) - lum(A.data, 4 * i));
  // peak near the prediction (within 60 px), then flood-fill above 25 % of that peak
  let peak = 0, seed = -1;
  const R0 = 60;
  for (let y = Math.max(0, Math.round(pred.y) - R0); y < Math.min(h, Math.round(pred.y) + R0); y++) {
    for (let x = Math.max(0, Math.round(pred.x) - R0); x < Math.min(w, Math.round(pred.x) + R0); x++) {
      const v = dark[y * w + x]!;
      if (v > peak) { peak = v; seed = y * w + x; }
    }
  }
  if (seed < 0 || peak < 4) return { found: false, peak };
  const thr = 0.25 * peak;
  const seen = new Uint8Array(w * h);
  const stack = [seed];
  seen[seed] = 1;
  let sw = 0, sx = 0, sy = 0, n = 0, minX = w, maxX = 0, minY = h, maxY = 0;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w, y = (i - x) / w, v = dark[i]!;
    sw += v; sx += v * x; sy += v * y; n++;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    for (const j of [i - 1, i + 1, i - w, i + w]) {
      if (j < 0 || j >= w * h || seen[j] || dark[j]! < thr) continue;
      if (Math.abs((j % w) - x) > 1) continue; // no wrap across rows
      seen[j] = 1;
      stack.push(j);
    }
  }
  // +0.5: pixel centres
  return { found: true, peak, pixels: n, x: sx / sw + 0.5, y: sy / sw + 0.5, box: [minX, minY, maxX, maxY] };
}, { on: onPng.toString("base64"), off: offPng.toString("base64"), pred: io!.px! });
if (!captureError && !blob.found) throw new Error(`no darkening near the predicted pixel (peak ${blob.peak})`);

// phase 3: resume and run through the Horizons window for the event times
await page.evaluate(() => document.querySelector<HTMLButtonElement>('button[aria-label="播放"]')?.click());
const second = first.stoppedAt! < refEnd ? await watch(page, { untilJd: refEnd, pauseOnFacing: false, timeoutMs: 600_000 }) : { samples: [], stoppedAt: null, reason: "skipped" };
console.log("phase 3:", second.reason, second.stoppedAt);
await browser.close();

// event crossings in the page's samples
const samples = [...first.samples, ...second.samples].sort((a, b) => a.jd - b.jd);
// crossings by the positions' own JD (`jd`) and by the clock JD shown with them (`jd` + lead)
function crossingsBy(jdOf: (s: Sample) => number): (Ref & { stepS: number })[] {
  const out: (Ref & { stepS: number })[] = [];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!, b = samples[i]!;
    const ja = jdOf(a), jb = jdOf(b);
    if (a.f === null || b.f === null || jb <= ja) continue;
    if ((a.f > 0) === (b.f > 0)) continue;
    const t = a.f / (a.f - b.f);
    out.push({ kind: a.f > 0 ? "ingress" : "egress", jdTdb: ja + t * (jb - ja), stepS: (jb - ja) * 86400 });
  }
  return out;
}
function timingOf(crossings: (Ref & { stepS: number })[]) {
  return reference.map((r) => {
    const m = crossings.filter((c) => c.kind === r.kind).sort((x, y) => Math.abs(x.jdTdb - r.jdTdb) - Math.abs(y.jdTdb - r.jdTdb))[0];
    const ok = m && Math.abs(m.jdTdb - r.jdTdb) < 0.05;
    return { kind: r.kind, horizonsJd: r.jdTdb, pageJd: ok ? m.jdTdb : null, diffS: ok ? (m.jdTdb - r.jdTdb) * 86400 : null, frameStepS: ok ? m.stepS : null };
  });
}
const steps = samples.slice(1).map((s, i) => (s.jd - samples[i]!.jd) * 86400).filter((x) => x > 0).sort((x, y) => x - y);
const timing = timingOf(crossingsBy((x) => x.jd));
const timingByClock = timingOf(crossingsBy((x) => x.jd + (x.leadS ?? 0) / 86400));

const O = io?.occluderKm ?? [421_700, 0, 0]; // Io's mean orbital radius when the capture failed
const ioSpeedKmS = Math.sqrt(GM_JUPITER_KM3_S2 / Math.hypot(O[0]!, O[1]!, O[2]!));
const kmPerPx = axis.bodyRadiusKm / axis.screen.r;
const renderErrPx = blob.found && io?.px ? Math.hypot(blob.x! - io.px.x, blob.y! - io.px.y) : null;
const timed = timing.filter((t) => t.diffS !== null).map((t) => Math.abs(t.diffS!));
const worstTimingS = timed.length ? Math.max(...timed) : null;
const result = {
  generatedAt: new Date().toISOString(),
  page: BASE,
  definition: "see header of scripts/a11/shadow-position.mts",
  clockLeadS: (() => {
    const l = samples.map((x) => x.leadS).filter((x): x is number => x !== null).sort((x, y) => x - y);
    return l.length ? { min: l[0], median: l[Math.floor(l.length / 2)], max: l[l.length - 1], note: "clock JD − positions JD while playing" } : null;
  })(),
  frameStepS: steps.length ? { min: steps[0], median: steps[Math.floor(steps.length / 2)], max: steps[steps.length - 1] } : null,
  timing,
  worstTimingS,
  /** the same events read with the clock shown in the frame that drew the positions (what a viewer reads off the time display) */
  timingByClock,
  capture: {
    error: captureError,
    pausedPositionsJdTdb: first.stoppedAt,
    clockJdTdb: axis.jdTdb,
    positionsJdTdb: axis.physics?.jdTdb ?? null,
    jupiterScreen: axis.screen,
    kmPerPxAtDiscCentre: kmPerPx,
    ioFacing: io?.facing ?? null,
    predictedPx: io?.px ?? null,
    drawnCentroidPx: blob.found ? { x: blob.x, y: blob.y } : null,
    darkening: blob.found ? { peak: blob.peak, pixels: blob.pixels, box: blob.box } : null,
    renderErrorPx: renderErrPx,
    renderErrorKmApprox: renderErrPx !== null ? renderErrPx * kmPerPx : null,
  },
  ephemeris: {
    ioSpeedKmS,
    alongTrackKmFromWorstTiming: worstTimingS !== null ? worstTimingS * ioSpeedKmS : null,
    alongTrackPxFromWorstTiming: worstTimingS !== null ? (worstTimingS * ioSpeedKmS) / kmPerPx : null,
  },
};
writeFileSync(`${outDir}/shadow-position.json`, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
