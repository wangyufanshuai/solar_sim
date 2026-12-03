/**
 * A5 leftover, clickable planet names. Same camera as a5-closeup-shots.mts: default Atlas (?dev=1&opening=0),
 * 1440×900 at DPR 1, simulation paused, 12 s settle.
 *
 * 1. Screenshot, plus each visible name label's anchor against its body's projected centre from
 *    window.__atlasBodyScreenV1 (drei Html puts the label wrapper's top-left on the projected anchor), so the
 *    reprojection error is |wrapper top-left − body centre| in CSS px.
 * 2. If the labels are buttons, click one name and record the app shell's selection attributes; then, on a fresh
 *    page, single-click the body itself and record the same attributes. The label must produce the same selection.
 * Run: ATLAS_BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/a5-label-pick-check.mts <label> [bodyId] [outDir]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "playwright";

const label = process.argv[2] ?? "shot";
const target = process.argv[3] ?? "jupiter";
const outDir = process.argv[4] ?? "docs/screenshots/a5-label-pick";
const BASE = (process.env.ATLAS_BASE_URL ?? "http://127.0.0.1:3001") + "/?dev=1&opening=0";
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  headless: !process.env.PW_HEADED,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const errors: string[] = [];

async function open(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 180_000 });
  await page.waitForFunction(() => {
    const b = document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]');
    b?.click();
    return Boolean(b) || document.querySelector('button[aria-label="播放"]');
  }, undefined, { timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(12_000);
  return page;
}

// Passed as strings: tsx's keep-names helper (__name) does not exist inside the page.
const MEASURE = `(() => {
  const probe = window.__atlasBodyScreenV1 && window.__atlasBodyScreenV1();
  const bodies = new Map((probe ? probe.bodies : []).map((b) => [b.id, b]));
  return [...document.querySelectorAll("[data-orbit-atlas-label]")].map((el) => {
    const id = el.getAttribute("data-orbit-atlas-label");
    const anchor = el.parentElement.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const body = bodies.get(id);
    const visible = getComputedStyle(el).visibility === "visible";
    return { id, tag: el.tagName.toLowerCase(), visible, text: el.textContent,
      anchor: [anchor.left, anchor.top], body: body ? [body.x, body.y] : null,
      errorPx: body ? Math.hypot(anchor.left - body.x, anchor.top - body.y) : null,
      box: [box.left, box.top, box.width, box.height] };
  });
})()`;
const SELECTION = `(() => {
  const shell = document.querySelector("[data-atlas-app-shell]");
  const attrs = {};
  // Time-varying readouts (pulse phase, command duration, easing progress) are left out of the comparison.
  for (const a of shell.attributes) if (/select|focus|passport|inspect/.test(a.name) && !/pulse|duration|progress|ease/.test(a.name)) attrs[a.name] = a.value;
  const heading = document.querySelector("[data-atlas-app-shell] aside h2, [data-atlas-app-shell] [role=dialog] h2");
  return { attrs, heading: heading ? heading.textContent : null };
})()`;
type Row = { id: string; tag: string; visible: boolean; text: string; anchor: number[]; body: number[] | null; errorPx: number | null; box: number[] };

const page = await open();
await page.screenshot({ path: `${outDir}/${label}-default.jpg`, quality: 90 });
if (process.env.PNG_DIR) await page.screenshot({ path: `${process.env.PNG_DIR}/${label}-default.png` });
const labels = (await page.evaluate(MEASURE)) as Row[];
const visible = labels.filter((r) => r.visible);
const maxErrorPx = Math.max(...visible.map((r) => r.errorPx ?? Infinity));

let viaLabel: unknown = null;
let viaBody: unknown = null;
const before = await page.evaluate(SELECTION);
const button = page.locator(`button[data-orbit-atlas-label="${target}"]`);
if (await button.count()) {
  await button.click();
  await page.waitForTimeout(6000);
  viaLabel = await page.evaluate(SELECTION);
  await page.screenshot({ path: `${outDir}/${label}-label-click.jpg`, quality: 90 });
  await page.close();
  const fresh = await open();
  const body = (labels.find((r) => r.id === target)?.body) ?? null;
  if (body) {
    await fresh.mouse.click(body[0], body[1]);
    await fresh.waitForTimeout(6000);
    viaBody = await fresh.evaluate(SELECTION);
  }
  await fresh.close();
}
const same = viaLabel !== null && JSON.stringify(viaLabel) === JSON.stringify(viaBody) && JSON.stringify(viaLabel) !== JSON.stringify(before);
const result = { target, labels, visibleCount: visible.length, maxErrorPx, before, viaLabel, viaBody, sameSelection: viaLabel === null ? null : same, errors };
writeFileSync(`${outDir}/${label}-check.json`, JSON.stringify(result, null, 1) + "\n");
console.log(JSON.stringify({ visible: visible.map((r) => `${r.id}:${r.errorPx?.toFixed(3)}`), maxErrorPx, sameSelection: result.sameSelection, viaLabel, viaBody, errors: errors.length }));
await browser.close();
