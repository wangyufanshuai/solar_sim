/**
 * Roadmap S6 evidence (parallax layer on /flight/relativistic), headless Edge/Chromium at 1440×900.
 *
 * 1. Same-camera pairs (EV100 −6, rings off, heading α Centauri), camera aimed at Sirius's direction
 *    as seen from the Sun, fov 60°:
 *    - τ = 0 vs τ_end in the departure rest frame (β forced to 0, dev hook): parallax alone;
 *    - τ_end with the A10 camera on (β = 0.9): parallax + aberration + Doppler.
 * 2. Positions (acceptance: < 0.1°). Near-star layer only (texture and far catalogue stars off),
 *    Doppler colour off. Test stars: the 39 anchors (brightCatalogIds: the bright-catalogue stars the
 *    near-star layer replaces, each matched to the table row nearest its catalogue direction as seen
 *    from the Sun), α Centauri A and the Sun. Exposure per star: EV100 = −6 − log2(10^0.4) · (V − 0.5)
 *    for V > 0.5 (rest-frame V from the ship), so every star reaches the image level of a V = 0.5 star
 *    at EV100 −6. For each test star the expected observed direction is
 *    observedDirection(n, heading, β) with n = nearStarView(star, ship).dir (rest frame, scene axes)
 *    — the closed forms of nearStars.ts and relativisticCamera.ts. The camera (fov 20°) is aimed at
 *    the expected direction, the star's image centroid is measured on the canvas (sRGB bytes →
 *    linear, background = window median, weight = excess luminance, ±12 px around the brightest
 *    pixel within 40 px of the centre; both the search box and the centroid box are capped at 0.45 of
 *    the pixel distance to the nearest star in the layer no more than 3 mag fainter than the target,
 *    so a brighter neighbour is never taken for the target, e.g. Castor 1.1° from ρ Gem; neighbours
 *    closer than 0.05° are unresolved and count as part of the target's image) and turned back into a direction with the page camera's
 *    inverse projection and world matrix. Cases: τ = 0 (β = 0), τ_end with β forced to 0, τ_end
 *    with β = 0.9.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/s6-near-star-check.mts [outDir] [baseUrl]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import sharp from "sharp";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { observedDirection } = require("../../app/lib/relativisticCamera.ts") as typeof import("../../app/lib/relativisticCamera");
const { ECLIPTIC_FROM_ICRS, mul } = require("../../app/lib/skyFrame.ts") as typeof import("../../app/lib/skyFrame");
const { nearStarView, parseNearStars } = require("../../app/components/flight/nearStars.ts") as typeof import("../../app/components/flight/nearStars");
const table = require("../../app/components/flight/data/near-stars.json");
const { BRIGHT_STARS_TIER1, BRIGHT_STARS_TIER2 } = require("../../app/data/brightStarCatalog.ts") as typeof import("../../app/data/brightStarCatalog");
const { icrsUnit } = require("../../app/lib/skyFrame.ts") as typeof import("../../app/lib/skyFrame");

type V3 = [number, number, number];
const [outDir = "docs/screenshots/s6-near-stars", base = "http://127.0.0.1:3002"] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const stars = parseNearStars(table);
const star = (n: string) => stars.find((s) => s.name === n)!;
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const n = Math.hypot(...a); return [a[0] / n, a[1] / n, a[2] / n]; };
const angleDeg = (a: V3, b: V3) => (Math.atan2(Math.hypot(...cross(a, b)), dot(a, b)) * 180) / Math.PI;

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors: string[] = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(`${base}/flight/relativistic`, { waitUntil: "networkidle" });
await page.evaluate("globalThis.__name = (f) => f;");
await page.waitForFunction(() => !!(globalThis as { __relFlight?: unknown }).__relFlight, null, { timeout: 120_000 });
await page.evaluate("globalThis.__relFlight.setWorldline('to-09c')");
await page.waitForFunction("globalThis.__relFlight.worldline === 'to-09c' && globalThis.__relFlight.tauTurn === null"); // S6: the page now opens on the flip worldline; this check is for the 0 → 0.9c one
await page.waitForTimeout(6000); // sky tiers
type Hook = { setTau(t: number): void; tauEnd: number; setView(v: object): void; setDebug(d: object): void; setRings(b: boolean): void; setDoppler(b: boolean): void; setHeading(id: string): void; state(): { beta: number; heading: V3; shipPc: V3 }; camera(): { matrixWorld: number[]; projectionMatrixInverse: number[] } | null };
const hook = <T,>(f: string, ...args: unknown[]) => page.evaluate(([f, args]) => {
  const h = (globalThis as unknown as { __relFlight: Record<string, (...a: unknown[]) => unknown> }).__relFlight;
  return h[f as string]!(...(args as unknown[]));
}, [f, args] as const) as Promise<T>;
const tauEnd = await page.evaluate(() => (globalThis as unknown as { __relFlight: Hook }).__relFlight.tauEnd);
const settle = () => page.waitForTimeout(900);

await hook("setHeading", "alpha-cen");
await hook("setRings", false);
await settle();

/** yaw / pitch (deg) of the page's LookCamera that looks along scene direction t (headingBasis) */
function aim(heading: V3, t: V3) {
  const fwd = norm(heading);
  const ref: V3 = Math.abs(fwd[2]) > 0.95 ? [0, 1, 0] : [0, 0, 1];
  const right = norm(cross(fwd, ref)), up = norm(cross(right, fwd));
  return { yawDeg: (Math.atan2(dot(t, right), dot(t, fwd)) * 180) / Math.PI, pitchDeg: (Math.asin(Math.max(-1, Math.min(1, dot(t, up)))) * 180) / Math.PI };
}
const canvasShot = async (path?: string) => {
  const el = page.locator('[data-testid="rel-canvas"] canvas');
  const png = await el.screenshot(path ? { path } : {});
  return png;
};

