/** Same-state screenshots and touch-layout checks for the two /flight detail pages. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Locator, type Page } from "playwright";
import sharp from "sharp";

const [phase, base = "http://127.0.0.1:3002"] = process.argv.slice(2);
assert.ok(phase === "before" || phase === "after", "Pass before or after");
const output = process.env.FLIGHT_DETAIL_OUT ?? "output/playwright/flight-detail-narrow";
const shots = join(output, phase);
const evidence = join(output, "evidence");
mkdirSync(shots, { recursive: true });
const viewports = [
  { width: 375, height: 812 }, { width: 390, height: 844 },
  { width: 412, height: 915 }, { width: 768, height: 1024 }, { width: 1440, height: 900 },
];
const routes = ["windows", "relativistic"] as const;
type Route = typeof routes[number];
const regions = {
  windows: ["window-header", "window-provenance", "window-heatmap", "window-colorbar", "window-selected-text", "window-preview-title", "window-transfer", "window-table", "window-narrow-tabs"],
  relativistic: ["rel-hud", "rel-mode", "rel-narrow-tabs"],
};

async function measure(page: Page, route: Route, active: string) {
  return page.evaluate(({ ids, active }) => {
    const rects: { name: string; x: number; y: number; width: number; height: number }[] = [];
    const clipping: string[] = [];
    if (window.scrollX !== 0 || document.documentElement.scrollWidth > window.innerWidth) clipping.push("page horizontal overflow");
    for (const name of ids) {
      const element = document.querySelector<HTMLElement>(`[data-testid="${name}"]`);
      if (!element?.checkVisibility()) continue;
      const style = getComputedStyle(element);
      if (name === "rel-mode" && style.position !== "fixed") continue;
      const { left, top, right, bottom, width } = element.getBoundingClientRect();
      const contentScroll = element.closest<HTMLElement>("[data-window-scroll]");
      const clipY = contentScroll && getComputedStyle(contentScroll).overflowY === "auto" ? contentScroll.getBoundingClientRect() : null;
      const y = clipY ? Math.max(top, clipY.top) : top;
      const height = (clipY ? Math.min(bottom, clipY.bottom) : bottom) - y;
      const horizontalScroll = element.closest<HTMLElement>("[data-window-horizontal-scroll]");
      const scrollport = horizontalScroll?.getBoundingClientRect();
      if (scrollport && horizontalScroll !== element) {
        if (scrollport.left < -1 || scrollport.right > innerWidth + 1) clipping.push(`${name} scrollport`);
        if (height > 0) rects.push({ name, x: scrollport.x, y, width: scrollport.width, height });
      } else {
        if (left < -1 || right > innerWidth + 1) clipping.push(`${name} outside horizontal bounds`);
        if (height > 0) rects.push({ name, x: left, y, width, height });
      }
      if (!horizontalScroll && element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1 && style.overflowX !== "auto") {
        clipping.push(`${name} horizontal content overflow`);
      }
      if (name === "rel-hud" && (bottom > innerHeight + 1 || top < -1)) clipping.push("HUD exceeds viewport height");
      if (name === "rel-hud" && element.scrollHeight > element.clientHeight + 1 && style.overflowY !== "auto") clipping.push("HUD contents cut off");
    }
    const overlaps: string[] = [];
    for (const [i, a] of rects.entries()) for (const b of rects.slice(i + 1)) {
      const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (overlapX > 1 && overlapY > 1) overlaps.push(`${a.name} × ${b.name}`);
    }
    return { active, rects, clipping, overlaps };
  }, { ids: regions[route], active });
}

async function saveStable(page: Page, name: string) {
  await page.mouse.move(0, 0);
  let previous: Buffer | undefined;
  for (let attempt = 0; attempt < 12; attempt++) {
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    const next = await page.screenshot({ animations: "disabled", caret: "hide" });
    if (previous?.equals(next)) {
      writeFileSync(join(shots, `${name}.png`), next);
      return;
    }
    previous = next;
  }
  throw new Error(`${name} did not settle to an identical frame`);
}

async function touchTargets(targets: Locator[]) {
  const rows = [];
  for (const target of targets) {
    await target.scrollIntoViewIfNeeded();
    const { width, height } = (await target.boundingBox())!;
    await target.click({ trial: true });
    const label = await target.getAttribute("aria-label") ?? await target.getAttribute("data-testid") ?? (await target.textContent())?.trim();
    rows.push({ label, width, height });
    assert.ok(width >= 40 && height >= 40, `${label}: ${width} × ${height} below 40 px`);
  }
  return rows;
}

async function initPage(page: Page, route: Route) {
  const response = await page.goto(`${base}/flight/${route}`, { waitUntil: "networkidle", timeout: 180_000 });
  assert.ok(response?.ok(), `Could not load ${route}`);
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  if (route === "windows") {
    await page.getByTestId("window-heatmap").waitFor({ timeout: 90_000 });
    return page.getByTestId("window-transfer-path").getAttribute("d");
  }
  await page.getByTestId("rel-hud").waitFor({ timeout: 90_000 });
  await page.waitForFunction("!!globalThis.__relFlight?.camera()", undefined, { timeout: 90_000 });
  await page.evaluate("globalThis.__relFlight.setWorldline('to-09c')");
  await page.waitForFunction("globalThis.__relFlight.worldline === 'to-09c' && globalThis.__relFlight.tauTurn === null"); // S6: the page now opens on the flip worldline; this check is for the 0 → 0.9c one
  await page.evaluate("globalThis.__relFlight.setTau(globalThis.__relFlight.tauEnd)");
  await page.waitForFunction("document.querySelector('[data-testid=rel-beta]')?.textContent === '0.900000'");
  const state = await page.evaluate("({ camera: globalThis.__relFlight.camera(), worldline: globalThis.__relFlight.state() })");
  // JSON gives signed zero the same representation across browser runs.
  return JSON.parse(JSON.stringify(state)) as unknown;
}

async function exerciseWindows(page: Page, name: string) {
  const byId = (id: string) => page.getByTestId(id);
  const touch = await touchTargets([
    byId("window-header").getByRole("link"), byId("window-narrow-map"), byId("window-narrow-transfer"),
    byId("window-narrow-table"), page.getByLabel("出发日期（UTC）"), page.getByLabel("飞行时间（天）"), byId("window-refine"),
  ]);
  const scroller = byId("window-chart-scroll");
  const canReachChartEnd = await scroller.evaluate((element) => {
    const max = element.scrollWidth - element.clientWidth;
    element.scrollLeft = element.scrollWidth;
    const atEnd = element.scrollLeft;
    element.scrollLeft = 0;
    return max <= 1 || Math.abs(max - atEnd) <= 1;
  });
  assert.ok(canReachChartEnd, "The right edge of the heatmap must be reachable");
  await page.route("**/api/ephemeris/de440s*", () => {});
  await page.getByLabel("飞行时间（天）").selectOption({ index: 0 });
  await page.waitForFunction("document.querySelector('[data-testid=window-refine-state]')?.getAttribute('data-phase') === 'queued'");
  touch.push(...await touchTargets([byId("window-refine-cancel")]));
  await byId("window-refine-cancel").tap();
  assert.equal(await byId("window-refine-state").getAttribute("data-phase"), "cancelled");
  await byId("window-narrow-transfer").tap();
  const transferLayout = await measure(page, "windows", "transfer");
  const time = page.getByRole("slider", { name: "转移时间" });
  touch.push(...await touchTargets([time]));
  const dayBefore = await byId("window-day").textContent();
  await time.press("Home");
  const dayAfter = await byId("window-day").textContent();
  assert.notEqual(dayBefore, dayAfter, "The transfer scrubber should change the replay epoch");
  if (name.startsWith("375x")) await saveStable(page, `${name}-transfer`);
  await byId("window-narrow-table").tap();
  const summary = byId("window-table").locator("summary");
  touch.push(...await touchTargets([summary]));
  await summary.tap();
  const tableLayout = await measure(page, "windows", "table");
  const row = byId("window-table").locator("tbody tr").first();
  // The table can scroll sideways while its visible leading cell is a full-height target.
  touch.push(...await touchTargets([row.locator("td").first()]));
  await row.locator("td").first().tap();
  await byId("window-narrow-map").tap();
  await byId("window-refine-cancel").tap();
  return { touch, layouts: [transferLayout, tableLayout, await measure(page, "windows", "map")], exercised: ["chart ends reachable", "select flight time", "cancel refinement", "scrub transfer", "open table and select its first row"] };
}

