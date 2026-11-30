/**
 * Roadmap X2-v (step 1) acceptance: /fiction/signals in headless Edge/Chromium at 1440×900.
 *
 * 1. Wavefront radius (acceptance: < 1 px). For each signal at several times, the page shows only
 *    that signal's wavefront (dev hook: measure mode hides the grid, sites, paths and labels; the
 *    ring and its faint disc stay) with the HUD hidden, and a page screenshot is taken. 512 points of
 *    the expected circle — centre p_emit, radius t − t_emit light-years, in the plane z = 0 — are
 *    projected with the page camera's own projectionMatrix and matrixWorldInverse (read back through
 *    window.__fictionSignals) to pixel coordinates (pixel (i, j) covers [i, i+1] × [j, j+1]). Along the
 *    projected curve's outward normal the screenshot's max(R, G, B) is sampled bilinearly from −6 to
 *    +6 px in 0.25 px steps; the centroid of the part above half the local peak is the ring's measured
 *    position. Its signed offset from the expected curve is the radial error. In the plan view a
 *    least-squares circle (Kåsa fit) through the measured points gives the measured radius and centre,
 *    compared with the projected expected ones; the oblique view reports the offsets only. Points
 *    under the badge or within 8 px of the edge are skipped. Before emission the same screenshot must
 *    equal, pixel for pixel, a reference screenshot with no signal shown (measure mode, only = none);
 *    the reference contains the badge and the dev-mode Next.js indicator, which are not the scene.
 * 2. Delivery order. With the HUD shown, the receiver's list (data-signal-id of each item, in DOM
 *    order) is read at t just below 11.3 (11.3 − 1e-9 and 11.299) and at 11.3, 11.5, 12, and compared
 *    with deliveredSignalsAt from the replay module.
 * 3. C pending. At t = 0, 0.5, …, 12 and 11.3 the all-knowing list contains C with the text
 *    "待送达（13.3 年）", and C is never in the receiver's list.
 * 4. Real-ephemeris isolation (copied from x1v-hourglass-check.mts): /flight at slider 0.37,
 *    __flightDebug.state() read, the same JS realm client-navigates to /fiction/signals, plays, switches
 *    view, navigates back; the JSON is compared byte for byte, plus a fresh page.
 * 5. Badge. "虚构 · 反事实参数" visible, inside the viewport and without controls in every state above.
 * 6. Same-camera screenshots at t = 0, 5, 11.3, 12 (plan view, HUD shown, fresh page load) and the
 *    oblique view at t = 5 and 11.3, made into JPG montages. Step 2 adds a before/after montage: the
 *    "before" PNGs (output/playwright/x2v-before, taken on the step-1 tree with the same viewport and
 *    camera fit) on the top row, this run's on the bottom, and compares the recorded camera matrices.
 *
 * Step 2 (X2-b civilizations; the page now draws the wavefronts from the X2-b replay's signalReplay):
 * 7a. Seed re-run in the browser: clicking "重跑" runs rerunFictionCivilizationReplay in the page; every
 *     frame's stateHashAfter (read through the hook) must equal the fixture's, the final hash shown in
 *     the DOM must be 202e1d0d and the page must report 121/121. "种子 +1" must give a different
 *     sequence, equal to the same re-run done here in Node. "默认种子" goes back for the rest.
 * 7b. Leaks at t = 11.3, from the DOM panel after selecting each civilization: receiver shows A and B,
 *     source-a not B, source-b not A; every panel equals observationsFor and lists only signals the
 *     full plan delivers to that civilization.
 * 7c. Time consistency at ≥ 10 random t in [0, 12] (fixed PRNG seed) plus a pause during playback,
 *     a slider scrub, a timeline click and the edge times 11.3 − 1e-9, 11.3, 12. At each, with t read
 *     back from the page: the HUD clock; for every civilization the panel's frame, energy, water, mode
 *     and action against an independent linear scan (latest snapshot with frame time ≤ t, action event
 *     of that tick) and its list against observationsFor at t; the power-map label state; every
 *     wavefront radius against t − t_emit; and, for every front of radius ≥ 0.5 ly, the ring measured
 *     on screen as in 1 (plan view, Kåsa fit).
 *
 *   PW_CHANNEL=msedge npx tsx scripts/fiction/x2v-signals-check.mts [outDir] [baseUrl]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import sharp from "sharp";
import * as THREE from "three";
import { chromium, type Page } from "playwright";

const require = createRequire(import.meta.url);
const { deliveredSignalsAt } = require("../../app/lib/fiction/sim/fictionSignalReplay.ts") as typeof import("../../app/lib/fiction/sim/fictionSignalReplay");
const { observationsFor, rerunFictionCivilizationReplay } = require("../../app/lib/fiction/sim/fictionCivilizationReplay.ts") as typeof import("../../app/lib/fiction/sim/fictionCivilizationReplay");
type CivReplay = import("../../app/lib/fiction/sim/fictionCivilizationReplay").FictionCivilizationReplay;
type CivId = import("../../app/lib/fiction/sim/fictionSignalReplay").FictionCivilizationId;

const [outDir = "docs/handoff/screenshots/x2v", base = "http://127.0.0.1:3002"] = process.argv.slice(2);
const shotDir = "output/playwright/x2v";
mkdirSync(outDir, { recursive: true });
mkdirSync(shotDir, { recursive: true });
// step 2: the page draws the X2-b replay's signalReplay (A, B, C plus the rule replies)
const civFixture = JSON.parse(readFileSync("app/lib/fiction/fixtures/fiction-civilization-demo.json", "utf8")) as CivReplay;
const replay = civFixture.signalReplay;
const RECEIVER = "fiction:civ/receiver" as const;
const W = 1440, H = 900;

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const errors: string[] = [];
const notFound: string[] = [];
const newPage = async () => {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("response", (r) => { if (r.status() === 404) notFound.push(new URL(r.url()).pathname); });
  await page.addInitScript("globalThis.__name = (f) => f;");
  return page;
};
const frames = (page: Page, n: number) => page.evaluate(`new Promise((r) => { let k = ${n}; const f = () => (--k <= 0 ? r(0) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
const sg = (page: Page, js: string) => page.evaluate(`(() => { const f = globalThis.__fictionSignals; return ${js}; })()`);
const waitReady = async (page: Page) => {
  await page.waitForFunction("!!globalThis.__fictionSignals && globalThis.__fictionSignals.ready() && !!globalThis.__fictionSignals.state().camera", undefined, { timeout: 120_000 });
  await frames(page, 20);
};
const setT = async (page: Page, t: number) => { await sg(page, `(f.setT(${t}), 0)`); await frames(page, 6); };
type Cam = { matrixWorldInverse: number[]; projectionMatrix: number[] };
type State = { t: number; delivered: string[]; camera: Cam; fronts: { signalId: string; center: number[]; emittedAt: number; ringRadiusLy: number | null }[] };
const state = async (page: Page) => (await sg(page, "f.state()")) as State;

const page = await newPage();
await page.goto(`${base}/fiction/signals`, { waitUntil: "networkidle" });
await waitReady(page);

const badges: { where: string; ok: boolean }[] = [];
const badgeCheck = async (where: string, p: Page = page) => {
  const b = p.getByTestId("fiction-badge");
  const box = await b.boundingBox();
  const text = (await b.textContent()) ?? "";
  const controls = await b.locator("button, a, input, [role=button]").count();
  const visible = await b.isVisible();
  const ok = visible && !!box && box.x >= 0 && box.y >= 0 && box.x + box.width <= W && box.y + box.height <= H && text.includes("虚构 · 反事实参数") && controls === 0;
  badges.push({ where, ok });
  return box;
};
const badgeBox = (await badgeCheck("initial"))!;
const underBadge = (x: number, y: number) => x >= badgeBox.x - 8 && x <= badgeBox.x + badgeBox.width + 8 && y >= badgeBox.y - 8 && y <= badgeBox.y + badgeBox.height + 8;

// 1: wavefront radius --------------------------------------------------------------------------
const project = (cam: Cam) => {
  const m = new THREE.Matrix4().fromArray(cam.projectionMatrix).multiply(new THREE.Matrix4().fromArray(cam.matrixWorldInverse));
  return (x: number, y: number, z: number): [number, number] => {
    const v = new THREE.Vector3(x, y, z).applyMatrix4(m);
    return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H];
  };
};
const readImage = async (png: Buffer) => {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== W || info.height !== H) throw new Error(`screenshot ${info.width}×${info.height}`);
  const lum = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) lum[i] = Math.max(data[3 * i]!, data[3 * i + 1]!, data[3 * i + 2]!);
  return lum;
};
// bilinear at continuous pixel coordinates (pixel centres at i + 0.5)
const sample = (img: Float32Array, x: number, y: number) => {
  const u = x - 0.5, v = y - 0.5, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
  const at = (a: number, b: number) => (a < 0 || b < 0 || a >= W || b >= H ? 0 : img[b * W + a]!);
  return (1 - fu) * (1 - fv) * at(i, j) + fu * (1 - fv) * at(i + 1, j) + (1 - fu) * fv * at(i, j + 1) + fu * fv * at(i + 1, j + 1);
};
/** Kåsa least-squares circle through points: minimises Σ (x² + y² + D x + E y + F)² */
const fitCircle = (pts: [number, number][]) => {
  const A = Array.from({ length: 3 }, () => [0, 0, 0]), b = [0, 0, 0];
  for (const [x, y] of pts) {
    const row = [x, y, 1], rhs = -(x * x + y * y);
    for (let i = 0; i < 3; i++) { b[i]! += row[i]! * rhs; for (let j = 0; j < 3; j++) A[i]![j]! += row[i]! * row[j]!; }
  }
  const s = new THREE.Matrix3().set(A[0]![0]!, A[0]![1]!, A[0]![2]!, A[1]![0]!, A[1]![1]!, A[1]![2]!, A[2]![0]!, A[2]![1]!, A[2]![2]!).invert();
  const [D, E, F] = new THREE.Vector3(...(b as [number, number, number])).applyMatrix3(s).toArray();
  const cx = -D / 2, cy = -E / 2;
  return { cx, cy, r: Math.sqrt(cx * cx + cy * cy - F) };
};

