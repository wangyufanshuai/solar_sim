/**
 * Roadmap 美 11-a acceptance. Usage: moon-hapke-check.mts <outDir> <before|after> [baseUrl].
 * Both passes shoot the Orion close-up inset of /flight/earth-moon?mission=artemis 60 s into the
 * outbound powered flyby, when the Moon fills the inset; the same camera is asserted through the
 * craft's projected bounding box. `before` runs against the previous OrionCloseUp.tsx. `after` also
 * hides the craft, switches the shader's colour detail and LOLA normals off, and compares every
 * Moon pixel with e < 78° and i < 89° against the CPU model: ray → sphere hit → (lon, lat, i, e, g)
 * → hapkeReflectance with the map parameters (bilinear as in the shader) → ACES → sRGB, 8 bit.
 * For a grey input the rows of three's ACES matrices sum to 1, so ACES is RRTAndODTFit alone.
 * The radiance error is the DN error over the local slope of that tone curve (linearised).
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import sharp from "sharp";
import * as MoonHapke from "../../app/components/flight/moonHapke";

// tsx loads the TypeScript module as CommonJS; its named exports sit on `default`
const { hapkeReflectance } = ((MoonHapke as { default?: typeof MoonHapke }).default ?? MoonHapke);
const [outDir, mode, base = "http://127.0.0.1:3002"] = process.argv.slice(2);
assert.ok(outDir && (mode === "before" || mode === "after"), "Usage: moon-hapke-check.mts <outDir> <before|after> [baseUrl]");
const out = (f: string) => `${outDir}/${f}`, rrt = (v: number) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
const toDn = (L: number, exposure: number, y = Math.min(1, Math.max(0, rrt((L * exposure) / 0.6)))) => 255 * (y <= 0.0031308 ? 12.92 * y : 1.055 * y ** 0.41666 - 0.055);
mkdirSync(outDir, { recursive: true });
const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
/** column k of a column-major 4×4 matrix */
const col = (m: number[], k: number) => [m[4 * k]!, m[4 * k + 1]!, m[4 * k + 2]!];

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const call = async <T,>(expr: string, waitMs = 0) => { const r = await page.evaluate(`window.${expr}`); await page.waitForTimeout(waitMs); return r as T; };
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/flight/earth-moon?mission=artemis`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForFunction(() => "__orionCloseUpDebug" in window && document.querySelectorAll("[data-burn-id]").length > 0, null, { timeout: 120_000 });
  const ev = await page.$$eval("[data-earth-moon-event][data-tdb-s]", (els) => els.map((e) => [e.getAttribute("data-earth-moon-event"), Number(e.getAttribute("data-tdb-s")), Number(e.getAttribute("data-time-s"))] as const));
  const tdbS = ev.find((e) => e[0] === "outbound-powered-flyby")![1] + 60;
  await call(`__earthMoonViewDebug.setDays(${(tdbS - (ev[0]![1] - ev[0]![2])) / 86400}); window.__earthMoonViewDebug.pause()`, 1500);
  const pixels = async () => sharp(Buffer.from((await page.$eval("[data-testid=orion-close-up-canvas] canvas", (c) => (c as HTMLCanvasElement).toDataURL("image/png"))).split(",")[1]!, "base64"));
  await (await pixels()).toFile(out(`${mode}-inset.png`));
  const craftBox = (await call<number[]>("__orionCloseUpDebug.craftScreenBox()")).map((v) => v.toFixed(3));
  writeFileSync(out(`${mode}.json`), JSON.stringify({ base, tdbS, craftBox }) + "\n");

  if (mode === "after") {
    assert.deepEqual(craftBox, JSON.parse(readFileSync(out("before.json"), "utf8")).craftBox, "same camera");
    const { group: g, camera: c, projectionInverse: pi, sunDir: sun, irradiance, exposure } = await call<Record<string, number[]> & { irradiance: number; exposure: number }>(
      "__orionCloseUpDebug.setCraftVisible(false); window.__orionCloseUpDebug.moon(false, false)", 800);
    const img = await (await pixels()).removeAlpha().raw().toBuffer({ resolveWithObject: true }), f = new Float32Array(readFileSync("public/textures/moon-lro/moon-hapke-643nm.bin").buffer.slice(0)), N = 360 * 140;
    /** the shader's bilinear(): texel centres at i + 0.5, x wraps, y clamps; band k of `ch` interleaved at `off` */
    const bilinear = (off: number, ch: number, k: number, x: number, y: number) => {
      const bx = Math.floor(x - 0.5), by = Math.floor(y - 0.5), ax = x - 0.5 - bx, ay = y - 0.5 - by, x0 = (bx + 360) % 360, x1 = (x0 + 1) % 360;
      const at = (xx: number, yy: number) => f[off + (Math.min(139, Math.max(0, yy)) * 360 + xx) * ch + k]!;
      return (at(x0, by) * (1 - ax) + at(x1, by) * ax) * (1 - ay) + (at(x0, by + 1) * (1 - ax) + at(x1, by + 1) * ax) * ay;
    };
    const centre = col(g, 3).map((v, k) => v - c[12 + k]!), s = Math.hypot(...col(g, 0)), res: number[][] = [];
    for (let py = 0; py < img.info.height; py++) for (let px = 0; px < img.info.width; px++) {
      const xc = (((px + 0.5) / img.info.width) * 2 - 1) * pi[0]!, yc = (1 - ((py + 0.5) / img.info.height) * 2) * pi[5]!;
      const d0 = [0, 1, 2].map((k) => c[k]! * xc + c[4 + k]! * yc - c[8 + k]!), d = d0.map((v) => v / Math.hypot(...d0));
      const b = dot(centre, d), disc = b * b - dot(centre, centre) + s * s;
      const n = d.map((v, k) => (v * (b - Math.sqrt(disc)) - centre[k]!) / s), up = [0, 1, 2].map((k) => dot(col(g, k), n) / s);
      const [cosI, cosE, cosG] = [dot(n, sun), -dot(n, d), -dot(sun, d)];
      if (!(cosE >= Math.cos((78 * Math.PI) / 180) && cosI >= Math.cos((89 * Math.PI) / 180))) continue; // also rays that miss (NaN)
      const lon = ((Math.atan2(-up[2]!, up[0]!) * 180) / Math.PI + 360) % 360, y = (Math.asin(Math.max(-1, Math.min(1, up[1]!))) * 180) / Math.PI + 70;
      const r = hapkeReflectance(cosI, cosE, cosG, { w: bilinear(0, 4, 0, lon, y), b: bilinear(0, 4, 1, lon, y), c: bilinear(0, 4, 2, lon, y), bs0: bilinear(0, 4, 3, lon, y), hs: bilinear(4 * N, 1, 0, lon, y) });
      const L = irradiance * r, dDn = img.data[(py * img.info.width + px) * 3 + 1]! - toDn(L, exposure);
      res.push([dDn, (dDn / (toDn(1.001 * L, exposure) - toDn(L, exposure))) * 0.001, ...[cosI, cosE, cosG].map((v) => (Math.acos(v) * 180) / Math.PI)]);
    }
    const stat = (k: number, abs: boolean) => { const a = res.map((v) => (abs ? Math.abs(v[k]!) : v[k]!)).sort((x, y) => x - y); return { mean: a.reduce((p, v) => p + v, 0) / a.length, median: a[a.length >> 1]!, p99: a[Math.floor(0.99 * (a.length - 1))]!, min: a[0]!, max: a.at(-1)! }; };
    const summary = { tdbS, pixels: res.length, irradiance, dnSigned: stat(0, false), dnAbs: stat(0, true), radianceSigned: stat(1, false), radianceAbs: stat(1, true), iDeg: stat(2, false), eDeg: stat(3, false), gDeg: stat(4, false) };
    assert.ok(summary.pixels > 10_000 && summary.dnAbs.p99 <= 2, "Moon brightness against the Hapke model");
    const [left, right] = await Promise.all(["before", "after"].map((k) => sharp(out(`${k}-inset.png`)).toBuffer({ resolveWithObject: true })));
    await sharp({ create: { width: 2 * left!.info.width + 8, height: left!.info.height, channels: 3, background: "#000" } }).composite([{ input: left!.data, left: 0, top: 0 }, { input: right!.data, left: left!.info.width + 8, top: 0 }]).jpeg({ quality: 92 }).toFile(out("before-after-inset-opf.jpg"));
    writeFileSync(out("moon-hapke-check.json"), JSON.stringify(summary, null, 2) + "\n");
    console.log(JSON.stringify(summary));
  } else console.log("before: inset shot");
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
