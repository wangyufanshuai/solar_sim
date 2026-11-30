/**
 * 美 7 / A11: do the eclipse shader's occluder slots carry the right moons?
 *
 * Every occluder of Jupiter (Io, Europa, Ganymede, Callisto) and of Saturn (Titan, Rhea, Iapetus,
 * Dione) goes through the same loop of the eclipse shader (app/lib/eclipseShadow.ts) whose drawn
 * position was measured for Io (scripts/a11/shadow-position.mts). What differs per moon is only
 * the uniform slot: position (km relative to the receiver) and radius. With the clock paused this
 * reads, for each receiver, the uniforms (window.__atlasEclipseV1) and the same vectors straight
 * from the physics positions (window.__atlasShadowAxisV1(id).physics), and reports per slot the
 * moon, |uniform − physics| in km and the radius against BODY_RADIUS_KM.
 *
 * Run: BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/a11/occluder-uniforms.mts [out.json]
 */
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { BODY_RADIUS_KM, ECLIPSE_OCCLUDERS } = require("../../app/lib/eclipseShadow") as typeof import("../../app/lib/eclipseShadow");

const out = process.argv[2] ?? "docs/handoff/screenshots/m7-ring/occluder-uniforms.json";
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3002") + "/?dev=1&opening=0";
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript("globalThis.__name = (f) => f;"); // tsx keepNames wrapper
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 120_000 });
await page.waitForTimeout(7000);
await page.evaluate(() => document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]')?.click());
await page.waitForTimeout(1500);

type Read = { ecl: { occ: number[][] } | null; ax: { physics: { jdTdb: number; torn: boolean; occluders: { id: string; km: number[] }[] } | null } | null };
const rows: Record<string, unknown[]> = {};
let worstKm = 0, worstRadiusKm = 0, jd: number | null = null;
for (const receiver of ["jupiter", "saturn"]) {
  const r = await page.evaluate((id) => {
    const w = window as unknown as { __atlasEclipseV1: (id: string) => unknown; __atlasShadowAxisV1: (id: string) => unknown };
    return { ecl: w.__atlasEclipseV1(id), ax: w.__atlasShadowAxisV1(id) };
  }, receiver) as Read;
  if (!r.ecl || !r.ax?.physics) throw new Error(`no eclipse uniforms / physics for ${receiver}`);
  if (r.ax.physics.torn) throw new Error(`physics read torn for ${receiver}`);
  jd = r.ax.physics.jdTdb;
  rows[receiver] = (ECLIPSE_OCCLUDERS[receiver] ?? []).map((id, k) => {
    const u = r.ecl!.occ[k]!, phys = r.ax!.physics!.occluders.find((o) => o.id === id)!;
    const dKm = Math.hypot(u[0]! - phys.km[0]!, u[1]! - phys.km[1]!, u[2]! - phys.km[2]!);
    const dR = Math.abs(u[3]! - BODY_RADIUS_KM[id]!);
    worstKm = Math.max(worstKm, dKm);
    worstRadiusKm = Math.max(worstRadiusKm, dR);
    return { slot: k, id, distanceKm: Math.hypot(...phys.km), uniformMinusPhysicsKm: dKm, radiusKm: u[3], radiusErrorKm: dR };
  });
}
await browser.close();
const result = { generatedAt: new Date().toISOString(), page: BASE, positionsJdTdb: jd, worstKm, worstRadiusKm, rows };
writeFileSync(out, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
