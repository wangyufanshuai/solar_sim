/**
 * P3-v / F-track visual follow-up: the /flight HUD on narrow screens.
 *
 * Run once on the tree before a layout change (`before`) and once after (`after`); both phases
 * measure the same things, and `after` also compares the desktop layout with the `before` record.
 *
 * Per viewport (375×812, 390×844, 412×915 phone emulation: isMobile, hasTouch, DSF 3; 768×1024 tablet:
 * hasTouch, DSF 2; 1440×900 desktop) and trajectory (default, starlink-tle, starlink-gp, iss-oem with
 * eclipse events):
 * 1. Layout, in every HUD state the page offers (the narrow layout's closed / 信息 / 事件 / 视点 sheets and
 *    the expanded provenance; the desktop layout has one state). HUD regions are the provenance box,
 *    the side panel, the event list and the bottom bar, found by selectors that exist on both trees.
 *    - overlap: any two visible regions whose bounding rects intersect by more than OVERLAP_TOL_PX on
 *      both axes;
 *    - page overflow: documentElement.scrollWidth > innerWidth;
 *    - clipping: a region outside the viewport, a region with horizontal overflow, a region (or a
 *      descendant with overflow hidden/clip) whose content is taller or wider than its box without
 *      being scrollable — except an element marked data-clamp-toggle, which the page truncates on
 *      purpose behind an expand button — and text-bearing descendants sticking out of their region
 *      sideways.
 * 2. Reachability: every button / select / input / link / summary in the HUD (outside closed
 *    <details>) gets a Playwright trial click, which fails if another element would receive the
 *    pointer event; on the narrow layout the sheet holding the control is opened first. Then
 *    functional clicks: an event in the list sets the clock to it (the readout T+ equals the event's
 *    T+ and the item is aria-current), 月球 / 地球 move the render origin, the shadow-cone switch
 *    mounts / unmounts the cones (window.__flightShadow), the GP density button requests 500 points
 *    and the GP switch toggles, the speed select, play / pause, TT / UTC, and the trajectory select
 *    rewrites ?traj=.
 * 3. Screenshots: every state at every viewport into output/playwright/flight-narrow/<phase>/; at
 *    1440×900 also the HUD alone (canvas hidden, the varying GP worker timing hidden) for the pixel
 *    diff, and the region rects.
 * 4. `after` only: desktop region rects against `before` (≤ 0.5 px) and the HUD-only pixel diff; a
 *    375×812 before / after montage per trajectory into docs/handoff/screenshots/flight-narrow/.
 *
 * The clock is the replay's opening instant, paused, and the camera the page's default, so the
 * before and after screenshots use the same camera and instant. Phone sizes are the same RTX 4060
 * machine with mobile emulation, not a phone.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/flight-narrow-layout-check.mts before|after [baseUrl] [--only <viewport>]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import sharp from "sharp";

const args = process.argv.slice(2);
const phase = args[0] as "before" | "after";
if (phase !== "before" && phase !== "after") throw new Error("usage: flight-narrow-layout-check.mts before|after [baseUrl]");
const base = args[1] && !args[1].startsWith("--") ? args[1] : "http://127.0.0.1:3002";
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;

const OUT = "output/playwright/flight-narrow";
const DOC_OUT = "docs/handoff/screenshots/flight-narrow";
mkdirSync(`${OUT}/${phase}`, { recursive: true });
mkdirSync(DOC_OUT, { recursive: true });

const GPU_ARGS = ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"];
const OVERLAP_TOL_PX = 2;
const RECT_TOL_PX = 0.5;

type Vp = { name: string; viewport: { width: number; height: number }; deviceScaleFactor: number; isMobile: boolean; hasTouch: boolean };
const VIEWPORTS: Vp[] = [
  { name: "375x812", viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  { name: "390x844", viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  { name: "412x915", viewport: { width: 412, height: 915 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  { name: "768x1024", viewport: { width: 768, height: 1024 }, deviceScaleFactor: 2, isMobile: false, hasTouch: true },
  { name: "1440x900", viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
];
const TRAJS: { key: string; query: string }[] = [
  { key: "default", query: "" },
  { key: "starlink-tle", query: "?traj=starlink-tle" },
  { key: "starlink-gp", query: "?traj=starlink-gp" },
  { key: "iss-oem", query: "?traj=iss-oem" },
];
/** HUD regions; the selectors match both the tree before and after the narrow layout */
const REGIONS: Record<string, string> = {
  provenance: '[data-testid="flight-provenance"]',
  panel: 'aside:has([data-testid="flight-state"])',
  events: 'aside:has([data-testid="flight-event-list"])',
  bottom: 'div:has(> [data-testid="flight-timeline-label"])',
};
const TABS = ["info", "events", "view"] as const;

