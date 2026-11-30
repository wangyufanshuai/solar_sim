/**
 * Roadmap F / C4 acceptance: screen-space jitter of the spacecraft while the camera follows it.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/measure-jitter.mts <out.json> [url] [options] [--frames N] [--speed S]
 *
 * Method. The view is focused on the craft (the orbit target), the clock plays at `--speed`
 * simulated seconds per real second (default 60), and the camera offset from the craft is held
 * fixed, so in exact arithmetic the craft marker stays on the same pixel. For each rendered frame
 * the script copies a 160 × 160 px window around the canvas centre out of the WebGL drawing buffer
 * (preserveDrawingBuffer is on) and takes the centroid of the magenta position marker, weighting
 * each pixel by min(R, B) − G − 40. Frames are de-duplicated by the TDB the frame was drawn at
 * (except with `--speed 0`, which measures the static noise floor). Jitter is reported as the RMS and
 * maximum distance of the per-frame centroid from the mean centroid, and the peak-to-peak range in x
 * and y. The marker is a square point sprite, which the rasteriser snaps to whole pixels, so a
 * single frame's centroid moves in steps of one pixel; sub-pixel motion shows only in the statistics.
 *
 * Options (focus, camera distance, event, checkboxes) are described in flightPage.mts.
 */
import { writeFileSync } from "node:fs";
import { applyFlightOptions, cameraDistanceKm, domClick, openFlight, parseFlightOptions } from "./flightPage.mts";

const argv = process.argv.slice(2);
let frames = 180, speed = 60;
const rest: string[] = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--frames") frames = Number(argv[++i]);
  else if (argv[i] === "--speed") speed = Number(argv[++i]);
  else rest.push(argv[i]!);
}
const { positional, options } = parseFlightOptions(rest);
const [out, url = "http://localhost:3001/flight"] = positional;
if (!out) throw new Error("usage: measure-jitter.mts <out.json> [url] [options]");
if (!options.focus) options.focus = "craft";

const { browser, page } = await openFlight(url);
await applyFlightOptions(page, options);
const distanceKm = await cameraDistanceKm(page);
if (speed > 0) {
  await page.getByLabel("播放速度").selectOption(String(speed));
  await domClick(page.getByRole("button", { name: "播放", exact: true }));
  await page.waitForTimeout(500);
}

const samples = await page.evaluate(async ({ n, dedupe }) => {
  const canvases = Array.from(document.querySelectorAll("canvas"));
  const gl = canvases.sort((a, b) => b.width * b.height - a.width * a.height)[0]!;
  const W = 160;
  const cx = Math.round(gl.width / 2), cy = Math.round(gl.height / 2);
  const scratch = document.createElement("canvas");
  scratch.width = W; scratch.height = W;
  const ctx = scratch.getContext("2d", { willReadFrequently: true })!;
  const dbg = (window as unknown as { __flightDebug: { state: () => { tdb: number } } }).__flightDebug;
  const outS: { tdb: number; x: number; y: number; weight: number }[] = [];
  let lastTdb = NaN;
  let guard = 0;
  while (outS.length < n && guard++ < n * 6) {
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    const tdb = dbg.state().tdb;
    if (dedupe && tdb === lastTdb && outS.length > 0) continue;
    lastTdb = tdb;
    ctx.clearRect(0, 0, W, W);
    ctx.drawImage(gl, cx - W / 2, cy - W / 2, W, W, 0, 0, W, W);
    const px = ctx.getImageData(0, 0, W, W).data;
    let sw = 0, sx = 0, sy = 0;
    for (let j = 0; j < W; j++) {
      for (let i = 0; i < W; i++) {
        const k = (j * W + i) * 4;
        const w = Math.min(px[k]!, px[k + 2]!) - px[k + 1]! - 40;
        if (w > 0) { sw += w; sx += w * i; sy += w * j; }
      }
    }
    if (sw > 0) outS.push({ tdb, x: cx - W / 2 + sx / sw, y: cy - W / 2 + sy / sw, weight: sw });
  }
  return outS;
}, { n: frames, dedupe: speed > 0 });
await browser.close();

if (samples.length < 10) throw new Error(`marker found in only ${samples.length} frames`);
const mx = samples.reduce((s, p) => s + p.x, 0) / samples.length;
const my = samples.reduce((s, p) => s + p.y, 0) / samples.length;
const d = samples.map((p) => Math.hypot(p.x - mx, p.y - my));
const rms = Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length);
const range = (k: "x" | "y") => Math.max(...samples.map((p) => p[k])) - Math.min(...samples.map((p) => p[k]));
const result = {
  url,
  options,
  speedSimSecondsPerSecond: speed,
  cameraDistanceKm: distanceKm,
  frames: samples.length,
  simulatedSpanS: samples[samples.length - 1]!.tdb - samples[0]!.tdb,
  meanPx: [mx, my],
  rmsPx: rms,
  maxPx: Math.max(...d),
  peakToPeakPx: [range("x"), range("y")],
  samples,
};
writeFileSync(out, JSON.stringify(result, null, 2));
const { samples: _s, ...summary } = result;
console.log(JSON.stringify(summary));
