/**
 * Roadmap X5/X6 evidence for /fiction/timeline (TimelineView.tsx).
 *
 *   PW_CHANNEL=msedge npx tsx scripts/fiction/x5x6-timeline-check.mts [baseUrl] [outDir]
 *
 * 1. Readout parity: for each dataset, at every event time, every event time ± 1e-6 yr, the midpoint
 *    of each gap between distinct event times and a 1/4-year grid on the window, the page's SHA-256
 *    of readoutText(timelineReadout(timeline, t)) must equal Node's, where Node builds the timeline
 *    with Codex's own loaders (the strict replay). Where a digest differs the page's text is fetched
 *    and compared leaf by leaf (compareWithinUlp): keys, strings, booleans and array lengths must be
 *    identical; differing numbers must be within four ulps. The page's legacy replay fallback
 *    must stay unused so the sweep exercises the shared replay loader in both runtimes.
 * 2. DOM: at every whole year, the civilization and probe card fields must equal the page's
 *    formatters applied to Node's readout.
 * 3. Geometry: every site, probe and body marker's cx/cy is inverted through the panel's plan
 *    projection and compared with Node's position; the error is reported in light-years / AU and in
 *    rendered pixels.
 * 4. Screenshots: the X6 dataset at both launches, both flips and both arrivals, and the three
 *    datasets at t = 12.5, from one viewport (1440 × 1460), composited into jpgs.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium, type Page } from "playwright";
import sharp from "sharp";
import type { FictionTimeline } from "../../app/lib/fiction/sim/fictionTimeline";

const require = createRequire(import.meta.url);
const { loadFictionTimeline } = require("../../app/lib/fiction/sim/fictionTimeline.ts") as typeof import("../../app/lib/fiction/sim/fictionTimeline");
const { loadFictionProbeTimeline } = require("../../app/lib/fiction/sim/fictionProbeReplay.ts") as typeof import("../../app/lib/fiction/sim/fictionProbeReplay");
const D = require("../../app/components/fiction/timelineDisplay.ts") as typeof import("../../app/components/fiction/timelineDisplay");

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const base = args[0] ?? "http://127.0.0.1:3002";
const outDir = args[1] ?? "docs/screenshots/x5x6-timeline";
mkdirSync(outDir, { recursive: true });
const VIEW = { width: 1440, height: 1460 };
const MAX_READOUT_ULPS = 4;
// same viewBox sizes as TimelineView.tsx
const MAP = { w: 600, h: 260, pad: 14 }, SYS = { w: 560, h: 330, pad: 18, grow: 4 }, INSET = { w: 230, pad: 10 };

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const timelines: Record<string, FictionTimeline> = {
  probes: await loadFictionProbeTimeline(),
  scripted: await loadFictionTimeline(),
  recorded: await loadFictionTimeline({ mode: "recorded-model" }),
};

function checkTimes(tl: FictionTimeline): number[] {
  const { startJulianYears: t0, endJulianYears: t1 } = tl.window;
  const ev = [...new Set(tl.events.map((e) => e.elapsedJulianYears))].sort((a, b) => a - b);
  const set = new Set<number>();
  for (const t of ev) for (const d of [-1e-6, 0, 1e-6]) set.add(t + d);
  for (let i = 1; i < ev.length; i++) set.add((ev[i - 1]! + ev[i]!) / 2);
  for (const s of tl.snapshots) set.add(s.timeJulianYears);
  for (let t = t0; t <= t1; t += 0.25) set.add(t);
  return [...set].filter((t) => t >= t0 && t <= t1).sort((a, b) => a - b);
}

type DomSample = {
  civ: Record<string, Record<string, string>>;
  probe: Record<string, Record<string, string>>;
  markers: { kind: "site" | "probe" | "body" | "inset"; id: string; cx: number; cy: number }[];
  svgPx: Record<string, number>;
};

async function pageSweep(page: Page, dataset: string, times: number[], domAt: Set<number>) {
  return page.evaluate(async ({ dataset, times, domAt }) => {
    const hook = window.__fictionTimeline!;
    await hook.setDataset(dataset as never);
    const out: { t: number; sha256: string; dom?: DomSample }[] = [];
    const fields = (el: Element) => Object.fromEntries([...el.querySelectorAll("[data-field]")].map((f) => [(f as HTMLElement).dataset.field!, f.textContent ?? ""]));
    for (const t of times) {
      await hook.setTime(t);
      const { sha256 } = await hook.readout();
      let dom: DomSample | undefined;
      if (domAt.includes(t)) {
        const civ: DomSample["civ"] = {}, probe: DomSample["probe"] = {};
        document.querySelectorAll("[data-civ]").forEach((a) => { civ[(a as HTMLElement).dataset.civ!] = fields(a); });
        document.querySelectorAll("[data-probe-card]").forEach((a) => { probe[(a as HTMLElement).dataset.probeCard!] = fields(a); });
        const markers: DomSample["markers"] = [];
        for (const [kind, attr] of [["site", "data-site"], ["probe", "data-probe"], ["body", "data-body"], ["inset", "data-body-inset"]] as const) {
          document.querySelectorAll(`circle[${attr}]`).forEach((c) => markers.push({
            kind, id: c.getAttribute(attr)!, cx: Number(c.getAttribute("cx")), cy: Number(c.getAttribute("cy")),
          }));
        }
        const svgPx: Record<string, number> = {};
        for (const id of ["interstellar-svg", "system-svg", "inset-svg"]) {
          const s = document.querySelector(`[data-testid=${id}]`) as SVGSVGElement;
          svgPx[id] = s.getBoundingClientRect().width / s.viewBox.baseVal.width;
        }
        dom = { civ, probe, markers, svgPx };
      }
      out.push({ t, sha256, dom });
    }
    return { out, drift: hook.drift, loadMs: hook.loadMs };
  }, { dataset, times, domAt: [...domAt] });
}

function expectedDom(tl: FictionTimeline, t: number) {
  const { frame, delivered } = D.timelineReadout(tl, t);
  const civ: Record<string, Record<string, string>> = {};
  for (const site of tl.sites) {
    const st = frame.snapshot.states.find((s) => s.id === site.id);
    if (!st) continue;
    const got = delivered[site.id] ?? [];
    const f: Record<string, string> = {
      energy: D.fmtResource(st.energy), water: D.fmtResource(st.water),
      delivered: got.length ? got.map(D.signalKey).join("、") : "—",
    };
    const ruling = frame.decisions.find((d) => d.civilizationId === site.id);
    if (ruling) f.ruling = (ruling.outcome === "accepted" ? "✓" : "✗") + D.rulingText(ruling);
    civ[site.id] = f;
  }
  const probe: Record<string, Record<string, string>> = {};
  for (const flight of tl.probeFlights) {
    const s = frame.probes.find((p) => p.probeId === flight.probeId);
    probe[flight.probeId] = s ? {
      phase: D.PHASE_NAMES[s.phase], beta: D.fmtBeta(s.beta), coordinate: D.fmtSpan(s.coordinateTimeS),
      proper: D.fmtSpan(s.properTimeS), distance: `${D.probeDistanceLy(flight, s.positionLy).toFixed(4)} 光年`, mass: D.fmtSci(s.massKg, "kg"),
    } : {};
  }
  return { civ, probe, frame };
}

/** Invert each marker through its panel's plan and compare with Node's position. */
function markerErrors(tl: FictionTimeline, trails: ReturnType<typeof D.sampleTrails>, t: number, dom: DomSample) {
  const { frame } = D.timelineReadout(tl, t);
  const map = D.planProjector(D.INTERSTELLAR_BOUNDS, MAP.w, MAP.h, MAP.pad);
  const sys = D.planProjector(D.grow(trails.systemBounds, SYS.grow), SYS.w, SYS.h, SYS.pad);
  const R = trails.planetRelMaxAu * 1.2;
  const inset = D.planProjector({ minX: -R, minY: -R, maxX: R, maxY: R }, INSET.w, INSET.w, INSET.pad);
  const pos = new Map<string, readonly number[]>(frame.orbit.states.map((s) => [s.id, s.posAu]));
  const host = pos.get(trails.hostId)!, planet = pos.get(trails.planetId)!;
  const expected = (kind: string, id: string): readonly number[] | undefined => {
    if (kind === "site") return tl.sites.find((s) => s.id === id)?.positionLy;
    if (kind === "probe") return frame.probes.find((p) => p.probeId === id)?.positionLy;
    if (kind === "body") return pos.get(id);
    return [planet[0]! - host[0]!, planet[1]! - host[1]!];
  };
  const panel = { site: [map, "interstellar-svg"], probe: [map, "interstellar-svg"], body: [sys, "system-svg"], inset: [inset, "inset-svg"] } as const;
  const errs: { kind: string; id: string; err: number; px: number }[] = [];
  for (const m of dom.markers) {
    const [plan, svg] = panel[m.kind];
    const e = expected(m.kind, m.id);
    assert.ok(e, `no Node position for ${m.kind} ${m.id} at t=${t}`);
    const u = (m.cx - plan.x(0)) / plan.scale, v = (plan.y(0) - m.cy) / plan.scale;
    const err = Math.hypot(u - e[0]!, v - e[1]!);
    errs.push({ kind: m.kind, id: m.id, err, px: err * plan.scale * dom.svgPx[svg]! });
  }
  const expectedCount = tl.sites.length + frame.probes.length + tl.bodies.filter((b) => b.kind === "star" || b.kind === "planet").length + 1;
  assert.equal(dom.markers.length, expectedCount, `marker count at t=${t}`);
  return errs;
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const page = await browser.newPage({ viewport: VIEW });
// tsx (esbuild keepNames) wraps named arrows in page.evaluate bodies with __name(...)
await page.addInitScript("globalThis.__name = (f) => f");
const pageErrors: string[] = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") pageErrors.push("console: " + m.text()); });
await page.goto(`${base}/fiction/timeline`, { waitUntil: "domcontentloaded", timeout: 300_000 });
await page.waitForSelector("main[data-status=ready]", { timeout: 300_000 });
const userAgent = await page.evaluate(() => navigator.userAgent);

const report: Record<string, unknown> = {};
for (const [id, tl] of Object.entries(timelines)) {
  const times = checkTimes(tl);
  const whole = new Set(times.filter((t) => Number.isInteger(t)));
  const t0 = Date.now();
  const { out, drift, loadMs } = await pageSweep(page, id, times, whole);
  assert.equal(drift ?? null, null, `${id}: timeline used its legacy replay fallback`);
  const sweepMs = Date.now() - t0;
  const trails = D.sampleTrails(tl);
  let identical = 0, maxUlp = 0;
  const ulpTimes: { t: number; leaves: number; maxUlp: number; paths: string[] }[] = [];
  const domMismatch: string[] = [];
  const markerErr: { err: number; px: number }[] = [];
  for (const r of out) {
    const nodeText = D.readoutText(D.timelineReadout(tl, r.t));
    if (sha(nodeText) === r.sha256) identical++;
    else {
      await page.evaluate((t) => window.__fictionTimeline!.setTime(t), r.t);
      const pageText = await page.evaluate(() => window.__fictionTimeline!.text());
      const leaves = D.compareWithinUlp(JSON.parse(nodeText), JSON.parse(pageText), Infinity);
      assert.ok(leaves, `${id} t=${r.t}: readout structure or a non-numeric field differs`);
      const m = Math.max(...leaves.map((l) => l.ulp));
      assert.ok(m <= MAX_READOUT_ULPS, `${id} t=${r.t}: readout drift ${m} ulps exceeds ${MAX_READOUT_ULPS}`);
      maxUlp = Math.max(maxUlp, m);
      ulpTimes.push({ t: r.t, leaves: leaves.length, maxUlp: m, paths: [...new Set(leaves.map((l) => l.path.replace(/\.\d+\./g, ".*.")))] });
    }
    if (r.dom) {
      const exp = expectedDom(tl, r.t);
      for (const [site, f] of Object.entries(exp.civ)) for (const [k, v] of Object.entries(f)) {
        if (r.dom.civ[site]?.[k] !== v) domMismatch.push(`t=${r.t} ${site}.${k}: page "${r.dom.civ[site]?.[k]}" node "${v}"`);
      }
      for (const [p, f] of Object.entries(exp.probe)) for (const [k, v] of Object.entries(f)) {
        if (r.dom.probe[p]?.[k] !== v) domMismatch.push(`t=${r.t} ${p}.${k}: page "${r.dom.probe[p]?.[k]}" node "${v}"`);
      }
      markerErr.push(...markerErrors(tl, trails, r.t, r.dom));
    }
  }
  const maxMarker = markerErr.reduce((a, e) => (e.err > a.err ? e : a), { err: 0, px: 0 });
  report[id] = {
    events: tl.events.length, times: times.length, identical, ulpOnly: ulpTimes.length, maxUlp,
    ulpPaths: [...new Set(ulpTimes.flatMap((u) => u.paths))],
    ulpTimesSample: ulpTimes.slice(0, 5).map(({ t, leaves, maxUlp }) => ({ t, leaves, maxUlp })),
    domTimes: whole.size, domMismatches: domMismatch,
    markers: markerErr.length, markerMaxErr: maxMarker.err, markerMaxErrPx: maxMarker.px,
    pageLoadMs: loadMs, sweepMs, engineReplayDrift: drift,
  };
  console.log(`${id}: ${identical}/${times.length} identical, ${ulpTimes.length} within ${maxUlp} ulp; DOM ${domMismatch.length} mismatches over ${whole.size} times; markers max ${maxMarker.px.toExponential(2)} px`);
  for (const m of domMismatch.slice(0, 8)) console.log("  " + m);
  assert.equal(domMismatch.length, 0, `${id}: DOM fields differ from Node`);
  assert.ok(maxMarker.px < 0.5, `${id}: marker off by ${maxMarker.px} px`);
}

// screenshots: one viewport, one camera
const shots: { file: string; dataset: string; t: number; label: string }[] = [];
const pulse = timelines.probes.probeFlights.find((f) => f.propulsion === "nuclear-pulse")!;
const sail = timelines.probes.probeFlights.find((f) => f.propulsion === "light-sail")!;
const midpoint = (f: { launchAtJulianYears: number; arrivalAtJulianYears: number }) => (f.launchAtJulianYears + f.arrivalAtJulianYears) / 2;
for (const [t, label] of [
  [pulse.launchAtJulianYears, "pulse-launch"], [sail.launchAtJulianYears, "sail-launch"], [midpoint(sail), "sail-flip"],
  [midpoint(pulse), "pulse-flip"], [sail.arrivalAtJulianYears, "sail-arrival"], [pulse.arrivalAtJulianYears, "pulse-arrival"],
] as const) shots.push({ file: `probes-${label}.png`, dataset: "probes", t, label });
for (const d of ["probes", "scripted", "recorded"]) shots.push({ file: `dataset-${d}.png`, dataset: d, t: 12.5, label: `${d} t=12.5` });
for (const s of shots) {
  await page.evaluate(async ({ dataset, t }) => { await window.__fictionTimeline!.setDataset(dataset as never); await window.__fictionTimeline!.setTime(t); }, s);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${outDir}/${s.file}` });
}
async function grid(files: string[], cols: number, out: string) {
  const tiles = await Promise.all(files.map((f) => sharp(`${outDir}/${f}`).resize(VIEW.width / 2).toBuffer()));
  const th = (await sharp(tiles[0]!).metadata()).height!;
  await sharp({ create: { width: cols * VIEW.width / 2, height: Math.ceil(files.length / cols) * th, channels: 3, background: "#000" } })
    .composite(tiles.map((input, k) => ({ input, left: (k % cols) * VIEW.width / 2, top: Math.floor(k / cols) * th })))
    .jpeg({ quality: 82 }).toFile(`${outDir}/${out}`);
}
await grid(shots.filter((s) => s.dataset === "probes" && s.t !== 12.5).map((s) => s.file), 2, "x6-probe-milestones.jpg");
await grid(shots.filter((s) => s.file.startsWith("dataset-")).map((s) => s.file), 3, "x5x6-datasets-t12.5.jpg");

await browser.close();
writeFileSync(`${outDir}/check.json`, JSON.stringify({
  date: new Date().toISOString(), base, userAgent, node: process.version, viewport: VIEW, datasets: report,
  screenshots: shots.map(({ file, dataset, t, label }) => ({ file, dataset, t, label })), pageErrors,
}, null, 2) + "\n");
assert.deepEqual(pageErrors, [], "page errors");
console.log(`wrote ${outDir}/check.json`);