const N = 512;
const measureRing = (img: Float32Array, cam: Cam, center: number[], r: number) => {
  const P = project(cam);
  const pts = Array.from({ length: N }, (_, k) => {
    const a = (2 * Math.PI * k) / N;
    return P(center[0]! + r * Math.cos(a), center[1]! + r * Math.sin(a), center[2]!);
  });
  const pc = P(center[0]!, center[1]!, center[2]!);
  const offsets: number[] = [], measured: [number, number][] = [];
  let skipped = 0, missing = 0;
  for (let k = 0; k < N; k++) {
    const p = pts[k]!, a = pts[(k + N - 1) % N]!, c = pts[(k + 1) % N]!;
    if (p[0] < 8 || p[0] > W - 8 || p[1] < 8 || p[1] > H - 8 || underBadge(p[0], p[1])) { skipped++; continue; }
    let nx = -(c[1] - a[1]), ny = c[0] - a[0];
    const nl = Math.hypot(nx, ny); nx /= nl; ny /= nl;
    if (nx * (p[0] - pc[0]) + ny * (p[1] - pc[1]) < 0) { nx = -nx; ny = -ny; }
    const prof: [number, number][] = [];
    for (let s = -6; s <= 6 + 1e-9; s += 0.25) prof.push([s, sample(img, p[0] + s * nx, p[1] + s * ny)]);
    const lo = Math.min(...prof.map((q) => q[1])), hi = Math.max(...prof.map((q) => q[1]));
    if (hi - lo < 40) { missing++; continue; }
    const cut = lo + 0.5 * (hi - lo);
    let sw = 0, ss = 0;
    for (const [s, v] of prof) if (v > cut) { sw += v - cut; ss += (v - cut) * s; }
    const off = ss / sw;
    offsets.push(off);
    measured.push([p[0] + off * nx, p[1] + off * ny]);
  }
  const abs = offsets.map(Math.abs).sort((x, y) => x - y);
  const expected = { cx: pc[0], cy: pc[1], r: pts.reduce((s, p) => s + Math.hypot(p[0] - pc[0], p[1] - pc[1]), 0) / N };
  return {
    used: offsets.length, skipped, missing,
    meanOffsetPx: offsets.reduce((s, x) => s + x, 0) / offsets.length,
    rmsOffsetPx: Math.sqrt(offsets.reduce((s, x) => s + x * x, 0) / offsets.length),
    p95AbsOffsetPx: abs[Math.floor(0.95 * (abs.length - 1))]!,
    maxAbsOffsetPx: abs.at(-1)!,
    measured, expected,
  };
};
const differingPixels = (a: Float32Array, b: Float32Array) => {
  let n = 0;
  for (let i = 0; i < W * H; i++) if (a[i] !== b[i]) n++;
  return n;
};

