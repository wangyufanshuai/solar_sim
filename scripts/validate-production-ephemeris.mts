import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const [base, expected, mode] = process.argv.slice(2);
assert.ok(base && (expected === "ready" || expected === "disabled" || expected === "missing"),
  "Usage: validate-production-ephemeris <standalone-origin> <ready|disabled|missing> [--phone]");
assert.ok(mode === undefined || mode === "--phone", "The optional viewport is --phone");
const phone = mode === "--phone";

const kernel = new URL("/api/ephemeris/de440s", base);
const response = await fetch(kernel);
const ready = expected === "ready";
assert.equal(response.status, ready ? 200 : 404);
const asset = ready ? {
  bytes: Number(response.headers.get("content-length")),
  sha256: createHash("sha256").update(Buffer.from(await response.arrayBuffer())).digest("hex"),
  contentType: response.headers.get("content-type"),
  cacheControl: response.headers.get("cache-control"),
} : await response.json() as { error: string };
if ("bytes" in asset) {
  assert.equal(asset.bytes, DE440S_METADATA.byteLength);
  assert.equal(asset.sha256, DE440S_METADATA.sha256);
  assert.equal(asset.contentType, "application/octet-stream");
} else {
  assert.match(asset.error, expected === "disabled" ? /not served in production/ : /not found|is not set/);
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "msedge" });
try {
  const results = [];
  for (const force of [false, true]) {
    const page = await browser.newPage(phone
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
      : { viewport: { width: 1100, height: 740 } });
    const kernelRequests: string[] = [];
    page.on("request", request => {
      if (request.url() === kernel.href) kernelRequests.push(request.method());
    });
    // Keep the production check on the explicitly supplied local standalone host.
    await page.route("**/*", route => {
      if (new URL(route.request().url()).origin === kernel.origin) return route.continue();
      return route.abort();
    });
    const url = new URL(force ? "/flight?ephemeris=provisional" : "/flight", base);
    const start = performance.now();
    const navigation = await page.goto(url.href, { waitUntil: "domcontentloaded" });
    assert.equal(navigation?.status(), 200);
    const phase = force ? "skipped" : ready ? null : "failed";
    const label = ready && !force ? "DE440 · " + DE440S_METADATA.revision : "fixture · ";
    await page.waitForFunction(({ label, phase }) =>
      document.querySelector("[data-testid=flight-ephemeris-source]")?.textContent?.startsWith(label) &&
      (!phase || document.querySelector("[data-testid=flight-de440-state]")?.getAttribute("data-phase") === phase),
    { label, phase }, { timeout: 60_000 });
    const sourceReadyMs = Math.round(performance.now() - start);
    const source = await page.getByTestId("flight-ephemeris-source").textContent();
    const explanation = phase ? await page.getByTestId("flight-de440-state").textContent() : null;
    if (force) {
      assert.equal(kernelRequests.length, 0);
      assert.match(explanation ?? "", /不加载 DE440/);
    } else {
      assert.ok(kernelRequests.includes("GET"), "The page did not request the mounted kernel");
      if (!ready) assert.match(explanation ?? "", /HTTP 404.*继续使用临时星历/);
    }
    results.push({ forceProvisional: force, source, phase, explanation, kernelRequests: kernelRequests.length, sourceReadyMs });
    await page.close();
  }
  console.log(JSON.stringify({ expected, browser: browser.version(), viewport: phone ? "390×844 touch" : "1100×740", status: response.status, asset, results }, null, 2));
} finally {
  await browser.close();
}