async function exerciseRelativistic(page: Page, name: string) {
  const byId = (id: string) => page.getByTestId(id);
  const byName = (label: string) => page.getByLabel(label, { exact: true });
  const touch = await touchTargets([
    byId("rel-hud").getByRole("link"), byId("rel-play"), byName("船钟"), byId("rel-narrow-clocks"), byId("rel-narrow-camera"),
  ]);
  await byId("rel-narrow-clocks").tap();
  assert.equal(await byId("rel-narrow-clocks").getAttribute("aria-pressed"), "true");
  assert.ok(await byId("rel-gamma").isVisible());
  const clockLayout = await measure(page, "relativistic", "clocks");
  await byId("rel-narrow-camera").tap();
  assert.equal(await byId("rel-narrow-camera").getAttribute("aria-pressed"), "true");
  const cameraLayout = await measure(page, "relativistic", "camera");
  touch.push(...await touchTargets([
    byName("航向假设"), ...["前方", "右侧", "后方"].map((label) => page.getByRole("button", { name: label, exact: true })),
    ...["多普勒颜色与亮度", "静止系角度圈", "自动曝光"].map((label) => page.locator("label").filter({ has: byName(label) })),
    byName("曝光 EV100"), page.getByRole("button", { name: "恢复场景默认" }),
  ]));
  const sideView = page.getByRole("button", { name: "右侧", exact: true });
  await sideView.tap();
  await page.waitForFunction("globalThis.__relFlight.state().view.yawDeg === 90");
  const rings = byName("静止系角度圈");
  await page.locator("label").filter({ has: rings }).tap();
  assert.equal(await rings.isChecked(), false);
  await byId("rel-narrow-camera").tap();
  assert.equal(await byId("rel-narrow-camera").getAttribute("aria-pressed"), "false");
  await byName("船钟").press("Home");
  await page.waitForFunction("globalThis.__relFlight.state().beta === 0");
  await byId("rel-play").tap();
  await page.waitForFunction("globalThis.__relFlight.state().beta > 0");
  await byId("rel-play").tap();
  if (name.startsWith("375x")) {
    await page.evaluate("globalThis.__relFlight.setTau(globalThis.__relFlight.tauEnd); globalThis.__relFlight.setView({ yawDeg: 0 }); globalThis.__relFlight.setRings(true)");
    await byId("rel-narrow-camera").tap();
    await byId("rel-hud").evaluate((element) => { element.scrollTop = 0; });
    await saveStable(page, `${name}-camera`);
  }
  return { touch, layouts: [clockLayout, cameraLayout], exercised: ["clock and camera panels", "view preset", "angle rings", "clock scrubber", "play and pause"] };
}