const MEASURE_TIMES: Record<string, number[]> = {
  "fiction:signal/a": [1, 3, 5, 8, 11.3, 12],
  "fiction:signal/c": [2.5, 5, 8, 11.3, 12],
  "fiction:signal/b": [8.8, 10, 11.3, 12],
};
const PRE_EMISSION: Record<string, number[]> = { "fiction:signal/a": [0], "fiction:signal/c": [0, 1, 2], "fiction:signal/b": [0, 5, 8.3] };
type Ring = { signal: string; view: string; t: number; radiusLy: number; expectedRadiusPx: number; fittedRadiusPx?: number; radiusErrorPx?: number; centreErrorPx?: number; meanOffsetPx: number; rmsOffsetPx: number; p95AbsOffsetPx: number; maxAbsOffsetPx: number; used: number; skipped: number; missing: number; ok: boolean };
const rings: Ring[] = [];
const preEmission: { signal: string; t: number; pixelsDifferingFromEmpty: number; frontShown: boolean; ok: boolean }[] = [];
await sg(page, "(f.setDebug({ hideHud: true, measure: true, only: 'none' }), 0)");
await setT(page, 6);
await frames(page, 10);
const emptyReference = await readImage(await page.screenshot());
for (const view of ["plan", "oblique"] as const) {
  await sg(page, `(f.setView(${JSON.stringify(view)}), 0)`);
  await frames(page, 20);
  for (const e of replay.emissions.filter((x) => x.id in MEASURE_TIMES)) {
    await sg(page, `(f.setDebug({ only: ${JSON.stringify(e.id)} }), 0)`);
    for (const t of MEASURE_TIMES[e.id]!) {
      await setT(page, t);
      const st = await state(page);
      const front = st.fronts.find((f) => f.signalId === e.id)!;
      const radiusLy = t - e.emittedAtJulianYears;
      if (Math.abs(front.ringRadiusLy! - radiusLy) > 1e-12) throw new Error(`page radius ${front.ringRadiusLy} vs ${radiusLy}`);
      const png = await page.screenshot();
      await badgeCheck(`measure ${view} ${e.id} t=${t}`);
      const m = measureRing(await readImage(png), st.camera, e.positionLy as unknown as number[], radiusLy);
      const ring: Ring = {
        signal: e.id, view, t, radiusLy, expectedRadiusPx: m.expected.r,
        meanOffsetPx: m.meanOffsetPx, rmsOffsetPx: m.rmsOffsetPx, p95AbsOffsetPx: m.p95AbsOffsetPx, maxAbsOffsetPx: m.maxAbsOffsetPx,
        used: m.used, skipped: m.skipped, missing: m.missing, ok: false,
      };
      if (view === "plan") {
        const fit = fitCircle(m.measured);
        ring.fittedRadiusPx = fit.r;
        ring.radiusErrorPx = fit.r - m.expected.r;
        ring.centreErrorPx = Math.hypot(fit.cx - m.expected.cx, fit.cy - m.expected.cy);
        ring.ok = Math.abs(ring.radiusErrorPx) < 1 && ring.centreErrorPx < 1 && m.missing === 0 && m.used > N / 2;
        if (t === 12) writeFileSync(`${shotDir}/measure-${e.id.split("/").at(-1)}-t12.png`, png);
      } else {
        ring.ok = Math.abs(m.meanOffsetPx) < 1 && m.p95AbsOffsetPx < 1 && m.missing === 0 && m.used > N / 2;
      }
      rings.push(ring);
    }
    if (view === "plan") {
      for (const t of PRE_EMISSION[e.id]!) {
        await setT(page, t);
        const st = await state(page);
        const shown = st.fronts.find((f) => f.signalId === e.id)!.ringRadiusLy !== null;
        const n = differingPixels(await readImage(await page.screenshot()), emptyReference);
        await badgeCheck(`pre-emission ${e.id} t=${t}`);
        preEmission.push({ signal: e.id, t, pixelsDifferingFromEmpty: n, frontShown: shown, ok: n === 0 && !shown });
      }
    }
  }
}
await sg(page, "(f.setDebug({ hideHud: false, measure: false, only: null }), f.setView('plan'), 0)");
await frames(page, 20);

