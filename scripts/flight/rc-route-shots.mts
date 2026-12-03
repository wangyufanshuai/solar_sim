/**
 * Roadmap E1 release-candidate acceptance: every public route of the allow-list
 * (app/lib/atlasProxyContractV562.ts), plus query-selected replays such as the SLS ascent, opened at desktop 1440×900 and phone 390×844 (touch, DPR 1),
 * one page at a time (low memory). For each: HTTP status of the document, console errors (404s are
 * listed by path instead), uncaught page errors, horizontal overflow, and a JPEG of the viewport
 * after the page has settled. Navigation waits for the load event; network idle is then awaited
 * for at most 30 s and only recorded (the home page keeps requests running and never goes idle).
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/rc-route-shots.mts [outDir] [baseUrl]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import sharp from "sharp";

const [outDir = "docs/screenshots/e1-rc", base = "http://127.0.0.1:3002"] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const ROUTES = ["/", "/downloads", "/lab", "/flight", "/flight/windows", "/flight/relativistic", "/flight/gr", "/flight/earth-moon", "/flight/mars", "/flight/mission", "/flight/jwst", "/flight/deep-space", "/flight?traj=sls-ascent", "/fiction/hourglass", "/fiction/signals", "/fiction/agents", "/fiction/timeline"];
const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900, mobile: false },
  { name: "phone", width: 390, height: 844, mobile: true },
];
/** settle time after load / network idle: 3D pages stream textures and warm their workers */
const SETTLE_MS = 8000;

type Row = { route: string; viewport: string; status: number | null; networkIdle: boolean; consoleErrors: string[]; pageErrors: string[]; notFound: string[]; horizontalOverflowPx: number; file: string; loadMs: number };
const rows: Row[] = [];
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
for (const vp of VIEWPORTS) for (const route of ROUTES) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const consoleErrors: string[] = [], pageErrors: string[] = [], notFound: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) consoleErrors.push(m.text().slice(0, 300)); });
  page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 300)));
  page.on("response", (r) => { if (r.status() === 404) notFound.push(new URL(r.url()).pathname); });
  const t0 = Date.now();
  let status: number | null = null;
  try {
    const res = await page.goto(`${base}${route}`, { waitUntil: "load", timeout: 180_000 });
    status = res?.status() ?? null;
  } catch (e) { pageErrors.push(`navigation: ${String(e).slice(0, 200)}`); }
  const loadMs = Date.now() - t0;
  const networkIdle = await page.waitForLoadState("networkidle", { timeout: 30_000 }).then(() => true, () => false);
  await page.waitForTimeout(SETTLE_MS);
  const horizontalOverflowPx = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth)).catch(() => -1);
  const file = `${vp.name}${route === "/" ? "-home" : route.replace(/[/?=&]/g, "-")}.jpg`;
  const png = await page.screenshot({ timeout: 60_000 }).catch(() => null);
  if (png) await sharp(png).jpeg({ quality: 82 }).toFile(`${outDir}/${file}`);
  rows.push({ route, viewport: vp.name, status, networkIdle, consoleErrors, pageErrors, notFound: [...new Set(notFound)], horizontalOverflowPx, file: png ? file : "", loadMs });
  console.log(`${vp.name.padEnd(8)} ${route.padEnd(22)} ${status} load ${(loadMs / 1000).toFixed(1)} s${networkIdle ? "" : " (not idle)"}  console ${consoleErrors.length}  page ${pageErrors.length}  404 ${new Set(notFound).size}  overflow ${horizontalOverflowPx}px`);
  await ctx.close();
}
await browser.close();
const pass = rows.every((r) => r.status === 200 && r.pageErrors.length === 0 && r.consoleErrors.length === 0 && r.horizontalOverflowPx === 0);
writeFileSync(`${outDir}/rc-route-shots.json`, JSON.stringify({ generated: "scripts/flight/rc-route-shots.mts", base, settleMs: SETTLE_MS, pass, rows }, null, 2) + "\n");
console.log(pass ? "PASS" : "FAIL (see rc-route-shots.json)");
