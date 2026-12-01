import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import sharp from "sharp";
import type { Trajectory } from "../../app/lib/astro/contract";
const require = createRequire(import.meta.url);
const { ECLIPTIC_FROM_ICRS, mul } = require("../../app/lib/skyFrame.ts") as typeof import("../../app/lib/skyFrame");

const [outDir, base = "http://127.0.0.1:3002", baselinePng] = process.argv.slice(2);
assert.ok(outDir, "Usage: sls-near-earth-check.mts <outDir> [baseUrl] [baselinePng]");
mkdirSync(outDir, { recursive: true });

const fixture = JSON.parse(readFileSync("app/lib/flight/fixtures/sls-ascent-demonstrator.json", "utf8")) as {
  trajectory: Trajectory;
  missionEvents: { id: string; label: string; tdbSecondsSinceJ2000: number }[];
  reference: { publishedInsertion: { speedKmPerSec: number; perigeeAltitudeKm: number; apogeeAltitudeKm: number } };
  insertion: { speedKmPerSec: number; perigeeAltitudeKm: number; apogeeAltitudeKm: number };
};
const launchTdb = fixture.trajectory.samples[0]!.tdb.secondsSinceJ2000;
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"],
});
type DebugWindow = Window & {
  __flightDebug: {
    camera: () => { position: number[]; quaternion: number[]; fov: number };
    state: () => { tdb: number; craftKm: number[] };
  };
};
async function debug(page: Page) {
  return page.evaluate(() => {
    const view = (window as unknown as DebugWindow).__flightDebug;
    return { ...view.state(), camera: view.camera() };
  });
}

