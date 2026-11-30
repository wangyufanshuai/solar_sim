/**
 * 美 9 planet photometry: disc-integrated brightness of every planet in the running Atlas, against
 * the published V-band phase curves of Mallama & Hilton (2018, Astronomy and Computing 25, 10–24).
 *
 * For each planet and phase angle α the dev probe puts the camera at RADII display radii from the
 * planet centre, at angle α from the planet→Sun direction, with everything outside the planet's
 * group hidden (no stars, Sun glare or moons). The canvas is read back, the display transform is
 * inverted per channel (sRGB decode, three.js ACESFilmic: output matrix⁻¹, RRT/ODT fit solved as a
 * quadratic, input matrix⁻¹) and the Rec.709 luminance is summed over a window of 1.25 R.
 *
 * Calibration without assuming the exposure constants: the same view is rendered again with the
 * planet's surface replaced by a white Lambert sphere and every other layer hidden
 * (__atlasBodyPlainMaterialV1("white-only")). A Lambert sphere of albedo 1 has disc-integrated
 * reflectance (2/3)·Φ_L(α), so
 *     measured p·Φ(α) = (flux_planet / flux_white) · (2/3) · Φ_L(α),
 * which is compared with the reference p·Φ(α) = 10^(−0.4 (V(1,α) − V_sun)) · AU² / (a·b).
 * a, b are the equatorial and polar radii (projected area of an equator-on disc); V_sun = −26.75.
 *
 * Run (dev server with ?dev): BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=chrome npx tsx scripts/m9/planet-photometry.mts <label>
 * Writes docs/screenshots/m9-photometry/<label>.json and output/playwright/m9/<label>-<body>-<α>.png
 */
import { mkdirSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { chromium, type Page } from "playwright";

const label = process.argv[2] ?? "shot";
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3002") + "/?dev=1&opening=0";
const RADII = Number(process.env.RADII ?? 6);
const ONLY = process.env.BODIES?.split(",");
const outPng = "output/playwright/m9";
const outJson = "docs/screenshots/m9-photometry";
mkdirSync(outPng, { recursive: true });
mkdirSync(outJson, { recursive: true });

const AU_KM = 149597870.7;
const V_SUN = -26.75;
type Ref = { a: number; b: number; v: (al: number) => number; maxAlpha: number; note?: string };
const poly = (c: number[]) => (al: number) => c.reduce((s, k, i) => s + k * al ** i, 0);
// V(1,α) from Mallama & Hilton 2018 (equation numbers in brackets); radii IAU 2015 (km)
const REF: Record<string, Ref> = {
  mercury: { a: 2440.53, b: 2440.53, maxAlpha: 170, v: poly([-0.613, 6.328e-2, -1.6336e-3, 3.3644e-5, -3.4265e-7, 1.6893e-9, -3.0334e-12]) }, // [2]
  venus: { a: 6051.8, b: 6051.8, maxAlpha: 179, v: (al) => al <= 163.7 ? poly([-4.384, -1.044e-3, 3.687e-4, -2.814e-6, 8.938e-9])(al) : poly([236.05828, -2.81914, 8.39034e-3])(al) }, // [3], [4]
  earth: { a: 6378.137, b: 6356.752, maxAlpha: 170, v: poly([-3.99, -1.06e-3, 2.054e-4]) }, // [5]
  // [6] to 50°, [7] beyond (an average of Mercury and Earth; the paper calls it approximate); L terms omitted
  mars: { a: 3396.19, b: 3376.2, maxAlpha: 120, v: (al) => al <= 50 ? poly([-1.601, 0.02267, -1.302e-4])(al) : poly([-0.367, -0.02573, 3.445e-4])(al), note: "α > 50° approximate (Eq. 7)" },
  jupiter: { a: 71492, b: 66854, maxAlpha: 130, v: (al) => al <= 12 ? poly([-9.395, -3.7e-4, 6.16e-4])(al) : -9.428 - 2.5 * Math.log10(1 - 1.507 * (al / 180) - 0.363 * (al / 180) ** 2 - 0.062 * (al / 180) ** 3 + 2.809 * (al / 180) ** 4 - 1.876 * (al / 180) ** 5) }, // [8], [9]
  saturn: { a: 60268, b: 54364, maxAlpha: 150, v: (al) => al <= 6 ? poly([-8.95, -3.7e-4, 6.16e-4])(al) : poly([-8.94, 2.446e-4, 2.672e-4, -1.505e-6, 4.767e-9])(al), note: "globe only (rings hidden)" }, // [11], [12]
  uranus: { a: 25559, b: 24973, maxAlpha: 154, v: poly([-7.11, 6.587e-3, 1.045e-4]) }, // [15], φ' = 0
  neptune: { a: 24764, b: 24341, maxAlpha: 133, v: poly([-7.0, 7.944e-3, 9.617e-5]) }, // [17], t > 2000
};
const referencePPhi = (id: string, alphaDeg: number) => {
  const r = REF[id];
  return 10 ** (-0.4 * (r.v(alphaDeg) - V_SUN)) * (AU_KM * AU_KM) / (r.a * r.b);
};
const lambertPhase = (a: number) => (Math.sin(a) + (Math.PI - a) * Math.cos(a)) / Math.PI;

// three.js ACESFilmicToneMapping (r170) matrices, row-major
const IN = [[0.59719, 0.35458, 0.04823], [0.076, 0.90834, 0.01566], [0.0284, 0.13383, 0.83777]];
const OUT = [[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]];
const inv3 = (m: number[][]) => {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [[A, -(b * i - c * h), b * f - c * e], [B, a * i - c * g, -(a * f - c * d)], [C, -(a * h - b * g), a * e - b * d]].map((r) => r.map((v) => v / det));
};
const IN_INV = inv3(IN), OUT_INV = inv3(OUT);
const mul = (m: number[][], v: number[]) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
// RRTAndODTFit y = (v² + 0.0245786 v − 0.000090537) / (0.983729 v² + 0.432951 v + 0.238081), solved for v ≥ 0
const rrtInv = (y: number) => {
  const A = 0.983729 * y - 1, B = 0.432951 * y - 0.0245786, C = 0.238081 * y + 0.000090537;
  if (Math.abs(A) < 1e-12) return -C / B;
  const disc = Math.max(0, B * B - 4 * A * C);
  return (-B - Math.sqrt(disc)) / (2 * A);
};
const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
/** displayed sRGB bytes → scene-linear luminance before toneMappingExposure (exposure pass included) */
function sceneLuminance(r: number, g: number, b: number, exposure: number) {
  if (r === 0 && g === 0 && b === 0) return 0;
  const odt = mul(OUT_INV, [lin(r), lin(g), lin(b)]).map((y) => rrtInv(Math.max(0, y)));
  const c = mul(IN_INV, odt).map((v) => (v * 0.6) / exposure);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

type Probe = { bodies: Array<{ id: string; x: number; y: number; r: number; world: number[]; drawn: string[] }>; camera: number[]; toneMapping: number; toneMappingExposure: number };
const call = <T,>(page: Page, fn: string, ...args: unknown[]) => page.evaluate(({ fn, args }) => (window as unknown as Record<string, (...a: unknown[]) => unknown>)[fn]?.(...args), { fn, args }) as Promise<T>;

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1 });
page.on("pageerror", (e) => console.log("pageerror", e.message));
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 180_000 });
await page.waitForFunction(() => {
  const b = document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]');
  b?.click();
  return Boolean(b) || document.querySelector('button[aria-label="播放"]');
}, undefined, { timeout: 60_000 }).catch(() => {});
await page.waitForTimeout(Number(process.env.SETTLE_MS ?? 12000));
// only the canvas is visible in the shots (HUD panels hidden, layout unchanged)
// eclipses off: Mallama's Saturn globe curve has no ring shadow, and no moon shadow may fall in a shot
await call(page, "__atlasEclipseV1", "saturn", false);
await page.addStyleTag({ content: "*{visibility:hidden!important} canvas{visibility:visible!important}" });