// 2 and 3: delivery order and pending C ----------------------------------------------------------
const lists = async () => page.evaluate(() => ({
  delivered: [...document.querySelectorAll("[data-testid=signals-delivered-item]")].map((e) => e.getAttribute("data-signal-id")),
  pending: [...document.querySelectorAll("[data-testid=signals-pending-item]")].map((e) => ({ id: e.getAttribute("data-signal-id"), text: (e as HTMLElement).innerText })),
}));
const delivery: { t: number; shown: (string | null)[]; hook: string[]; expected: string[]; ok: boolean }[] = [];
for (const t of [0, 5, 11.3 - 1e-9, 11.299, 11.3, 11.5, 12]) {
  await setT(page, t);
  const l = await lists();
  const hook = (await state(page)).delivered;
  const expected = deliveredSignalsAt(replay, RECEIVER, t).map((d) => d.signalId);
  await badgeCheck(`delivery t=${t}`);
  delivery.push({ t, shown: l.delivered, hook, expected, ok: JSON.stringify(l.delivered) === JSON.stringify(expected) && JSON.stringify(hook) === JSON.stringify(expected) });
}
const below = delivery.filter((d) => d.t < 11.3), atOrAfter = delivery.filter((d) => d.t >= 11.3);
const deliveryOk = delivery.every((d) => d.ok) && below.every((d) => d.shown.length === 0) &&
  atOrAfter.every((d) => JSON.stringify(d.shown) === JSON.stringify(["fiction:signal/a", "fiction:signal/b"]));
const pendingC: { t: number; text: string | null; inDelivered: boolean; ok: boolean }[] = [];
for (const t of [...Array.from({ length: 25 }, (_, i) => i * 0.5), 11.3].sort((a, b) => a - b)) {
  await setT(page, t);
  const l = await lists();
  const c = l.pending.find((p) => p.id === "fiction:signal/c");
  const inDelivered = l.delivered.includes("fiction:signal/c");
  pendingC.push({ t, text: c?.text ?? null, inDelivered, ok: !!c && c.text.includes("待送达（13.3 年）") && !inDelivered });
}
await badgeCheck("pending sweep end");

