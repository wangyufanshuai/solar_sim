/**
 * Roadmap S6 step 3 evidence: arrival at Proxima on the Codex flip worldline (/flight/relativistic),
 * headless Edge/Chromium at 1440×900.
 *
 * 1. Photometry (acceptance: |ΔV| < 0.05 mag against the Codex reference V = 0.55699423 at 0.01 pc).
 *    Departure rest frame (β forced to 0), near-star layer only, Doppler colour off, camera aimed at
 *    the star's rest-frame direction (nearStarView), fov 10°. The linear scene radiance is read from the
 *    HDR buffer before the exposure pass (dev hook __atlasLinearV1), so tone mapping, the diffraction
 *    PSF pass and 8-bit quantisation do not enter. Rec.709 luminance Y of every pixel in a square
 *    window, minus the median of the window's outer ring (background), times the pixel's solid angle
 *    Ω_px = (1 + x² + y²)^(−3/2) / f² (x, y in units of the focal length f in pixels), summed:
 *    E_meas. The star colour has unit luminance, so E_meas is the star's illuminance in scene units and
 *    V_meas = −2.5 log10(E_meas / starSceneIlluminance(0)).
 *    Cases: 0.01 pc (point source; the reference value), 0.05 AU (resolved disc, radius 0.82°), and
 *    0.05 AU with the sky backdrop drawn (the disc must cover it, not be painted over).
 * 2. Same-camera views (forward, fov 60°, fixed EV100, HUD hidden): departure, turnaround in the ship
 *    frame, 0.01 pc rest frame vs ship frame; and 0.05 AU with auto exposure.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/s6-arrival-check.mts [outDir] [baseUrl]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { ECLIPTIC_FROM_ICRS, mul } = require("../../app/lib/skyFrame.ts") as typeof import("../../app/lib/skyFrame");
const { starSceneIlluminance } = require("../../app/lib/skyPhotometry.ts") as typeof import("../../app/lib/skyPhotometry");
const { nearStarView, parseNearStars, starDisc, PARSEC_M } = require("../../app/components/flight/nearStars.ts") as typeof import("../../app/components/flight/nearStars");
const { R_SUN_M } = require("../../app/components/flight/localWorldline.ts") as typeof import("../../app/components/flight/localWorldline");
const table = require("../../app/components/flight/data/near-stars.json");

type V3 = [number, number, number];
const [outDir = "docs/screenshots/s6-arrival", base = "http://127.0.0.1:3002"] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const REFERENCE_V_001PC = 0.5569942274370767; // docs/handoff/s6-proxima-worldline.json, arrival camera
const AU_M = 1.495978707e11;
const proxima = parseNearStars(table).find((s) => s.name === "Proxima Centauri")!;
const radiusPc = (0.1542 * R_SUN_M) / PARSEC_M;
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const n = Math.hypot(...a); return [a[0] / n, a[1] / n, a[2] / n]; };

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors: string[] = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(`${base}/flight/relativistic`, { waitUntil: "networkidle" });
await page.evaluate("globalThis.__name = (f) => f;");
await page.waitForFunction(() => !!(globalThis as { __relFlight?: unknown }).__relFlight, null, { timeout: 120_000 });
await page.waitForTimeout(6000); // sky tiers
const hook = <T,>(f: string, ...args: unknown[]) => page.evaluate(([f, args]) => {
  const h = (globalThis as unknown as { __relFlight: Record<string, unknown> }).__relFlight;
  const v = h[f as string];
  return typeof v === "function" ? (v as (...a: unknown[]) => unknown)(...(args as unknown[])) : v;
}, [f, args] as const) as Promise<T>;
const exposure = (p: object) => page.evaluate((p) => (globalThis as unknown as { __relFlightExposure: (p: object) => void }).__relFlightExposure(p), p);
const settle = () => page.waitForTimeout(900);

await hook("setWorldline", "proxima");
await hook("setHeading", "proxima");
await hook("setRings", false);
await settle();
const tauEnd = await hook<number>("tauEnd");
const tauTurn = await hook<number>("tauTurn");
const tau001 = await hook<number>("tauAtRemaining", 0.01 * PARSEC_M);
const tau005au = await hook<number>("tauAtRemaining", 0.05 * AU_M);

/** yaw / pitch (deg) of the page's LookCamera that looks along scene direction t (headingBasis) */
function aim(heading: V3, t: V3) {
  const fwd = norm(heading);
  const ref: V3 = Math.abs(fwd[2]) > 0.95 ? [0, 1, 0] : [0, 0, 1];
  const right = norm(cross(fwd, ref)), up = norm(cross(right, fwd));
  return { yawDeg: (Math.atan2(dot(t, right), dot(t, fwd)) * 180) / Math.PI, pitchDeg: (Math.asin(Math.max(-1, Math.min(1, dot(t, up)))) * 180) / Math.PI };
}
type Linear = { rect: [number, number, number, number]; width: number; height: number; float: boolean; data: number[] };
const linear = (rect: [number, number, number, number]) =>
  page.evaluate((rect) => (globalThis as unknown as { __atlasLinearV1: (r: number[]) => Promise<Linear> }).__atlasLinearV1(rect), rect);

