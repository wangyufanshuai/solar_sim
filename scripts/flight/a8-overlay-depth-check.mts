import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import sharp from "sharp";
import { Matrix4, Ray, Sphere, Vector3 } from "three";
import { applyFlightOptions } from "./flightPage.mts";

const require = createRequire(import.meta.url);
const { ECLIPTIC_FROM_ICRS } = require("../../app/lib/skyFrame.ts") as typeof import("../../app/lib/skyFrame");
const EARTH_DRAWN_RADIUS_KM = 6371;
const phase = process.argv[2];
assert.ok(phase === "before" || phase === "after", "Expected before or after");
const base = process.env.BASE_URL ?? "http://127.0.0.1:3002";
const output = "output/playwright/a8-overlay-depth";
mkdirSync(output, { recursive: true });

type View = { projection: number[]; viewInverse: number[]; cloudWorld: number[]; canvas: [number, number]; cameraWorld: number[]; kmPerUnit: number };
type Frame = { frameTdb: number; drawnTdb: number; drawn: number; posKm: number[]; ids: string[] };
type Point = { x: number; y: number; hidden: boolean };
function project(frame: Frame, view: View): Point[] {
  const m = ECLIPTIC_FROM_ICRS, world = new Matrix4().fromArray(view.cloudWorld);
  const clip = new Matrix4().fromArray(view.projection).multiply(new Matrix4().fromArray(view.viewInverse));
  const eye = new Vector3().fromArray(view.cameraWorld), center = new Vector3().setFromMatrixPosition(world);
  const r = EARTH_DRAWN_RADIUS_KM / view.kmPerUnit;
  const globe = new Sphere(center, r);
  const position = new Vector3(), ray = new Ray(eye), hit = new Vector3();
  return frame.ids.map((_, i) => {
    const x = frame.posKm[3 * i]!, y = frame.posKm[3 * i + 1]!, z = frame.posKm[3 * i + 2]!;
    position.set(m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z,
      m[6] * x + m[7] * y + m[8] * z).divideScalar(view.kmPerUnit).applyMatrix4(world);
    ray.direction.copy(position).sub(eye).normalize();
    const hidden = !!ray.intersectSphere(globe, hit) &&
      hit.distanceToSquared(eye) < position.distanceToSquared(eye) &&
      ray.distanceSqToPoint(center) < (r * 0.95) ** 2;
    position.applyMatrix4(clip);
    return { x: (1 + position.x) * view.canvas[0] / 2, y: (1 - position.y) * view.canvas[1] / 2, hidden };
  });
}

const raw = (png: Buffer) => sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL ?? "msedge",
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const warnings: string[] = [];
  page.on("console", m => { if (m.type() === "warning" && m.text().startsWith("[A8]")) warnings.push(m.text()); });
  await page.goto(base + "/flight?traj=starlink-gp", { waitUntil: "networkidle", timeout: 120_000 });
  await page.locator('[data-testid="flight-gp"][data-phase="ready"]').waitFor({ state: "attached", timeout: 60_000 });
  await page.waitForFunction("!!globalThis.__flightDebug && !!globalThis.__flightGp && !!globalThis.__atlasPsfV1");
  await applyFlightOptions(page, { focus: "earth", distanceKm: 30_000, fraction: 0.25, check: [], uncheck: [] });
  const density = page.getByTestId("flight-gp-density-500");
  if (await density.getAttribute("aria-pressed") !== "true") await density.click();
  await page.waitForFunction("(() => { const f=window.__flightGp.sync(); return f.drawn===500 && f.frameTdb===f.drawnTdb; })()");
  await page.addStyleTag({ content: "body *{visibility:hidden!important}canvas{visibility:visible!important}" });
  const canvas = page.locator("canvas").first();
  const screenshot = () => canvas.screenshot({ animations: "disabled" });
  const normal = await screenshot();
  const view = await page.evaluate("window.__flightGp.view()") as View;
  const frame = await page.evaluate("window.__flightGp.frame()") as Frame;
  assert.equal(frame.drawn, 500);
  const pose = { view, tdb: frame.drawnTdb };
  writeFileSync(output + "/" + phase + ".png", normal);
  if (phase === "before") {
    writeFileSync(output + "/pose.json", JSON.stringify(pose) + "\n");
  } else {
    const baseline = JSON.parse(readFileSync(output + "/pose.json", "utf8")) as typeof pose;
    assert.equal(pose.tdb, baseline.tdb);
    assert.deepEqual(view.canvas, baseline.view.canvas);
    assert.equal(view.kmPerUnit, baseline.view.kmPerUnit);
    for (const key of ["projection", "viewInverse", "cloudWorld", "cameraWorld"] as const) {
      assert.ok(view[key].every((value, i) => Math.abs(value - baseline.view[key][i]!) < 1e-10), key + " moved");
    }
    const a = await raw(readFileSync(output + "/before.png")), b = await raw(normal);
    assert.deepEqual(b.info, a.info);
    const changed = b.data.reduce((sum, value, i) => sum + Number(value !== a.data[i]), 0);
    assert.equal(changed, 0, "Normal PSF-on frame must match the frame before the depth guard");

    assert.deepEqual(await page.evaluate("window.__atlasPsfV1({ passEnabled:false })"), { passEnabled: false });
    await page.waitForFunction("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
    const fallback = await screenshot();
    await page.evaluate("document.querySelector('input[aria-label=\"星链目录点\"]').click()");
    await page.waitForFunction("!document.querySelector('input[aria-label=\"星链目录点\"]').checked");
    const without = await screenshot();
    assert.equal(warnings.length, 1);
    const [shown, hidden] = await Promise.all([raw(fallback), raw(without)]);
    const pts = project(frame, view);
    const onScreen = pts.filter(p => p.x > 4 && p.x < shown.info.width - 4 && p.y > 4 && p.y < shown.info.height - 4);
    const difference = ({ x, y }: Point) => {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const i = 3 * ((Math.floor(y) + dy) * shown.info.width + Math.floor(x) + dx);
        if (shown.data.subarray(i, i + 3).some((byte, c) => byte !== hidden.data[i + c])) return true;
      }
      return false;
    };
    const front = onScreen.filter(p => !p.hidden);
    const behind = onScreen.filter(p => p.hidden && front.every(q => Math.hypot(q.x - p.x, q.y - p.y) > 8));
    const stats = { hiddenSamples: behind.length, hiddenPixelsChanged: behind.filter(difference).length, visibleControls: front.filter(difference).length };
    assert.ok(stats.hiddenSamples >= 20 && stats.visibleControls >= 20);
    assert.equal(stats.hiddenPixelsChanged, 0, "Far-side points must stay behind the Earth with PSF disabled");
    writeFileSync(output + "/fallback.png", fallback);
    writeFileSync(output + "/fallback-without-points.png", without);
    const result = { size: view.canvas, tdb: pose.tdb, camera: view.cameraWorld, normalChannelsChanged: changed, warnings, ...stats };
    writeFileSync(output + "/report.json", JSON.stringify(result, null, 2) + "\n");
    console.log(JSON.stringify(result));
  }
} finally {
  await browser.close();
}
