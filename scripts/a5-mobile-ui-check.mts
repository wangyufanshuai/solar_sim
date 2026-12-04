/**
 * A5 leftover, phone UI share on the main Atlas page (?dev=0&opening=0), 390×844 at DPR 1, touch emulation,
 * simulation paused, 12 s settle. Same camera for every run, so before/after shots compare directly.
 *
 * States: idle (nothing selected); then 恒星图集 → 在星空中定位 on the atlas's default star, which opens the passport
 * sheet collapsed (the phone default), then half and details.
 *
 * Metric, per state: sample the viewport on a 3 px grid with document.elementFromPoint. A sample counts as
 * scene when the hit is the WebGL canvas, an in-scene name label (planet [data-orbit-atlas-label] or Gaia star
 * "聚焦恒星 …" button) or the page root; anything else is UI. Elements with pointer-events: none (transparent layout wrappers) are skipped by
 * elementFromPoint, so only boxes that can take a tap are counted. Reported: UI share of the viewport, and the
 * tallest run of rows whose centre column is all scene (the clear band the camera actually has).
 * The tap-target audit lists every visible, hittable button, link and range input below 24×24 CSS px (WCAG 2.2
 * target size minimum) and, separately, below 44×44 px. Also: horizontal overflow, page errors. The Next.js dev
 * indicator (nextjs-portal) is not part of the product and counts as scene.
 * Run: ATLAS_BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/a5-mobile-ui-check.mts <label> [outDir]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "playwright";

const label = process.argv[2] ?? "shot";
const outDir = process.argv[3] ?? "docs/screenshots/a5-mobile-ui";
const BASE = (process.env.ATLAS_BASE_URL ?? "http://127.0.0.1:3002") + "/?dev=0&opening=0";
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  headless: !process.env.PW_HEADED,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const errors: string[] = [];

// Passed as strings: tsx's keep-names helper (__name) does not exist inside the page.
const MEASURE = `(() => {
  const W = innerWidth, H = innerHeight, step = 3;
  const isScene = (el) => !el || el === document.documentElement || el === document.body || el.tagName === "CANVAS" || !!el.closest("[data-orbit-atlas-label]") || !!el.closest('[aria-label^="聚焦恒星"]') || el.tagName === "NEXTJS-PORTAL";
  let ui = 0, total = 0;
  const owners = {};
  for (let y = 1; y < H; y += step) for (let x = 1; x < W; x += step) {
    const el = document.elementFromPoint(x, y);
    total++;
    if (isScene(el)) continue;
    ui++;
    const box = el.closest("nav,footer,aside,[aria-label],[data-mainline-a-relativity-launcher]") || el;
    const key = box.tagName.toLowerCase() + (box.getAttribute("aria-label") ? "[" + box.getAttribute("aria-label") + "]" : box.id ? "#" + box.id : "");
    owners[key] = (owners[key] || 0) + 1;
  }
  let run = 0, best = 0, bestTop = 0, top = 0;
  for (let y = 0; y < H; y++) {
    let clear = true;
    for (let x = 1; x < W && clear; x += step) clear = isScene(document.elementFromPoint(x, y));
    if (clear) { if (run === 0) top = y; run++; if (run > best) { best = run; bestTop = top; } } else run = 0;
  }
  const targets = [...document.querySelectorAll("button, a[href], input[type=range]")].filter((el) => {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    if (r.width === 0 || r.height === 0 || cs.visibility === "hidden" || r.bottom < 0 || r.top > H || r.right < 0 || r.left > W) return false;
    if (el.closest("[data-orbit-atlas-label]") || el.matches("[data-orbit-atlas-label]")) return false;
    const hit = document.elementFromPoint(Math.min(W - 1, Math.max(0, r.left + r.width / 2)), Math.min(H - 1, Math.max(0, r.top + r.height / 2)));
    return !!hit && (el === hit || el.contains(hit)) && r.width * r.height >= 4;
  }).map((el) => ({ tag: el.tagName.toLowerCase(), text: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 24), w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height }));
  // WCAG 2.2 target size (minimum, AA) is 24×24 CSS px; 44 px is the size the existing CSS aims for.
  const describe = (el) => el.tagName.toLowerCase() + (el.getAttribute("aria-label") ? "[" + el.getAttribute("aria-label") + "]" : "") + (el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : "");
  const blockers = [];
  for (const y of [bestTop - 1, bestTop + best]) if (y >= 0 && y < H) for (let x = 1; x < W; x += step) {
    const el = document.elementFromPoint(x, y);
    if (!isScene(el)) { blockers.push(y + ": " + describe(el)); break; }
  }
  const small = targets.filter((t) => t.w < 24 - 0.5 || t.h < 24 - 0.5);
  const under44 = targets.filter((t) => t.w < 44 - 0.5 || t.h < 44 - 0.5).map((t) => t.text + " " + Math.round(t.w) + "x" + Math.round(t.h));
  return { W, H, uiShare: ui / total, clearBandPx: best, clearBandTop: bestTop, clearBandBlockers: blockers,
    headerBottom: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--mainline-a-header-bottom")) || null,
    owners: Object.fromEntries(Object.entries(owners).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, +(v / total).toFixed(4)])),
    smallTargets: small, under44,
    overflowPx: Math.max(0, document.documentElement.scrollWidth - W) };
})()`;

async function open(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 180_000 });
  await page.waitForFunction(() => {
    const b = document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]');
    b?.click();
    return Boolean(b) || document.querySelector('button[aria-label="播放"]');
  }, undefined, { timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(12_000);
  return page;
}

const report: Record<string, unknown> = { generated: "scripts/a5-mobile-ui-check.mts", label, url: BASE, viewport: "390x844@1 touch", states: {} };
const states = report.states as Record<string, unknown>;
const page = await open();
async function capture(name: string) {
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${outDir}/${label}-${name}.jpg`, quality: 88 });
  states[name] = await page.evaluate(MEASURE);
}
await capture("idle");
await page.getByRole("button", { name: "恒星图集" }).tap();
await page.getByRole("button", { name: "在星空中定位" }).tap({ timeout: 30_000 });
await page.locator("#atlas-celestial-object-passport").waitFor({ timeout: 30_000 });
await page.waitForTimeout(4_000);
await capture("collapsed");
await page.locator("[data-mainline-a-mobile-peek-toggle]").tap();
await capture("half");
await page.getByRole("button", { name: "查看详情" }).tap();
await capture("details");
// Desktop guard: every change is behind a < 640 px breakpoint, so at 1440×900 the boxes of the header, tools,
// topline and passport must not move. Rects are recorded idle and with the passport open, for before/after diffing.
const RECTS = `(() => Object.fromEntries([
  ["nav", 'nav[aria-label="宇宙尺度导航"]'], ["tools", '[aria-label="图集与工具"]'],
  ["launcher", "[data-mainline-a-relativity-launcher]"], ["topline", "[data-mainline-a-observation-topline]"],
  ["passport", "#atlas-celestial-object-passport"], ["passportTitle", "#atlas-celestial-object-passport h2"],
].map(([k, sel]) => { const el = document.querySelector(sel); if (!el) return [k, null];
  const r = el.getBoundingClientRect(); return [k, [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 100) / 100)]; })))()`;
const desk = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
desk.on("pageerror", (error) => errors.push(error.message));
await desk.goto(BASE, { waitUntil: "domcontentloaded" });
await desk.locator("[data-atlas-app-shell]").waitFor({ timeout: 180_000 });
await desk.waitForTimeout(12_000);
const desktopIdle = await desk.evaluate(RECTS);
await desk.getByRole("button", { name: "恒星图集" }).click();
await desk.getByRole("button", { name: "在星空中定位" }).click({ timeout: 30_000 });
await desk.locator("#atlas-celestial-object-passport").waitFor({ timeout: 30_000 });
await desk.waitForTimeout(4_000);
await desk.screenshot({ path: `${outDir}/${label}-desktop-passport.jpg`, quality: 85 });
report.desktopRects = { idle: desktopIdle, passport: await desk.evaluate(RECTS) };
report.errors = errors;
await browser.close();
writeFileSync(`${outDir}/${label}.json`, JSON.stringify(report, null, 1) + "\n");
const s = states as Record<string, { uiShare: number; clearBandPx: number; smallTargets: unknown[]; overflowPx: number }>;
console.log(JSON.stringify(Object.fromEntries(Object.entries(s).map(([k, v]) => [k, { uiPct: +(v.uiShare * 100).toFixed(1), clearBandPx: v.clearBandPx, smallTargets: v.smallTargets.length, overflowPx: v.overflowPx }]))));
console.log(JSON.stringify({ errors: errors.length }));
