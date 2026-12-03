/**
 * Roadmap 美 12-a acceptance. Usage: mars-limb-check.mts <outDir> [baseUrl]. /flight/mars near-Mars view
 * at the middle of the capture burn, close-up inset at device scale 2:
 * 1. before / after: the same camera with the atmosphere shell off / on;
 * 2. the limb, on the shell-off image: in every column, the expected limb row is where the pixel ray
 *    makes the angle asin(R / d) with the nadir (bisection on the camera's rays); the measured row is
 *    the first crossing of half the surface brightness 4 px below it (columns where that is ≥ 40 DN),
 *    found by bilinear sampling in 0.02 px steps from 4 px above. Reported: measured − expected in px;
 *    the back-projected measured point's angle from the nadir against asin(R / d);
 * 3. the haze, on the shell-on image: every pixel whose ray passes the ground sphere by more than 2 px
 *    and enters the shell, against profileSingleScattering (CPU, 160 / 80 samples, the A11 Mars
 *    profile) × the irradiance → three's ACES → sRGB, in DN.
 * 4. 美 12-b, aimed at Phobos with the moons off / on: each pixel against the model's ellipsoid (marsMoons.ts) by
 *    4 × 4 ray intersections and Lambert shading, in DN; and the DN-weighted centroid and DN sum.
 * 5. Optional third argument for 美 12-b compensation: --capture-moon-baseline on the original
 *    component, then the baseline directory on the changed component for the pixel comparison.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import sharp from "sharp";
import * as A11 from "../../app/lib/a11AtmosphereReference";
import * as FP from "../../app/lib/flight/flightPlayback";
import * as MO from "../../app/components/flight/marsMoons";

const { profileSingleScattering, A11_ATMOSPHERE_PROFILES } = ((A11 as { default?: typeof A11 }).default ?? A11);
const { loadEarthMarsPlayback } = ((FP as { default?: typeof FP }).default ?? FP);
const { MARS_MOONS, moonAxes, moonPositionKm } = ((MO as { default?: typeof MO }).default ?? MO);
const MARS = A11_ATMOSPHERE_PROFILES.find((p) => p.id === "mars")!;
const [outDir, base = "http://127.0.0.1:3002", moonBaseline] = process.argv.slice(2);
assert.ok(outDir, "Usage: mars-limb-check.mts <outDir> [baseUrl]"), mkdirSync(outDir, { recursive: true });
type V = number[]; const dot = (a: V, b: V) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!, unit = (a: V) => a.map((v) => v / Math.sqrt(dot(a, a)));
type Cam = { group: V; camera: V; projectionInverse: V; sunDir: V; irradiance: number; exposure: number; fov: number };
type DebugWindow = Window & {
  __marsCloseUpDebug?: {
    mars(atmosphereOn?: boolean): Cam | null;
    state(): { tdbS: number; legId: string } | null;
    target(target: "phobos"): void;
    moons(visible: boolean): void;
  };
};
const rrt = (v: number) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
const mul = (m: number[], c: V) => [0, 1, 2].map((k) => m[k]! * c[0]! + m[3 + k]! * c[1]! + m[6 + k]! * c[2]!); // column-major 3×3
/** three r170 ACESFilmicToneMapping, then the sRGB OETF, 0–255 (as earthrise-check.mts) */
const toDn = (L: V, exposure: number) => mul([1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602],
  mul([0.59719, 0.076, 0.0284, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777], L.map((v) => (v * exposure) / 0.6)).map(rrt))
  .map((y) => Math.min(1, Math.max(0, y))).map((y) => 255 * (y <= 0.0031308 ? 12.92 * y : 1.055 * y ** 0.41666 - 0.055));
const pctl = (a: number[], q: number) => a[Math.min(a.length - 1, Math.floor(q * a.length))]!;