try {
  const results = [];
  for (const { width, height } of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const phone = width < 1024;
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: phone });
    const errors: string[] = [];
    const responses: string[] = [];
    const orionRequests: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    // 美 10-a: the SLS stack draws Orion, so the crew-module manifest's content-pack probe may 404
    // before the asset resolver falls back to /models/…; any other 4xx/5xx fails the check
    page.on("console", (message) => { if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) errors.push(message.text()); });
    page.on("response", (response) => { if (response.status() >= 400 && !response.url().includes("/api/atlas/content-packs/")) responses.push(response.url()); });
    page.on("request", (request) => { if (request.url().includes("orion-capsule.glb")) orionRequests.push(request.url()); });
    const response = await page.goto(`${base}/flight?traj=sls-ascent`, { waitUntil: "networkidle", timeout: 90_000 });
    assert.equal(response?.status(), 200);
    await page.waitForFunction((epoch) => (window as unknown as DebugWindow).__flightDebug?.state().tdb === epoch, launchTdb);
    await page.waitForFunction(() => document.querySelector('[data-testid="flight-ephemeris-source"]')?.textContent?.startsWith("DE440"));
    const initial = await debug(page);
    assert.equal(initial.tdb, launchTdb, "Open at the launch epoch");
    assert.equal(await page.getByLabel("播放速度").inputValue(), "10");
    assert.equal(await page.getByTestId("flight-launch-phase").textContent(), "双助推器与芯级推进");
    await page.screenshot({ path: join(outDir, `sls-liftoff-${width}.png`) });
    if (phone) await page.getByTestId("flight-narrow-tab-events").click();

    const buttons = page.getByTestId("flight-event-list").getByRole("button");
    const events = await buttons.count();
    assert.equal(events, fixture.missionEvents.length);
    let maxPositionErrorKm = 0;
    for (const [index, event] of fixture.missionEvents.entries()) {
      const tdb = event.tdbSecondsSinceJ2000;
      await buttons.nth(index).click();
      await page.waitForFunction((epoch) => (window as unknown as DebugWindow).__flightDebug.state().tdb === epoch, tdb);
      const rendered = await debug(page);
      const sample = fixture.trajectory.samples.find((row) => row.tdb.secondsSinceJ2000 === tdb);
      assert.ok(sample, `Fixture knot at ${event.id}`);
      const expected = mul(ECLIPTIC_FROM_ICRS, [...sample.pos]);
      const errorKm = Math.hypot(...expected.map((value, axis) => rendered.craftKm[axis]! - value));
      maxPositionErrorKm = Math.max(maxPositionErrorKm, errorKm);
      assert.deepEqual(rendered.camera, initial.camera);
      const expectedThrust = (Math.hypot(...sample.thrustN) / 1000).toFixed(1);
      assert.equal(await page.getByTestId("flight-engine").textContent(), `推力 ${expectedThrust} kN（模型值）`);
      const expectedMass = Math.round(sample.massKg).toLocaleString("zh-CN");
      assert.ok((await page.getByTestId("flight-speed-mass").textContent())?.includes(`质量 ${expectedMass} kg（模型值）`));
      if (event.id === "orbit-insertion") {
        assert.match(await buttons.nth(index).textContent() ?? "", /初始入轨/);
        await page.screenshot({ path: join(outDir, `sls-insertion-${width}.png`) });
      }
    }
    if (phone) await page.getByTestId("flight-narrow-tab-info").click();
    assert.equal(await page.getByTestId("flight-launch-phase").textContent(), "Orion 与 ICPS 已分离");
    const summary = page.getByTestId("flight-launch-summary");
    await summary.getByRole("button", { name: "跳到初始入轨" }).click();
    assert.equal(await page.getByTestId("flight-launch-phase").textContent(), "地球轨道滑行");
    await summary.getByText("入轨对照 · NASA 飞后报告", { exact: true }).click();
    const expectedComparisons = [
      ["speedKmPerSec", 6], ["perigeeAltitudeKm", 3], ["apogeeAltitudeKm", 3],
    ] as const;
    for (const [index, [field, decimals]] of expectedComparisons.entries()) {
      const cells = summary.locator("tbody tr").nth(index).getByRole("cell");
      assert.deepEqual(await cells.allTextContents(), [fixture.insertion[field].toFixed(decimals), fixture.reference.publishedInsertion[field].toFixed(decimals)]);
    }
    await page.screenshot({ path: join(outDir, `sls-insertion-comparison-${width}.png`) });
    const overflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(maxPositionErrorKm < 1e-9, `Projected state uses archived position: ${maxPositionErrorKm} km`);
    assert.equal(overflowPx, 0);
    assert.ok(orionRequests.length >= 1, "The SLS stack loads Orion's crew module");
    assert.deepEqual(responses, []);
    assert.deepEqual(errors, []);
    await summary.getByRole("link", { name: "Orion 执飞 →" }).click();
    await page.waitForURL("**/flight/earth-moon?mission=artemis");
    await page.getByTestId("orion-readout").waitFor();
    const backLink = page.getByRole("link", { name: "← SLS 近地回放（模型）" });
    await backLink.click();
    await page.waitForURL("**/flight?traj=sls-ascent");
    if (phone) await page.getByTestId("flight-narrow-tab-info").click();
    await page.getByTestId("flight-launch-summary").waitFor();
    await page.waitForFunction((epoch) => (window as unknown as DebugWindow).__flightDebug?.state().tdb === epoch, launchTdb);
    assert.deepEqual(responses, []);
    assert.deepEqual(errors, []);
    results.push({ viewport: [width, height], events, maxEventTimeErrorS: 0, maxPositionErrorKm, telemetries: events, nasaComparisons: expectedComparisons.length, orionRoundTrip: true, overflowPx, errors });
    await page.close();
  }

  let defaultSceneChangedPixels: number | undefined;
  if (baselinePng) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${base}/flight?ephemeris=provisional`, { waitUntil: "networkidle", timeout: 90_000 });
    await page.waitForFunction(() => Boolean((window as unknown as DebugWindow).__flightDebug?.state().tdb));
    assert.equal(await page.getByLabel("轨迹", { exact: true }).inputValue(), "artemis-demo");
    const after = await page.screenshot({ path: join(outDir, "artemis-after.png") });
    const region = { left: 280, top: 210, width: 880, height: 590 };
    const [beforePixels, afterPixels] = await Promise.all([baselinePng, after].map((input) =>
      sharp(input).extract(region).removeAlpha().raw().toBuffer()));
    defaultSceneChangedPixels = 0;
    for (let i = 0; i < beforePixels.length; i += 3) {
      if (beforePixels[i] !== afterPixels[i] || beforePixels[i + 1] !== afterPixels[i + 1] || beforePixels[i + 2] !== afterPixels[i + 2]) {
        defaultSceneChangedPixels++;
      }
    }
    const left = await sharp(baselinePng).resize(720, 450).toBuffer();
    const right = await sharp(after).resize(720, 450).toBuffer();
    await sharp({ create: { width: 1440, height: 450, channels: 3, background: "#000" } })
      .composite([{ input: left, left: 0, top: 0 }, { input: right, left: 720, top: 0 }])
      .jpeg({ quality: 92 }).toFile(join(outDir, "artemis-before-after.jpg"));
    await page.getByLabel("轨迹", { exact: true }).selectOption("sls-ascent");
    await page.waitForURL("**/flight?ephemeris=provisional&traj=sls-ascent");
    await page.waitForFunction((epoch) => (window as unknown as DebugWindow).__flightDebug?.state().tdb === epoch, launchTdb);
    assert.equal(await page.getByTestId("flight-de440-state").getAttribute("data-phase"), "skipped");
  }

  const report = { base, samples: fixture.trajectory.samples.length, launchTdb, results, defaultSceneChangedPixels };
  writeFileSync(join(outDir, "sls-near-earth-check.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report));
} finally {
  await browser.close();
}
