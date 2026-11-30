/**
 * Roadmap F3 / C4 acceptance: overlap of the scene labels on /flight (event labels, the craft label
 * and the Sun / planet marker labels).
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/measure-label-overlap.mts <out.json> [url] [options]
 *
 * Method. After the view is set (options as in flightPage.mts), the script reads the client
 * rectangle of every visible scene label and counts the pairs whose rectangles intersect by more
 * than 0.5 px in both x and y. Labels are found by `[data-flight-label]` (the layout layer); on a
 * page without that attribute (pre-layout code) it falls back to the older drei <Html> markup: the
 * event label boxes (`span.rounded.bg-black/45`), the craft label (`div.rounded.text-fuchsia-200`)
 * and the marker labels (`div.text-sky-100/80`). A label counts as visible when it has a non-empty
 * rectangle inside the viewport and no ancestor has display:none or visibility:hidden.
 */
import { writeFileSync } from "node:fs";
import { applyFlightOptions, cameraDistanceKm, openFlight, parseFlightOptions } from "./flightPage.mts";

const { positional, options } = parseFlightOptions(process.argv.slice(2));
const [out, url = "http://localhost:3001/flight"] = positional;
if (!out) throw new Error("usage: measure-label-overlap.mts <out.json> [url] [options]");

const { browser, page } = await openFlight(url);
await applyFlightOptions(page, options);
const distanceKm = await cameraDistanceKm(page);

const result = await page.evaluate(() => {
  let els = Array.from(document.querySelectorAll<HTMLElement>("[data-flight-label]"));
  const source = els.length > 0 ? "data-flight-label" : "legacy-html";
  if (els.length === 0) {
    els = Array.from(document.querySelectorAll<HTMLElement>("span.rounded.bg-black\\/45, div.rounded.text-fuchsia-200, div.text-sky-100\\/80"));
  }
  const W = window.innerWidth, H = window.innerHeight;
  const labels = els
    .filter((el) => {
      if (el.getClientRects().length === 0) return false;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < W && r.top < H;
    })
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { text: (el.dataset.flightLabel ?? el.textContent ?? "").trim(), x: r.left, y: r.top, w: r.width, h: r.height };
    });
  const pairs: [string, string, number][] = [];
  for (let i = 0; i < labels.length; i++) {
    for (let j = i + 1; j < labels.length; j++) {
      const a = labels[i]!, b = labels[j]!;
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ox > 0.5 && oy > 0.5) pairs.push([a.text, b.text, Math.round(ox * oy)]);
    }
  }
  return { source, labels, overlappingPairs: pairs.length, pairs };
});
await browser.close();

writeFileSync(out, JSON.stringify({ url, options, cameraDistanceKm: distanceKm, ...result }, null, 2));
console.log(JSON.stringify({ cameraDistanceKm: distanceKm, source: result.source, visibleLabels: result.labels.length, overlappingPairs: result.overlappingPairs, pairs: result.pairs }));
