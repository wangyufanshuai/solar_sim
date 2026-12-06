/**
 * E1 prerequisite: local asset 404 survey. Opens each page against the dev server and records
 *   - every response with status >= 400,
 *   - every request that failed outright (requestfailed),
 *   - console messages of type "error" and uncaught page errors.
 * Pages: home default view ("/"), home focused on earth/moon/mars/jupiter/saturn (?dev=1&opening=0,
 * double-click at window.__atlasBodyScreenV1's screen position, like a5-closeup-shots.mts), every
 * /flight subpage and every /fiction/* page. Each page gets WAIT_MS after load (default 15 s).
 *
 * Run: BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=chrome npx tsx scripts/a5-asset-survey.mts [out.json] [page-key ...]
 * Writes the raw log to out.json (default D:/SolarSimData/tmp/asset-survey.json) and prints a
 * per-URL summary (path with query stripped, status, which pages hit it).
 * SHOT_DIR=<dir>: also save <dir>/<page-key>.jpg at the end of each page's wait.
 */
import { writeFileSync } from "node:fs";
import { chromium, type Page } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3002";
const WAIT_MS = Number(process.env.WAIT_MS ?? 15_000);
const out = process.argv[2] ?? "D:/SolarSimData/tmp/asset-survey.json";
const only = process.argv.slice(3);

type Hit = { page: string; kind: "http" | "failed" | "console" | "pageerror"; url?: string; status?: number; text?: string };
const hits: Hit[] = [];

const pages: Array<{ key: string; path: string; focus?: string }> = [
  { key: "home", path: "/" },
  ...["earth", "moon", "mars", "jupiter", "saturn"].map((id) => ({ key: `home-${id}`, path: "/?dev=1&opening=0", focus: id })),
  ...["", "/deep-space", "/earth-moon", "/gr", "/jwst", "/mars", "/mission", "/relativistic", "/windows"].map((s) => ({ key: `flight${s.replace("/", "-")}`, path: `/flight${s}` })),
  ...["agents", "hourglass", "signals", "timeline"].map((s) => ({ key: `fiction-${s}`, path: `/fiction/${s}` })),
].filter((p) => !only.length || only.includes(p.key));

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});

async function focusBody(page: Page, id: string) {
  await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 180_000 });
  await page.waitForTimeout(10_000);
  const body = await page.evaluate((bodyId) => {
    const r = (window as unknown as { __atlasBodyScreenV1?: () => { bodies: Array<{ id: string; x: number; y: number }> } }).__atlasBodyScreenV1?.();
    return r?.bodies.find((b) => b.id === bodyId) ?? null;
  }, id);
  if (!body) { console.log(`  ${id}: not on screen`); return; }
  await page.mouse.dblclick(body.x, body.y);
}

for (const p of pages) {
  const t0 = Date.now();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  page.on("response", (r) => { if (r.status() >= 400) hits.push({ page: p.key, kind: "http", url: r.url(), status: r.status() }); });
  page.on("requestfailed", (r) => {
    const f = r.failure()?.errorText ?? "";
    // aborted requests are navigations/cancelled fetches, not missing assets
    if (!f.includes("ERR_ABORTED")) hits.push({ page: p.key, kind: "failed", url: r.url(), text: f });
  });
  page.on("console", (m) => { if (m.type() === "error") hits.push({ page: p.key, kind: "console", text: m.text().slice(0, 400), url: m.location().url }); });
  page.on("pageerror", (e) => hits.push({ page: p.key, kind: "pageerror", text: String(e).slice(0, 400) }));
  try {
    await page.goto(BASE + p.path, { waitUntil: "domcontentloaded", timeout: 180_000 });
    if (p.focus) await focusBody(page, p.focus);
    await page.waitForTimeout(WAIT_MS);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${p.key}.jpg`, type: "jpeg", quality: 85 });
  } catch (e) {
    hits.push({ page: p.key, kind: "pageerror", text: `survey: ${String(e).slice(0, 300)}` });
  }
  await page.close();
  console.log(`${p.key}: ${hits.filter((h) => h.page === p.key).length} hits, ${Math.round((Date.now() - t0) / 1000)} s`);
}
await browser.close();
writeFileSync(out, JSON.stringify(hits, null, 1));

const byUrl = new Map<string, { status: string; pages: Set<string> }>();
for (const h of hits) {
  if (h.kind !== "http" && h.kind !== "failed") continue;
  const u = new URL(h.url!);
  const k = `${u.origin === new URL(BASE).origin ? "" : u.origin}${u.pathname}`;
  const e = byUrl.get(k) ?? { status: String(h.status ?? h.text), pages: new Set<string>() };
  e.pages.add(h.page);
  byUrl.set(k, e);
}
console.log("\n== requests ==");
for (const [k, e] of [...byUrl].sort()) console.log(`${e.status}\t${k}\t${[...e.pages].join(",")}`);
console.log("\n== console / page errors ==");
const msgs = new Map<string, Set<string>>();
for (const h of hits) if (h.kind === "console" || h.kind === "pageerror") {
  const k = `${h.kind}: ${h.text!.replace(/https?:\/\/[^\s)]+/g, (m) => new URL(m).pathname).slice(0, 200)}`;
  (msgs.get(k) ?? msgs.set(k, new Set()).get(k)!).add(h.page);
}
for (const [k, s] of msgs) console.log(`${k}\t[${[...s].join(",")}]`);