// ---- 1. same-camera pairs ------------------------------------------------------------------
const st0 = await hook<{ heading: V3 }>("state");
const siriusSun = mul(ECLIPTIC_FROM_ICRS, nearStarView(star("Sirius"), [0, 0, 0]).dir) as V3;
await hook("setView", { ...aim(st0.heading, siriusSun), fovDeg: 60 });
await hook("setDebug", { restFrame: true, hideHud: true });
await hook("setTau", 0); await settle(); await canvasShot(`${outDir}/sirius-view-tau0.png`);
await hook("setTau", tauEnd); await settle(); await canvasShot(`${outDir}/sirius-view-end-rest-frame.png`);
await hook("setDebug", { restFrame: false }); await settle(); await canvasShot(`${outDir}/sirius-view-end-beta09.png`);
await hook("setView", { yawDeg: 180, pitchDeg: 0, fovDeg: 60 });
await hook("setDebug", { restFrame: true }); await settle(); await canvasShot(`${outDir}/rear-view-end-rest-frame.png`);

// ---- 2. positions ----------------------------------------------------------------------------
await hook("setDebug", { nearOnly: true });
await hook("setDoppler", false);
const exposure = (p: object) => page.evaluate((p) => (globalThis as unknown as { __relFlightExposure: (p: object) => void }).__relFlightExposure(p), p);
const brightAll = [...BRIGHT_STARS_TIER1, ...BRIGHT_STARS_TIER2];
const anchorOf = new Map<string, string>(); // table name → bright-catalogue id
for (const id of table.brightCatalogIds as string[]) {
  const b = brightAll.find((x) => x.id === id)!;
  const at = icrsUnit(b.raHours * 15, b.decDeg) as V3;
  const best = stars.slice(1).reduce((p, q) => (angleDeg(nearStarView(q, [0, 0, 0]).dir as V3, at) < angleDeg(nearStarView(p, [0, 0, 0]).dir as V3, at) ? q : p));
  anchorOf.set(best.name, id);
}
if (anchorOf.size !== table.brightCatalogIds.length) throw new Error(`anchors map to ${anchorOf.size} rows, expected ${table.brightCatalogIds.length}`);
const NAMES = [...anchorOf.keys(), "Alpha Centauri A", "Sol"];
type Res = { case: string; star: string; catalogId: string | null; vRest: number; ev100: number; neighbour: string | null; neighbourSepDeg: number | null; capPx: number; expectedRestDeg: number; errorDeg: number | null; peak: number; windowPx: number };
const results: Res[] = [];