async function measure(id: string, alphaDeg: number, mode: "as-rendered" | "white") {
  const probe0 = await call<Probe>(page, "__atlasBodyScreenV1");
  const body = probe0.bodies.find((b) => b.id === id)!;
  const sun = probe0.bodies.find((b) => b.id === "sun")!;
  const s = sun.world.map((v, k) => v - body.world[k]);
  const sn = Math.hypot(...s);
  const su = s.map((v) => v / sn);
  // a unit vector perpendicular to the Sun direction inside the ecliptic (scene z is ecliptic
  // north), so the camera stays near the planet's equatorial plane as in Earth-based photometry
  let t = [-su[1], su[0], 0];
  if (Math.hypot(...t) < 1e-6) t = [1, 0, 0];
  const tn = Math.hypot(...t);
  t = t.map((v) => v / tn);
  const a = (alphaDeg * Math.PI) / 180;
  const dir = su.map((v, k) => Math.cos(a) * v + Math.sin(a) * t[k]);
  for (let i = 0; i < 3; i++) { await call(page, "__atlasBodyViewV1", id, dir, RADII); await page.waitForTimeout(250); }
  const probe = await call<Probe>(page, "__atlasBodyScreenV1");
  const b = probe.bodies.find((x) => x.id === id)!;
  const sunNow = probe.bodies.find((x) => x.id === "sun")!;
  const toSun = sunNow.world.map((v, k) => v - b.world[k]), toCam = probe.camera.map((v, k) => v - b.world[k]);
  const cosA = toSun.reduce((acc, v, k) => acc + v * toCam[k], 0) / (Math.hypot(...toSun) * Math.hypot(...toCam));
  const phaseDeg = (Math.acos(Math.max(-1, Math.min(1, cosA))) * 180) / Math.PI;
  const png = await page.screenshot();
  if (process.env.SAVE_PNG !== "0") writeFileSync(`${outPng}/${label}-${id}-${alphaDeg}-${mode}.png`, png);
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const win = b.r * 1.25;
  let flux = 0, peakByte = 0, clipped = 0;
  for (let y = Math.floor(b.y - win); y <= Math.ceil(b.y + win); y++) for (let x = Math.floor(b.x - win); x <= Math.ceil(b.x + win); x++) {
    if (x < 0 || y < 0 || x >= info.width || y >= info.height || (x - b.x) ** 2 + (y - b.y) ** 2 > win * win) continue;
    const j = (y * info.width + x) * info.channels;
    const mx = Math.max(data[j], data[j + 1], data[j + 2]);
    peakByte = Math.max(peakByte, mx);
    if (mx >= 254) clipped++;
    flux += sceneLuminance(data[j], data[j + 1], data[j + 2], probe.toneMappingExposure);
  }
  return { phaseDeg, flux, radiusPx: b.r, x: b.x, y: b.y, peakByte, clipped, drawn: b.drawn, exposure: probe.toneMappingExposure, toneMapping: probe.toneMapping };
}

const ALPHAS = (process.env.ALPHAS ?? "5,30,60,90,120").split(",").map(Number);
const rows: Array<Record<string, unknown>> = [];
for (const id of ONLY ?? Object.keys(REF)) {
  const isolated = await call<number>(page, "__atlasIsolateBodyV1", id);
  for (const alpha of ALPHAS.filter((al) => al <= REF[id].maxAlpha)) {
    const real = await measure(id, alpha, "as-rendered");
    await call(page, "__atlasBodyPlainMaterialV1", "white-only");
    await page.waitForTimeout(300);
    const white = await measure(id, alpha, "white");
    await call(page, "__atlasBodyPlainMaterialV1", false);
    await page.waitForTimeout(300);
    const al = (real.phaseDeg * Math.PI) / 180;
    const measured = (real.flux / white.flux) * (2 / 3) * lambertPhase(al);
    const reference = referencePPhi(id, real.phaseDeg);
    const row = {
      id, alphaSet: alpha, phaseDeg: +real.phaseDeg.toFixed(2), radiusPx: +real.radiusPx.toFixed(1),
      measuredPPhi: +measured.toFixed(4), referencePPhi: +reference.toFixed(4), ratio: +(measured / reference).toFixed(3),
      peakByte: real.peakByte, clippedPx: real.clipped, whitePeakByte: white.peakByte, drawn: real.drawn, isolated,
    };
    console.log(JSON.stringify(row));
    rows.push(row);
  }
  await call(page, "__atlasIsolateBodyV1", null);
}
await browser.close();
writeFileSync(`${outJson}/${label}.json`, JSON.stringify({ label, radii: RADII, reference: "Mallama & Hilton 2018, V(1,α); p·Φ = 10^(−0.4(V−V☉))·AU²/(a·b), V☉ = −26.75", rows }, null, 2));