// 7: civilizations (X2-v step 2) ---------------------------------------------------------------
type CivHook = { seed: number; source: string; frameHashes: string[]; compare: { allMatch: boolean; matching: number; frames: number } | null };
const civHook = async () => (await sg(page, "f.state().civ")) as CivHook;
const text = async (id: string) => (await page.getByTestId(id).innerText()).trim();
const fixtureHashes = civFixture.snapshots.map((x) => x.stateHashAfter);
const seedRuns: Record<string, unknown>[] = [];
const click = async (id: string) => { await page.getByTestId(id).click(); await frames(page, 6); };
await click("civ-rerun");
{
  const h = await civHook();
  const finalHashDom = await text("civ-final-hash");
  const allMatchDom = await page.getByTestId("civ-compare").getAttribute("data-all-match");
  const mismatched = h.frameHashes.map((x, i) => (x === fixtureHashes[i] ? -1 : i)).filter((i) => i >= 0);
  seedRuns.push({
    what: "重跑 default seed", seed: h.seed, source: h.source, frames: h.frameHashes.length, mismatchedFrames: mismatched.length,
    finalHash: h.frameHashes.at(-1), finalHashDom, compareDom: await text("civ-compare"), allMatchDom,
    ok: h.source === "rerun" && h.seed === civFixture.seed && h.frameHashes.length === fixtureHashes.length && mismatched.length === 0 &&
      h.frameHashes.at(-1) === "202e1d0d" && finalHashDom === "202e1d0d" && allMatchDom === "true",
  });
}
await badgeCheck("seed rerun");
await click("civ-seed-plus");
{
  const h = await civHook();
  const node = rerunFictionCivilizationReplay(civFixture, civFixture.seed + 1).snapshots.map((x) => x.stateHashAfter);
  const differing = h.frameHashes.filter((x, i) => x !== fixtureHashes[i]).length;
  const seedDom = Number(await text("civ-seed-value"));
  seedRuns.push({
    what: "种子 +1", seed: h.seed, seedDom, frames: h.frameHashes.length, framesDifferingFromFixture: differing,
    finalHash: h.frameHashes.at(-1), equalsNodeRerun: JSON.stringify(h.frameHashes) === JSON.stringify(node),
    compareDom: await text("civ-compare"), allMatchDom: await page.getByTestId("civ-compare").getAttribute("data-all-match"),
    ok: h.seed === civFixture.seed + 1 && seedDom === h.seed && differing > 0 && JSON.stringify(h.frameHashes) === JSON.stringify(node),
  });
}
await badgeCheck("seed +1");
await click("civ-seed-default");
{
  const h = await civHook();
  seedRuns.push({ what: "默认种子", seed: h.seed, ok: h.seed === civFixture.seed && JSON.stringify(h.frameHashes) === JSON.stringify(fixtureHashes) });
}

const CIVS = civFixture.agents.map((a) => a.id);
const key = (id: string) => id.split("/").at(-1)!;
const plannedFor = (id: CivId) => new Set(replay.deliveries.filter((d) => d.receiverId === id).map((d) => d.signalId as string));
type Panel = { civ: string | null; known: (string | null)[]; html: string; tick: number; time: number; energy: number; water: number; mode: string; action: string };
const readPanel = async () => page.evaluate(() => {
  const p = document.querySelector("[data-testid=civ-panel]")!;
  const st = p.querySelector("[data-testid=civ-state]") as HTMLElement;
  return {
    civ: p.getAttribute("data-civ"),
    known: [...p.querySelectorAll("[data-testid=signals-delivered-item]")].map((e) => e.getAttribute("data-signal-id")),
    html: p.innerHTML,
    tick: Number(st.dataset.frameTick), time: Number(st.dataset.frameTime),
    energy: Number(st.dataset.energy), water: Number(st.dataset.water), mode: st.dataset.mode!, action: st.dataset.action!,
  };
}) as Promise<Panel>;
const selectCiv = async (id: string) => { await page.getByTestId(`civ-select-${key(id)}`).click(); await frames(page, 3); };

const leaks: { civ: string; known: (string | null)[]; expected: string[]; ok: boolean; why: string[] }[] = [];
await setT(page, 11.3);
for (const id of CIVS) {
  await selectCiv(id);
  const p = await readPanel();
  const expected = observationsFor(civFixture, id, 11.3).map((e) => e.signalId!);
  const why: string[] = [];
  if (p.civ !== id) why.push("panel civ");
  if (JSON.stringify(p.known) !== JSON.stringify(expected)) why.push("≠ observationsFor");
  const planned = plannedFor(id);
  if (p.known.some((s) => !planned.has(s!))) why.push("lists a signal not delivered to this civ");
  const has = (sig: string) => p.html.includes(`data-signal-id="${sig}"`);
  if (key(id) === "receiver" && JSON.stringify(p.known) !== JSON.stringify(["fiction:signal/a", "fiction:signal/b"])) why.push("receiver must show A, B");
  if (key(id) === "source-a" && has("fiction:signal/b")) why.push("source-a shows B");
  if (key(id) === "source-b" && has("fiction:signal/a")) why.push("source-b shows A");
  await badgeCheck(`leak ${key(id)} t=11.3`);
  leaks.push({ civ: key(id), known: p.known, expected, ok: why.length === 0, why });
}

