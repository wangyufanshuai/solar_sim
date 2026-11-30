/**
 * Roadmap F2 / C1 evidence: /flight's ephemeris banner in each DE440 load outcome, one fresh browser
 * context (empty HTTP cache) per case, default camera and start instant, so the same case can be
 * shot on the code before and after a change.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/ephemeris-load-states.mts <outDir> <label> [baseUrl] [cases]
 *
 * `cases` is a comma list (default all five); code without load steps cannot show "downloading".
 *
 * Cases (the kernel request is intercepted with Playwright routes; nothing is downloaded from outside):
 *   ready          the dev route serves the kernel unchanged
 *   downloading    the same, with the download throttled to 3 MB/s (CDP), shot at about 9 MB;
 *                  the banner's load steps are recorded until DE440 is shown
 *   http-error     the route answers 404 with the dev route's JSON error body
 *   hash-mismatch  the route answers 32,726,016 zero bytes (right length, wrong SHA-256)
 *   provisional    ?ephemeris=provisional
 *
 * Writes <label>-<case>.png and <label>-ephemeris-states.json (banner text, load-step timeline in
 * ms from navigation; Node-side 50 ms sampling, so steps shorter than that may be missed).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";

const [outDir, label, base = "http://127.0.0.1:3002", caseList = "ready,downloading,http-error,hash-mismatch,provisional"] = process.argv.slice(2);
const cases = new Set(caseList.split(","));
if (!outDir || !label) throw new Error("usage: ephemeris-load-states.mts <outDir> <label> [baseUrl]");
mkdirSync(outDir, { recursive: true });

const KERNEL = "**/api/ephemeris/de440s";
const DE440_BYTES = 32_726_016;

type Probe = { source: string; phase: string | null; text: string };
const probe = (page: Page) =>
  page.evaluate((): Probe => ({
    source: document.querySelector("[data-testid=flight-ephemeris-source]")?.textContent ?? "",
    phase: (document.querySelector("[data-testid=flight-de440-state]") as HTMLElement | null)?.dataset.phase ?? null,
    text: document.querySelector("[data-testid=flight-provenance]")?.textContent ?? "",
  }));

/** settled: DE440 shown, or the provisional banner names a failure or the page parameter */
const settled = (p: Probe) => p.source.startsWith("DE440") || /未加载|加载失败|ephemeris=provisional/.test(p.text);

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"],
});
const results: Record<string, unknown> = {};

async function shoot(name: string, setup: (page: Page) => Promise<void>, path = "/flight", during?: (page: Page) => Promise<unknown>) {
  if (!cases.has(name)) return;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await setup(page);
  // banner timeline, sampled from Node every 50 ms (an init script would be compiled by tsx with
  // helpers the page does not have) until the case is settled and, for "downloading", DE440 is shown
  const steps: { ms: number; phase: string | null; source: string }[] = [];
  let sampling = true;
  const t0 = Date.now();
  const sampler = (async () => {
    while (sampling) {
      const p = await probe(page).catch(() => null);
      const last = steps.at(-1);
      if (p && (!last || last.phase !== p.phase || last.source !== p.source)) steps.push({ ms: Date.now() - t0, phase: p.phase, source: p.source });
      await new Promise((r) => setTimeout(r, 50));
    }
  })();
  await page.goto(base + path, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-testid=flight-provenance]", { timeout: 120_000 });
  const extra = during ? await during(page) : undefined;
  if (!during) {
    await page.waitForFunction(() => {
      const src = document.querySelector("[data-testid=flight-ephemeris-source]")?.textContent ?? "";
      const text = document.querySelector("[data-testid=flight-provenance]")?.textContent ?? "";
      return src.startsWith("DE440") || /未加载|加载失败|ephemeris=provisional/.test(text);
    }, undefined, { timeout: 120_000 });
    await page.waitForTimeout(3000); // textures
  }
  const p = await probe(page);
  await page.screenshot({ path: join(outDir, `${label}-${name}.png`) });
  if (during) {
    await page.waitForFunction(() => (document.querySelector("[data-testid=flight-ephemeris-source]")?.textContent ?? "").startsWith("DE440"), undefined, { timeout: 120_000 });
  }
  sampling = false;
  await sampler;
  results[name] = { atShot: p, settled: settled(p), steps, ...(extra ? { extra } : {}) };
  console.log(name, JSON.stringify(p));
  await context.close();
}

await shoot("ready", async () => {});
await shoot("downloading", async (page) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: 3_000_000, uploadThroughput: -1 });
}, "/flight", async (page) => {
  await page.waitForFunction(() => {
    const t = document.querySelector("[data-testid=flight-de440-state]")?.textContent ?? "";
    const m = /下载中 ([\d.]+) \//.exec(t);
    return m !== null && Number(m[1]) >= 9;
  }, undefined, { timeout: 120_000 });
  return null;
});
await shoot("http-error", async (page) => {
  await page.route(KERNEL, (r) => r.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "SOLAR_SIM_EPHEMERIS_DIR is not set" }) }));
});
await shoot("hash-mismatch", async (page) => {
  await page.route(KERNEL, (r) => r.fulfill({ status: 200, contentType: "application/octet-stream", body: Buffer.alloc(DE440_BYTES) }));
});
await shoot("provisional", async () => {}, "/flight?ephemeris=provisional");

writeFileSync(join(outDir, `${label}-ephemeris-states.json`), JSON.stringify(results, null, 2));
await browser.close();