const HIDE_DEV = "nextjs-portal { display: none !important; }";

async function open(browser: Browser, vp: Vp): Promise<BrowserContext> {
  const ctx = await browser.newContext({ viewport: vp.viewport, deviceScaleFactor: vp.deviceScaleFactor, isMobile: vp.isMobile, hasTouch: vp.hasTouch });
  // tsx wraps named functions in __name(); page.evaluate needs it defined in the page
  await ctx.addInitScript("globalThis.__name = (f) => f;");
  return ctx;
}

async function load(page: Page, query: string): Promise<string[]> {
  const notes: string[] = [];
  await page.goto(`${base}/flight${query}`, { waitUntil: "domcontentloaded", timeout: 240_000 });
  await page.addStyleTag({ content: HIDE_DEV });
  await page.waitForFunction("window.__flightDebug !== undefined", undefined, { timeout: 180_000 });
  try {
    await page.waitForFunction(`!document.querySelector('[data-testid="flight-de440-state"]')`, undefined, { timeout: 240_000 });
  } catch { notes.push("DE440 not loaded within 240 s; provenance shows the provisional state"); }
  if (query.includes("starlink-gp")) {
    await page.waitForSelector('[data-testid="flight-gp"][data-phase="ready"]', { state: "attached", timeout: 180_000 });
  }
  await page.waitForTimeout(4000); // textures
  return notes;
}

type Rect = { x: number; y: number; w: number; h: number };
type Layout = { regions: Record<string, Rect | null>; overlaps: string[]; pageOverflow: boolean; clipping: string[] };

async function measure(page: Page): Promise<Layout> {
  return page.evaluate(({ regions, tol }) => {
    const out: Record<string, { x: number; y: number; w: number; h: number } | null> = {};
    const els: Record<string, HTMLElement> = {};
    const clipping: string[] = [];
    const W = window.innerWidth, H = window.innerHeight;
    const visible = (el: Element) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0 && (el as HTMLElement).checkVisibility?.() !== false;
    };
    for (const [name, sel] of Object.entries(regions)) {
      const el = document.querySelector(sel) as HTMLElement | null;
      if (!el || !visible(el)) { out[name] = null; continue; }
      const r = el.getBoundingClientRect();
      out[name] = { x: r.x, y: r.y, w: r.width, h: r.height };
      els[name] = el;
    }
    const names = Object.keys(out).filter((n) => out[n]);
    const overlaps: string[] = [];
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
      const a = out[names[i]!]!, b = out[names[j]!]!;
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ox > tol && oy > tol) overlaps.push(`${names[i]}×${names[j]} ${ox.toFixed(0)}×${oy.toFixed(0)} px`);
    }
    for (const [name, el] of Object.entries(els)) {
      const r = out[name]!;
      if (r.x < -1 || r.y < -1 || r.x + r.w > W + 1 || r.y + r.h > H + 1) clipping.push(`${name}: outside the viewport (${r.x.toFixed(0)},${r.y.toFixed(0)} ${r.w.toFixed(0)}×${r.h.toFixed(0)})`);
      const cs = getComputedStyle(el);
      if (el.scrollWidth > el.clientWidth + 1) clipping.push(`${name}: horizontal overflow ${el.scrollWidth} > ${el.clientWidth}`);
      if (el.scrollHeight > el.clientHeight + 1 && !/(auto|scroll)/.test(cs.overflowY)) clipping.push(`${name}: content ${el.scrollHeight} px in a ${el.clientHeight} px box that does not scroll`);
      const desc = el.querySelectorAll("*");
      let sticking = 0, firstSticking = "";
      for (const d of desc) {
        if (!visible(d)) continue;
        const dcs = getComputedStyle(d);
        const he = d as HTMLElement;
        if (/(hidden|clip)/.test(dcs.overflowX + dcs.overflowY) && !he.closest("[data-clamp-toggle]") && d.tagName !== "SELECT"
          && (he.scrollHeight > he.clientHeight + 1 || he.scrollWidth > he.clientWidth + 1) && !/(auto|scroll)/.test(dcs.overflowY)) {
          clipping.push(`${name}: <${d.tagName.toLowerCase()}> "${(he.textContent ?? "").trim().slice(0, 24)}" clipped (${he.scrollWidth}×${he.scrollHeight} in ${he.clientWidth}×${he.clientHeight})`);
        }
        const hasText = [...d.childNodes].some((c) => c.nodeType === 3 && (c.textContent ?? "").trim() !== "");
        if (!hasText) continue;
        const dr = d.getBoundingClientRect();
        const er = el.getBoundingClientRect();
        if (dr.left < er.left - 1 || dr.right > er.right + 1) { sticking++; firstSticking ||= (d.textContent ?? "").trim().slice(0, 24); }
      }
      if (sticking) clipping.push(`${name}: ${sticking} text element(s) stick out sideways, e.g. "${firstSticking}"`);
    }
    const pageOverflow = document.documentElement.scrollWidth > W || document.body.scrollWidth > W;
    return { regions: out, overlaps, pageOverflow, clipping };
  }, { regions: REGIONS, tol: OVERLAP_TOL_PX });
}

