/**
 * Roadmap 美 11-b acceptance. Usage: earthrise-check.mts <outDir> [baseUrl]. Inset in the Earth view
 * 120 s before the outbound earthset (2022-11-21), device scale 2:
 * 1. before / after: the same camera with Codex's atmosphere shell off / on;
 * 2. Earth's angular diameter, on the shell-off image: along 720 rays from the projected centre,
 *    the first fall below half the brightness 3 px inside the expected limb (rays where that is
 *    ≥ 40 DN, the lit limb) is back-projected through the camera; its angle from Earth's direction
 *    is the measured angular radius, against the geometric asin(R / d);
 * 3. the ring: the synthetic eclipse (Sun behind Earth's centre) with the view tilted onto the limb,
 *    0.03° field; every pixel against singleScattering (CPU, same quadrature) → three's ACES → sRGB.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import sharp from "sharp";
import * as Atm from "../../app/lib/earthAtmosphere";

const { singleScattering, ATMOSPHERE } = ((Atm as { default?: typeof Atm }).default ?? Atm);
const [outDir, base = "http://127.0.0.1:3002"] = process.argv.slice(2);
assert.ok(outDir, "Usage: earthrise-check.mts <outDir> [baseUrl]"), mkdirSync(outDir, { recursive: true });
type V = number[]; const dot = (a: V, b: V) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!, unit = (a: V) => a.map((v) => v / Math.sqrt(dot(a, a)));
const rrt = (v: number) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
const mul = (m: number[], c: V) => [0, 1, 2].map((k) => m[k]! * c[0]! + m[3 + k]! * c[1]! + m[6 + k]! * c[2]!); // column-major 3×3
/** three r170 ACESFilmicToneMapping, then the sRGB OETF, 0–255 */
const toDn = (L: V, exposure: number) => mul([1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602],
  mul([0.59719, 0.076, 0.0284, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777], L.map((v) => (v * exposure) / 0.6)).map(rrt))
  .map((y) => Math.min(1, Math.max(0, y))).map((y) => 255 * (y <= 0.0031308 ? 12.92 * y : 1.055 * y ** 0.41666 - 0.055));

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const call = async <T,>(expr: string, waitMs = 1500) => { const r = await page.evaluate(`window.${expr}`); await page.waitForTimeout(waitMs); return r as T; };
  await page.goto(`${base}/flight/earth-moon?mission=artemis`, { waitUntil: "load", timeout: 300_000 });
  await page.waitForFunction(() => "__orionCloseUpDebug" in window && document.querySelectorAll("[data-limb-event]").length > 0, null, { timeout: 300_000 });
  const set = Number(await page.getAttribute("[data-limb-event=earthset]", "data-tdb-s"));
  await page.click("[data-limb-event=earthset]"); // seeks to 120 s before and switches the inset to the Earth view
  await page.waitForFunction("window.__orionCloseUpDebug.earth() !== null", null, { timeout: 120_000 }).then(() => page.waitForTimeout(3000));
  const shot = async (name: string) => { const p = `${outDir}/${name}.png`; await page.$eval("[data-testid=orion-close-up-canvas] canvas", (c) => (c as HTMLCanvasElement).toDataURL("image/png")).then((u) => sharp(Buffer.from(u.split(",")[1]!, "base64")).toFile(p)); return p; };
  type Cam = { group: V; camera: V; projectionInverse: V; sunDir: V; irradiance: number; exposure: number; fov: number };
  const before = await call<Cam>("__orionCloseUpDebug.earth(false)"), st = await call<Record<string, number>>("__orionCloseUpDebug.state()", 0), img = await sharp(await shot("before-earth-view")).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const after = await call<Cam>("__orionCloseUpDebug.earth(true)");
  await shot("after-earth-view");
  assert.ok(String(st.view) === "earth" && JSON.stringify(after.camera) === JSON.stringify(before.camera), "Earth view, same camera");

  /** pixel centre → world ray, and world direction → pixel (the camera's matrices) */
  const rayOf = (c: Cam, W: number, H: number, px: number, py: number) => unit([0, 1, 2].map((k) => c.camera[k]! * ((px / W) * 2 - 1) * c.projectionInverse[0]! + c.camera[4 + k]! * (1 - (py / H) * 2) * c.projectionInverse[5]! - c.camera[8 + k]!));
  const toPx = (c: Cam, W: number, H: number, d: V) => { const z = -dot(d, c.camera.slice(8, 11)); return [(dot(d, c.camera.slice(0, 3)) / z / c.projectionInverse[0]! + 1) * W / 2, (1 - dot(d, c.camera.slice(4, 7)) / z / c.projectionInverse[5]!) * H / 2]; };
  const { width: W, height: H } = img.info;
  /** bilinear mean of R, G, B at continuous image coordinates (pixel i covers [i, i + 1]) */
  const lum = (xc: number, yc: number) => { const x = xc - 0.5, y = yc - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), ax = x - x0, ay = y - y0, at = (i: number, j: number) => [0, 1, 2].reduce((s, k) => s + img.data[(j * W + i) * 3 + k]!, 0) / 3; return (at(x0, y0) * (1 - ax) + at(x0 + 1, y0) * ax) * (1 - ay) + (at(x0, y0 + 1) * (1 - ax) + at(x0 + 1, y0 + 1) * ax) * ay; };
  const e = unit([0, 1, 2].map((k) => before.group[12 + k]! - before.camera[12 + k]!)), [cx, cy] = toPx(before, W, H, e) as [number, number];
  const rPx = (H / 2) * Math.tan(st.earthAngRadius!) / before.projectionInverse[5]!, radii: number[] = [];
  for (let k = 0; k < 720; k++) {
    const ux = Math.cos((k * Math.PI) / 360), uy = Math.sin((k * Math.PI) / 360), ref = lum(cx + ux * (rPx - 3), cy + uy * (rPx - 3));
    for (let r = rPx - 3; ref >= 40 && r < rPx + 4; r += 0.02) if (lum(cx + ux * r, cy + uy * r) < ref / 2) { radii.push(Math.acos(dot(rayOf(before, W, H, cx + ux * r, cy + uy * r), e))); break; }
  }
  const deg = (x: number) => (x * 180) / Math.PI, measured = radii.sort((a, b) => a - b)[radii.length >> 1]!;
  const diameter = { rays: radii.length, geometricDeg: 2 * deg(st.earthAngRadius!), measuredDeg: 2 * deg(measured), relError: measured / st.earthAngRadius! - 1,
    p05p95Deg: [2 * deg(radii[Math.floor(0.05 * radii.length)]!), 2 * deg(radii[Math.floor(0.95 * radii.length)]!)], pxPerDeg: rPx / deg(st.earthAngRadius!), earthDistKm: st.earthDistKm, moonLimbDeg: deg(st.moonLimb!) };

  // the ring: tilt the view 40 km (at Earth's distance) beyond the limb, 0.03° field
  const zoom = `__orionCloseUpDebug.earth(true, true, [${st.earthAngRadius! + 40 / st.earthDistKm!}, 0.03])`;
  const ec = await call(zoom, 2500).then(() => call<Cam>(zoom, 0)), ring = await sharp(await shot("eclipse-limb")).removeAlpha().raw().toBuffer(); // matrices of the zoomed frame
  const s = Math.hypot(...ec.group.slice(0, 3)), o = [0, 1, 2].map((k) => ((ec.camera[12 + k]! - ec.group[12 + k]!) * ATMOSPHERE.groundRadiusKm) / s);
  const res: number[] = [], peak = { L: [0, 0, 0], hKm: 0, dn: [0, 0, 0], cpuDn: [0, 0, 0] };
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const d = rayOf(ec, W, H, px + 0.5, py + 0.5), L = singleScattering(o as [number, number, number], d as [number, number, number], ec.sunDir as [number, number, number]).map((v) => v * ec.irradiance);
    const cpu = toDn(L, ec.exposure), gpu = [0, 1, 2].map((k) => ring[(py * W + px) * 3 + k]!);
    for (let k = 0; k < 3; k++) res.push(Math.abs(gpu[k]! - cpu[k]!));
    if (px === W >> 1 && L[0]! > peak.L[0]!) Object.assign(peak, { L, hKm: Math.sqrt(dot(o, o) - dot(o, d) ** 2) - ATMOSPHERE.groundRadiusKm, dn: gpu, cpuDn: cpu });
  }
  res.sort((a, b) => a - b);
  const eclipse = { pixels: res.length / 3, dnAbs: { median: res[res.length >> 1], p99: res[Math.floor(0.99 * res.length)], max: res.at(-1) }, peakAtCentreColumn: peak, redOverBlue: peak.L[0]! / peak.L[2]! };
  writeFileSync(`${outDir}/earthrise-check.json`, JSON.stringify({ setTdbS: set, tdbS: st.tdbS, diameter, eclipse }, null, 2) + "\n");
  console.log(JSON.stringify({ diameter, eclipse }));
  assert.ok(diameter.rays > 200 && Math.abs(diameter.relError) < 2e-3 && eclipse.dnAbs.p99! <= 2 && eclipse.redOverBlue > 1, "angular diameter vs asin(R / d); ring vs single scattering, red");
  await sharp({ create: { width: 3 * W + 16, height: H, channels: 3, background: "#000" } }).composite(await Promise.all(["before-earth-view", "after-earth-view", "eclipse-limb"].map(async (k, i) => ({ input: await sharp(`${outDir}/${k}.png`).removeAlpha().toBuffer(), left: i * (W + 8), top: 0 })))).jpeg({ quality: 90 }).toFile(`${outDir}/before-after-earthrise.jpg`);
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
