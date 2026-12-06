/**
 * 美 7-c body-position check: are the Galilean globes drawn at Codex's ephemeris positions?
 *
 * Page: /?dev=1&opening=0&epoch=<EPOCH> (dev start epoch, starts paused), 1440×900. 木卫一 (Io) is
 * focused through 搜索; that selects a Jovian body, which loads the Galilean ephemeris. After the camera
 * settles:
 *   1. window.__atlasGalileanDisplayV1() (AtlasBodyScreenProbe): for each moon the drawn globe's
 *      screen centre, the ephemeris prediction (Jupiter's N-body position + the ephemeris vector,
 *      placed with the scene's own presentation mapping) and the N-body position, in CSS px. Reported:
 *      |drawn − ephemeris| and |drawn − N-body| per moon, the blend weight, and whether the display
 *      positions are posAu itself (outside the window).
 *   2. a screenshot (<label>.jpg);
 *   3. jitter: the clock is started with 播放 and Io's drawn screen centre (window.__atlasBodyScreenV1)
 *      is recorded for FRAMES animation frames, then paused. With the camera locked on Io the centre
 *      should not move; reported: the largest distance from the median centre, and the RMS of the
 *      frame-to-frame second difference (a smooth drift gives ~0, a one-frame lag gives spikes).
 * Steps 2–3 use only hooks that existed before 美 7-c, so the same script gives the "before" run.
 *
 * Usage: BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=chrome EPOCH=2000-01-05T00:00:00Z npx tsx scripts/a11/galilean-display-check.mts <label>
 * Writes docs/screenshots/m7c-galilean-bodies/<label>.jpg and <label>.json.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const label = process.argv[2] ?? "after";
const EPOCH = process.env.EPOCH ?? "2000-01-05T00:00:00Z";
const FRAMES = Number(process.env.FRAMES ?? 120);
const outDir = "docs/screenshots/m7c-galilean-bodies";
mkdirSync(outDir, { recursive: true });
const BASE = `${process.env.BASE_URL ?? "http://127.0.0.1:3002"}/?dev=1&opening=0&epoch=${EPOCH}`;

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
await page.keyboard.type("木卫一");
await page.waitForTimeout(800);
const hit = await page.evaluate(() => {
  for (const el of Array.from(document.querySelectorAll("*"))) {
    if (el.children.length || !el.textContent?.trim().startsWith("木卫一")) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.left < 300) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return null;
});
if (!hit) throw new Error("no search result for 木卫一");
await page.mouse.click(hit.x, hit.y);
await page.waitForTimeout(500);
await page.keyboard.press("Escape").catch(() => {});
await page.waitForTimeout(14_000);

type Px = [number, number] | null;
type Display = { tdbSeconds: number; weight: number; ephemerisLoaded: boolean; displayIsPosAu: boolean; moons: { id: string; drawnPx: Px; ephemerisPx: Px; nbodyPx: Px }[] } | null;
const display = await page.evaluate(() => (window as unknown as { __atlasGalileanDisplayV1?: () => unknown }).__atlasGalileanDisplayV1?.() ?? null) as Display;
const dist = (a: Px, b: Px) => (a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : null);
const moons = display?.moons.map((m) => ({ id: m.id, drawnVsEphemerisPx: dist(m.drawnPx, m.ephemerisPx), drawnVsNbodyPx: dist(m.drawnPx, m.nbodyPx), ...m })) ?? null;

await page.screenshot({ path: `${outDir}/${label}.jpg`, type: "jpeg", quality: 88 });

// jitter while the clock runs, camera locked on Io
const track = await page.evaluate(async (frames) => {
  const w = window as unknown as { __atlasBodyScreenV1?: () => { bodies: { id: string; x: number; y: number }[] } };
  document.querySelector<HTMLButtonElement>('button[aria-label="播放"]')?.click();
  const rows: [number, number][] = [];
  await new Promise<void>((done) => {
    const tick = () => {
      const io = w.__atlasBodyScreenV1?.().bodies.find((b) => b.id === "io");
      if (io) rows.push([io.x, io.y]);
      if (rows.length >= frames) done(); else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]')?.click();
  return rows;
}, FRAMES);
const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]!;
const cx = med(track.map((r) => r[0])), cy = med(track.map((r) => r[1]));
const maxFromMedianPx = Math.max(...track.map((r) => Math.hypot(r[0] - cx, r[1] - cy)));
let s2 = 0, n2 = 0;
for (let i = 2; i < track.length; i++) {
  const ax = track[i]![0] - 2 * track[i - 1]![0] + track[i - 2]![0], ay = track[i]![1] - 2 * track[i - 1]![1] + track[i - 2]![1];
  s2 += ax * ax + ay * ay; n2++;
}
const result = {
  label, epoch: EPOCH, url: BASE,
  display: display && { tdbSeconds: display.tdbSeconds, tdbDays: display.tdbSeconds / 86400, weight: display.weight, ephemerisLoaded: display.ephemerisLoaded, displayIsPosAu: display.displayIsPosAu },
  moons,
  jitter: { frames: track.length, medianPx: [cx, cy], maxFromMedianPx, rmsSecondDifferencePx: Math.sqrt(s2 / Math.max(1, n2)) },
};
writeFileSync(`${outDir}/${label}.json`, JSON.stringify(result, null, 1));
console.log(JSON.stringify({ display: result.display, moons: moons?.map((m) => ({ id: m.id, eph: m.drawnVsEphemerisPx?.toFixed(3), nbody: m.drawnVsNbodyPx?.toFixed(1) })), jitter: result.jitter }, null, 1));
await browser.close();