const hasTabs = (page: Page) => page.evaluate(`(() => { const t = document.querySelector('[data-testid="flight-narrow-tabs"]'); return !!t && t.checkVisibility(); })()`) as Promise<boolean>;

async function setSheet(page: Page, tab: (typeof TABS)[number] | null) {
  for (const t of TABS) {
    const b = page.getByTestId(`flight-narrow-tab-${t}`);
    const on = (await b.getAttribute("aria-pressed")) === "true";
    if (on !== (t === tab)) { await b.click(); await page.waitForTimeout(250); }
  }
}

type Reach = { total: number; ok: number; failures: string[] };

/** the most telling line of a failed trial click: what intercepts the pointer, else the first line */
function whyNot(e: unknown): string {
  const lines = String(e).split("\n").map((l) => l.trim()).filter(Boolean);
  const hit = [...lines].reverse().find((l) => /intercepts|not visible|outside of the viewport/i.test(l));
  return (hit ?? lines[0] ?? "not clickable").slice(0, 160);
}

async function reachability(page: Page, narrow: boolean): Promise<Reach> {
  // ids follow DOM order, so tagging again after a remount gives each control the same id
  const tag = () => page.evaluate((regions) => {
    const seen = new Set<Element>();
    const out: { id: number; label: string; group: string | null }[] = [];
    let id = 0;
    for (const sel of Object.values(regions)) {
      const root = document.querySelector(sel);
      if (!root) continue;
      for (const el of root.querySelectorAll("button, select, input, a[href], summary")) {
        if (seen.has(el)) continue;
        seen.add(el);
        if (el.tagName !== "SUMMARY" && el.closest("details:not([open])")) continue;
        const he = el as HTMLElement;
        he.dataset.nlId = String(id);
        const label = el.getAttribute("aria-label") ?? ((he.textContent ?? "").trim().slice(0, 18) || el.tagName.toLowerCase());
        out.push({ id: id++, label, group: (el.closest("[data-narrow-tab]") as HTMLElement | null)?.dataset.narrowTab ?? null });
      }
    }
    return out;
  }, REGIONS);
  const list = await tag();
  const failures: string[] = [];
  let ok = 0, total = 0;
  for (const c of list) {
    // on the desktop layout the narrow-only controls (tabs, expand button) are display:none
    const loc = page.locator(`[data-nl-id="${c.id}"]`);
    if (narrow && c.group) await setSheet(page, c.group as (typeof TABS)[number]);
    if ((await loc.count()) === 0) await tag();
    if ((await loc.count()) === 0) { failures.push(`${c.label}: gone from the page`); total++; continue; }
    if (!(await loc.evaluate((el) => el.checkVisibility()))) {
      if (!narrow || !c.group) continue; // not part of this layout
    }
    total++;
    try {
      await loc.click({ trial: true, timeout: 2500 });
      ok++;
    } catch (e) {
      failures.push(`${c.label}${c.group ? ` [${c.group}]` : ""}: ${whyNot(e)}`);
    }
  }
  if (narrow) await setSheet(page, null);
  return { total, ok, failures };
}

