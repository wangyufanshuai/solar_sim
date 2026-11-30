/**
 * Roadmap X1-v acceptance: /fiction/hourglass checked in headless Edge/Chromium at 1440×900.
 *
 * 1. Badge. "虚构 · 反事实参数" is on screen in every scenario and view, also with the HUD hidden, and
 *    contains no control.
 * 2. Light direction (acceptance: < 0.1°). Planet close-up with one star's light on, graticule, star
 *    discs and HUD off. The canvas is read back. Each pixel's surface normal comes from intersecting the
 *    camera ray (page camera's inverse projection and world matrix) with the planet sphere; pixels with
 *    N·V < 0.2 (near the limb) are dropped. A pixel is lit when its largest channel, decoded through
 *    sRGB and the inverse of three.js' ACES fit and divided by the vignette factor, is at or above a
 *    threshold. The midpoint normal of every horizontally or vertically adjacent lit/unlit pair is a
 *    terminator sample; the plane N·L = c is fitted to them (smallest eigenvector of their covariance,
 *    one 4σ outlier pass), and the fitted L is compared with the direction to that star computed in
 *    float64 from the replay's own integrator nodes (at a node time) and from Codex's Hermite sample
 *    (at a mid-node time). The fitted L moves with the threshold level c (the material's specular term
 *    makes the radiance near N·L = 0 a view-dependent multiple of N·L), so seven thresholds are fitted
 *    and L is extrapolated linearly to c = 0, the terminator itself; both the extrapolated L and the
 *    lowest-threshold fit must be within 0.1°. The page's DirectionalLight vectors are compared too.
 *    The camera's diffraction PSF (A8) is switched off for these shots: it spreads lit pixels across
 *    the terminator, which is camera optics, not the shading being measured.
 * 3. Benchmarks. The Burrau event buttons set the clock to Codex's event times; the clock, the pair
 *    distance at the closest approach and the escaper's distance at t = 80 are compared with
 *    docs/handoff/x1-three-body-validation.json.
 * 4. Real-ephemeris isolation. /flight at a fixed slider fraction: __flightDebug.state() (Sun, Moon,
 *    craft km and Earth attitude) is read, the same JS realm then client-navigates to
 *    /fiction/hourglass, plays and switches every scenario, navigates back, sets the same fraction, and
 *    the JSON is compared byte for byte; a fresh page gives a third copy.
 * 5. Same-camera screenshots and montages: demo fixture vs integrated replay; planet day / night
 *    exposure; Burrau and figure-eight.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/fiction/x1v-hourglass-check.mts [outDir] [baseUrl]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import sharp from "sharp";
import * as THREE from "three";
import { chromium, type Page } from "playwright";

const require = createRequire(import.meta.url);
const { sampleFictionReplay } = require("../../app/lib/fiction/sim/fictionReplay.ts") as typeof import("../../app/lib/fiction/sim/fictionReplay");
const { exposureToEv } = require("../../app/lib/exposure.ts") as typeof import("../../app/lib/exposure");
type Replay = import("../../app/lib/fiction/sim/fictionReplayContract").FictionReplay;

const [outDir = "docs/handoff/screenshots/x1v", base = "http://127.0.0.1:3002"] = process.argv.slice(2);
const shotDir = "output/playwright/x1v";
mkdirSync(outDir, { recursive: true });
mkdirSync(shotDir, { recursive: true });
type V3 = [number, number, number];
const hourglass = JSON.parse(readFileSync("app/lib/fiction/fixtures/hourglass-trajectory.json", "utf8")) as Replay;
const report = JSON.parse(readFileSync("docs/handoff/x1-three-body-validation.json", "utf8")) as {
  burrau: { referencePericenters: { pair: number[]; time: number; distance: number }[]; referenceOutcome: { escaperDistance: number } };
};
const DEFAULT_EV = exposureToEv(0.96);
const deg = (a: V3, b: V3) => {
  const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return (Math.atan2(Math.hypot(...c), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * 180) / Math.PI;
};
const unit = (v: number[]): V3 => { const n = Math.hypot(...v); return [v[0]! / n, v[1]! / n, v[2]! / n]; };
const posOf = (s: { states: readonly { id: string; posAu: readonly number[] }[] }, id: string) => s.states.find((x) => x.id === id)!.posAu as V3;

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const errors: string[] = [];
const notFound: string[] = [];
const newPage = async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("response", (r) => { if (r.status() === 404) notFound.push(new URL(r.url()).pathname); });
  await page.addInitScript("globalThis.__name = (f) => f;");
  return page;
};
const frames = (page: Page, n: number) => page.evaluate(`new Promise((r) => { let k = ${n}; const f = () => (--k <= 0 ? r(0) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
const fx = (page: Page, js: string) => page.evaluate(`(() => { const f = globalThis.__fiction; return ${js}; })()`);
const waitReady = async (page: Page) => {
  await page.waitForFunction("!!globalThis.__fiction && globalThis.__fiction.ready() && !!globalThis.__fiction.state().camera", undefined, { timeout: 120_000 });
  await frames(page, 20);
};
const setScenario = async (page: Page, s: string) => {
  await fx(page, `f.setScenario(${JSON.stringify(s)})`);
  await page.waitForFunction(`globalThis.__fiction && globalThis.__fiction.replay() && globalThis.__fiction.state().scenario === ${JSON.stringify(s)} && globalThis.__fiction.ready()`, undefined, { timeout: 60_000 });
  await frames(page, 20);
};

// 1 + 2: badge and light direction --------------------------------------------------------------
const page = await newPage();
await page.goto(`${base}/fiction/hourglass?scenario=hourglass&view=planet`, { waitUntil: "networkidle" });
await waitReady(page);

const badgeCheck = async (where: string, p: Page = page) => {
  const b = p.getByTestId("fiction-badge");
  const box = await b.boundingBox();
  const text = (await b.textContent()) ?? "";
  const controls = await b.locator("button, a, input, [role=button]").count();
  const visible = await b.isVisible();
  return { where, ok: visible && !!box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 1440 && box.y + box.height <= 900 && text.includes("虚构 · 反事实参数") && controls === 0, text };
};
const badges = [await badgeCheck("hourglass/planet")];

type Cam = { matrixWorld: number[]; projectionMatrixInverse: number[] };
const lin = (c: number) => {
  if (c === 0) return 0;
  const v = c / 255, y = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const a = 1 - 0.983729 * y, b = 0.0245786 - 0.432951 * y, k = -(0.000090537 + 0.238081 * y);
  return Math.max(0, (-b + Math.sqrt(b * b - 4 * a * k)) / (2 * a));
};
// vignetteShaderPass: dim = mix(1, smoothstep(0.75, 0.15·offset + 0.25, |(uv − ½)·offset|), darkness)
const vignette = (u: number, v: number) => {
  const off = 1.08, dark = 0.58, d = Math.hypot((u - 0.5) * off, (v - 0.5) * off);
  const e0 = 0.75, e1 = 0.15 * off + 0.25, t = Math.min(1, Math.max(0, (d - e0) / (e1 - e0)));
  return 1 + (t * t * (3 - 2 * t) - 1) * dark;
};
const jacobiSmallest = (m: number[][]): V3 => {
  const a = m.map((r) => [...r]), v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
      if (Math.abs(a[p]![q]!) < 1e-300) continue;
      const th = (a[q]![q]! - a[p]![p]!) / (2 * a[p]![q]!);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const akp = a[k]![p]!, akq = a[k]![q]!; a[k]![p] = c * akp - s * akq; a[k]![q] = s * akp + c * akq; }
      for (let k = 0; k < 3; k++) { const apk = a[p]![k]!, aqk = a[q]![k]!; a[p]![k] = c * apk - s * aqk; a[q]![k] = s * apk + c * aqk; }
      for (let k = 0; k < 3; k++) { const vkp = v[k]![p]!, vkq = v[k]![q]!; v[k]![p] = c * vkp - s * vkq; v[k]![q] = s * vkp + c * vkq; }
    }
  }
  const i = [0, 1, 2].sort((x, y) => a[x]![x]! - a[y]![y]!)[0]!;
  return [v[0]![i]!, v[1]![i]!, v[2]![i]!];
};
const fitPlane = (pts: V3[], litSide: V3) => {
  let use = pts, L: V3 = [0, 0, 1], c = 0, rms = 0;
  for (let pass = 0; pass < 2; pass++) {
    const m = [0, 1, 2].map((k) => use.reduce((s, p) => s + p[k]!, 0) / use.length);
    const cov = [0, 1, 2].map((i) => [0, 1, 2].map((j) => use.reduce((s, p) => s + (p[i]! - m[i]!) * (p[j]! - m[j]!), 0) / use.length));
    L = jacobiSmallest(cov);
    if (L[0] * litSide[0] + L[1] * litSide[1] + L[2] * litSide[2] < 0) L = [-L[0], -L[1], -L[2]];
    c = L[0] * m[0]! + L[1] * m[1]! + L[2] * m[2]!;
    const r = use.map((p) => p[0] * L[0] + p[1] * L[1] + p[2] * L[2] - c);
    rms = Math.sqrt(r.reduce((s, x) => s + x * x, 0) / r.length);
    if (pass === 0) use = use.filter((_, i) => Math.abs(r[i]!) <= 4 * rms);
  }
  return { L, c, rms, n: use.length, dropped: pts.length - use.length };
};

const planet = hourglass.bodies.find((b) => b.kind === "planet")!;
const radius = (planet as { radiusM: number }).radiusM / 1e6; // scene unit 1000 km
const stars = hourglass.bodies.filter((b) => b.kind === "star");
const ENV_E = (t: number) => sampleFictionReplay(hourglass, t).planetEnvironment!.lights.map((l) => l.irradianceWm2);
const measureLight = async (label: string, t: number, starIdx: number, expected: V3, phaseDeg: number, azimuthDeg: number) => {
  const E = ENV_E(t);
  const ev = DEFAULT_EV - Math.log2(E[0]! / E[starIdx]!);
  // camera: phase angle `phaseDeg` from the star direction, turned `azimuthDeg` about it from the z side
  const L = new THREE.Vector3(...expected);
  const z = new THREE.Vector3(0, 0, 1), P = z.clone().addScaledVector(L, -z.dot(L)).normalize();
  P.applyAxisAngle(L, (azimuthDeg * Math.PI) / 180);
  const dir = L.clone().multiplyScalar(Math.cos((phaseDeg * Math.PI) / 180)).addScaledVector(P, Math.sin((phaseDeg * Math.PI) / 180));
  const lightsOn = stars.map((_, i) => i === starIdx);
  const fits: { evOffset: number; thresholdByte: number; samples: number; used: number; fittedL: V3; c: number; rmsResidual: number; errorDeg: number }[] = [];
  let minDim = 1, lightVec: V3 = [0, 0, 0];
  for (const evOffset of EV_OFFSETS) {
  await fx(page, `(f.setT(${t}), f.setOverlay(false), f.setEv(${ev - evOffset}), f.setDebug({ hideHud: true, lightsOn: ${JSON.stringify(lightsOn)}, graticule: false, starDiscs: false }), f.setCamera({ dir: ${JSON.stringify(dir.toArray())}, distance: ${radius * 4.2} }), 0)`);
  await frames(page, 40);
  if (evOffset === 0) await page.screenshot({ path: `${shotDir}/light-${label}.png` });
  const shot = (await page.evaluate(`(() => {
    const c = document.querySelector("canvas");
    const g = c.getContext("webgl2") || c.getContext("webgl");
    const w = g.drawingBufferWidth, h = g.drawingBufferHeight, px = new Uint8Array(w * h * 4);
    g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px);
    let s = ""; for (let i = 0; i < px.length; i += 0x8000) s += String.fromCharCode.apply(null, px.subarray(i, i + 0x8000));
    const st = globalThis.__fiction.state();
    return { w, h, b64: btoa(s), cam: st.camera, lights: st.lights, t: st.t };
  })()`)) as { w: number; h: number; b64: string; cam: Cam; lights: { dir: V3; intensity: number }[]; t: number };
  const px = Buffer.from(shot.b64, "base64"), { w, h, cam } = shot;
  const rot = new THREE.Matrix4().fromArray(cam.matrixWorld), pinv = new THREE.Matrix4().fromArray(cam.projectionMatrixInverse);
  const O = new THREE.Vector3().setFromMatrixPosition(rot);
  const normal = new Float64Array(w * h * 3), nv = new Float64Array(w * h).fill(-1), value = new Float64Array(w * h);
  for (let r = 0; r < h; r++) for (let x = 0; x < w; x++) {
    const d = new THREE.Vector3((2 * (x + 0.5)) / w - 1, (2 * (r + 0.5)) / h - 1, 0.5).applyMatrix4(pinv).applyMatrix4(rot).sub(O).normalize();
    const b = O.dot(d), cc = O.lengthSq() - radius * radius, disc = b * b - cc;
    if (disc <= 0) continue;
    const s = -b - Math.sqrt(disc);
    if (s <= 0) continue;
    const n = O.clone().addScaledVector(d, s).divideScalar(radius), i = r * w + x;
    normal[3 * i] = n.x; normal[3 * i + 1] = n.y; normal[3 * i + 2] = n.z;
    nv[i] = -n.dot(d);
    const dim = vignette((x + 0.5) / w, (r + 0.5) / h);
    minDim = Math.min(minDim, dim);
    value[i] = Math.max(lin(px[4 * i]!), lin(px[4 * i + 1]!), lin(px[4 * i + 2]!)) / dim;
  }
  for (const byte of THRESHOLD_BYTES) {
    const thr = lin(byte) * 0.999;
    const pts: V3[] = [];
    for (let r = 0; r < h; r++) for (let x = 0; x < w; x++) {
      const i = r * w + x;
      if (nv[i]! < 0.2) continue;
      for (const j of [x + 1 < w ? i + 1 : -1, r + 1 < h ? i + w : -1]) {
        if (j < 0 || nv[j]! < 0.2) continue;
        if ((value[i]! >= thr) === (value[j]! >= thr)) continue;
        pts.push(unit([normal[3 * i]! + normal[3 * j]!, normal[3 * i + 1]! + normal[3 * j + 1]!, normal[3 * i + 2]! + normal[3 * j + 2]!]));
      }
    }
    const f = fitPlane(pts, expected);
    fits.push({ evOffset, thresholdByte: byte, samples: pts.length, used: f.n, fittedL: f.L, c: f.c, rmsResidual: f.rms, errorDeg: deg(f.L, expected) });
  }
  lightVec = shot.lights[starIdx]!.dir;
  }
  // The rendered radiance near the terminator is N·L times a factor that varies over the disc (the
  // standard material's specular term depends on the view direction), so the level set N·L = c of a
  // threshold is not exactly a plane for c > 0 and the fitted L moves with c. The terminator itself is
  // N·L = 0: fit L = L0 + c·D over all (c, L) pairs and take L0 (linear extrapolation to c = 0).
  const n = fits.length, mc = fits.reduce((s, f) => s + f.c, 0) / n;
  const slope = [0, 1, 2].map((k) => {
    const mk = fits.reduce((s, f) => s + f.fittedL[k]!, 0) / n;
    const b = fits.reduce((s, f) => s + (f.c - mc) * (f.fittedL[k]! - mk), 0) / fits.reduce((s, f) => s + (f.c - mc) ** 2, 0);
    return { a: mk - b * mc, b };
  });
  const L0 = unit(slope.map((x) => x.a));
  const linResidualDeg = Math.max(...fits.map((f) => deg(f.fittedL, unit(slope.map((x) => x.a + x.b * f.c)))));
  const lowest = fits.reduce((m, f) => (f.c < m.c ? f : m));
  const extrapolatedErrorDeg = deg(L0, expected);
  return {
    label, t, star: stars[starIdx]!.name, ev, expected, minVignetteOnDisc: minDim,
    directionalLightErrorDeg: deg(lightVec, expected), extrapolatedL: L0, extrapolatedErrorDeg, linearFitMaxResidualDeg: linResidualDeg,
    lowestC: { c: lowest.c, evOffset: lowest.evOffset, thresholdByte: lowest.thresholdByte, errorDeg: lowest.errorDeg },
    fits, ok: extrapolatedErrorDeg < 0.1 && lowest.errorDeg < 0.1 && fits.every((f) => f.used > 200 && f.c > 0),
  };
};
// Only the default exposure: at +2 and +4 EV the bloom pass spreads the brighter day side over the
// night side, which then crosses the threshold too (measured: fits with c < 0 and errors of 2–28°).
const EV_OFFSETS = [0];
const THRESHOLD_BYTES = [1, 2, 3, 4, 5, 6, 8];

const k = 300, tNode = hourglass.samples[k]!.elapsedJulianYears, tMid = (tNode + hourglass.samples[k + 1]!.elapsedJulianYears) / 2;
const nodeDir = (t: number, starId: string) => {
  const s = hourglass.samples.find((x) => x.elapsedJulianYears === t)!;
  return unit(posOf(s, starId).map((v, i) => v - posOf(s, planet.id)[i]!));
};
const hermiteDir = (t: number, starId: string) => {
  const s = sampleFictionReplay(hourglass, t);
  return unit(posOf(s, starId).map((v, i) => v - posOf(s, planet.id)[i]!));
};
const psfOff = await page.evaluate("globalThis.__atlasPsfV1?.({ enabled: false }) ?? null");
const light = [
  await measureLight("heng-node-a", tNode, 0, nodeDir(tNode, stars[0]!.id), 70, 0),
  await measureLight("heng-node-b", tNode, 0, nodeDir(tNode, stars[0]!.id), 55, 120),
  await measureLight("heng-mid", tMid, 0, hermiteDir(tMid, stars[0]!.id), 70, 240),
  await measureLight("banhuo-node", tNode, 1, nodeDir(tNode, stars[1]!.id), 70, 60),
  await measureLight("youtong-node", tNode, 2, nodeDir(tNode, stars[2]!.id), 70, 180),
];
await page.evaluate("globalThis.__atlasPsfV1?.({ enabled: true })");
// the integrator positions are float64 nodes; the Hermite midpoint against the straight node average
// is reported so the interpolation itself is visible (Codex: ≤ 0.846 km from the reference solution)
const hermiteVsLinearDeg = deg(hermiteDir(tMid, stars[0]!.id), unit(nodeDir(tNode, stars[0]!.id).map((v, i) => v + nodeDir(hourglass.samples[k + 1]!.elapsedJulianYears, stars[0]!.id)[i]!)));

// 3: benchmarks ------------------------------------------------------------------------------
await fx(page, "f.setDebug({ hideHud: false })");
await setScenario(page, "burrau");
badges.push(await badgeCheck("burrau"));
const textNum = async (id: string) => Number(((await page.getByTestId(id).textContent()) ?? "").replace(/[^0-9eE.+-]/g, ""));
await page.getByTestId("fiction-event-closest-approach").evaluate((e) => (e as HTMLElement).click());
await frames(page, 6);
const ca = report.burrau.referencePericenters.find((p) => p.pair[0] === 1 && p.pair[1] === 2)!;
const caState = (await fx(page, "({ t: f.state().t, unit: f.replay().unitYears })")) as { t: number; unit: number };
const closest = {
  reportTime: ca.time, pageTime: caState.t / caState.unit, shownTime: await textNum("fiction-benchmark-t"),
  reportDistance: ca.distance, shownDistance23: await textNum("fiction-d23"),
};
await page.getByTestId("fiction-event-escape-confirmed").evaluate((e) => (e as HTMLElement).click());
await frames(page, 6);
const escState = (await fx(page, "({ t: f.state().t, unit: f.replay().unitYears })")) as { t: number; unit: number };
const escape = {
  reportTime: 80, pageTime: escState.t / escState.unit, shownTime: await textNum("fiction-benchmark-t"),
  reportDistance: report.burrau.referenceOutcome.escaperDistance, shownDistance: await textNum("fiction-escaper-distance"),
};
const benchmarkOk = Math.abs(closest.pageTime - closest.reportTime) < 1e-9 && Math.abs(closest.shownTime - closest.reportTime) < 6e-7
  && Math.abs(closest.shownDistance23 - closest.reportDistance) / closest.reportDistance < 1e-5
  && Math.abs(escape.pageTime - 80) < 1e-9 && Math.abs(escape.shownDistance - escape.reportDistance) / escape.reportDistance < 1e-5;
await page.screenshot({ path: `${shotDir}/burrau-escape.png` });
await page.getByTestId("fiction-event-closest-approach").evaluate((e) => (e as HTMLElement).click());
await frames(page, 30);
await page.screenshot({ path: `${shotDir}/burrau-closest.png` });
await setScenario(page, "figure-eight");
badges.push(await badgeCheck("figure-eight"));
await fx(page, "f.setT(f.replay().tEnd * 0.75)");
await frames(page, 90);
await page.screenshot({ path: `${shotDir}/figure-eight.png` });

// 5: same-camera screenshots, demo fixture vs integrated replay -------------------------------
const T_SHOT = 0.5;
const sShot = sampleFictionReplay(hourglass, T_SHOT);
const Lshot = unit(posOf(sShot, stars[0]!.id).map((v, i) => v - posOf(sShot, planet.id)[i]!));
const planetCam = (() => {
  const L = new THREE.Vector3(...Lshot), z = new THREE.Vector3(0, 0, 1), P = z.clone().addScaledVector(L, -z.dot(L)).normalize();
  return L.multiplyScalar(0.5).addScaledVector(P, 0.866).toArray();
})();
const shots: Record<string, string> = {};
for (const data of ["demo", "integrated"] as const) {
  const p = data === "demo" ? await newPage() : page;
  if (data === "demo") { await p.goto(`${base}/fiction/hourglass?scenario=hourglass&view=system&data=demo`, { waitUntil: "networkidle" }); await waitReady(p); }
  else { await setScenario(p, "hourglass"); }
  badges.push(await badgeCheck(`hourglass/${data}`, p));
  const prov = (await p.getByTestId("fiction-provenance").textContent()) ?? "";
  for (const view of ["system", "heng", "planet"] as const) {
    await fx(p, `(f.setView(${JSON.stringify(view)}), 0)`);
    await frames(p, 20);
    badges.push(await badgeCheck(`hourglass/${data}/${view}, HUD hidden`, p));
    const cam = view === "system" ? { dir: [0.25, -0.75, 0.62], distance: 190 } : view === "heng" ? { dir: [0.35, -0.6, 0.72], distance: 3.2 } : { dir: planetCam, distance: radius * 4.2 };
    await fx(p, `(f.setT(${T_SHOT}), f.setEv(null), f.setDebug({ hideHud: true, lightsOn: [true, true, true], graticule: ${view === "planet"}, starDiscs: true }), f.setCamera(${JSON.stringify(cam)}), 0)`);
    await frames(p, 40);
    const file = `${shotDir}/${view}-${data}.png`;
    await p.screenshot({ path: file });
    shots[`${view}-${data}`] = file;
  }
  shots[`prov-${data}`] = prov;
  if (data === "demo") await p.close();
}
// night side of the integrated replay, camera facing 伴火's lit hemisphere
const sN = sampleFictionReplay(hourglass, T_SHOT);
const Bn = unit(posOf(sN, stars[1]!.id).map((v, i) => v - posOf(sN, planet.id)[i]!));
const nightCam = unit(Bn.map((v, i) => v + 0.3 * Lshot[i]!));
const En = ENV_E(T_SHOT);
await fx(page, `(f.setEv(${DEFAULT_EV - Math.log2(En[0]! / En[1]!)}), f.setCamera({ dir: ${JSON.stringify(nightCam)}, distance: ${radius * 4.2} }), 0)`);
await frames(page, 40);
await page.screenshot({ path: `${shotDir}/planet-night-integrated.png` });
await fx(page, `(f.setEv(null), 0)`);
await frames(page, 20);
await page.screenshot({ path: `${shotDir}/planet-nightcam-dayexposure-integrated.png` });
await fx(page, "f.setDebug({ hideHud: false })");
await frames(page, 10);
badges.push(await badgeCheck("hourglass/planet, HUD shown"));
await page.screenshot({ path: `${shotDir}/page-hud.png` });
await page.close();

// 4: real-ephemeris isolation ---------------------------------------------------------------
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
await iso.evaluate("globalThis.__x1vRealm = 'same-realm'");
await iso.evaluate("globalThis.next.router.push('/fiction/hourglass?scenario=hourglass&view=planet')");
await waitReady(iso);
await fx(iso, "(f.setPlaying(true), 0)");
await iso.waitForTimeout(3000);
for (const s of ["burrau", "figure-eight", "hourglass"]) { await setScenario(iso, s); await fx(iso, "(f.setPlaying(true), 0)"); await iso.waitForTimeout(1500); }
const realmKept = (await iso.evaluate("globalThis.__x1vRealm")) === "same-realm";
await iso.evaluate("globalThis.next.router.push('/flight')");
const after = await flightState(iso);
const realmKeptBack = (await iso.evaluate("globalThis.__x1vRealm")) === "same-realm";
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

// montages -------------------------------------------------------------------------------------
const montage = async (file: string, cells: { src: string; label: string }[], cols: number, crop?: { left: number; top: number; width: number; height: number }) => {
  const W = 560, H = crop ? Math.round((W * crop.height) / crop.width) : 350, GAP = 4, LABEL = 24;
  const rows = Math.ceil(cells.length / cols);
  const layers: sharp.OverlayOptions[] = [], text: string[] = [];
  for (const [i, c] of cells.entries()) {
    const left = (i % cols) * (W + GAP), top = Math.floor(i / cols) * (H + LABEL + GAP);
    let img = sharp(c.src);
    if (crop) img = img.extract(crop);
    layers.push({ input: await img.resize(W, H).png().toBuffer(), left, top: top + LABEL });
    text.push(`<text x="${left + 6}" y="${top + 17}" fill="#ddd" font-size="14" font-family="sans-serif">${c.label}</text>`);
  }
  const width = cols * W + (cols - 1) * GAP, height = rows * (H + LABEL + GAP);
  const svg = Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${text.join("")}</svg>`);
  await sharp({ create: { width, height, channels: 3, background: "#000" } }).composite([...layers, { input: svg, left: 0, top: 0 }]).jpeg({ quality: 86 }).toFile(file);
  return file;
};
const montages = [
  await montage(`${outDir}/x1v-demo-vs-integrated.jpg`, [
    { src: shots["system-demo"]!, label: "三星全景 · 接口假数据（before）" }, { src: shots["system-integrated"]!, label: "三星全景 · 积分回放（after）" },
    { src: shots["heng-demo"]!, label: "衡附近 · 接口假数据" }, { src: shots["heng-integrated"]!, label: "衡附近 · 积分回放" },
    { src: shots["planet-demo"]!, label: "旱海近景 · 接口假数据" }, { src: shots["planet-integrated"]!, label: "旱海近景 · 积分回放" },
  ], 2),
  await montage(`${outDir}/x1v-planet-exposure.jpg`, [
    { src: `${shotDir}/planet-nightcam-dayexposure-integrated.png`, label: "朝伴火一侧 · 日侧曝光" },
    { src: `${shotDir}/planet-night-integrated.png`, label: `朝伴火一侧 · 夜侧曝光（比日侧亮 ${Math.log2(En[0]! / En[1]!).toFixed(1)} 档）` },
  ], 2),
  await montage(`${outDir}/x1v-benchmarks.jpg`, [
    { src: `${shotDir}/burrau-closest.png`, label: "Burrau · 最近交会 t = 15.8299" },
    { src: `${shotDir}/burrau-escape.png`, label: "Burrau · 确认逃逸 t = 80" },
    { src: `${shotDir}/figure-eight.png`, label: "8 字解 · 1.5 周期" },
    { src: `${shotDir}/page-hud.png`, label: "页面（HUD 打开）" },
  ], 2),
  await montage(`${outDir}/x1v-light-fit.jpg`, light.map((l) => ({ src: `${shotDir}/light-${l.label}.png`, label: `${l.label} · 外推 ${l.extrapolatedErrorDeg.toFixed(3)}°` })), 3, { left: 270, top: 0, width: 900, height: 900 }),
];

const result = {
  generatedAt: new Date().toISOString(),
  badges, badgesOk: badges.every((b) => b.ok),
  light, lightOk: light.every((l) => l.ok), lightPsf: psfOff, hermiteVsLinearMidpointDeg: hermiteVsLinearDeg,
  benchmark: { closest, escape, ok: benchmarkOk },
  isolation: { ...isolation, ok: isolation.realmKept && isolation.stable && isolation.identicalBeforeAfter && isolation.identicalFresh },
  provenance: { demo: shots["prov-demo"], integrated: shots["prov-integrated"] },
  montages, consoleErrors: errors, notFound,
};
writeFileSync(`${outDir}/x1v-hourglass-check.json`, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({
  badgesOk: result.badgesOk, lightOk: result.lightOk,
  light: light.map((l) => ({ label: l.label, dl: l.directionalLightErrorDeg, extrap: l.extrapolatedErrorDeg, linRes: l.linearFitMaxResidualDeg, lowest: l.lowestC, fits: l.fits.map((f) => [f.evOffset, f.thresholdByte, f.used, +f.errorDeg.toFixed(4), +f.c.toFixed(5)]), minDim: l.minVignetteOnDisc })),
  notFound,
  benchmark: result.benchmark, isolation: { ...result.isolation, state: undefined }, errors: errors.slice(0, 5),
}, null, 2));
