/**
 * Roadmap F6-v evidence: /flight/relativistic (dual-clock HUD + A10 relativistic camera) checked in
 * headless Edge/Chromium at 1440×900 against Codex's F6 closed form and aberration function.
 *
 * 1. HUD at τ = 0, τ_end / 2 and τ_end: the shown τ, t, t − τ, β, γ, γ − 1 and distance against
 *    constantProperAcceleration(τ) to display precision; the end state is the fixture's last sample
 *    (β = 0.9). The mode / model / no-UTC / no-thrust box and the heading assumption lie inside the
 *    viewport; outside that box the page shows no thrust, mass, propellant, plume or UTC/TDB text.
 * 2. Before/after from the same camera (forward view, fov 60°, EV100 −6, sky on): τ = 0 and τ_end.
 * 3. Aberration (acceptance: < 0.1°). Sky, HUD and rings off, Doppler colour off (geometry only):
 *    uniform discs of rest angular radius 1.5° at known rest-frame directions (θ from the heading,
 *    φ around it). Each disc's image is measured on the canvas pixels as the luminance × pixel-solid-
 *    angle weighted mean direction (bytes decoded to linear radiance through sRGB and the inverse ACES
 *    fit; pixel directions from the page camera's inverse projection and
 *    world matrix), in a window around the expected position.
 *    Expected: the same weighted mean of the disc's aberrated image, computed in Node by sampling the
 *    rest disc and mapping every point with Codex's aberratePhotonDirection (weight dΩ / D², the
 *    observed solid angle; with Doppler off the observed radiance is uniform). The plain aberrated
 *    centre is reported too (it differs from the image's mean direction at second order in the disc
 *    radius). Two cameras: forward, fov 100° and yaw 90°, fov 100°; β = 0 (same markers, same
 *    cameras) checks the pixel ↔ direction mapping itself.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/f6-relativistic-check.mts [outDir] [baseUrl]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as THREE from "three";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { aberratePhotonDirection, constantProperAcceleration, SPEED_OF_LIGHT_M_PER_S: C } = require("../../app/lib/flight/relativisticFlight.ts") as typeof import("../../app/lib/flight/relativisticFlight");
const { LIGHT_YEAR_M } = require("../../app/components/flight/localWorldline.ts") as typeof import("../../app/components/flight/localWorldline");
const { evToExposure } = require("../../app/lib/exposure.ts") as typeof import("../../app/lib/exposure");

const [outDir = "docs/handoff/screenshots/f6", base = "http://127.0.0.1:3002"] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
type V3 = [number, number, number];
type Sample = { properTimeS: number; coordinateTimeS: number; posM: number[]; beta: number; gamma: number };
const fixture = JSON.parse(readFileSync("app/lib/flight/fixtures/hypothetical-1g-to-09c.json", "utf8")) as { samples: Sample[] };
const last = fixture.samples.at(-1)!;

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleErrors: string[] = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
page.on("pageerror", (e) => consoleErrors.push(String(e)));
const notFound: string[] = [];
page.on("response", (r) => { if (r.status() === 404) notFound.push(new URL(r.url()).pathname); });
await page.goto(`${base}/flight/relativistic`, { waitUntil: "networkidle" });
await page.evaluate("globalThis.__name = (f) => f;");
await page.waitForFunction("!!globalThis.__relFlight");
await page.evaluate("globalThis.__relFlight.setWorldline('to-09c')");
await page.waitForFunction("globalThis.__relFlight.worldline === 'to-09c' && globalThis.__relFlight.tauTurn === null"); // S6: the page now opens on the flip worldline; this check is for the 0 → 0.9c one
await page.getByTestId("rel-hud").waitFor();
const frames = (n: number) => page.evaluate(`new Promise((r) => { let k = ${n}; const f = () => (--k <= 0 ? r(0) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
await frames(30);
const hook = (js: string) => page.evaluate(`(() => { const h = globalThis.__relFlight; return ${js}; })()`);
const tauEnd = (await hook("h.tauEnd")) as number;

// 1. HUD against the closed form ------------------------------------------------------------------
const num = (s: string) => Number(s.replace(/[^0-9eE.+-].*$/, ""));
const hudAt = async (tau: number) => {
  await hook(`h.setTau(${tau})`); await frames(4);
  const t = async (id: string) => (await page.getByTestId(id).textContent()) ?? "";
  const shown = { tauDays: num(await t("rel-tau")), tDays: num(await t("rel-t")), tMinusTauDays: num(await t("rel-t-minus-tau")), beta: num(await t("rel-beta")), gamma: num(await t("rel-gamma")), gammaMinusOne: num(await t("rel-gamma-minus-1")), distanceLy: num(await t("rel-distance")) };
  const ref = constantProperAcceleration(tau);
  const eta = (9.80665 * tau) / C;
  const want = { tauDays: tau / 86400, tDays: ref.coordinateTimeS / 86400, tMinusTauDays: (ref.coordinateTimeS - tau) / 86400, beta: ref.beta, gamma: ref.gamma, gammaMinusOne: 2 * Math.sinh(eta / 2) ** 2, distanceLy: ref.positionM / LIGHT_YEAR_M };
  // display precision: 3 decimals of a day, 6 decimals of β / γ / ly, 7 significant digits of γ − 1
  const tol = { tauDays: 6e-4, tDays: 6e-4, tMinusTauDays: 6e-4, beta: 6e-7, gamma: 6e-7, gammaMinusOne: 6e-7 * Math.max(want.gammaMinusOne, 1e-300), distanceLy: 6e-7 };
  const errs = Object.fromEntries(Object.keys(want).map((k) => [k, Math.abs(shown[k as keyof typeof shown] - want[k as keyof typeof want])])) as Record<keyof typeof want, number>;
  const ok = (Object.keys(want) as (keyof typeof want)[]).every((k) => errs[k] <= tol[k]);
  return { tau, shown, want, ok };
};
const hud = [await hudAt(0), await hudAt(tauEnd / 2), await hudAt(tauEnd)];
const endState = (await hook("h.state()")) as { beta: number; gamma: number; coordinateTimeS: number; properTimeS: number; heading: V3 };
const endIsLastSample = endState.beta === last.beta && endState.gamma === last.gamma && endState.coordinateTimeS === last.coordinateTimeS && endState.properTimeS === last.properTimeS;

const labelBox = async (id: string) => { const b = await page.getByTestId(id).boundingBox(); return b ? b.y >= 0 && b.x >= 0 && b.y + b.height <= 900 && b.x + b.width <= 1440 : false; };
const modeText = (await page.getByTestId("rel-mode").evaluate((e) => (e as HTMLElement).innerText)) ?? "";
const requiredLabels = ["假想航行：恒定固有加速度", "1 g（假设", "平直时空", "不含引力", "无 UTC/TDB 锚点", "不能由 1 g 反推", "采样插值误差"];
const missingLabels = requiredLabels.filter((s) => !modeText.includes(s));
const headingText = (await page.getByTestId("rel-heading").textContent()) ?? "";
const bodyText = (await page.evaluate("document.body.innerText")) as string;
const outsideMode = bodyText.replace(modeText, "");
const forbidden = ["推力", "质量", "推进剂", "燃料", "羽流", "UTC", "TDB", "kg"].filter((s) => outsideMode.includes(s));
const labels = { modeBoxInViewport: await labelBox("rel-mode"), headingInViewport: await labelBox("rel-heading"), headingSaysAssumption: headingText.includes("情景设定，不是数据"), missingLabels, forbiddenOutsideModeBox: forbidden };

// 2. before / after, same camera ------------------------------------------------------------------
await hook("h.setView({ yawDeg: 0, pitchDeg: 0, fovDeg: 60 })");
await hook("h.setTau(0)"); await frames(10);
await page.screenshot({ path: `${outDir}/relativistic-before-beta0.png` });
await hook(`h.setTau(${tauEnd})`); await frames(10);
await page.screenshot({ path: `${outDir}/relativistic-after-beta09.png` });
await hook("h.setView({ yawDeg: 180 })"); await frames(10);
await page.screenshot({ path: `${outDir}/relativistic-after-beta09-rear.png` });
await hook("h.setView({ yawDeg: 0 })");

// 3. aberration ---------------------------------------------------------------------------------
const RADIUS_DEG = 1.5;
const MARKERS = [
  { thetaDeg: 0, phiDeg: 0 }, { thetaDeg: 30, phiDeg: 90 }, { thetaDeg: 60, phiDeg: 210 }, { thetaDeg: 90, phiDeg: 0 },
  { thetaDeg: 120, phiDeg: 180 }, { thetaDeg: 135, phiDeg: 330 }, { thetaDeg: 150, phiDeg: 0 }, { thetaDeg: 165, phiDeg: 20 },
];
// linear radiance of the discs: tone-mapped output well below white at EV100 −6 (no clipping)
const gain = 0.25 / evToExposure(-6);
await hook(`(h.setRings(false), h.setDoppler(false), h.setDebug({ hideSky: true, hideHud: true, markers: ${JSON.stringify(MARKERS.map((m) => ({ ...m, radiusDeg: RADIUS_DEG, gain })))} }))`);
const restDirs = (await hook(`${JSON.stringify(MARKERS)}.map((m) => h.directionAt(m.thetaDeg, m.phiDeg))`)) as V3[];
const heading = endState.heading;

const norm = (v: number[]): V3 => { const l = Math.hypot(v[0]!, v[1]!, v[2]!); return [v[0]! / l, v[1]! / l, v[2]! / l]; };
const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const angDeg = (a: number[], b: number[]) => (Math.acos(Math.min(1, Math.max(-1, dot(norm(a), norm(b))))) * 180) / Math.PI;
const observe = (n: V3, beta: number) => {
  if (beta === 0) return { dir: n, D: 1 };
  const r = aberratePhotonDirection([-n[0], -n[1], -n[2]], [heading[0] * beta * C, heading[1] * beta * C, heading[2] * beta * C]);
  return { dir: r.observerSourceDirection as V3, D: r.frequencyRatio };
};
/** weighted mean direction of the disc's observed image: rest disc sampled in (α, ψ), weight dΩ / D² */
const expectedMean = (n0: V3, beta: number) => {
  const rho = Math.asin(Math.tan((RADIUS_DEG * Math.PI) / 180)); // sphere of radius R·tan r at distance R
  const a = Math.abs(n0[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const e1 = norm([n0[1] * a[2] - n0[2] * a[1], n0[2] * a[0] - n0[0] * a[2], n0[0] * a[1] - n0[1] * a[0]]);
  const e2: V3 = [n0[1] * e1[2] - n0[2] * e1[1], n0[2] * e1[0] - n0[0] * e1[2], n0[0] * e1[1] - n0[1] * e1[0]];
  const NA = 80, NP = 160, sum = [0, 0, 0];
  for (let i = 0; i < NA; i++) for (let j = 0; j < NP; j++) {
    const al = ((i + 0.5) / NA) * rho, ps = ((j + 0.5) / NP) * 2 * Math.PI;
    const n = norm([0, 1, 2].map((k) => Math.cos(al) * n0[k]! + Math.sin(al) * (Math.cos(ps) * e1[k]! + Math.sin(ps) * e2[k]!)));
    const o = observe(n, beta), w = Math.sin(al) / (o.D * o.D);
    for (let k = 0; k < 3; k++) sum[k]! += w * o.dir[k]!;
  }
  // the image of the disc edge (to size the pixel window: perspective stretches off-axis images)
  const rim = Array.from({ length: 36 }, (_, j) => { const ps = (j / 36) * 2 * Math.PI; return observe(norm([0, 1, 2].map((k) => Math.cos(rho) * n0[k]! + Math.sin(rho) * (Math.cos(ps) * e1[k]! + Math.sin(ps) * e2[k]!))), beta).dir; });
  return { mean: norm(sum), centre: observe(n0, beta).dir, D: observe(n0, beta).D, rho, rim };
};

type Cam = { matrixWorld: number[]; projectionMatrixInverse: number[]; fov: number; aspect: number };
const measureShot = async (label: string, beta: number, view: { yawDeg: number; fovDeg: number }) => {
  await hook(`h.setTau(${beta === 0 ? 0 : tauEnd})`);
  await hook(`h.setView({ yawDeg: ${view.yawDeg}, pitchDeg: 0, fovDeg: ${view.fovDeg} })`);
  await frames(12);
  await page.screenshot({ path: `${outDir}/markers-${label}.png` });
  const shot = (await page.evaluate(`(() => {
    const c = document.querySelector('[data-testid="rel-canvas"] canvas') || document.querySelector("canvas");
    const g = c.getContext("webgl2") || c.getContext("webgl");
    const w = g.drawingBufferWidth, h = g.drawingBufferHeight, px = new Uint8Array(w * h * 4);
    g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px);
    let s = ""; for (let i = 0; i < px.length; i += 0x8000) s += String.fromCharCode.apply(null, px.subarray(i, i + 0x8000));
    return { w, h, b64: btoa(s), cam: globalThis.__relFlight.camera(), beta: globalThis.__relFlight.state().beta };
  })()`)) as { w: number; h: number; b64: string; cam: Cam; beta: number };
  const px = Buffer.from(shot.b64, "base64"), { w, h, cam } = shot;
  const rot = new THREE.Matrix4().fromArray(cam.matrixWorld), pinv = new THREE.Matrix4().fromArray(cam.projectionMatrixInverse);
  const proj = pinv.clone().invert(), viewM = rot.clone().invert();
  // byte → scene-linear radiance (up to the exposure factor): sRGB decode, then the inverse of three.js'
  // ACES filmic fit for a grey input (its input / output matrices have unit row sums), so edge pixels
  // weigh in proportion to their coverage
  const lin = (c: number) => {
    if (c === 0) return 0; // the fit is negative at 0: clipped black is no light
    const v = c / 255, y = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    const a = 1 - 0.983729 * y, b = 0.0245786 - 0.432951 * y, k = -(0.000090537 + 0.238081 * y);
    return Math.max(0, (-b + Math.sqrt(b * b - 4 * a * k)) / (2 * a));
  };
  // pixel (x, row from the bottom) → world direction and relative solid angle (∝ 1/|v|³ on the near plane)
  const pix = (x: number, r: number) => {
    const v = new THREE.Vector3((2 * (x + 0.5)) / w - 1, (2 * (r + 0.5)) / h - 1, -1).applyMatrix4(pinv);
    const om = 1 / v.length() ** 3;
    v.transformDirection(rot);
    return { d: [v.x, v.y, v.z] as V3, om };
  };
  const toPix = (d: V3): [number, number] | null => {
    const v = new THREE.Vector3(...d).transformDirection(viewM);
    if (v.z >= 0) return null;
    const p = v.multiplyScalar(1e3).applyMatrix4(proj);
    return [((p.x + 1) / 2) * w - 0.5, ((p.y + 1) / 2) * h - 0.5];
  };
  const rows = [];
  let maxByte = 0;
  for (let i = 0; i < MARKERS.length; i++) {
    const e = expectedMean(restDirs[i]!, shot.beta);
    const at = toPix(e.mean);
    // window: 1.5 × the largest pixel distance from the expected mean to the projected disc edge, + 4 px
    const rimPx = e.rim.map(toPix);
    if (!at || rimPx.some((p) => !p)) continue;
    const half = Math.ceil(4 + 1.5 * Math.max(...rimPx.map((p) => Math.hypot(p![0] - at[0], p![1] - at[1]))));
    if (at[0] - half < 0 || at[1] - half < 0 || at[0] + half >= w || at[1] + half >= h) continue;
    const sum = [0, 0, 0]; let flux = 0;
    for (let r = Math.floor(at[1] - half); r <= Math.ceil(at[1] + half); r++) for (let x = Math.floor(at[0] - half); x <= Math.ceil(at[0] + half); x++) {
      const k = (r * w + x) * 4;
      maxByte = Math.max(maxByte, px[k]!, px[k + 1]!, px[k + 2]!);
      const y = 0.2126 * lin(px[k]!) + 0.7152 * lin(px[k + 1]!) + 0.0722 * lin(px[k + 2]!);
      if (!(y > 0)) continue;
      const p = pix(x, r);
      for (let c = 0; c < 3; c++) sum[c]! += y * p.om * p.d[c]!;
      flux += y * p.om;
    }
    if (flux === 0) { rows.push({ ...MARKERS[i]!, found: false }); continue; }
    const m = norm(sum);
    rows.push({
      ...MARKERS[i]!, found: true,
      observedThetaDeg: +angDeg(e.centre, heading).toFixed(4),
      errorVsImageMeanDeg: +angDeg(m, e.mean).toFixed(4),
      errorVsAberratedCentreDeg: +angDeg(m, e.centre).toFixed(4),
      windowHalfPx: half,
    });
  }
  return { label, beta: shot.beta, view, canvas: [w, h], cubeNote: "A10 pass: cube map → per-pixel de-aberration", maxByteInWindows: maxByte, markers: rows };
};
const shots = [
  await measureShot("beta0-forward", 0, { yawDeg: 0, fovDeg: 100 }),
  await measureShot("beta0-side", 0, { yawDeg: 90, fovDeg: 100 }),
  await measureShot("beta09-forward", 0.9, { yawDeg: 0, fovDeg: 100 }),
  await measureShot("beta09-side", 0.9, { yawDeg: 90, fovDeg: 100 }),
];
await browser.close();

const measured = shots.flatMap((s) => s.markers.filter((m) => m.found).map((m) => ({ shot: s.label, ...m }))) as { shot: string; thetaDeg: number; errorVsImageMeanDeg: number }[];
const maxAberrationErrorDeg = Math.max(...measured.filter((m) => m.shot.startsWith("beta09")).map((m) => m.errorVsImageMeanDeg));
const maxMappingErrorDeg = Math.max(...measured.filter((m) => m.shot.startsWith("beta0-")).map((m) => m.errorVsImageMeanDeg));
const thetasAt09 = new Set(measured.filter((m) => m.shot.startsWith("beta09")).map((m) => m.thetaDeg));
const missing = shots.flatMap((s) => s.markers.filter((m) => !m.found).map((m) => `${s.label}:${m.thetaDeg}`));
const ignorable = (e: string) => /Failed to load resource: the server responded with a status of 404/.test(e);
const realErrors = consoleErrors.filter((e) => !ignorable(e));

const pass = hud.every((x) => x.ok) && endIsLastSample && labels.modeBoxInViewport && labels.headingInViewport && labels.headingSaysAssumption
  && missingLabels.length === 0 && forbidden.length === 0
  && thetasAt09.size === MARKERS.length && missing.length === 0 && maxAberrationErrorDeg < 0.1 && maxMappingErrorDeg < 0.1
  && shots.every((s) => s.maxByteInWindows < 255) && realErrors.length === 0;
const report = { pass, tauEnd, endIsLastSample, hud, labels, aberration: { radiusDeg: RADIUS_DEG, acceptanceDeg: 0.1, maxAberrationErrorDeg, maxMappingErrorDeg, shots }, consoleErrors: { real: realErrors, ignored404: consoleErrors.length - realErrors.length, notFoundPaths: notFound } };
writeFileSync(`${outDir}/f6-relativistic-check.json`, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
if (!pass) process.exitCode = 1;