async function compareDesktop(route: Route) {
  const filename = `1440x900-${route}.png`;
  const read = (side: string) => sharp(join(output, side, filename)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const [before, after] = await Promise.all([read("before"), read("after")]);
  assert.deepEqual(after.info, before.info);
  let changedPixels = 0;
  for (let i = 0; i < before.data.length; i += 3) {
    if (before.data[i] !== after.data[i] || before.data[i + 1] !== after.data[i + 1] || before.data[i + 2] !== after.data[i + 2]) changedPixels++;
  }
  return { route, changedPixels, totalPixels: before.info.width * before.info.height };
}

async function montage(route: Route) {
  const stem = `375x812-${route}`;
  const details = route === "windows" ? "transfer" : "camera";
  const files = [join(output, "before", `${stem}.png`), join(shots, `${stem}.png`), join(shots, `${stem}-${details}.png`)];
  const width = 375, height = 812, titleHeight = 28;
  const labels = ["Before", "After", `After: ${details}`];
  const captions = Buffer.from(`<svg width="${width * files.length}" height="${titleHeight}">${labels.map((text, index) => `<text x="${index * width + 12}" y="20" font-family="sans-serif" font-size="15" fill="white">${text}</text>`).join("")}</svg>`);
  await sharp({ create: { width: width * files.length, height: height + titleHeight, channels: 3, background: "#181a1d" } })
    .composite([...files.map((input, index) => ({ input, left: index * width, top: titleHeight })), { input: captions, left: 0, top: 0 }])
    .jpeg({ quality: 92, chromaSubsampling: "4:4:4" })
    .toFile(join(evidence, `${route}-375x812-before-after.jpg`));
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "msedge" });
const cases = [];
try {
  for (const route of routes) for (const viewport of viewports) {
    const narrow = viewport.width < 1024;
    const name = `${viewport.width}x${viewport.height}-${route}`;
    const page = await browser.newPage({ viewport, isMobile: narrow, hasTouch: narrow, deviceScaleFactor: 1 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (request) => new URL(request.request().url()).origin === new URL(base).origin ? request.continue() : request.abort());
    try {
      const fixedState = await initPage(page, route);
      const initial = await measure(page, route, "default");
      await saveStable(page, name);
      const checked = phase === "after" && narrow
        ? route === "windows" ? await exerciseWindows(page, name) : await exerciseRelativistic(page, name)
        : null;
      assert.deepEqual(errors, [], `${name} runtime errors`);
      cases.push({ route, viewport, fixedState, initial, checked });
      console.log(name, "clipping", initial.clipping.length, "overlaps", initial.overlaps.length, "touch targets", checked?.touch.length ?? 0);
    } finally { await page.close(); }
  }
} finally { await browser.close(); }

const record = { commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), phase, browser: browser.version(), cases };
writeFileSync(join(output, `${phase}.json`), `${JSON.stringify(record, null, 2)}\n`);
if (phase === "after") {
  const before = JSON.parse(readFileSync(join(output, "before.json"), "utf8")) as typeof record;
  assert.equal(before.browser, record.browser);
  const desktop = await Promise.all(routes.map(compareDesktop));
  for (const [i, item] of cases.entries()) assert.deepEqual(item.fixedState, before.cases[i]!.fixedState, `${item.route} frame or camera drifted`);
  const narrow = cases.filter((item) => item.viewport.width < 1024);
  const layouts = narrow.flatMap((item) => [item.initial, ...item.checked!.layouts]);
  mkdirSync(evidence, { recursive: true });
  for (const route of routes) await montage(route);
  writeFileSync(join(evidence, "summary.json"), `${JSON.stringify({ before, after: record, desktop }, null, 2)}\n`);
  console.log(JSON.stringify(desktop));
  assert.deepEqual(layouts.flatMap(({ clipping, overlaps }) => [...clipping, ...overlaps]), [], "Unintended clipping or overlap");
  assert.ok(desktop.every((row) => row.changedPixels === 0), "Desktop pixels changed");
}
