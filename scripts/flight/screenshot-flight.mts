/**
 * Roadmap F / C1–C4 evidence: a screenshot of /flight, plus the camera pose and the float64 state the
 * frame was drawn from (window.__flightDebug), so before/after pairs can be checked to share the same
 * camera and instant.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/screenshot-flight.mts <out.png> [url] [wheelTicks] [options]
 *
 * `wheelTicks` > 0 zooms out with that many mouse-wheel steps over the canvas centre before the shot.
 * Options (focus, camera distance, event, checkboxes) are described in flightPage.mts.
 */
import { writeFileSync } from "node:fs";
import { applyFlightOptions, cameraDistanceKm, openFlight, parseFlightOptions } from "./flightPage.mts";

const { positional, options } = parseFlightOptions(process.argv.slice(2));
const [out, url = "http://localhost:3001/flight", wheel = "0"] = positional;
if (!out) throw new Error("usage: screenshot-flight.mts <out.png> [url] [wheelTicks] [options]");

const { browser, page } = await openFlight(url);
await applyFlightOptions(page, options);
for (let i = 0; i < Number(wheel); i++) {
  await page.mouse.move(720, 450);
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(120);
}
await page.waitForTimeout(1500); // orbit-control damping settles
const debug = await page.evaluate(() => {
  const d = (window as unknown as { __flightDebug: { state: () => unknown; camera: () => unknown } }).__flightDebug;
  return { state: d.state(), camera: d.camera() };
});
const distanceKm = await cameraDistanceKm(page);
await page.screenshot({ path: out });
writeFileSync(out.replace(/\.(png|jpg)$/, ".json"), JSON.stringify({ options, cameraDistanceKm: distanceKm, ...debug }, null, 2));
console.log(JSON.stringify({ cameraDistanceKm: distanceKm, ...debug }));
await browser.close();
