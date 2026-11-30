/**
 * Roadmap F4-c′ evidence: derived events and Starlink companions on /flight.
 *
 * 1. ISS · OEM at `fraction` (default 1/12, 12:10 UTC, the camera and instant of the F4-a shot):
 *    screenshot, then the event list — every entry must carry the "推导" badge and the timeline tick
 *    labels must say "推导". Each periapsis entry is clicked; the clock it jumps to must equal the event
 *    instant of Codex's replay fixture (app/lib/astro/fixtures/real-iss-oem-replay.json). Since F4-e
 *    the list also holds the eclipse crossings; those are checked by f4e-eclipse-check.mts.
 * 2. Starlink · TLE at the same fraction of its 6-hour replay: the page's companion positions
 *    (window.__flightCompanions, geocentric ecliptic km of the last frame) are compared with the same
 *    replay computed here in Node (missionReplays.ts → interpolateTrajectory → ECLIPTIC_FROM_ICRS) at
 *    the page's own TDB. Then the density slider is moved to 2 and to 0 and the drawn companion list
 *    is checked; screenshots at 4 and 0 companions.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/f4c-events-check.mts <outDir> [baseUrl] [fraction]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Page } from "playwright";
import { domClick, openFlight } from "./flightPage.mts";

const require = createRequire(import.meta.url);
const { starlinkTleReplay } = require("../../app/components/flight/missionReplays.ts") as typeof import("../../app/components/flight/missionReplays");
const { interpolateTrajectory } = require("../../app/components/flight/trajectoryMath.ts") as typeof import("../../app/components/flight/trajectoryMath");
const { ECLIPTIC_FROM_ICRS, mul } = require("../../app/lib/skyFrame.ts") as typeof import("../../app/lib/skyFrame");

const [outDir = "docs/handoff/screenshots/f4c", base = "http://127.0.0.1:3002", fraction = String(1 / 12)] = process.argv.slice(2);

async function setRange(page: Page, label: string, value: string) {
  await page.getByLabel(label, { exact: true }).evaluate((el, v) => {
    const input = el as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, v);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, value);
  await page.waitForTimeout(1500);
}
const pageTdb = (page: Page) => page.evaluate("window.__flightDebug.state().tdb") as Promise<number>;

// 1. ISS OEM: derived events
const iss = await openFlight(`${base}/flight?traj=iss-oem`);
await iss.page.evaluate("globalThis.__name = (f) => f;");
await setRange(iss.page, "时间", fraction);
await iss.page.screenshot({ path: `${outDir}/iss-oem-after.png` });
const issList = await iss.page.evaluate(`(() => {
  const items = [...document.querySelectorAll('[data-testid="flight-event-list"] li')];
  return {
    count: items.length,
    badges: document.querySelectorAll('[data-testid="flight-event-derived"]').length,
    ticks: [...document.querySelectorAll('[data-testid="flight-tick-label"]')].map((e) => e.textContent),
    text: items.map((e) => e.textContent),
  };
})()`) as { count: number; badges: number; ticks: string[]; text: string[] };
const periapsisEntries = issList.text.flatMap((t, i) => (t.startsWith("近地点") ? [i] : []));
const jumped: number[] = [];
for (const i of periapsisEntries) {
  await domClick(iss.page.locator('[data-testid="flight-event-list"] li button').nth(i));
  await iss.page.waitForTimeout(500);
  jumped.push(await pageTdb(iss.page));
}
await iss.browser.close();
const codexIss = JSON.parse(readFileSync("app/lib/astro/fixtures/real-iss-oem-replay.json", "utf8")) as { trajectory: { events: { tdb: { secondsSinceJ2000: number } }[] } };
const codexTimes = codexIss.trajectory.events.map((e) => e.tdb.secondsSinceJ2000);
const eventDtS = jumped.map((t, i) => Math.abs(t - codexTimes[i]!));

// 2. Starlink companions and density
const sl = await openFlight(`${base}/flight?traj=starlink-tle`);
await sl.page.evaluate("globalThis.__name = (f) => f;");
await setRange(sl.page, "时间", fraction);
const tdb = await pageTdb(sl.page);
const drawn = await sl.page.evaluate("({ ids: window.__flightCompanions.ids, km: window.__flightCompanions.km() })") as { ids: string[]; km: number[] };
await sl.page.screenshot({ path: `${outDir}/starlink-4.png` });
const replay = starlinkTleReplay(readFileSync("scripts/fixtures/mission-catalog.tle", "utf8"));
const posErrKm = replay.companions!.map((c, i) => {
  const e = mul(ECLIPTIC_FROM_ICRS, [...interpolateTrajectory(c.traj, tdb).pos] as [number, number, number]);
  return Math.hypot(e[0] - drawn.km[3 * i]!, e[1] - drawn.km[3 * i + 1]!, e[2] - drawn.km[3 * i + 2]!);
});
const legend = async () => sl.page.evaluate(`[...document.querySelectorAll('[data-testid="flight-companions"] li')].map((e) => e.textContent)`) as Promise<string[]>;
const legend4 = await legend();
await setRange(sl.page, "同屏卫星数量", "2");
const ids2 = await sl.page.evaluate("window.__flightCompanions.ids") as string[];
await setRange(sl.page, "同屏卫星数量", "0");
const none = await sl.page.evaluate("window.__flightCompanions === undefined") as boolean;
await sl.page.screenshot({ path: `${outDir}/starlink-0.png` });
const slTicks = await sl.page.evaluate(`[...document.querySelectorAll('[data-testid="flight-tick-label"]')].map((e) => e.textContent)`) as string[];
await sl.browser.close();

const checks = {
  issEventsBadged: periapsisEntries.length === 2 && issList.badges === issList.count,
  issTicksSayDerived: issList.ticks.length > 0 && issList.ticks.every((t) => t.includes("推导")),
  issEventInstants: eventDtS.length === codexTimes.length && eventDtS.every((d) => d < 1e-5),
  starlinkCompanionOrder: drawn.ids.join() === "44718,44723,44725,25544",
  starlinkCompanionPositions: posErrKm.every((d) => d < 1e-3),
  densityTwo: ids2.join() === "44718,44723",
  densityZero: none,
  starlinkTicksSayDerived: slTicks.length > 0 && slTicks.every((t) => t.includes("推导")),
};
const result = { generatedAt: new Date().toISOString(), base, fraction: Number(fraction), checks, eventDtS, posErrKm, starlinkTdb: tdb, issList, legend4, slTicks };
writeFileSync(`${outDir}/f4c-events-check.json`, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ checks, eventDtS, posErrKm }, null, 2));
if (!Object.values(checks).every(Boolean)) process.exit(1);
