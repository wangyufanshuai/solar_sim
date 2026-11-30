/** Capture the real Atlas scene at a fixed J2000 time and explicit body-relative camera. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "playwright";
import { Vector3 } from "three";

const label = process.argv[2] ?? "after";
const only = process.argv[3];
const measureFrameTiming = process.env.ATMOSPHERE_FRAME_TIMING === "1";
const viewport = measureFrameTiming ? { width: 1920, height: 1080 } : { width: 1440, height: 900 };
const base = new URL("/?dev=1&opening=0&v596VisualCheckpoint=1", process.env.BASE_URL ?? "http://127.0.0.1:3002");
const output = "output/playwright/a11-atmosphere/home-" + label;
const previousPath = "output/playwright/a11-atmosphere/home-before/views.json";
type Pose = { id: string; target: { r: number } };
const previous: Pose[] = label !== "before" && existsSync(previousPath)
  ? JSON.parse(readFileSync(previousPath, "utf8")) : [];
const targets = [
  { id: "earth", name: "地球", phase: 2, radii: 12 },
  { id: "mars", name: "火星", phase: 100, radii: 8 },
  { id: "venus", name: "金星", phase: 130, radii: 8 },
  { id: "titan", name: "土卫六", phase: 135, radii: 8 },
];

function probe<T>(page: Page, method: string, ...args: unknown[]) {
  return page.evaluate(({ method, args }) => {
    const fn = (window as unknown as Record<string, (...xs: unknown[]) => unknown>)[method];
    if (!fn) throw new Error("Missing " + method);
    return fn(...args);
  }, { method, args }) as Promise<T>;
}

async function select(page: Page, name: string) {
  await page.getByRole("button", { name: "搜索", exact: true }).first().click();
  await page.keyboard.insertText(name);
  await page.waitForFunction(value => [...document.querySelectorAll("body *")].some(el => {
    const rect = el.getBoundingClientRect();
    return el.children.length === 0 && el.textContent?.trim().startsWith(value) &&
      rect.width > 0 && rect.left >= 0 && rect.left < 300;
  }), name, { timeout: 15_000 });
  const at = await page.evaluate(value => {
    const el = [...document.querySelectorAll("body *")].find(el => {
      const rect = el.getBoundingClientRect();
      return el.children.length === 0 && el.textContent?.trim().startsWith(value) &&
        rect.width > 0 && rect.left >= 0 && rect.left < 300;
    })!;
    const r = el.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2] as const;
  }, name);
  await page.mouse.click(...at);
  await page.keyboard.press("Escape");
}

async function frameTiming(page: Page) {
  const result = await page.evaluate(async () => {
    const canvas = document.querySelector("canvas")!;
    const gl = canvas.getContext("webgl2")!;
    const detail = gl.getExtension("WEBGL_debug_renderer_info");
    const intervals = await new Promise<number[]>(resolve => {
      const samples: number[] = [];
      let previous: number | undefined;
      function frame(time: number) {
        if (previous !== undefined) samples.push(time - previous);
        previous = time;
        if (samples.length === 599) resolve(samples);
        else requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
    return {
      intervals,
      drawingBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
      devicePixelRatio,
      renderer: gl.getParameter(detail ? detail.UNMASKED_RENDERER_WEBGL : gl.RENDERER) as string,
    };
  });
  const { intervals, ...device } = result;
  intervals.sort((a, b) => a - b);
  const quantile = (q: number) => intervals[Math.ceil(q * intervals.length) - 1]!;
  return {
    ...device, browser: await page.evaluate(() => navigator.userAgent),
    frames: intervals.length, p50Ms: quantile(0.50), p95Ms: quantile(0.95), maxMs: intervals.at(-1),
  };
}

type Screen = { camera: number[]; toneMappingExposure: number; bodies: { id: string; world: number[]; r: number }[] };
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || "msedge",
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"],
});
const rows = [];
try {
  for (const target of targets.filter(target => !only || target.id === only)) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    try {
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        return url.origin === base.origin || !["http:", "https:"].includes(url.protocol) ? route.continue() : route.abort();
      });
      if (measureFrameTiming) await page.addInitScript("globalThis.__name = (fn) => fn");
      await page.goto(base.href, { waitUntil: "domcontentloaded", timeout: 100_000 });
      await page.waitForFunction("typeof globalThis.__atlasBodyViewV1 === 'function'", undefined, { timeout: 60_000 });
      await page.locator('[aria-label="播放"]').first().waitFor({ state: "attached", timeout: 30_000 });
      if (target.id !== "earth") await select(page, target.name);
      await page.waitForTimeout(3400);
      const initial = await probe<Screen>(page, "__atlasBodyScreenV1");
      const centre = new Vector3().fromArray(initial.bodies.find(body => body.id === target.id)!.world);
      const sun = new Vector3().fromArray(initial.bodies.find(body => body.id === "sun")!.world).sub(centre).normalize();
      const tangent = new Vector3(-sun.y, sun.x, 0).normalize();
      const angle = target.phase * Math.PI / 180;
      const direction = sun.clone().multiplyScalar(Math.cos(angle)).addScaledVector(tangent, Math.sin(angle));
      await probe(page, "__atlasBodyViewV1", target.id, direction.toArray(), target.radii);
      const prior = previous.find(view => view.id === target.id);
      if (!measureFrameTiming) await probe(page, "__atlasIsolateBodyV1", target.id);
      await page.addStyleTag({ content: "body *{visibility:hidden!important}canvas{visibility:visible!important}" });
      await page.waitForTimeout(650);
      const state = await probe<Screen>(page, "__atlasBodyScreenV1");
      const disc = state.bodies.find(body => body.id === target.id)!;
      const radiusDeltaPx = prior && !measureFrameTiming ? Math.abs(disc.r - prior.target.r) : null;
      if (radiusDeltaPx !== null) assert.ok(radiusDeltaPx < 1, target.id + " changed the fixed framing: " + radiusDeltaPx);
      const eclipse = await probe<{ jdTdb: number; positionsJdTdb: number }>(page, "__atlasRingShadowV1", "earth");
      assert.equal(eclipse.jdTdb, 2451545);
      assert.equal(eclipse.positionsJdTdb, 2451545);
      const view = new Vector3().fromArray(state.camera).sub(centre);
      const phase = view.angleTo(sun) * 180 / Math.PI;
      assert.ok(Math.abs(phase - target.phase) < 0.1, target.id + " camera moved");
      const layers = await probe<{ name: string; opacity: number; material: string }[]>(page, "__atlasBodyTreeV1", target.id);
      const hasShell = layers.some(layer => layer.name === target.id + "-atmosphere");
      const hasOpaqueDeck = layers.some(layer => layer.name === target.id + "-opaque-deck"
        && layer.material === "MeshStandardMaterial" && layer.opacity === 1);
      assert.equal(hasShell, target.id === "earth" || (label !== "before" && target.id !== "venus"));
      if (label !== "before" && (target.id === "venus" || target.id === "titan")) {
        assert.ok(hasOpaqueDeck, target.id + " needs the visible opaque deck");
      }
      const timing = measureFrameTiming ? await frameTiming(page) : null;
      if (timing) assert.deepEqual(timing.drawingBuffer, [viewport.width, viewport.height]);
      await page.screenshot({ path: output + "/" + target.id + ".png" });
      const shellOff = target.id === "earth" && await probe<number>(page, "__atlasSetVisibleV1", "earth-atmosphere", false);
      if (shellOff) {
        await page.waitForTimeout(400);
        await page.screenshot({ path: output + "/earth-shell-off.png" });
      }
      const row = { ...target, actualPhase: phase, camera: state.camera, exposure: state.toneMappingExposure, target: disc, radiusDeltaPx, hasShell, hasOpaqueDeck, timing };
      rows.push(row);
      console.log(JSON.stringify(row));
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
writeFileSync(output + (only ? "/views-" + only + ".json" : "/views.json"), JSON.stringify(rows, null, 2) + "\n");