const pb = await loadEarthMarsPlayback(), capture = pb.segments.find((g) => g.id === "mars-capture")!;
const tdbS = Math.round((capture.startS + capture.endS) / 2);
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/flight/mars?view=mars&t=${tdbS}`, { waitUntil: "load", timeout: 300_000 });
  await page.waitForFunction(() => "__marsCloseUpDebug" in window, null, { timeout: 300_000 });
  await page.locator("[data-testid=mars-close-up]").scrollIntoViewIfNeeded();
  await page.waitForFunction(
    () => (window as DebugWindow).__marsCloseUpDebug?.mars() != null,
    undefined,
    { timeout: 120_000 },
  );
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${outDir}/page.png` });
  const settle = () => page.waitForTimeout(1500);
  const readCamera = async (atmosphereOn: boolean) => {
    const camera = await page.evaluate(
      (on) => (window as DebugWindow).__marsCloseUpDebug!.mars(on),
      atmosphereOn,
    );
    assert.ok(camera, "Mars close-up camera is ready");
    return camera;
  };
  const setMoons = async (visible: boolean) => {
    await page.evaluate((on) => (window as DebugWindow).__marsCloseUpDebug!.moons(on), visible);
    await settle();
  };
  const shot = async (name: string) => { const p = `${outDir}/${name}.png`; await page.$eval("[data-testid=mars-close-up-canvas] canvas", (c) => (c as HTMLCanvasElement).toDataURL("image/png")).then((u) => sharp(Buffer.from(u.split(",")[1]!, "base64")).toFile(p)); return p; };
  await readCamera(false);
  await settle();
  const before = await readCamera(false);
  const st = await page.evaluate(() => (window as DebugWindow).__marsCloseUpDebug!.state());
  const img = await sharp(await shot("before-shell-off")).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  await readCamera(true);
  await settle();
  const after = await readCamera(true), sky = await sharp(await shot("after-shell-on")).removeAlpha().raw().toBuffer();
  assert.ok(st?.tdbS === tdbS && st.legId === "mars-capture" && JSON.stringify(after.camera) === JSON.stringify(before.camera), "capture burn, same camera");

  const { width: W, height: H } = img.info;
  const rayOf = (c: Cam, px: number, py: number) => unit([0, 1, 2].map((k) => c.camera[k]! * ((px / W) * 2 - 1) * c.projectionInverse[0]! + c.camera[4 + k]! * (1 - (py / H) * 2) * c.projectionInverse[5]! - c.camera[8 + k]!));
  const lum = (xc: number, yc: number) => { const x = xc - 0.5, y = yc - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), ax = x - x0, ay = y - y0, at = (i: number, j: number) => [0, 1, 2].reduce((s, k) => s + img.data[(j * W + i) * 3 + k]!, 0) / 3; return (at(x0, y0) * (1 - ax) + at(x0 + 1, y0) * ax) * (1 - ay) + (at(x0, y0 + 1) * (1 - ax) + at(x0 + 1, y0 + 1) * ax) * ay; };
  const centre = [0, 1, 2].map((k) => before.group[12 + k]! - before.camera[12 + k]!), dist = Math.hypot(...centre), nadir = unit(centre);
  const alpha = Math.asin(MARS.groundRadiusKm / dist), offAxis = (c: Cam, px: number, py: number) => Math.acos(Math.min(1, dot(rayOf(c, px, py), nadir)));
  /** row (continuous) in column px where the ray is at angle a from the nadir; off-nadir angle falls with y */
  const rowAt = (c: Cam, px: number, a: number) => { let lo = 0, hi = H; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (offAxis(c, px, m) > a) lo = m; else hi = m; } return (lo + hi) / 2; };
  const pxPerRad = (H / 2) / before.projectionInverse[5]!;
  const dRow: number[] = [], dAngle: number[] = [];
  for (let px = 4; px < W - 4; px++) {
    const yExp = rowAt(before, px + 0.5, alpha), ref = lum(px + 0.5, yExp + 4);
    if (ref < 40 || yExp < 6 || yExp > H - 6) continue;
    for (let y = yExp - 4; y < yExp + 4; y += 0.02) if (lum(px + 0.5, y) >= ref / 2) { dRow.push(y - yExp); dAngle.push(offAxis(before, px + 0.5, y) - alpha); break; }
  }
  const abs = dRow.map(Math.abs).sort((a, b) => a - b), sorted = [...dRow].sort((a, b) => a - b);
  const limb = { columns: dRow.length, of: W - 8, angularRadiusDeg: (alpha * 180) / Math.PI, distanceKm: dist, pxPerDeg: pxPerRad * Math.PI / 180,
    rowErrorPx: { median: pctl(sorted, 0.5), absMedian: pctl(abs, 0.5), absP95: pctl(abs, 0.95), absMax: abs.at(-1) },
    angleErrorArcsecMedian: (pctl([...dAngle].sort((a, b) => a - b), 0.5) * 180 * 3600) / Math.PI };

  // the haze: pixels whose ray clears the ground sphere by 2 px and enters the shell
  const o = centre.map((v) => -v), res: number[] = [], peak = { L: [0, 0, 0], hKm: 0, dn: [0, 0, 0], cpuDn: [0, 0, 0] };
  let trivial = 0;
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const d = rayOf(after, px + 0.5, py + 0.5), off = Math.acos(Math.min(1, dot(d, nadir)));
    if (off < alpha + 2 / pxPerRad) continue;
    const hKm = dist * Math.sin(off) - MARS.groundRadiusKm, gpu = [0, 1, 2].map((k) => sky[(py * W + px) * 3 + k]!);
    if (hKm >= MARS.topRadiusKm - MARS.groundRadiusKm) { trivial++; for (let k = 0; k < 3; k++) res.push(gpu[k]!); continue; }
    const L = profileSingleScattering(MARS, o as [number, number, number], d as [number, number, number], after.sunDir as [number, number, number]).map((v) => v * after.irradiance), cpu = toDn(L, after.exposure);
    for (let k = 0; k < 3; k++) res.push(Math.abs(gpu[k]! - cpu[k]!));
    if (px === W >> 1 && L[0]! > peak.L[0]!) Object.assign(peak, { L, hKm, dn: gpu, cpuDn: cpu });
  }
  res.sort((a, b) => a - b);
  const haze = { pixels: res.length / 3, aboveShellTop: trivial, dnAbs: { median: pctl(res, 0.5), p99: pctl(res, 0.99), max: res.at(-1) }, peakAtCentreColumn: peak };
  const report = { tdbS, captureS: [capture.startS, capture.endS], state: st, limb, haze };
  writeFileSync(`${outDir}/mars-limb-check.json`, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ limb, haze }));
  assert.ok(limb.columns > 0.9 * limb.of && limb.rowErrorPx.absMedian! < 0.5 && haze.dnAbs.p99! <= 2, "limb row vs asin(R / d); haze vs single scattering");
  const yLimb = Math.round(rowAt(after, W / 2, alpha)), crop = { left: 0, top: Math.max(0, yLimb - 60), width: W, height: 0 };
  crop.height = Math.min(H, yLimb + 20) - crop.top; // 60 px of haze and sky above the limb, 20 px of ground, enlarged 2×
  const zoom = await sharp(`${outDir}/after-shell-on.png`).removeAlpha().extract(crop).resize({ width: W, height: crop.height * 2, kernel: "nearest" }).toBuffer();
  await sharp({ create: { width: 2 * W + 8, height: H + 8 + crop.height * 2, channels: 3, background: "#000" } }).composite([
    { input: await sharp(`${outDir}/before-shell-off.png`).removeAlpha().toBuffer(), left: 0, top: 0 },
    { input: await sharp(`${outDir}/after-shell-on.png`).removeAlpha().toBuffer(), left: W + 8, top: 0 },
    { input: zoom, left: W + 8, top: H + 8 },
  ]).jpeg({ quality: 90 }).toFile(`${outDir}/before-after-mars-limb.jpg`);

  // 美 12-b: aimed at Phobos, moons off / on; every pixel near the moon against the model's ellipsoid, 4 × 4 rays per
  // pixel intersected with it, Lambert DN averaged in output space (as the canvas's multisampling resolves)
  await page.evaluate(() => (window as DebugWindow).__marsCloseUpDebug!.target("phobos"));
  await settle();
  await setMoons(false);
  const mb = await readCamera(true), noMoon = await sharp(await shot("before-moons-off")).removeAlpha().raw().toBuffer();
  await setMoons(true);
  const ma = await readCamera(true), withMoon = await sharp(await shot("after-moons-on")).removeAlpha().raw().toBuffer();
  assert.ok(JSON.stringify(ma.camera) === JSON.stringify(mb.camera), "moons: same camera");
  const phobos = MARS_MOONS[0]!, ax = moonAxes(phobos, tdbS), pos = moonPositionKm(phobos, tdbS), c = [0, 1, 2].map((k) => pos[k]! + ma.group[12 + k]!);
  const R = phobos.radiiKm, axes: V[] = [[...ax.long], [...ax.mid], [...ax.short]], toBody = (v: V) => axes.map((a, k) => dot(a, v) / R[k]!), oB = toBody(c.map((v) => -v));
  const dnOf = (d: V) => { // the ray from the craft along d against the ellipsoid: DN of the Lambert surface, 0 on a miss
    const dB = toBody(d), A = dot(dB, dB), B = dot(oB, dB), disc = B * B - A * (dot(oB, oB) - 1);
    if (disc < 0) return 0;
    const t = (-B - Math.sqrt(disc)) / A, h = oB.map((v, k) => (v + t * dB[k]!) / R[k]!), n = unit([0, 1, 2].map((j) => axes.reduce((s, a, k) => s + h[k]! * a[j]!, 0)));
    return toDn(Array(3).fill((phobos.albedo * ma.irradiance * Math.max(0, dot(n, ma.sunDir))) / Math.PI), ma.exposure)[1]!;
  };
  const pxPerRadM = (H / 2) / ma.projectionInverse[5]!, rPx = (R[0]! / Math.hypot(...c)) * pxPerRadM + 3, cx = W / 2, cy = H / 2, res2: number[] = [];
  const pred = { n: 0, w: 0, x: 0, y: 0 }, meas = { n: 0, w: 0, x: 0, y: 0 }; // n: pixels ≥ 10 DN; w, x, y: DN-weighted sums
  for (let py = Math.floor(cy - rPx); py < cy + rPx; py++) for (let px = Math.floor(cx - rPx); px < cx + rPx; px++) {
    let dn = 0;
    for (let s = 0; s < 16; s++) dn += dnOf(rayOf(ma, px + ((s % 4) + 0.5) / 4, py + (Math.floor(s / 4) + 0.5) / 4)) / 16;
    const got = withMoon[(py * W + px) * 3 + 1]! - noMoon[(py * W + px) * 3 + 1]!;
    if (dn > 0 || got > 0) res2.push(Math.abs(got - dn));
    for (const [acc, v] of [[pred, dn], [meas, got]] as const) { acc.n += v >= 10 ? 1 : 0; acc.w += v; acc.x += v * (px + 0.5); acc.y += v * (py + 0.5); }
  }
  res2.sort((a, b) => a - b);
  const moons = { fovDeg: ma.fov, distanceKm: Math.hypot(...c), pxPerKm: pxPerRadM / Math.hypot(...c), litPixels: meas.n, predictedLitPixels: pred.n,
    centroidErrPx: [meas.x / meas.w - pred.x / pred.w, meas.y / meas.w - pred.y / pred.w], sumDnRatio: meas.w / pred.w, dnAbs: { pixels: res2.length, median: pctl(res2, 0.5), p99: pctl(res2, 0.99), max: res2.at(-1) } };
  writeFileSync(`${outDir}/mars-moons-check.json`, JSON.stringify(moons, null, 2) + "\n");
  console.log(JSON.stringify({ moons }));
  assert.ok(meas.n > 200 && Math.hypot(...moons.centroidErrPx) < 0.5 && Math.abs(moons.sumDnRatio - 1) < 0.02 && moons.dnAbs.p99! <= 2, "Phobos vs the model's ellipsoid");
  await sharp({ create: { width: 2 * W + 8, height: H, channels: 3, background: "#000" } }).composite([
    { input: await sharp(noMoon, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer(), left: 0, top: 0 },
    { input: await sharp(withMoon, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer(), left: W + 8, top: 0 },
  ]).jpeg({ quality: 92 }).toFile(`${outDir}/before-after-phobos.jpg`);
  assert.deepEqual(errors, []);

  // Optional pre-change baseline and paired comparison for the visual-only moon gain.
  if (moonBaseline) {
    const captureBaseline = moonBaseline === "--capture-moon-baseline";
    const toggle = page.getByTestId("moon-display-compensation");
    const pixels = (file: string) => sharp(file).removeAlpha().raw().toBuffer();
    for (const target of ["phobos", "deimos", "horizon"] as const) {
      await page.locator(`[data-close-up-target=${target}]`).click();
      await settle();
      const pose = await readCamera(true);
      const file = `${target}-display-off`;
      const off = await shot(file);
      if (captureBaseline) continue;
      assert.ok((await pixels(off)).equals(await pixels(`${moonBaseline}/${file}.png`)), `${target}: disabled view differs from baseline`);
      if (target === "horizon") {
        assert.equal(await toggle.isDisabled(), true);
        continue;
      }
      assert.equal(await toggle.isChecked(), false);
      await toggle.check();
      await settle();
      const compensated = await readCamera(true);
      const on = await shot(`${target}-display-on`);
      assert.deepEqual(compensated, pose, `${target}: camera, Sun and global exposure must match`);
      const [before, after] = await Promise.all([pixels(off), pixels(on)]);
      let changed = 0, maxGainDn = 0;
      for (let i = 0; i < before.length; i += 3) {
        if (before[i] !== after[i] || before[i + 1] !== after[i + 1] || before[i + 2] !== after[i + 2]) changed++;
        maxGainDn = Math.max(maxGainDn, after[i + 1]! - before[i + 1]!);
      }
      assert.ok(changed > 0 && maxGainDn > 0, `${target}: expected visible gain`);
      await toggle.uncheck();
      await settle();
      assert.ok(before.equals(await pixels(await shot(`${target}-display-restored`))), `${target}: off must restore pixels`);
      console.log(JSON.stringify({ target, changed, maxGainDn, offMatchesBaseline: true }));
    }
  }
} finally { await browser.close(); }
