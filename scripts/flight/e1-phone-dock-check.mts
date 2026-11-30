/**
 * Roadmap E1: the home page's bottom dock (OrbitAtlasHud.tsx) at phone width. Opens `/` at 390×844
 * and 360×780 (touch, DPR 1) and at desktop 1440×900 (compared before/after by hand: its button
 * rects must not change), pauses the clock, and records for each viewport:
 *  - the transport cluster (play, date, rate) and the camera-tools cluster: their rects and overlap;
 *  - whether the date and rate text are clipped (scrollWidth > clientWidth), and the text shown;
 *  - every dock icon button's rect (the desktop scale tabs are not icons): inside the viewport and at least the dock's own minimum size
 *    (globals.css .atlas-cinematic-icon: 40×40 below 640 px, 36×36 above);
 *  - a crop of the bottom 120 px of the viewport.
 * Pass: overlap 0, no clipped text, all buttons inside the viewport and at least the target size.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/e1-phone-dock-check.mts <baseUrl> <outDir> <label>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import sharp from "sharp";

const [base = "http://127.0.0.1:3002", outDir = "docs/screenshots/e1-phone-dock", label = "after"] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const VIEWPORTS = [{ width: 390, height: 844, mobile: true }, { width: 360, height: 780, mobile: true }, { width: 1440, height: 900, mobile: false }];
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const result: Record<string, unknown> = { base, label };
let pass = true;

for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(`${base}/`, { waitUntil: "load", timeout: 300_000 });
  const dock = page.locator('[data-atlas-cinematic-hud="bottom-dock"]').first();
  await dock.waitFor({ timeout: 120_000 });
  await page.waitForTimeout(8000);
  // the Next dev-mode indicator sits over the dock's left corner; it is absent in production builds
  await page.addStyleTag({ content: "nextjs-portal { display: none !important }" });
  const pause = dock.getByRole("button", { name: "暂停" });
  if (await pause.count()) await pause.click();
  await page.waitForTimeout(600);
  // evaluated from a string: tsx's name-keeping helper (__name) does not exist in the page
  type Rect = { left: number; right: number; top: number; bottom: number; width: number; height: number };
  const m = (await page.evaluate(`(() => {
    const dockEl = document.querySelector('[data-atlas-cinematic-hud="bottom-dock"]');
    const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
    const transport = dockEl.querySelector('[data-atlas-cinematic-control-cluster="transport"]');
    const tools = dockEl.querySelector('[data-atlas-cinematic-control-cluster="camera-tools"]');
    const a = rect(transport), b = rect(tools);
    const overlapPx = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    // the readout lines carry data-atlas-dock-readout; before that attribute existed they were the two divs beside the play button
    let readouts = Array.from(transport.querySelectorAll("[data-atlas-dock-readout]"));
    if (!readouts.length) readouts = Array.from(transport.querySelectorAll(":scope > div > div"));
    const texts = readouts.map((el) => ({
      id: el.dataset.atlasDockReadout || "", text: el.innerText, clipped: el.scrollWidth > el.clientWidth + 0.5, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
    }));
    const buttons = Array.from(dockEl.querySelectorAll("button.atlas-cinematic-icon")).filter((el) => el.offsetParent !== null).map((el) => ({ label: el.getAttribute("aria-label") || el.title, ...rect(el) }));
    return { viewport: [innerWidth, innerHeight], transport: a, tools: b, overlapPx, texts, buttons };
  })()`)) as { viewport: number[]; transport: Rect; tools: Rect; overlapPx: number; texts: { id: string; text: string; clipped: boolean }[]; buttons: ({ label: string } & Rect)[] };
  const png = await page.screenshot();
  const file = `${label}-dock-${vp.width}.png`;
  await sharp(png).extract({ left: 0, top: vp.height - 120, width: vp.width, height: 120 }).toFile(`${outDir}/${file}`);
  await page.screenshot({ path: `${outDir}/${label}-home-${vp.width}.png` });
  const minPx = vp.width < 640 ? 40 : 36;
  const buttonsOk = m.buttons.every((b) => b.left >= 0 && b.right <= vp.width && b.width >= minPx - 0.5 && b.height >= minPx - 0.5);
  const ok = m.overlapPx === 0 && m.texts.length >= 2 && m.texts.every((t) => !t.clipped) && buttonsOk;
  pass &&= ok;
  result[`${vp.width}x${vp.height}`] = { ...m, buttonsOk, pass: ok, file };
  console.log(`${vp.width}x${vp.height}: overlap ${m.overlapPx.toFixed(1)} px, texts ${JSON.stringify(m.texts.map((t) => [t.text, t.clipped]))}, buttons ${m.buttons.length} ok=${buttonsOk} → ${ok ? "pass" : "FAIL"}`);
  await ctx.close();
}
await browser.close();
result.pass = pass;
writeFileSync(`${outDir}/${label}-dock-check.json`, JSON.stringify(result, null, 2) + "\n");
if (!pass) process.exitCode = 1;