async function measure(label: string, tau: number, restFrame: boolean) {
  await hook("setDebug", { restFrame });
  await hook("setTau", tau); await settle();
  const st = await hook<{ beta: number; heading: V3; shipPc: V3 }>("state");
  const beta = restFrame ? 0 : st.beta;
  for (const name of NAMES) {
    const v = nearStarView(star(name), st.shipPc);
    if (name === "Sol" && v.distancePc < 0.005) continue;
    const nRest = mul(ECLIPTIC_FROM_ICRS, v.dir) as V3;
    const nObs = beta > 0 ? (observedDirection(nRest, norm(st.heading), beta) as V3) : nRest;
    const ev100 = -6 - Math.log2(10 ** 0.4) * Math.max(0, v.vMag - 0.5);
    // nearest drawn star at most 3 mag fainter than the target, in the observed (aberrated) sky
    let nb: string | null = null, nbSep = Infinity;
    for (const o of stars) {
      if (o.name === name) continue;
      const ov = nearStarView(o, st.shipPc);
      if (ov.distancePc < 0.005 || ov.vMag > v.vMag + 3) continue;
      const oRest = mul(ECLIPTIC_FROM_ICRS, ov.dir) as V3;
      const oObs = beta > 0 ? (observedDirection(oRest, norm(st.heading), beta) as V3) : oRest;
      const sep = angleDeg(oObs, nObs);
      if (sep < 0.05) continue; // unresolved at 45 px/deg (α Cen B 0.006° from A): part of the target's image
      if (sep < nbSep) { nbSep = sep; nb = o.name; }
    }
    const capPx = Math.max(8, Math.min(40, Math.floor(0.45 * nbSep * (900 / 20))));
    await exposure({ exposureAuto: false, exposureEv100: ev100, exposureCompensation: 0 });
    await hook("setView", { ...aim(st.heading, nObs), fovDeg: 20 });
    await settle();
    const cam = await hook<{ matrixWorld: number[]; projectionMatrixInverse: number[] }>("camera");
    const png = await canvasShot();
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    const W = info.width, H = info.height, C = info.channels;
    const lin = (b: number) => { const c = b / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const L = (x: number, y: number) => { const i = (y * W + x) * C; return 0.2126 * lin(data[i]!) + 0.7152 * lin(data[i + 1]!) + 0.0722 * lin(data[i + 2]!); };
    let px = -1, py = -1, best = -1;
    for (let y = Math.floor(H / 2) - capPx; y <= H / 2 + capPx; y++) for (let x = Math.floor(W / 2) - capPx; x <= W / 2 + capPx; x++) { const l = L(x, y); if (l > best) { best = l; px = x; py = y; } }
    // background: median of a ±60 px box; centroid over a ±R box re-centred twice, R grown until the
    // excess at the box edge is < 1 % of the peak (aberration magnifies images up to ~4× behind)
    const box: number[] = [];
    for (let y = py - 60; y <= py + 60; y++) for (let x = px - 60; x <= px + 60; x++) if (x >= 0 && y >= 0 && x < W && y < H) box.push(L(x, y));
    const bg = [...box].sort((a, b) => a - b)[Math.floor(box.length / 2)]!;
    const ex = (x: number, y: number) => (x >= 0 && y >= 0 && x < W && y < H ? Math.max(0, L(x, y) - bg) : 0);
    let R = Math.min(12, capPx);
    while (R < Math.min(120, capPx)) {
      let edge = 0;
      for (let k = -R; k <= R; k++) edge = Math.max(edge, ex(px + k, py - R), ex(px + k, py + R), ex(px - R, py + k), ex(px + R, py + k));
      if (edge < 0.01 * (best - bg)) break;
      R += 6;
    }
    R = Math.min(R, Math.max(12, capPx));
    let cx = px + 0.5, cy = py + 0.5, sx = 0, sy = 0, sw = 0;
    for (let it = 0; it < 3; it++) {
      sx = 0; sy = 0; sw = 0;
      const x0 = Math.round(cx), y0 = Math.round(cy);
      for (let y = y0 - R; y <= y0 + R; y++) for (let x = x0 - R; x <= x0 + R; x++) { const w = ex(x, y); sx += w * (x + 0.5); sy += w * (y + 0.5); sw += w; }
      if (sw > 0) { cx = sx / sw; cy = sy / sw; }
    }
    let err: number | null = null;
    if (best > 0.02 && sw > 0) {
      // pixel centre → NDC → view ray → world (column-major matrices)
      const ndc = [((sx / sw) / W) * 2 - 1, 1 - ((sy / sw) / H) * 2];
      const pi = cam.projectionMatrixInverse, mw = cam.matrixWorld;
      const p = [0, 1, 2, 3].map((r) => pi[r]! * ndc[0]! + pi[4 + r]! * ndc[1]! + pi[8 + r]! * 1 + pi[12 + r]!);
      const vdir = norm([p[0]! / p[3]!, p[1]! / p[3]!, p[2]! / p[3]!]);
      const world = norm([0, 1, 2].map((r) => mw[r]! * vdir[0] + mw[4 + r]! * vdir[1] + mw[8 + r]! * vdir[2]) as V3);
      err = angleDeg(world, nObs);
    }
    results.push({ case: label, star: name, catalogId: anchorOf.get(name) ?? null, vRest: v.vMag, ev100, neighbour: nb, neighbourSepDeg: Number.isFinite(nbSep) ? nbSep : null, capPx, expectedRestDeg: angleDeg(nRest, norm(st.heading)), errorDeg: err, peak: best, windowPx: R });
  }
}
await measure("tau0 beta0", 0, false);
await measure("tauEnd rest frame (parallax only)", tauEnd, true);
await measure("tauEnd beta0.9 (parallax + aberration)", tauEnd, false);
await browser.close();

const measured = results.filter((r) => r.errorDeg !== null);
const maxErr = Math.max(...measured.map((r) => r.errorDeg!));
const report = { generated: "scripts/flight/s6-near-star-check.mts", table: { version: table.version, rows: stars.length, anchors: anchorOf.size }, acceptanceDeg: 0.1, maxErrorDeg: maxErr, pass: maxErr < 0.1 && measured.length === results.length, results, consoleErrors: errors };
writeFileSync(`${outDir}/s6-near-star-check.json`, JSON.stringify(report, null, 2) + "\n");
for (const r of results) console.log(`${r.case.padEnd(40)} ${r.star.padEnd(22)} V ${r.vRest.toFixed(2).padStart(6)} θ_rest ${r.expectedRestDeg.toFixed(2).padStart(7)}°  error ${r.errorDeg === null ? "not found" : r.errorDeg.toFixed(4) + "°"}  peak ${r.peak.toFixed(3)}  ±${r.windowPx} px`);
console.log(`max error ${maxErr.toFixed(4)}° → ${report.pass ? "PASS" : "FAIL"}; console errors: ${errors.length}`);
