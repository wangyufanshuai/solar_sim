/**
 * Roadmap F4 evidence: the real-data replays on /flight.
 *
 * Opens the ISS OEM replay, sets the timeline to `fraction` of the 2-hour interval (default 1/12,
 * i.e. 12:10 UTC, the ISS on the day side for the default camera), records the source panel, the
 * state readout and the screen, then presses the TLE source button and records the same, checking
 * that the source switch kept the instant and that the readouts the contract marks "unavailable"
 * (mass and thrust for TLE, thrust for OEM) are absent from the page.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/f4-source-check.mts <outDir> [baseUrl] [fraction]
 */
import { writeFileSync } from "node:fs";
import type { Page } from "playwright";
import { domClick, openFlight } from "./flightPage.mts";

const [outDir = "docs/handoff/screenshots/f4", base = "http://127.0.0.1:3002", fraction = String(1 / 12)] = process.argv.slice(2);

type Snapshot = { tdb: number; craftKm: number[]; source: string; speedMass: string; engine: boolean; crewModule: string; timeUtc: string };

async function snapshot(page: Page): Promise<Snapshot> {
  await page.waitForTimeout(1500);
  return page.evaluate(() => {
    const d = (window as unknown as { __flightDebug: { state: () => { tdb: number; craftKm: number[] } } }).__flightDebug.state();
    const text = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent ?? "";
    return {
      tdb: d.tdb, craftKm: d.craftKm, source: text("flight-source"), speedMass: text("flight-speed-mass"),
      engine: document.querySelector('[data-testid="flight-engine"]') !== null, crewModule: text("flight-crew-module"), timeUtc: text("flight-time-UTC"),
    };
  });
}

const { browser, page } = await openFlight(`${base}/flight?traj=iss-oem`);
await page.evaluate("globalThis.__name = (f) => f;"); // tsx keepNames wrapper
await page.addInitScript("globalThis.__name = (f) => f;");
await page.getByLabel("时间", { exact: true }).evaluate((el, f) => {
  const input = el as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, f);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}, fraction);
const oem = await snapshot(page);
await page.screenshot({ path: `${outDir}/iss-oem.png` });

await domClick(page.getByRole("group", { name: "数据源" }).getByRole("button", { name: "TLE", exact: true }));
await page.waitForFunction(() => document.querySelector('[data-testid="flight-source-format"]')?.textContent?.includes("TLE"), undefined, { timeout: 60_000 });
await page.waitForFunction(() => (window as unknown as { __flightDebug?: unknown }).__flightDebug !== undefined, undefined, { timeout: 60_000 });
await page.waitForTimeout(3000);
const tle = await snapshot(page);
await page.screenshot({ path: `${outDir}/iss-tle.png` });
await browser.close();

const checks = {
  instantKept: Math.abs(oem.tdb - tle.tdb) < 1e-6,
  oemMassLabelled: oem.speedMass.includes("质量") && oem.speedMass.includes("模型值"),
  oemThrustHidden: !oem.engine,
  tleMassHidden: !tle.speedMass.includes("质量"),
  tleThrustHidden: !tle.engine,
  noOrionModel: oem.crewModule.includes("不画航天器模型") && tle.crewModule.includes("不画航天器模型"),
  oemFrame: oem.source.includes("EME2000 → ICRF") && oem.source.includes("UTC → TDB"),
  tleFrame: tle.source.includes("TEME → ICRF") && tle.source.includes("UTC → TDB"),
  crossCheckShown: tle.source.includes("逐点比较"),
  // the import layer picks guarded degree-7 Hermite for OEM and cubic for TLE; the panel shows its label
  oemInterpolation: oem.source.includes("7 次 Hermite"),
  tleInterpolation: tle.source.includes("三次 Hermite") && !tle.source.includes("7 次 Hermite"),
};
const craftDiffKm = Math.hypot(...oem.craftKm.map((v, i) => v - tle.craftKm[i]!));
const result = { generatedAt: new Date().toISOString(), base, fraction: Number(fraction), checks, craftOemMinusTleKm: craftDiffKm, oem, tle };
writeFileSync(`${outDir}/f4-source-check.json`, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ checks, craftOemMinusTleKm: craftDiffKm, utc: [oem.timeUtc, tle.timeUtc] }, null, 2));
if (!Object.values(checks).every(Boolean)) process.exit(1);
