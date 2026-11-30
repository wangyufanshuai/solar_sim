/**
 * Roadmap F4-e evidence: Codex's eclipse events on /flight.
 *
 * For each replay with an entry in scripts/fixtures/f4-eclipse-events.json (ISS · OEM, ISS · TLE,
 * Starlink · TLE):
 * 1. at the start of the replay the lighting readout must show the fixture's initial phase, and a
 *    replay that starts in shadow must say so as its starting state;
 * 2. the event list must hold exactly the fixture's crossings, in time order, with the fixture's
 *    direction and boundary in the name; clicking each must set the clock to the fixture's TDB, and
 *    the readout must then show the phase entered;
 * 3. the timeline bands must be the fixture's shadow intervals;
 * 4. the shadow cone axis must point away from the page's Sun (window.__flightShadow against
 *    window.__flightDebug.state().sunKm).
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/f4e-eclipse-check.mts <outDir> [baseUrl]
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { Page } from "playwright";
import { domClick, openFlight } from "./flightPage.mts";

const [outDir = "docs/handoff/screenshots/f4e", base = "http://127.0.0.1:3002"] = process.argv.slice(2);

type Phase = "sunlit" | "penumbra" | "umbra" | "antumbra";
type FixtureEvent = { kind: "eclipse-in" | "eclipse-out"; boundary: Exclude<Phase, "sunlit">; tdb: { secondsSinceJ2000: number } };
const fixture = JSON.parse(readFileSync("scripts/fixtures/f4-eclipse-events.json", "utf8")) as {
  missions: Record<string, { result: { initialPhase: Phase; finalPhase: Phase; events: FixtureEvent[] } }>;
};
const NAME: Record<Phase, string> = { sunlit: "日照", penumbra: "半影", umbra: "本影", antumbra: "伪本影" };
const OUTWARD: Record<Exclude<Phase, "sunlit">, Phase> = { penumbra: "sunlit", umbra: "penumbra", antumbra: "penumbra" };
const after = (e: FixtureEvent): Phase => (e.kind === "eclipse-in" ? e.boundary : OUTWARD[e.boundary]);
const eventName = (e: FixtureEvent) => `${e.kind === "eclipse-in" ? "进入" : "离开"}${NAME[e.boundary]}`;

const pageTdb = (page: Page) => page.evaluate("window.__flightDebug.state().tdb") as Promise<number>;
const phaseNow = (page: Page) => page.evaluate(`document.querySelector('[data-testid="flight-illumination"]')?.dataset.phase ?? null`) as Promise<string | null>;
async function setFraction(page: Page, f: number) {
  await page.getByLabel("时间", { exact: true }).evaluate((el, v) => {
    const input = el as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, v);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, String(f));
  await page.waitForTimeout(400);
}

const CASES = [
  { key: "issOem", traj: "iss-oem" },
  { key: "issTle", traj: "iss-tle" },
  { key: "starlinkTle", traj: "starlink-tle" },
] as const;

const report: Record<string, unknown> = {};
const checks: Record<string, boolean> = {};
for (const { key, traj } of CASES) {
  const fx = fixture.missions[key]!.result;
  const { browser, page } = await openFlight(`${base}/flight?traj=${traj}`);
  await page.evaluate("globalThis.__name = (f) => f;");

  // 1. starting state
  await setFraction(page, 0);
  const initialPhase = await phaseNow(page);
  const initialNote = await page.evaluate(`document.querySelector('[data-testid="flight-illumination-initial"]')?.textContent ?? null`) as string | null;

  // 2. event list entries that are eclipse crossings, in list order
  const entries = await page.evaluate(`[...document.querySelectorAll('[data-testid="flight-event-list"] li')].map((li, i) => ({ i, name: li.querySelector('div')?.firstChild?.textContent ?? '' }))`) as { i: number; name: string }[];
  const eclipseEntries = entries.filter((e) => /^(进入|离开)/.test(e.name) && e.name.includes("影"));
  const rows: { name: string; expectedName: string; tdb: number; fixtureTdb: number; dtS: number; phase: string | null; expectedPhase: Phase }[] = [];
  for (let j = 0; j < eclipseEntries.length; j++) {
    const e = eclipseEntries[j]!, f = fx.events[j];
    await domClick(page.locator('[data-testid="flight-event-list"] li button').nth(e.i));
    await page.waitForTimeout(400);
    const tdb = await pageTdb(page);
    rows.push({
      name: e.name, expectedName: f ? eventName(f) : "", tdb, fixtureTdb: f?.tdb.secondsSinceJ2000 ?? NaN,
      dtS: f ? Math.abs(tdb - f.tdb.secondsSinceJ2000) : Infinity, phase: await phaseNow(page), expectedPhase: f ? after(f) : "sunlit",
    });
  }

  // 3. timeline bands (title carries the phase name and the T+ range)
  const bands = await page.evaluate(`[...document.querySelectorAll('[data-testid="flight-shadow-band"]')].map((b) => b.dataset.phase)`) as string[];
  // expected: the initial phase, then the phase after each crossing, sunlit spans left out
  const expectedBands: Phase[] = [];
  let ph: Phase = fx.initialPhase;
  if (ph !== "sunlit") expectedBands.push(ph);
  for (const ev of fx.events) { ph = after(ev); if (ph !== "sunlit") expectedBands.push(ph); }

  // 4. shadow axis against the page's Sun
  const axis = await page.evaluate(`(() => { const s = window.__flightDebug.state().sunKm; const a = window.__flightShadow?.axis(); if (!a) return null;
    const n = Math.hypot(s[0], s[1], s[2]); const d = -(a[0]*s[0] + a[1]*s[1] + a[2]*s[2]) / n; return Math.acos(Math.min(1, d)); })()`) as number | null;
  const cones = await page.evaluate("window.__flightShadow?.cones ?? null");

  if (key === "issOem") {
    await setFraction(page, 0.25);
    await page.screenshot({ path: `${outDir}/iss-oem-umbra.png` });
  }
  await browser.close();

  const c = {
    initialPhase: initialPhase === fx.initialPhase,
    initialNote: fx.initialPhase === "sunlit" ? initialNote === null : (initialNote ?? "").includes(`已在${NAME[fx.initialPhase]}中`),
    count: eclipseEntries.length === fx.events.length,
    names: rows.every((r) => r.name === r.expectedName),
    instants: rows.length === fx.events.length && rows.every((r) => r.dtS === 0),
    phases: rows.every((r) => r.phase === r.expectedPhase),
    bands: bands.length === expectedBands.length && bands.every((b, i) => b === expectedBands[i]),
    shadowAxis: axis !== null && axis < 1e-6,
  };
  for (const [k, v] of Object.entries(c)) checks[`${key}.${k}`] = v;
  report[key] = { checks: c, initialPhase, initialNote, rows, bands, expectedBands, axisErrorRad: axis, cones };
}

const total = Object.values(fixture.missions).reduce((n, m) => n + m.result.events.length, 0);
const result = { generatedAt: new Date().toISOString(), base, fixtureEvents: total, checks, report };
writeFileSync(`${outDir}/f4e-eclipse-check.json`, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ fixtureEvents: total, checks }, null, 2));
if (!Object.values(checks).every(Boolean)) process.exit(1);