type Func = Record<string, boolean | string>;

async function functional(page: Page, narrow: boolean, trajKey: string, final: boolean): Promise<Func> {
  const r: Func = {};
  const sheet = async (t: (typeof TABS)[number] | null) => { if (narrow) await setSheet(page, t); };
  const attempt = async (name: string, fn: () => Promise<boolean | string>) => {
    try { r[name] = await fn(); } catch (e) { r[name] = `error: ${String(e).split("\n")[0]!.slice(0, 160)}`; }
  };
  await attempt("eventJump", async () => {
    await sheet("events");
    const items = page.getByTestId("flight-event-list").getByRole("button");
    const n = await items.count();
    const k = Math.min(2, n - 1);
    const item = items.nth(k);
    const evT = (await item.innerText()).match(/T\+(-?\d+\.\d\d) h/)?.[1];
    await item.click({ timeout: 4000 });
    await page.waitForTimeout(400);
    const stateT = (await page.getByTestId("flight-state").innerText()).match(/T\+(-?\d+\.\d\d) h/)?.[1];
    const current = await page.evaluate(`[...document.querySelectorAll('[data-testid="flight-event-list"] button')].filter((b) => b.getAttribute('aria-current') === 'step').map((b) => (b.innerText.match(/T\\+(-?\\d+\\.\\d\\d) h/) || [])[1])`) as string[];
    return evT !== undefined && evT === stateT && current.includes(evT) ? true : `event T+${evT} readout T+${stateT} current ${current.join(",")}`;
  });
  await attempt("viewpoint", async () => {
    await sheet("view");
    await page.getByRole("button", { name: "月球", exact: true }).click({ timeout: 4000 });
    await page.waitForTimeout(600);
    const s1 = (await page.evaluate("window.__flightDebug.state()")) as { originKm: number[]; moonKm: number[] };
    await page.getByRole("button", { name: "地球", exact: true }).click({ timeout: 4000 });
    await page.waitForTimeout(600);
    const s2 = (await page.evaluate("window.__flightDebug.state()")) as { originKm: number[] };
    const dMoon = Math.hypot(...s1.originKm.map((v, i) => v - s1.moonKm[i]!)), dEarth = Math.hypot(...s2.originKm);
    return dMoon < 1 && dEarth < 1 ? true : `origin−moon ${dMoon.toFixed(1)} km, origin after 地球 ${dEarth.toFixed(1)} km`;
  });
  if (trajKey === "iss-oem" || trajKey === "starlink-tle") {
    await attempt("shadowCone", async () => {
      await sheet("view");
      const label = page.locator('label:has(input[aria-label="地球影锥"])');
      const before = await page.evaluate("window.__flightShadow !== undefined");
      await label.click({ timeout: 4000 });
      await page.waitForTimeout(400);
      const mid = await page.evaluate("window.__flightShadow !== undefined");
      await label.click({ timeout: 4000 });
      await page.waitForTimeout(400);
      const end = await page.evaluate("window.__flightShadow !== undefined");
      return before === end && mid !== before ? true : `cones ${before} → ${mid} → ${end}`;
    });
  }
  if (trajKey === "starlink-gp") {
    await attempt("gpDensity", async () => {
      await sheet("view");
      await page.getByTestId("flight-gp-density-500").click({ timeout: 4000 });
      await page.waitForFunction(`document.querySelector('[data-testid="flight-gp-counts"]').dataset.requested === "500"`, undefined, { timeout: 30_000 });
      return (await page.getByTestId("flight-gp-density-500").getAttribute("aria-pressed")) === "true";
    });
    await attempt("gpToggle", async () => {
      await sheet("view");
      const box = page.locator('input[aria-label="星链目录点"]');
      const label = page.locator('label:has(input[aria-label="星链目录点"])');
      const a = await box.isChecked();
      await label.click({ timeout: 4000 });
      const b = await box.isChecked();
      await label.click({ timeout: 4000 });
      const c = await box.isChecked();
      return a === c && a !== b ? true : `${a} → ${b} → ${c}`;
    });
  }
  await sheet(null);
  await attempt("speed", async () => {
    const sel = page.getByLabel("播放速度", { exact: true });
    await sel.selectOption("3600", { timeout: 4000 });
    const v = await sel.inputValue();
    await sel.selectOption("60");
    return v === "3600" ? true : `value ${v}`;
  });
  await attempt("playPause", async () => {
    const btn = page.locator('div:has(> [data-testid="flight-timeline-label"]) > button').first();
    const t0 = (await page.evaluate("window.__flightDebug.state().tdb")) as number;
    await btn.click({ timeout: 4000 });
    await page.waitForTimeout(800);
    const label = await btn.innerText();
    await btn.click({ timeout: 4000 });
    const t1 = (await page.evaluate("window.__flightDebug.state().tdb")) as number;
    return label.includes("暂停") && t1 > t0 && (await btn.innerText()).includes("播放") ? true : `label ${label}, Δtdb ${t1 - t0}`;
  });
  await attempt("timeScale", async () => {
    const group = page.getByRole("group", { name: "时间尺度" });
    await group.getByRole("button", { name: "TT", exact: true }).click({ timeout: 4000 });
    const tt = (await page.getByTestId("flight-timeline-label").innerText()).trim();
    await group.getByRole("button", { name: "UTC", exact: true }).click({ timeout: 4000 });
    const utc = (await page.getByTestId("flight-timeline-label").innerText()).trim();
    return tt.endsWith("TT") && utc.endsWith("UTC") ? true : `${tt} / ${utc}`;
  });
  if (narrow && await hasTabs(page)) {
    await attempt("provenanceExpand", async () => {
      const t = page.getByTestId("flight-provenance-toggle");
      await t.click({ timeout: 4000 });
      await page.waitForTimeout(250);
      const open = (await t.getAttribute("aria-expanded")) === "true";
      const fits = await page.evaluate(`(() => { const b = document.querySelector('[data-testid="flight-provenance"]'); const cs = getComputedStyle(b); return b.scrollHeight <= b.clientHeight + 1 || /(auto|scroll)/.test(cs.overflowY); })()`);
      await t.click({ timeout: 4000 });
      return open && fits ? true : `expanded ${open}, readable ${fits}`;
    });
  }
  if (final) {
    await attempt("trajectorySelect", async () => {
      await sheet("info");
      const next = trajKey === "iss-oem" ? "iss-tle" : "iss-oem";
      await page.getByLabel("轨迹", { exact: true }).selectOption(next, { timeout: 4000 });
      await page.waitForTimeout(500);
      return new URL(page.url()).searchParams.get("traj") === next ? true : `url ${page.url()}`;
    });
  }
  return r;
}

