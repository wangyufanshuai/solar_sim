/**
 * Roadmap 美 10-a acceptance. Usage: sls-stack-check.mts <outDir> <before|after> [baseUrl].
 * `before` runs against a build whose sls-ascent entry draws only the position marker, `after`
 * against the current one, with the same camera at each event (craft focus, `distance` from the
 * trajectory point, square to the stack axis on the sunlit side). `after` writes side-by-side
 * images and takes the pixels that differ (any channel > DIFF_LEVEL, inside SCENE) as the model.
 * Their extreme along the projected stack axis, minus the projection of a known station, is the
 * reprojection error: the escape-tower tip (98.1 m) at liftoff, the base (trajectory point) at
 * core cutoff when no plume hides it. It also records the parts and plumes drawn (__flightDebug.sls).
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import sharp from "sharp";
import type { Trajectory } from "../../app/lib/astro/contract";
const require = createRequire(import.meta.url);
const { ECLIPTIC_FROM_ICRS, mul } = require("../../app/lib/skyFrame.ts") as typeof import("../../app/lib/skyFrame");

const [outDir, mode, base = "http://127.0.0.1:3002"] = process.argv.slice(2);
assert.ok(outDir && (mode === "before" || mode === "after"), "Usage: sls-stack-check.mts <outDir> <before|after> [baseUrl]");
mkdirSync(outDir, { recursive: true });

const fixture = JSON.parse(readFileSync("app/lib/flight/fixtures/sls-ascent-demonstrator.json", "utf8")) as
  { trajectory: Trajectory; missionEvents: { id: string; tdbSecondsSinceJ2000: number }[] };
const M_PER_UNIT = 1e6, STACK_HEIGHT_M = 98.1, DIFF_LEVEL = 8;
/** CSS-px region of the scene clear of the side panels and banner (their text differs between runs) */
const SCENE = { left: 280, right: 1180, top: 115, bottom: 820 };
/** events shot, with the camera distance (km) that frames what is still attached */
const SHOTS: [string, number][] = [["liftoff", 0.3], ["booster-cutoff", 0.3], ["booster-separation", 0.3], ["fairing-separation", 0.3],
  ["abort-tower-separation", 0.3], ["core-cutoff", 0.3], ["core-separation", 0.12], ["icps-ignition", 0.12], ["tli-ignition", 0.12], ["modeled-payload-separation", 0.06]];

type V3 = [number, number, number];
const norm = (v: V3): V3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** rotate v by the unit quaternion [x, y, z, w] */
function rotate(q: readonly number[], v: V3): V3 {
  const [x, y, z, w] = q as [number, number, number, number];
  const t: V3 = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [v[0] + w * t[0] + (y * t[2] - z * t[1]), v[1] + w * t[1] + (z * t[0] - x * t[2]), v[2] + w * t[2] + (x * t[1] - y * t[0])];
}

type Camera = { position: number[]; quaternion: number[]; fov: number; aspect: number; width: number; height: number };
type DebugWindow = Window & { __flightDebug: {
  camera: () => Camera; state: () => { tdb: number; craftKm: number[]; sunKm: number[] };
  setView: (v: { distanceKm: number; direction?: V3 }) => void; sls?: () => unknown;
} };

