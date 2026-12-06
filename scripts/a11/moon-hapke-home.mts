/**
 * 美 11 check: the selected Moon on the home page against the Hapke model on the CPU.
 *
 * Page: /?dev=1&opening=0&epoch=<EPOCH> (paused), 1440×900. 月球 is focused through 搜索. For each
 * phase angle in PHASES the camera is put at RADII display radii from the Moon's centre, in the plane
 * of the Sun direction and the scene's +y axis, so that the Sun–Moon–camera angle is α
 * (__atlasBodyViewV1). Then:
 *   1. display screenshot <label>-a<α>.jpg (default overlays and exposure; everything outside
 *      atlas-body:moon hidden, since the Moon sits inside Earth's display sphere). Only hooks that existed
 *      before 美 11 are used up to here, so the same script gives the "before" shots.
 *   2. if __atlasMoonHapkeV1 reports the Hapke surface: the PSF pass is bypassed, and the linear HDR buffer around the disc is read twice:
 *      a. detail, LOLA normals and indirect light off: per pixel the ray from the camera is hit with
 *         the display sphere, the hit point is taken into the mesh's object frame (latitude, longitude,
 *         Hapke parameters bilinear from moon-hapke-643nm.bin as the shader does) and
 *         E · hapkeReflectance(cos i, cos e, cos g) with the geometric normal is the prediction.
 *         Reported: median and 95th percentile of |Y_render / Y_pred − 1| over pixels with
 *         e < 78° and i < 85° (Y = Rec. 709 luminance);
 *      b. disc integral: mean over the pixels whose ray hits the sphere of π·Y / Y(E), i.e. the
 *         disc-integrated I/F, which equals p·Φ(α) for a body of geometric albedo p. For the render
 *         with everything on (detail, normals; indirect off), the render of a, and the CPU
 *         prediction of a. Compared with the lunar V-band law of Allen's Astrophysical Quantities,
 *         V = −12.73 + 0.026|α| + 4×10⁻⁹ α⁴ (full Moon at mean distance; p = 0.12 from
 *         V(1, 0) = +0.21), as a sanity check: the Hapke maps are at 643 nm, where the Moon is
 *         redder/brighter than in V.
 *
 * Usage: BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=chrome npx tsx scripts/a11/moon-hapke-home.mts <label>
 * Env: EPOCH (default 2000-01-15T00:00:00Z), PHASES (default "60,120"), RADII (default 3.2).
 * Writes docs/screenshots/m11-home-moon-hapke/<label>-a<α>.jpg and <label>.json.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import * as MoonHapke from "../../app/components/flight/moonHapke";
// tsx loads the .ts module as CommonJS; its named exports sit under default
const { hapkeReflectance } = ((MoonHapke as { default?: typeof MoonHapke }).default ?? MoonHapke);

const label = process.argv[2] ?? "after";
const EPOCH = process.env.EPOCH ?? "2000-01-15T00:00:00Z";
const PHASES = (process.env.PHASES ?? "60,120").split(",").map(Number);
const RADII = Number(process.env.RADII ?? 3.2);
const outDir = "docs/screenshots/m11-home-moon-hapke";
mkdirSync(outDir, { recursive: true });
const BASE = `${process.env.BASE_URL ?? "http://127.0.0.1:3002"}/?dev=1&opening=0&epoch=${EPOCH}`;

// Hapke maps exactly as the shader reads them
const bin = readFileSync("public/textures/moon-lro/moon-hapke-643nm.bin");
const F = new Float32Array(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
const N = 360 * 140;
const fetch4 = (x: number, y: number) => F.subarray((y * 360 + x) * 4, (y * 360 + x) * 4 + 4);
const fetchHs = (x: number, y: number) => F[4 * N + y * 360 + x]!;
function bilinear(lonDeg: number, yTex: number, h: number, get: (x: number, y: number) => ArrayLike<number> | number) {
  const fx = lonDeg - 0.5, fy = yTex - 0.5, bx = Math.floor(fx), by = Math.floor(fy), ax = fx - bx, ay = fy - by;
  let x0 = bx; x0 = x0 < 0 ? x0 + 360 : x0;
  const x1 = x0 + 1 >= 360 ? 0 : x0 + 1;
  const ya = Math.min(Math.max(by, 0), h - 1), yb = Math.min(Math.max(by + 1, 0), h - 1);
  const v = (x: number, y: number) => { const r = get(x, y); return typeof r === "number" ? [r] : Array.from(r); };
  const a = v(x0, ya), b = v(x1, ya), c = v(x0, yb), d = v(x1, yb);
  return a.map((_, k) => (a[k]! * (1 - ax) + b[k]! * ax) * (1 - ay) + (c[k]! * (1 - ax) + d[k]! * ax) * ay);
}

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V): V => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const m4 = (e: number[], v: number[]) => [0, 1, 2, 3].map((r) => e[r]! * v[0]! + e[4 + r]! * v[1]! + e[8 + r]! * v[2]! + e[12 + r]! * v[3]!);
const lum = (c: ArrayLike<number>) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
function invert4(m: number[]) {
  // general 4×4 inverse (column-major), cofactor expansion
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06);
  return [
    (a11 * b11 - a12 * b10 + a13 * b09) * det, (a02 * b10 - a01 * b11 - a03 * b09) * det, (a31 * b05 - a32 * b04 + a33 * b03) * det, (a22 * b04 - a21 * b05 - a23 * b03) * det,
    (a12 * b08 - a10 * b11 - a13 * b07) * det, (a00 * b11 - a02 * b08 + a03 * b07) * det, (a32 * b02 - a30 * b05 - a33 * b01) * det, (a20 * b05 - a22 * b02 + a23 * b01) * det,
    (a10 * b10 - a11 * b08 + a13 * b06) * det, (a01 * b08 - a00 * b10 - a03 * b06) * det, (a30 * b04 - a31 * b02 + a33 * b00) * det, (a21 * b02 - a20 * b04 - a23 * b00) * det,
    (a11 * b07 - a10 * b09 - a12 * b06) * det, (a00 * b09 - a01 * b07 + a02 * b06) * det, (a31 * b01 - a30 * b03 - a32 * b00) * det, (a20 * b03 - a21 * b01 + a22 * b00) * det,
  ];
}
const allenPhi = (a: number) => 10 ** (-0.4 * (0.026 * a + 4e-9 * a ** 4));
const ALLEN_P = 10 ** (-0.4 * (0.21 + 26.75)) * (149597870.7 / 1737.4) ** 2;

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
await page.addInitScript("globalThis.__name = (f) => f;");
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 180_000 });
await page.waitForTimeout(6000);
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
});
if (!hit) throw new Error("no search result for 月球");
await page.mouse.click(hit.x, hit.y);
await page.waitForTimeout(500);
await page.keyboard.press("Escape").catch(() => {});
await page.waitForTimeout(14_000);

type W = Record<string, (...a: unknown[]) => unknown>;
const call = <T,>(name: string, ...args: unknown[]) => page.evaluate(({ name, args }) => ((window as unknown as W)[name]?.(...args) ?? null), { name, args }) as Promise<T>;
type Probe = { centre: V; displayR: number; projInv: number[]; camWorld: number[]; size: { width: number; height: number } };
type Hapke = { active: boolean; matrixWorld: number[] | null; radius: number | null; sun: { irradiance: V; decay: number; distance: number; position: V } | null };
type Linear = { width: number; height: number; float: boolean; data: number[] };

let hapke = await call<Hapke | null>("__atlasMoonHapkeV1");
for (let k = 0; k < 20 && hapke && !hapke.active; k++) { await page.waitForTimeout(1000); hapke = await call<Hapke | null>("__atlasMoonHapkeV1"); }
const measure = Boolean(hapke?.active);
console.log("Hapke surface active:", measure);

const results: unknown[] = [];
for (const alpha of PHASES) {
  const p0 = await call<Probe>("__atlasRingShadowV1", "moon");
  const sunPos = (hapke?.sun?.position ?? [0, 0, 0]) as V;
  const s = norm(sub(sunPos, p0.centre));
  const u = norm(cross(s, [0, 1, 0]));
  const t = cross(u, s); // in the plane of s and +y, perpendicular to s
  const a = (alpha * Math.PI) / 180;
  const dir: V = [Math.cos(a) * s[0] + Math.sin(a) * t[0], Math.cos(a) * s[1] + Math.sin(a) * t[1], Math.cos(a) * s[2] + Math.sin(a) * t[2]];
  await call("__atlasBodyViewV1", "moon", dir, RADII);
  // the atlas keeps the Earth–Moon spacing but enlarges both, so the Moon sits inside Earth's display
  // sphere: everything outside atlas-body:moon is hidden (lights stay), for the shots as well
  await call("__atlasIsolateBodyV1", "moon");
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${outDir}/${label}-a${alpha}.jpg`, type: "jpeg", quality: 90 });
  if (!measure) { await call("__atlasIsolateBodyV1", null); results.push({ alpha, screenshot: `${label}-a${alpha}.jpg` }); continue; }

  await call("__atlasPsfV1", { enabled: false });
  const read = async (o: { detail: boolean; normalMap: boolean; indirect: boolean }) => {
    await call("__atlasMoonHapkeV1", o);
    await page.waitForTimeout(1200);
    const p = await call<Probe>("__atlasRingShadowV1", "moon");
    const h = (await call<Hapke>("__atlasMoonHapkeV1"))!;
    const size0 = await page.evaluate(() => (window as unknown as { __atlasLinearV1: (r: number[]) => Promise<unknown> }).__atlasLinearV1([0, 0, 1, 1])) as Linear;
    if (!size0.float) throw new Error("HDR buffer is not float");
    const cw = size0.width, ch = size0.height, k = cw / p.size.width;
    // disc bounding box in buffer pixels, from the projected centre and the angular radius
    const camPos: V = [p.camWorld[12]!, p.camWorld[13]!, p.camWorld[14]!];
    const dist = Math.hypot(...sub(p.centre, camPos));
    const view = invert4(p.camWorld), proj = invert4(p.projInv);
    const c = m4(proj, m4(view, [...p.centre, 1]));
    const cx = (c[0]! / c[3]! * 0.5 + 0.5) * cw, cy = (c[1]! / c[3]! * 0.5 + 0.5) * ch;
    const rPx = Math.tan(Math.asin(Math.min(1, p.displayR / dist))) * (proj[5]! * ch / 2) + 3;
    const rect = [Math.max(0, Math.floor(cx - rPx)), Math.max(0, Math.floor(cy - rPx)), 0, 0];
    rect[2] = Math.min(cw - rect[0]!, Math.ceil(2 * rPx)); rect[3] = Math.min(ch - rect[1]!, Math.ceil(2 * rPx));
    const lin = await page.evaluate((rr) => (window as unknown as { __atlasLinearV1: (r: number[]) => Promise<unknown> }).__atlasLinearV1(rr), rect) as Linear;
    return { p, h, rect, data: lin.data, cw, ch, camPos, k };
  };
  const on = await read({ detail: true, normalMap: true, indirect: false });
  const off = await read({ detail: false, normalMap: false, indirect: false });
  await call("__atlasMoonHapkeV1", { detail: true, normalMap: true, indirect: true });
  await call("__atlasPsfV1", { enabled: true });
  await call("__atlasIsolateBodyV1", null);

  const { p, h, rect, cw, ch, camPos } = off;
  const E = h.sun!.irradiance, EY = lum(E);
  const inv = invert4(h.matrixWorld!);
  const unproject = (x: number, y: number, z: number): V => { const q = m4(p.camWorld, m4(p.projInv, [x, y, z, 1])); return [q[0]! / q[3]!, q[1]! / q[3]!, q[2]! / q[3]!]; };
  const errs: number[] = [];
  let nHit = 0, sumOn = 0, sumOff = 0, sumPred = 0;
  const [RW, RH] = [rect[2]!, rect[3]!];
  for (let j = 0; j < RH; j++) for (let i = 0; i < RW; i++) {
    const nx = ((rect[0]! + i + 0.5) / cw) * 2 - 1, ny = ((rect[1]! + j + 0.5) / ch) * 2 - 1;
    const o = unproject(nx, ny, -1), f = unproject(nx, ny, 1);
    const d = norm(sub(f, o)), oc = sub(o, p.centre);
    const b = dot(oc, d), cc = dot(oc, oc) - p.displayR * p.displayR, disc = b * b - cc;
    if (disc < 0) continue;
    const tHit = -b - Math.sqrt(disc);
    const P: V = [o[0] + tHit * d[0], o[1] + tHit * d[1], o[2] + tHit * d[2]];
    nHit++;
    const idx = (j * RW + i) * 4;
    const yOn = lum(on.data.slice(idx, idx + 3)), yOff = lum(off.data.slice(idx, idx + 3));
    sumOn += yOn; sumOff += yOff;
    const q = m4(inv, [...P, 1]);
    const up = norm([q[0]!, q[1]!, q[2]!]);
    const lat = (Math.asin(Math.max(-1, Math.min(1, up[1]))) * 180) / Math.PI;
    let lon = (Math.atan2(-up[2], up[0]) * 180) / Math.PI; if (lon < 0) lon += 360;
    const prm = bilinear(lon, lat + 70, 140, fetch4), hs = bilinear(lon, lat + 70, 140, fetchHs)[0]!;
    const n = norm(sub(P, p.centre)), sv = norm(sub(h.sun!.position, P)), vv = norm(sub(camPos, P));
    const cosI = dot(n, sv), cosE = dot(n, vv), cosG = dot(sv, vv);
    const r = hapkeReflectance(cosI, cosE, cosG, { w: prm[0]!, b: prm[1]!, c: prm[2]!, bs0: prm[3]!, hs });
    const yPred = EY * r;
    sumPred += yPred;
    if (cosE > Math.cos((78 * Math.PI) / 180) && cosI > Math.cos((85 * Math.PI) / 180) && yPred > 0) errs.push(Math.abs(yOff / yPred - 1));
  }
  errs.sort((x, y) => x - y);
  const q = (f: number) => errs[Math.min(errs.length - 1, Math.floor(f * errs.length))] ?? NaN;
  const pPhi = (sum: number) => (Math.PI * sum) / (nHit * EY);
  const row = {
    alpha, screenshot: `${label}-a${alpha}.jpg`,
    camera: { radii: RADII, dir }, sun: h.sun, displayR: p.displayR, discPixels: nHit, comparedPixels: errs.length,
    perPixel: { medianRelErr: q(0.5), p95RelErr: q(0.95), maxRelErr: errs.at(-1) ?? NaN },
    discIntegral: {
      renderAllOn: pPhi(sumOn), renderPlain: pPhi(sumOff), cpuHapkePlain: pPhi(sumPred),
      renderPlainOverCpu: sumOff / sumPred, allOnOverPlain: sumOn / sumOff,
      allenVBand: ALLEN_P * allenPhi(alpha), allOnOverAllen: pPhi(sumOn) / (ALLEN_P * allenPhi(alpha)),
    },
  };
  results.push(row);
  console.log(JSON.stringify({ alpha, perPixel: row.perPixel, discIntegral: row.discIntegral, n: [nHit, errs.length] }));
}
writeFileSync(`${outDir}/${label}.json`, JSON.stringify({ label, epoch: EPOCH, url: BASE, hapkeActive: measure, allen: { p: ALLEN_P }, results }, null, 1));
await browser.close();