// ---- 1. photometry ---------------------------------------------------------------------------
await hook("setDebug", { restFrame: true, nearOnly: true, hideHud: true });
await hook("setDoppler", false);
type Phot = { case: string; tau: number; distancePc: number; angularRadiusDeg: number; drawnAs: string; vExpected: number; vMeasured: number; deltaMag: number; windowPx: number; backgroundY: number; float: boolean };
const phot: Phot[] = [];
async function photometry(label: string, tau: number, nearOnly = true) {
  await hook("setDebug", { nearOnly });
  // switching the backdrop back on reloads its textures; 0.9 s was not always enough on a cold dev
  // server (the full-sky case once read an all-zero buffer)
  if (!nearOnly) await page.waitForTimeout(4000);
  await hook("setTau", tau); await settle();
  const st = await hook<{ heading: V3; shipPc: V3 }>("state");
  const v = nearStarView(proxima, st.shipPc);
  const disc = starDisc(v.distancePc, radiusPc);
  await hook("setView", { ...aim(st.heading, mul(ECLIPTIC_FROM_ICRS, v.dir) as V3), fovDeg: 10 });
  await settle();
  const cam = await hook<{ fov: number }>("camera");
  const probe = await linear([0, 0, 1, 1]);
  const W = probe.width, H = probe.height;
  const f = H / 2 / Math.tan((cam.fov * Math.PI) / 360); // focal length in buffer pixels (vertical fov)
  const half = Math.max(24, Math.ceil(1.3 * f * Math.tan(disc.angularRadiusRad)));
  const x0 = Math.round(W / 2) - half, y0 = Math.round(H / 2) - half, n = 2 * half;
  const r = await linear([x0, y0, n, n]);
  const Y = (i: number) => 0.2126 * r.data[4 * i]! + 0.7152 * r.data[4 * i + 1]! + 0.0722 * r.data[4 * i + 2]!;
  const ring: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (Math.max(Math.abs(i + 0.5 - half), Math.abs(j + 0.5 - half)) > 0.9 * half) ring.push(Y(j * n + i));
  const bg = ring.sort((a, b) => a - b)[Math.floor(ring.length / 2)]!;
  let E = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (x0 + i + 0.5 - W / 2) / f, y = (y0 + j + 0.5 - H / 2) / f;
    E += (Y(j * n + i) - bg) * (1 + x * x + y * y) ** -1.5 / (f * f);
  }
  const vMeasured = -2.5 * Math.log10(E / starSceneIlluminance(0));
  phot.push({
    case: label, tau, distancePc: v.distancePc, angularRadiusDeg: (disc.angularRadiusRad * 180) / Math.PI,
    drawnAs: disc.angularRadiusRad >= (0.2 * Math.PI) / 180 ? "disc" : "point", vExpected: v.vMag, vMeasured,
    deltaMag: vMeasured - v.vMag, windowPx: n, backgroundY: bg, float: r.float,
  });
}
await photometry("0.01 pc", tau001);
await photometry("0.05 AU", tau005au);
// the disc must also be drawn over the sky backdrop (texture + far catalogue), whose median is subtracted
await photometry("0.05 AU, full sky", tau005au, false);

// ---- 2. same-camera views ---------------------------------------------------------------------
const canvasShot = (path: string) => page.locator('[data-testid="rel-canvas"] canvas').screenshot({ path });
// the exposure hook lives in the HUD: set it while the HUD is shown (the optics keep it once hidden)
await hook("setDebug", { nearOnly: false, hideHud: false }); await settle();
await exposure({ exposureAuto: false, exposureEv100: -6, exposureCompensation: 0 }); await settle();
await hook("setDebug", { hideHud: true });
await hook("setDoppler", true);
await hook("setView", { yawDeg: 0, pitchDeg: 0, fovDeg: 60 });
const shots: [string, number, boolean][] = [
  ["forward-departure.png", 0, false],
  ["forward-turnaround-ship.png", tauTurn, false],
  ["forward-001pc-rest-frame.png", tau001, true],
  ["forward-001pc-ship.png", tau001, false],
];
for (const [file, tau, rest] of shots) {
  await hook("setDebug", { restFrame: rest });
  await hook("setTau", tau); await settle(); await canvasShot(`${outDir}/${file}`);
}
await hook("setDebug", { restFrame: false, hideHud: false }); await settle();
await exposure({ exposureAuto: true }); await settle();
await hook("setDebug", { hideHud: true });
await hook("setTau", tau005au); await page.waitForTimeout(4000); await canvasShot(`${outDir}/forward-005au-auto-exposure.png`);
await browser.close();

const ref = phot.find((p) => p.case === "0.01 pc")!;
const report = {
  generated: "scripts/flight/s6-arrival-check.mts", acceptanceMag: 0.05,
  reference: { source: "docs/handoff/s6-proxima-worldline.json", vAt001pc: REFERENCE_V_001PC, layerVExpectedMinusReference: ref.vExpected - REFERENCE_V_001PC },
  worldline: { tauEnd, tauTurn, tau001, tau005au },
  photometry: phot,
  pass: phot.every((p) => p.float && Math.abs(p.deltaMag) < 0.05) && Math.abs(ref.vMeasured - REFERENCE_V_001PC) < 0.05,
  consoleErrors: errors,
};
writeFileSync(`${outDir}/s6-arrival-check.json`, JSON.stringify(report, null, 2) + "\n");
for (const p of phot) console.log(`${p.case.padEnd(8)} r ${p.distancePc.toExponential(4)} pc  θ ${p.angularRadiusDeg.toFixed(4)}° (${p.drawnAs})  V exp ${p.vExpected.toFixed(4)}  meas ${p.vMeasured.toFixed(4)}  Δ ${p.deltaMag.toFixed(4)}  window ${p.windowPx} px  bg ${p.backgroundY.toExponential(2)}  float ${p.float}`);
console.log(`0.01 pc vs Codex reference ${REFERENCE_V_001PC}: Δ ${(ref.vMeasured - REFERENCE_V_001PC).toFixed(4)} → ${report.pass ? "PASS" : "FAIL"}; console errors: ${errors.length}`);