async function hudOnly(page: Page): Promise<Buffer> {
  await page.addStyleTag({ content: "canvas { visibility: hidden !important; }" });
  await page.evaluate(`(() => { for (const el of document.querySelectorAll('[data-testid="flight-gp"] div')) if ((el.textContent || "").startsWith("worker 往返")) el.style.visibility = "hidden"; })()`);
  await page.waitForTimeout(300);
  const buf = await page.screenshot();
  await page.addStyleTag({ content: "canvas { visibility: visible !important; }" });
  await page.evaluate(`(() => { for (const el of document.querySelectorAll('[data-testid="flight-gp"] div')) if ((el.textContent || "").startsWith("worker 往返")) el.style.visibility = ""; })()`);
  return buf;
}

type Result = {
  viewport: string; traj: string; notes: string[];
  states: Record<string, Layout>;
  reach: Reach; func: Func;
};

const results: Result[] = [];
const t0 = Date.now();
for (const vp of VIEWPORTS) {
  if (only && vp.name !== only) continue;
  const narrowVp = vp.viewport.width < 1024;
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: GPU_ARGS });
  try {
    const ctx = await open(browser, vp);
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    for (const tj of TRAJS) {
      const notes = await load(page, tj.query);
      const states: Record<string, Layout> = {};
      const tabs = await hasTabs(page);
      const stem = `${OUT}/${phase}/${vp.name}-${tj.key}`;
      states.default = await measure(page);
      await page.screenshot({ path: `${stem}.png` });
      if (vp.name === "1440x900") writeFileSync(`${stem}-hud.png`, await hudOnly(page));
      if (tabs) {
        for (const t of TABS) {
          await setSheet(page, t);
          states[t] = await measure(page);
          await page.screenshot({ path: `${stem}-${t}.png` });
        }
        await setSheet(page, null);
        await page.getByTestId("flight-provenance-toggle").click();
        await page.waitForTimeout(250);
        states.provenance = await measure(page);
        await page.screenshot({ path: `${stem}-provenance.png` });
        await page.getByTestId("flight-provenance-toggle").click();
        await page.waitForTimeout(250);
      }
      const reach = await reachability(page, narrowVp && tabs);
      const func = await functional(page, narrowVp && tabs, tj.key, true);
      if (errors.length) notes.push(...errors.splice(0).map((e) => `pageerror ${e.slice(0, 160)}`));
      results.push({ viewport: vp.name, traj: tj.key, notes, states, reach, func });
      const ov = Object.entries(states).map(([s, l]) => `${s}:${l.overlaps.length}/${l.clipping.length}${l.pageOverflow ? "/ovf" : ""}`).join(" ");
      const ff = Object.entries(func).filter(([, v]) => v !== true).map(([k, v]) => `${k}=${v}`).join("; ");
      console.log(`${vp.name} ${tj.key}: overlaps/clipping ${ov} · reach ${reach.ok}/${reach.total} · functional ${Object.values(func).filter((v) => v === true).length}/${Object.keys(func).length}${ff ? ` (${ff})` : ""} · ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    }
  } finally {
    await browser.close();
  }
}

const recordPath = `${OUT}/${phase}.json`;
const previous = only && existsSync(recordPath) ? (JSON.parse(readFileSync(recordPath, "utf8")) as Result[]).filter((r) => r.viewport !== only) : [];
writeFileSync(recordPath, JSON.stringify([...previous, ...results], null, 1));

type Summary = Record<string, unknown>;
const summary: Summary = { phase, base, generated: new Date().toISOString(), viewports: {} as Summary };
for (const vp of VIEWPORTS) {
  const rs = [...previous, ...results].filter((r) => r.viewport === vp.name);
  if (!rs.length) continue;
  (summary.viewports as Summary)[vp.name] = {
    layoutStates: rs.reduce((n, r) => n + Object.keys(r.states).length, 0),
    overlaps: rs.flatMap((r) => Object.entries(r.states).flatMap(([s, l]) => l.overlaps.map((o) => `${r.traj}/${s}: ${o}`))),
    clipping: rs.flatMap((r) => Object.entries(r.states).flatMap(([s, l]) => l.clipping.map((o) => `${r.traj}/${s}: ${o}`))),
    pageOverflow: rs.flatMap((r) => Object.entries(r.states).filter(([, l]) => l.pageOverflow).map(([s]) => `${r.traj}/${s}`)),
    reach: `${rs.reduce((n, r) => n + r.reach.ok, 0)}/${rs.reduce((n, r) => n + r.reach.total, 0)}`,
    reachFailures: rs.flatMap((r) => r.reach.failures.map((f) => `${r.traj}: ${f}`)),
    functional: `${rs.reduce((n, r) => n + Object.values(r.func).filter((v) => v === true).length, 0)}/${rs.reduce((n, r) => n + Object.keys(r.func).length, 0)}`,
    functionalFailures: rs.flatMap((r) => Object.entries(r.func).filter(([, v]) => v !== true).map(([k, v]) => `${r.traj}/${k}: ${v}`)),
    notes: rs.flatMap((r) => r.notes.map((n) => `${r.traj}: ${n}`)),
  };
}

if (phase === "after") {
  const beforePath = `${OUT}/before.json`;
  if (!existsSync(beforePath)) throw new Error("run the before phase first");
  const before = JSON.parse(readFileSync(beforePath, "utf8")) as Result[];
  const desk: Summary = {};
  for (const tj of TRAJS) {
    const b = before.find((r) => r.viewport === "1440x900" && r.traj === tj.key);
    const a = [...previous, ...results].find((r) => r.viewport === "1440x900" && r.traj === tj.key);
    if (!a || !b) continue;
    let maxRectDelta = 0;
    for (const name of Object.keys(REGIONS)) {
      const rb = b.states.default!.regions[name], ra = a.states.default!.regions[name];
      if (!rb || !ra) { if (rb !== ra) maxRectDelta = Infinity; continue; }
      maxRectDelta = Math.max(maxRectDelta, Math.abs(rb.x - ra.x), Math.abs(rb.y - ra.y), Math.abs(rb.w - ra.w), Math.abs(rb.h - ra.h));
    }
    const pb = await sharp(`${OUT}/before/1440x900-${tj.key}-hud.png`).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const pa = await sharp(`${OUT}/after/1440x900-${tj.key}-hud.png`).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let diffPx = 0, diffPx16 = 0;
    for (let i = 0; i < pb.data.length; i += 3) {
      const d = Math.max(Math.abs(pb.data[i]! - pa.data[i]!), Math.abs(pb.data[i + 1]! - pa.data[i + 1]!), Math.abs(pb.data[i + 2]! - pa.data[i + 2]!));
      if (d > 0) diffPx++;
      if (d > 16) diffPx16++;
    }
    desk[tj.key] = { maxRectDeltaPx: maxRectDelta, rectsUnchanged: maxRectDelta <= RECT_TOL_PX, hudPixelsDiffering: diffPx, hudPixelsDiffering16: diffPx16, pixels: pb.info.width * pb.info.height };
  }
  summary.desktop = desk;

  // before / after montage at 375×812, scaled to 375 px wide per panel
  const caption = (text: string, w: number) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="28"><rect width="100%" height="100%" fill="#111"/><text x="8" y="19" font-family="Segoe UI, Arial" font-size="14" fill="#e2e8f0">${text}</text></svg>`);
  for (const tj of TRAJS) {
    const panels: [string, string][] = [
      [`${OUT}/before/375x812-${tj.key}.png`, "before"],
      [`${OUT}/after/375x812-${tj.key}.png`, "after: sheets closed"],
      [`${OUT}/after/375x812-${tj.key}-info.png`, "after: info sheet"],
      [`${OUT}/after/375x812-${tj.key}-events.png`, "after: events sheet"],
      [`${OUT}/after/375x812-${tj.key}-view.png`, "after: view sheet"],
    ];
    const present = panels.filter(([p]) => existsSync(p));
    if (present.length < 2) continue;
    const PW = 375, PH = 812, GAP = 6;
    const tiles = await Promise.all(present.map(async ([p]) => sharp(p).resize(PW, PH).toBuffer()));
    const W = present.length * PW + (present.length - 1) * GAP;
    await sharp({ create: { width: W, height: PH + 28, channels: 3, background: "#000" } })
      .composite(present.flatMap(([, label], i) => [
        { input: caption(`${tj.key} · 375×812 · ${label}`, PW), left: i * (PW + GAP), top: 0 },
        { input: tiles[i]!, left: i * (PW + GAP), top: 28 },
      ]))
      .jpeg({ quality: 82 })
      .toFile(`${DOC_OUT}/375x812-${tj.key}-before-after.jpg`);
  }
}

writeFileSync(`${OUT}/${phase}-summary.json`, JSON.stringify(summary, null, 1));
if (phase === "after") writeFileSync(`${DOC_OUT}/summary.json`, JSON.stringify({ before: JSON.parse(readFileSync(`${OUT}/before-summary.json`, "utf8")), after: summary }, null, 1));
console.log(JSON.stringify(summary, null, 1));