// independent expectation: linear scan for the latest frame with frame time ≤ t, action of that tick
const expectedCiv = (id: CivId, t: number) => {
  let k = 0;
  for (let i = 0; i < civFixture.snapshots.length; i++) if (civFixture.snapshots[i]!.timeJulianYears <= t) k = i;
  const snap = civFixture.snapshots[k]!;
  const st = snap.states.find((x) => x.id === id)!;
  const act = civFixture.events.find((e) => e.kind === "action" && e.tick === snap.tick && e.civilizationId === id);
  return { tick: snap.tick, time: snap.timeJulianYears, energy: st.energy, water: st.water, mode: st.mode, action: act?.action ?? "" };
};
let prng = 20261119 >>> 0; // mulberry32
const rand = () => { prng = (prng + 0x6d2b79f5) >>> 0; let x = prng; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
type Case = { how: string; drive: () => Promise<void> };
const cases: Case[] = Array.from({ length: 12 }, () => {
  const t = +(rand() * 12).toFixed(6);
  return { how: `jump ${t}`, drive: () => setT(page, t) };
});
cases.push(
  { how: "pause during playback", drive: async () => { await setT(page, 3.1); await sg(page, "(f.setPlaying(true), 0)"); await page.waitForTimeout(900); await page.getByTestId("signals-play").click(); await frames(page, 6); } },
  { how: "slider scrub 7.777", drive: async () => {
    await page.getByLabel("时间", { exact: true }).evaluate((el) => {
      const input = el as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "7.777");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await frames(page, 6);
  } },
  { how: "timeline click at 41 %", drive: async () => {
    const box = (await page.locator("[data-testid=signals-timeline] > div").boundingBox())!;
    await page.mouse.click(box.x + 0.41 * box.width, box.y + 0.25 * box.height);
    await frames(page, 6);
  } },
  { how: "jump 11.3 − 1e-9", drive: () => setT(page, 11.3 - 1e-9) },
  { how: "jump 11.3", drive: () => setT(page, 11.3) },
  { how: "jump 12", drive: () => setT(page, 12) },
);
type Consistency = { how: string; t: number; clockOk: boolean; panels: { civ: string; ok: boolean; why: string[] }[]; sitesOk: boolean; radiiOk: boolean; rings: { signal: string; radiusLy: number; radiusErrorPx: number; centreErrorPx: number; used: number; missing: number; ok: boolean }[]; ok: boolean };
const consistency: Consistency[] = [];
for (const c of cases) {
  await sg(page, "(f.setDebug({ hideHud: false, measure: false, only: null }), 0)");
  await frames(page, 3);
  await c.drive();
  const st = await state(page);
  const t = st.t;
  const clockOk = (await text("signals-t")) === `旱海纪年 ${t.toFixed(3)} 年`;
  const panels: Consistency["panels"] = [];
  for (const id of CIVS) {
    await selectCiv(id);
    const p = await readPanel();
    const e = expectedCiv(id, t);
    const why: string[] = [];
    for (const k of ["tick", "time", "energy", "water", "mode", "action"] as const) if (p[k] !== e[k]) why.push(`${k}: ${p[k]} ≠ ${e[k]}`);
    const obs = observationsFor(civFixture, id, t).map((o) => o.signalId);
    if (JSON.stringify(p.known) !== JSON.stringify(obs)) why.push("list ≠ observationsFor");
    if ((await state(page)).t !== t) why.push("t moved");
    panels.push({ civ: key(id), ok: why.length === 0, why });
  }
  const labels = await page.evaluate(() => [...document.querySelectorAll("[data-testid^=signals-site-label-]")].map((e) => [e.getAttribute("data-testid")!.replace("signals-site-label-", ""), (e as HTMLElement).dataset.mode, (e as HTMLElement).dataset.action]));
  const sitesOk = labels.length === CIVS.length && labels.every(([k, mode, action]) => {
    const e = expectedCiv(`fiction:civ/${k}` as CivId, t);
    return mode === e.mode && action === e.action;
  });
  const radiiOk = st.fronts.every((f) => {
    const em = replay.emissions.find((x) => x.id === f.signalId)!;
    const r = t - em.emittedAtJulianYears;
    return r > 0 ? f.ringRadiusLy === r : f.ringRadiusLy === null;
  }) && st.fronts.length === replay.emissions.length;
  await selectCiv(RECEIVER);
  await sg(page, "(f.setDebug({ hideHud: true, measure: true }), 0)");
  const rs: Consistency["rings"] = [];
  for (const f of st.fronts) {
    if (f.ringRadiusLy === null || f.ringRadiusLy < 0.5) continue;
    await sg(page, `(f.setDebug({ only: ${JSON.stringify(f.signalId)} }), 0)`);
    await frames(page, 6);
    const png = await page.screenshot();
    const cam = (await state(page)).camera;
    const m = measureRing(await readImage(png), cam, f.center, f.ringRadiusLy);
    const fit = fitCircle(m.measured);
    const radiusErrorPx = fit.r - m.expected.r, centreErrorPx = Math.hypot(fit.cx - m.expected.cx, fit.cy - m.expected.cy);
    rs.push({ signal: f.signalId, radiusLy: f.ringRadiusLy, radiusErrorPx, centreErrorPx, used: m.used, missing: m.missing,
      ok: Math.abs(radiusErrorPx) < 1 && centreErrorPx < 1 && m.missing === 0 && m.used > N / 2 });
  }
  await badgeCheck(`consistency ${c.how}`);
  const ok = clockOk && panels.every((p) => p.ok) && sitesOk && radiiOk && rs.every((r) => r.ok) && (await state(page)).t === t;
  consistency.push({ how: c.how, t, clockOk, panels, sitesOk, radiiOk, rings: rs, ok });
}
await sg(page, "(f.setDebug({ hideHud: false, measure: false, only: null }), 0)");
await selectCiv(RECEIVER);
await frames(page, 6);

// 6: same-camera screenshots (fresh load: the page as a visitor first sees it) -----------------
await page.reload({ waitUntil: "networkidle" });
await waitReady(page);
const shots: { file: string; label: string; camera: string }[] = [];
for (const t of [0, 5, 11.3, 12]) {
  await setT(page, t);
  await frames(page, 10);
  const file = `${shotDir}/plan-t${t}.png`;
  await page.screenshot({ path: file });
  await badgeCheck(`screenshot plan t=${t}`);
  const cam = (await state(page)).camera;
  shots.push({ file, label: `俯视 · 旱海纪年 ${t} 年`, camera: JSON.stringify([cam.matrixWorldInverse, cam.projectionMatrix]) });
}
const camDiff = (a: string, b: string) => { const x = (JSON.parse(a) as number[][]).flat(), y = (JSON.parse(b) as number[][]).flat(); return Math.max(...x.map((v, i) => Math.abs(v - y[i]!))); };
const cameraMaxElementDiff = Math.max(...shots.map((s) => camDiff(s.camera, shots[0]!.camera)));
// OrbitControls re-derives the pose from spherical coordinates every frame, so the matrices agree
// to float64 rounding (~1e-12), not bit for bit
const sameCamera = cameraMaxElementDiff < 1e-9;
await sg(page, "(f.setView('oblique'), 0)");
await frames(page, 20);
const obliqueShots: string[] = [];
for (const t of [5, 11.3]) {
  await setT(page, t);
  await frames(page, 10);
  const file = `${shotDir}/oblique-t${t}.png`;
  await page.screenshot({ path: file });
  await badgeCheck(`screenshot oblique t=${t}`);
  obliqueShots.push(file);
}
await page.close();

// 4: real-ephemeris isolation --------------------------------------------------------------------
const FRACTION = "0.37";
const flightState = async (p: Page) => {
  await p.waitForFunction("!!globalThis.__flightDebug", undefined, { timeout: 120_000 });
  await frames(p, 30);
  await p.getByLabel("时间", { exact: true }).evaluate((el, v) => {
    const input = el as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, v);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, FRACTION);
  await frames(p, 30);
  const a = (await p.evaluate("JSON.stringify(globalThis.__flightDebug.state())")) as string;
  await frames(p, 30);
  const b = (await p.evaluate("JSON.stringify(globalThis.__flightDebug.state())")) as string;
  return { json: a, stable: a === b };
};
const iso = await newPage();
await iso.goto(`${base}/flight`, { waitUntil: "networkidle" });
const before = await flightState(iso);
await iso.evaluate("globalThis.__x2vRealm = 'same-realm'");
await iso.evaluate("globalThis.next.router.push('/fiction/signals')");
await waitReady(iso);
await sg(iso, "(f.setPlaying(true), 0)");
await iso.waitForTimeout(3000);
await sg(iso, "(f.setView('oblique'), f.setPlaying(true), 0)");
await iso.waitForTimeout(1500);
await badgeCheck("isolation run", iso);
const realmKept = (await iso.evaluate("globalThis.__x2vRealm")) === "same-realm";
await iso.evaluate("globalThis.next.router.push('/flight')");
const after = await flightState(iso);
const realmKeptBack = (await iso.evaluate("globalThis.__x2vRealm")) === "same-realm";
await iso.close();
const fresh = await newPage();
await fresh.goto(`${base}/flight`, { waitUntil: "networkidle" });
const freshState = await flightState(fresh);
await fresh.close();
const isolation = {
  fraction: FRACTION, realmKept: realmKept && realmKeptBack, stable: before.stable && after.stable && freshState.stable,
  identicalBeforeAfter: before.json === after.json, identicalFresh: before.json === freshState.json,
  bytes: before.json.length, state: JSON.parse(before.json) as unknown,
};
await browser.close();

// montages ---------------------------------------------------------------------------------------
const montage = async (file: string, cells: { src: string; label: string }[], cols: number) => {
  const CW = 720, CH = 450, GAP = 4, LABEL = 24;
  const rows = Math.ceil(cells.length / cols);
  const layers: sharp.OverlayOptions[] = [], text: string[] = [];
  for (const [i, c] of cells.entries()) {
    const left = (i % cols) * (CW + GAP), top = Math.floor(i / cols) * (CH + LABEL + GAP);
    layers.push({ input: await sharp(c.src).resize(CW, CH).png().toBuffer(), left, top: top + LABEL });
    text.push(`<text x="${left + 6}" y="${top + 17}" fill="#ddd" font-size="14" font-family="sans-serif">${c.label}</text>`);
  }
  const width = cols * CW + (cols - 1) * GAP, height = rows * (CH + LABEL + GAP);
  const svg = Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${text.join("")}</svg>`);
  await sharp({ create: { width, height, channels: 3, background: "#000" } }).composite([...layers, { input: svg, left: 0, top: 0 }]).jpeg({ quality: 86 }).toFile(file);
  return file;
};
const montages = [
  await montage(`${outDir}/x2v-signals.jpg`, shots.map((s) => ({ src: s.file, label: s.label })), 2),
  await montage(`${outDir}/x2v-oblique.jpg`, obliqueShots.map((src, i) => ({ src, label: `斜视（画出球壳）· 旱海纪年 ${[5, 11.3][i]} 年` })), 2),
];
// step 2 before/after: the "before" PNGs and camera matrices were taken on the step-1 tree
const beforeDir = "output/playwright/x2v-before";
const SHOT_TIMES = [0, 5, 11.3, 12];
let beforeAfter: { file: string; cameraMaxElementDiffVsBefore: number } | null = null;
if (SHOT_TIMES.every((t) => existsSync(`${beforeDir}/plan-t${t}.png`)) && existsSync(`${beforeDir}/cameras.json`)) {
  const beforeCams = JSON.parse(readFileSync(`${beforeDir}/cameras.json`, "utf8")) as number[][][];
  const diff = Math.max(...shots.map((s, i) => camDiff(s.camera, JSON.stringify(beforeCams[i]))));
  const file = await montage(`${outDir}/x2v-step2-before-after.jpg`, [
    ...SHOT_TIMES.map((t) => ({ src: `${beforeDir}/plan-t${t}.png`, label: `改前（第一步）· 旱海纪年 ${t} 年` })),
    ...shots.map((s, i) => ({ src: s.file, label: `改后（第二步）· 旱海纪年 ${SHOT_TIMES[i]} 年` })),
  ], 4);
  montages.push(file);
  beforeAfter = { file, cameraMaxElementDiffVsBefore: diff };
}

const planRings = rings.filter((r) => r.view === "plan"), obliqueRings = rings.filter((r) => r.view === "oblique");
const result = {
  generatedAt: new Date().toISOString(),
  viewport: [W, H],
  wavefront: {
    ok: rings.every((r) => r.ok) && preEmission.every((p) => p.ok),
    planMaxAbsRadiusErrorPx: Math.max(...planRings.map((r) => Math.abs(r.radiusErrorPx!))),
    planMaxCentreErrorPx: Math.max(...planRings.map((r) => r.centreErrorPx!)),
    planMaxP95OffsetPx: Math.max(...planRings.map((r) => r.p95AbsOffsetPx)),
    obliqueMaxAbsMeanOffsetPx: Math.max(...obliqueRings.map((r) => Math.abs(r.meanOffsetPx))),
    obliqueMaxP95OffsetPx: Math.max(...obliqueRings.map((r) => r.p95AbsOffsetPx)),
    rings, preEmission,
  },
  delivery: { ok: deliveryOk, checks: delivery },
  pendingC: { ok: pendingC.every((p) => p.ok), checks: pendingC },
  isolation: { ...isolation, ok: isolation.realmKept && isolation.stable && isolation.identicalBeforeAfter && isolation.identicalFresh },
  civilizations: {
    seed: { ok: seedRuns.every((r) => r.ok), runs: seedRuns },
    leaks: { ok: leaks.every((l) => l.ok), checks: leaks },
    consistency: {
      ok: consistency.length >= 10 && consistency.every((c) => c.ok), times: consistency.length,
      passed: consistency.filter((c) => c.ok).length,
      panelChecks: consistency.reduce((n, c) => n + c.panels.length, 0),
      ringsMeasured: consistency.reduce((n, c) => n + c.rings.length, 0),
      maxAbsRadiusErrorPx: Math.max(...consistency.flatMap((c) => c.rings.map((r) => Math.abs(r.radiusErrorPx)))),
      maxCentreErrorPx: Math.max(...consistency.flatMap((c) => c.rings.map((r) => r.centreErrorPx))),
      checks: consistency,
    },
  },
  beforeAfter,
  badges: { ok: badges.every((b) => b.ok), count: badges.length, failed: badges.filter((b) => !b.ok) },
  sameCamera, cameraMaxElementDiff, montages, consoleErrors: errors, notFound,
};
writeFileSync(`${outDir}/x2v-signals-check.json`, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({
  wavefront: { ...result.wavefront, rings: rings.map((r) => [r.view, r.signal.split("/").at(-1), r.t, +r.expectedRadiusPx.toFixed(2), r.radiusErrorPx === undefined ? null : +r.radiusErrorPx.toFixed(3), +r.meanOffsetPx.toFixed(3), +r.p95AbsOffsetPx.toFixed(3), r.used, r.missing, r.ok]), preEmission },
  delivery: result.delivery, pendingC: { ok: result.pendingC.ok }, isolation: { ...result.isolation, state: undefined },
  civilizations: {
    seed: result.civilizations.seed, leaks: result.civilizations.leaks,
    consistency: { ...result.civilizations.consistency, checks: consistency.map((c) => [c.how, c.t, c.ok, c.panels.filter((p) => !p.ok), c.rings.length]) },
  },
  beforeAfter,
  badges: result.badges, sameCamera, cameraMaxElementDiff, errors: errors.slice(0, 5), notFound,
}, null, 2));