/** scene point (units, render-origin relative) → CSS pixel */
function project(cam: Camera, p: V3): [number, number] {
  const rel: V3 = [p[0] - cam.position[0]!, p[1] - cam.position[1]!, p[2] - cam.position[2]!];
  const [x, y, z, w] = cam.quaternion as [number, number, number, number];
  const c = rotate([-x, -y, -z, w], rel);
  const f = Math.tan((cam.fov * Math.PI) / 360);
  const ndcX = c[0] / (-c[2] * f * cam.aspect), ndcY = c[1] / (-c[2] * f);
  return [((ndcX + 1) / 2) * cam.width, ((1 - ndcY) / 2) * cam.height];
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"] });
try {
  const page: Page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // a 4xx is allowed only for the asset resolver's content-pack probe (it falls back to /models/…)
  page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(m.text()); });
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("/api/atlas/content-packs/")) errors.push(`${r.status()} ${r.url()}`); });
  await page.goto(`${base}/flight?traj=sls-ascent`, { waitUntil: "networkidle", timeout: 90_000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="flight-ephemeris-source"]')?.textContent?.startsWith("DE440"));
  await page.getByRole("button", { name: "航天器", exact: true }).click();
  const buttons = page.getByTestId("flight-event-list").getByRole("button");
  const shots = [];
  for (const [id, distanceKm] of SHOTS) {
    const index = fixture.missionEvents.findIndex((e) => e.id === id);
    const tdb = fixture.missionEvents[index]!.tdbSecondsSinceJ2000;
    await buttons.nth(index).click();
    await page.waitForFunction((epoch) => (window as unknown as DebugWindow).__flightDebug.state().tdb === epoch, tdb);
    // the stack axis (body +X, the fixture's thrust axis) in scene (ecliptic) axes at this knot
    const sample = fixture.trajectory.samples.find((s) => s.tdb.secondsSinceJ2000 === tdb)!;
    const axis = norm(mul(ECLIPTIC_FROM_ICRS, rotate(sample.attitude, [1, 0, 0])) as V3);
    const st = await page.evaluate(() => (window as unknown as DebugWindow).__flightDebug.state());
    const sun = norm([st.sunKm[0]! - st.craftKm[0]!, st.sunKm[1]! - st.craftKm[1]!, st.sunKm[2]! - st.craftKm[2]!]);
    const k = dot(sun, axis);
    const side = norm([sun[0] - k * axis[0], sun[1] - k * axis[1], sun[2] - k * axis[2]]);
    await page.evaluate(([d, dir]) => (window as unknown as DebugWindow).__flightDebug.setView({ distanceKm: d, direction: dir }), [distanceKm, side] as const);
    await page.waitForTimeout(1200);
    const camera = await page.evaluate(() => (window as unknown as DebugWindow).__flightDebug.camera());
    const sls = await page.evaluate(() => (window as unknown as DebugWindow).__flightDebug.sls?.() ?? null);
    const file = join(outDir, `${mode}-${id}.png`);
    await page.screenshot({ path: file });
    shots.push({ id, tdb, distanceKm, axis, side, camera, sls, file });
  }
  assert.deepEqual(errors, []);
  writeFileSync(join(outDir, `${mode}.json`), JSON.stringify({ base, mode, shots }, null, 2) + "\n");

  if (mode === "after") {
    assert.ok(existsSync(join(outDir, "before.json")), "Run the `before` pass first");
    const before = JSON.parse(readFileSync(join(outDir, "before.json"), "utf8")) as { shots: { id: string; camera: Camera }[] };
    const measurements = [];
    for (const shot of shots) {
      const b = before.shots.find((s) => s.id === shot.id)!;
      assert.deepEqual(shot.camera.position.map((v) => v.toPrecision(12)), b.camera.position.map((v) => v.toPrecision(12)), `same camera at ${shot.id}`);
      const [pb, pa] = await Promise.all([join(outDir, `before-${shot.id}.png`), shot.file].map((f) => sharp(f).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
      const { width, height } = pa!.info;
      const scale = width / shot.camera.width;
      const baseP = project(shot.camera, [0, 0, 0]);
      const tipP = project(shot.camera, shot.axis.map((v) => (v * STACK_HEIGHT_M) / M_PER_UNIT) as V3);
      const len = Math.hypot(tipP[0] - baseP[0], tipP[1] - baseP[1]);
      const u = [(tipP[0] - baseP[0]) / len, (tipP[1] - baseP[1]) / len];
      let changed = 0, minAlong = Infinity, maxAlong = -Infinity;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 3;
          const d = Math.max(Math.abs(pa!.data[i]! - pb!.data[i]!), Math.abs(pa!.data[i + 1]! - pb!.data[i + 1]!), Math.abs(pa!.data[i + 2]! - pb!.data[i + 2]!));
          const px = (x + 0.5) / scale, py = (y + 0.5) / scale;
          if (d <= DIFF_LEVEL || px < SCENE.left || px > SCENE.right || py < SCENE.top || py > SCENE.bottom) continue;
          changed++;
          // pixel centre in CSS px, relative to the projected base
          const cx = px - baseP[0], cy = py - baseP[1];
          const along = cx * u[0]! + cy * u[1]!;
          if (Math.abs(cx * u[1]! - cy * u[0]!) > len * 0.08) continue; // within ~8 m of the axis line
          minAlong = Math.min(minAlong, along); maxAlong = Math.max(maxAlong, along);
        }
      }
      const m: Record<string, unknown> = { id: shot.id, changedPixels: changed, projectedHeightPx: len, drawnAlongPx: [minAlong, maxAlong] };
      // the tip at liftoff; the base when no plume hides it. A pixel centre lies ≤ 0.5 px inside the edge.
      if (shot.id === "liftoff") m.tipErrorPx = maxAlong - len;
      if (shot.id === "core-cutoff") m.baseErrorPx = minAlong;
      measurements.push(m);
      const [left, right] = await Promise.all([join(outDir, `before-${shot.id}.png`), shot.file].map((f) => sharp(f).resize(720, 450).toBuffer()));
      await sharp({ create: { width: 1440, height: 450, channels: 3, background: "#000" } })
        .composite([{ input: left!, left: 0, top: 0 }, { input: right!, left: 720, top: 0 }])
        .jpeg({ quality: 92 }).toFile(join(outDir, `before-after-${shot.id}.jpg`));
    }
    writeFileSync(join(outDir, "sls-stack-check.json"), JSON.stringify({ base, measurements, drawn: shots.map((s) => ({ id: s.id, sls: s.sls })) }, null, 2) + "\n");
    console.log(JSON.stringify(measurements));
  } else console.log(`before: ${shots.length} shots`);
} finally { await browser.close(); }
