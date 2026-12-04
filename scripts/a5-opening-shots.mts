/**
 * A5/A6 opening shot: default Atlas at 1440×900 (and a phone at 390×844), screenshot after the
 * opening move has settled. With QUERY=?opening=0 the camera stays on the top-down chart.
 * Also prints, from the dev probe window.__atlasBodyScreenV1 (dev mode only), each named body's
 * screen centre, projected radius in CSS px, peak displayed luminance, phase angle, and the mean
 * scene-linear luminance over its disc (display transform inverted: sRGB decode, then three's ACES
 * on the grey axis, then exposure; approximate for coloured pixels). For planets with discs ≥ 3 px
 * it compares brightness relative to Jupiter with geometric albedo × Lambert phase integral,
 * which is what the Atlas lighting (no distance falloff, one exposure; A6) should reproduce.
 * Diagnostics (dev probe): PLAIN_MATERIAL=1|white|white-only|grey swaps each body's surface for a
 * plain Lambert with the same map / white Lambert / white Lambert with the body's other layers
 * hidden / unlit 0.18 grey; ISOLATE=<id> hides every drawable outside that body; SHOW_LIGHTS=1
 * prints the scene lights.
 * Run: BASE_URL=http://127.0.0.1:3001 PW_CHANNEL=chrome npx tsx scripts/a5-opening-shots.mts <label>
 * Writes output/playwright/a5-opening/<label>-{desktop,phone}.png and <label>.json.
 *
 * MOTION=1 (A5 opening dolly, ORBIT_ATLAS_OPENING_DOLLY) runs the motion checks instead of the shots:
 * a requestAnimationFrame logger records the camera position (dev probe) and the time since the
 * previous drawn frame, on every frame in which WebGL draw calls were issued (draw calls counted
 * by wrapping the context's draw methods; frames with none are not on screen), for 24 s after load, at 1920x1200 and 390x844, with and without prefers-reduced-motion,
 * plus one desktop run with a mouse drag (from empty sky) 1 s into the dolly. Reported: the camera on the first
 * probed frame, the number of frames on which the camera moved (> 0.01 scene units) and their
 * span, the share of moving frames that took < 33 ms, the final camera, whether the camera still moved
 * more than 1.5 s after the drag ended (past OrbitControls damping), and documentElement scrollWidth vs clientWidth (horizontal
 * overflow). Writes <label>-motion.json.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { chromium, type Page } from "playwright";

const label = process.argv[2] ?? "shot";
const query = process.env.QUERY ?? "";
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3001") + "/" + (query ? query + "&dev=1" : "?dev=1");
const outDir = "output/playwright/a5-opening";
mkdirSync(outDir, { recursive: true });
const settle = Number(process.env.SETTLE_MS ?? 14000);

type Body = { id: string; x: number; y: number; r: number; visible: boolean; world: number[] };
type Probe = { bodies: Body[]; camera: number[]; toneMapping: number; toneMappingExposure: number };

// V-band geometric albedos (Mallama et al. 2017); Saturn excluded because its rings share the disc.
const GEOMETRIC_ALBEDO: Record<string, number> = { mercury: 0.142, venus: 0.689, earth: 0.434, mars: 0.17, jupiter: 0.538, uranus: 0.488, neptune: 0.442 };
// Display sunlight (app/lib/sunPhotosphereMaterial.ts SUN_DISPLAY_IRRADIANCE, default profile).
const E_DISPLAY = 3.4;
// Lambert sphere: disc-integrated brightness relative to full phase.
const lambertPhase = (a: number) => (Math.sin(a) + (Math.PI - a) * Math.cos(a)) / Math.PI;
// three.js ACESFilmicToneMapping on the grey axis (its input/output matrices nearly preserve grey);
// inverted by bisection. An approximation for coloured pixels.
const acesGrey = (x: number, exposure: number) => {
  const v = (x * exposure) / 0.6;
  const a = v * (v + 0.0245786) - 0.000090537;
  const b = v * (0.983729 * v + 0.432951) + 0.238081;
  return Math.min(1, Math.max(0, a / b));
};
const invertAces = (y: number, exposure: number) => {
  let lo = 0, hi = 64;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (acesGrey(m, exposure) < y) lo = m; else hi = m; }
  return (lo + hi) / 2;
};
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});

async function shoot(page: Page, name: string) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 180_000 });
  // pause the simulation clock straight away so every run shows the same planet positions
  // (the camera move is driven by wall-clock time and still plays)
  await page.waitForFunction(() => {
    const b = document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]');
    b?.click();
    return Boolean(b) || document.querySelector('button[aria-label="播放"]');
  }, undefined, { timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(settle);
  if (process.env.HIDE_OVERLAYS) {
    console.log("overlays hidden:", await page.evaluate(() => (window as unknown as { __atlasBodyOverlaysV1?: (on: boolean) => number }).__atlasBodyOverlaysV1?.(false)));
    await page.waitForTimeout(500);
  }
  if (process.env.PLAIN_MATERIAL) {
    console.log("plain Lambert material:", JSON.stringify(await page.evaluate((mode) => (window as unknown as { __atlasBodyPlainMaterialV1?: (on: unknown) => unknown }).__atlasBodyPlainMaterialV1?.(mode === "1" ? true : mode), process.env.PLAIN_MATERIAL)));
    await page.waitForTimeout(500);
  }
  if (process.env.ISOLATE) {
    console.log("isolated", process.env.ISOLATE, await page.evaluate((id) => (window as unknown as { __atlasIsolateBodyV1?: (id: string) => number }).__atlasIsolateBodyV1?.(id), process.env.ISOLATE));
    await page.waitForTimeout(500);
  }
  const png = await page.screenshot({ path: `${outDir}/${label}-${name}.png` });
  const probe = (await page.evaluate(() => (window as unknown as { __atlasBodyScreenV1?: () => unknown }).__atlasBodyScreenV1?.())) as Probe | undefined;
  if (process.env.SHOW_LIGHTS) console.log(name, "lights", JSON.stringify((probe as unknown as { lights?: unknown })?.lights), "earth drawn", JSON.stringify((probe?.bodies as Array<Body & { drawn?: string[] }> | undefined)?.find((b) => b.id === "earth")?.drawn));
  const bodies = probe?.bodies ?? [];
  const sunWorld = bodies.find((b) => b.id === "sun")?.world;
  const toneMapped = probe?.toneMapping === 4; // THREE.ACESFilmicToneMapping
  const exposure = probe?.toneMappingExposure ?? 1;
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const scale = info.width / page.viewportSize()!.width;
  const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const major = new Set(["sun", "mercury", "venus", "earth", "moon", "mars", "jupiter", "saturn", "uranus", "neptune"]);
  const rows = bodies.filter((b) => b.visible && major.has(b.id)).map((b) => {
    // peak luminance in a disc of max(r, 3) CSS px around the body centre
    const rr = Math.max(b.r, 3) * scale, cx = b.x * scale, cy = b.y * scale;
    let peak = 0, sceneSum = 0, n = 0;
    const rIn = b.r * 0.95 * scale;
    for (let y = Math.floor(cy - rr); y <= Math.ceil(cy + rr); y++) for (let x = Math.floor(cx - rr); x <= Math.ceil(cx + rr); x++) {
      if (x < 0 || y < 0 || x >= info.width || y >= info.height || (x - cx) ** 2 + (y - cy) ** 2 > rr * rr) continue;
      const j = (y * info.width + x) * info.channels;
      const yDisp = 0.2126 * lin(data[j]) + 0.7152 * lin(data[j + 1]) + 0.0722 * lin(data[j + 2]);
      peak = Math.max(peak, yDisp);
      if ((x - cx) ** 2 + (y - cy) ** 2 <= rIn * rIn) { sceneSum += toneMapped ? invertAces(yDisp, exposure) : yDisp; n++; }
    }
    let phaseDeg: number | null = null;
    if (sunWorld && probe) {
      const p = b.world, toSun = sunWorld.map((v, k) => v - p[k]), toCam = probe.camera.map((v, k) => v - p[k]);
      const dot = toSun.reduce((s2, v, k) => s2 + v * toCam[k], 0) / (Math.hypot(...toSun) * Math.hypot(...toCam));
      phaseDeg = (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI;
    }
    return {
      id: b.id, x: Math.round(b.x), y: Math.round(b.y), radiusPx: +b.r.toFixed(2), peakLuminance: +peak.toFixed(4),
      phaseDeg: phaseDeg === null ? null : +phaseDeg.toFixed(1), meanSceneLuminance: n ? sceneSum / n : null,
    };
  });
  // brightness relative to Jupiter vs albedo × Lambert phase, for discs at least 3 px in radius
  const jup = rows.find((r) => r.id === "jupiter" && r.radiusPx >= 3 && r.meanSceneLuminance);
  const albedoCheck = jup ? rows.filter((r) => r.id !== "jupiter" && GEOMETRIC_ALBEDO[r.id] && r.radiusPx >= 3 && r.meanSceneLuminance && r.phaseDeg !== null).map((r) => {
    const expected = (GEOMETRIC_ALBEDO[r.id] * lambertPhase((r.phaseDeg! * Math.PI) / 180)) / (GEOMETRIC_ALBEDO.jupiter * lambertPhase((jup.phaseDeg! * Math.PI) / 180));
    const measured = r.meanSceneLuminance! / jup.meanSceneLuminance!;
    return { id: r.id, phaseDeg: r.phaseDeg, expectedVsJupiter: +expected.toFixed(3), measuredVsJupiter: +measured.toFixed(3), error: +(measured / expected - 1).toFixed(3) };
  }) : [];
  // absolute: a Lambert sphere of geometric albedo p has mean disc radiance p·Φ(α)·E/π
  const absoluteCheck = rows.filter((r) => GEOMETRIC_ALBEDO[r.id] && r.radiusPx >= 3 && r.meanSceneLuminance && r.phaseDeg !== null).map((r) => {
    const expected = (GEOMETRIC_ALBEDO[r.id] * lambertPhase((r.phaseDeg! * Math.PI) / 180) * E_DISPLAY) / Math.PI;
    return { id: r.id, phaseDeg: r.phaseDeg, expected: +expected.toFixed(4), measured: +r.meanSceneLuminance!.toFixed(4), ratio: +(r.meanSceneLuminance! / expected).toFixed(3) };
  });
  console.log(name, "absolute p·Φ(α)·E/π", JSON.stringify(absoluteCheck));
  console.log(name, JSON.stringify(rows.map(({ id, radiusPx, peakLuminance, phaseDeg }) => ({ id, radiusPx, peakLuminance, phaseDeg }))));
  console.log(name, "albedo×phase vs Jupiter", JSON.stringify(albedoCheck));
  return { bodies: rows, albedoCheck, absoluteCheck, toneMapping: probe?.toneMapping, exposure };
}

// per-frame camera logger (plain JS string: tsx helpers are not defined inside the page)
const CAMERA_LOGGER = `(function(){ var draws=0; window.__a5Draws=function(){return draws;}; [window.WebGL2RenderingContext, window.WebGLRenderingContext].forEach(function(C){ if(!C) return; ["drawArrays","drawElements","drawArraysInstanced","drawElementsInstanced"].forEach(function(n){ var f=C.prototype[n]; if(!f) return; C.prototype[n]=function(){ draws++; return f.apply(this, arguments); }; }); }); var log=[]; window.__a5CamLog=log; var last=0, lastDraws=0; function tick(t){ var p=window.__atlasBodyScreenV1&&window.__atlasBodyScreenV1(); if(p && draws>lastDraws) log.push([t, last?t-last:0, p.camera[0], p.camera[1], p.camera[2]]); if(draws>lastDraws) last=t; lastDraws=draws; if(t<26000) requestAnimationFrame(tick);} requestAnimationFrame(tick); })()`;
type MotionRow = Record<string, unknown>;
async function motion(name: string, width: number, height: number, reduced: boolean, drag: boolean): Promise<MotionRow> {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: reduced ? "reduce" : "no-preference", isMobile: width < 768, hasTouch: width < 768 });
  const page = await ctx.newPage();
  await page.addInitScript(CAMERA_LOGGER);
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  let dragAt: number | null = null;
  if (drag) {
    // wait for the dolly to start (camera moving), then drag 1 s into it
    const started = await page.waitForFunction(`(() => { var l = window.__a5CamLog || []; for (var i = 1; i < l.length; i++) if (Math.hypot(l[i][2]-l[i-1][2], l[i][3]-l[i-1][3], l[i][4]-l[i-1][4]) > 0.01) return l[i][0]; return 0; })()`, undefined, { timeout: 30_000, polling: 50 }).then((h) => h.jsonValue() as Promise<number>).catch(() => 0);
    if (started) {
      await page.waitForTimeout(1000);
      dragAt = await page.evaluate("performance.now()") as number;
      // start in empty sky (upper left), so the press is not taken as a click on a body
      await page.mouse.move(width * 0.2, height * 0.3);
      await page.mouse.down();
      await page.mouse.move(width * 0.2 + 120, height * 0.3 + 30, { steps: 8 });
      await page.mouse.up();
    }
  }
  await page.waitForFunction("performance.now() > 25000", undefined, { timeout: 60_000, polling: 500 });
  const log = await page.evaluate("window.__a5CamLog") as number[][];
  const overflow = await page.evaluate("({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth })") as { scrollWidth: number; clientWidth: number };
  await ctx.close();
  const moved = (i: number) => Math.hypot(log[i][2] - log[i - 1][2], log[i][3] - log[i - 1][3], log[i][4] - log[i - 1][4]) > 0.01;
  const moving = log.map((_, i) => i).filter((i) => i > 0 && moved(i));
  const fast = moving.filter((i) => log[i][1] < 33).length;
  const dragEnd = dragAt === null ? null : dragAt + 600;
  const movedAfterDrag = dragEnd === null ? null : moving.filter((i) => log[i][0] > dragEnd + 1500).length;
  const r3 = (v: number[] | undefined) => v?.slice(2).map((x) => +x.toFixed(2));
  const row = {
    name, width, height, reducedMotion: reduced, frames: log.length,
    firstProbeMs: Math.round(log[0]?.[0] ?? NaN), firstCamera: r3(log[0]), finalCamera: r3(log.at(-1)),
    movingFrames: moving.length, movingFromMs: moving.length ? Math.round(log[moving[0]][0]) : null, movingToMs: moving.length ? Math.round(log[moving.at(-1)!][0]) : null,
    movingFramesUnder33ms: moving.length ? +(fast / moving.length).toFixed(3) : null,
    dragAtMs: dragAt === null ? null : Math.round(dragAt), movingFramesAfterDrag: movedAfterDrag, overflow,
  };
  console.log(JSON.stringify(row));
  return row;
}

const out: Record<string, unknown> = { label, query };
if (process.env.MOTION) {
  out.motion = [
    await motion("desktop", 1920, 1200, false, false),
    await motion("desktop-reduced-motion", 1920, 1200, true, false),
    await motion("phone", 390, 844, false, false),
    await motion("phone-reduced-motion", 390, 844, true, false),
    await motion("desktop-drag", 1920, 1200, false, true),
  ];
  // a dolly that kept running after the drag would bring the camera back onto the opening pose
  const rows = out.motion as { finalCamera?: number[] }[];
  const pose = rows[0].finalCamera, dragged = rows[4].finalCamera;
  out.dragFinalDistanceFromOpeningPose = pose && dragged ? +Math.hypot(pose[0] - dragged[0], pose[1] - dragged[1], pose[2] - dragged[2]).toFixed(2) : null;
  console.log("drag: final camera distance from the opening pose", out.dragFinalDistanceFromOpeningPose);
  await browser.close();
  writeFileSync(`${outDir}/${label}-motion.json`, JSON.stringify(out, null, 2));
  process.exit(0);
}
{
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
  out.desktop = await shoot(page, "desktop");
  await page.close();
}
{
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  out.phone = await shoot(page, "phone");
  await page.close();
}
await browser.close();
writeFileSync(`${outDir}/${label}.json`, JSON.stringify(out, null, 2));
