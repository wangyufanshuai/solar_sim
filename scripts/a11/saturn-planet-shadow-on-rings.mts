/**
 * 美 7-a acceptance: Saturn's shadow on its rings, drawn vs predicted from an ephemeris.
 *
 * Reference: the Sun vector seen from Saturn's centre from JPL Horizons (VECTORS, COMMAND 10,
 * CENTER 500@699, ecliptic J2000, TDB, geometric, 1-day steps 2000-01-01 – 2000-03-01), the file
 * scripts/a11/horizons-saturn-ring-reference.json that saturn-ring-shadow.mts fetched (Horizons
 * uses DE441 for the planets; it agrees with DE440 to metres over this window).
 *
 * Page: main scene (?dev=1&opening=0), Saturn focused through 搜索, clock paused, camera placed with
 * window.__atlasBodyViewV1 on the Sun's side of the ring plane, behind the planet's terminator so
 * the shadow on the ring is in view. Two captures at the same instant and camera: planet shadow on
 * and off (window.__atlasEclipseV1, which also drives the ring material's uPlanetShadow).
 *
 * Per CSS pixel: the ray through its centre (camera matrices from __atlasRingShadowV1) meets the
 * drawn ring plane at q (units of the display radius, normal from the probe's uEclRing). Pixels are
 * used when 1.24 ≤ |q| ≤ 2.27, the ring region optical depth there is ≥ 0.05, the ray does not meet
 * the planet sphere at all (behind the globe the ring is hidden; in front of it the thin ring lets
 * the globe through, which would dominate the ratio), is more than 2 px from the globe's projected
 * silhouette (the drawn limb is antialiased), and the off capture is not black. Prediction: the fraction of the solar
 * disc's flux (green channel of eclipseVisibility in app/lib/eclipseShadow.ts, limb-darkened
 * annuli) that reaches the point q·R_km past a sphere of Saturn's mean radius, R_km = 58 232 km —
 * the drawn globe is a sphere, so the drawn ring's shadow is that of a sphere (the real planet's
 * flattening, 0.098, is not modelled). Predicted mask: visible fraction < 0.5. Measured mask: the
 * on/off luminance ratio (sRGB decoded to linear; approximation: tone mapping not inverted) < 0.5.
 * Reported: IoU, boundary distances measured → predicted (median, p90, p99, max, px; and the count
 * farther than 1.5 px, i.e. not touching a predicted boundary pixel), the predicted penumbra
 * width in px, the on/off ratio where the predicted visible fraction is ≥ 0.999 (should be 1),
 * for the reference Sun vector and for the page's own uniform uEclSun.
 *
 * Other reference windows: REF=<file> reads another file of the same format, written by
 *   REF=<file> npx tsx scripts/a11/saturn-planet-shadow-on-rings.mts --fetch <start> <stop>
 * (Horizons VECTORS as above; raw text kept in output/a11-horizons/; with RAW=<that text file> the
 * text is parsed again instead of fetched). Other dates on the page: EPOCH=<UTC> opens the page at
 * Codex's dev start epoch (`/?epoch=`, `next dev` only, docs/handoff/initial-epoch.md), which starts
 * paused at that instant.
 *
 * Run: BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/a11/saturn-planet-shadow-on-rings.mts <label> [outDir]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { eclipseVisibility, ringTau } = require("../../app/lib/eclipseShadow") as typeof import("../../app/lib/eclipseShadow");

type V = [number, number, number];
const label = process.argv[2] ?? "shot";
const outDir = process.argv[3] ?? "docs/screenshots/m7a-ring-planet-shadow";
const EPOCH = process.env.EPOCH ?? null;
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3002") + "/?dev=1&opening=0" + (EPOCH ? `&epoch=${EPOCH}` : "");
const SUN_R_KM = 695_700;
const D = Math.PI / 180;
mkdirSync(outDir, { recursive: true });

const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V): V => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

const REF_PATH = process.env.REF ?? "scripts/a11/horizons-saturn-ring-reference.json";
if (process.argv[2] === "--fetch") {
  // Horizons VECTORS, Sun (10) from Saturn's centre (500@699), ecliptic J2000, TDB, geometric, 1 d
  const [, , , start, stop] = process.argv;
  const q = new URLSearchParams({ format: "text", OBJ_DATA: "'NO'", START_TIME: `'${start}'`, STOP_TIME: `'${stop}'`, STEP_SIZE: "'1 d'", CSV_FORMAT: "'YES'", COMMAND: "'10'", CENTER: "'500@699'", EPHEM_TYPE: "'VECTORS'", REF_PLANE: "'ECLIPTIC'", REF_SYSTEM: "'J2000'", VEC_TABLE: "'1'", VEC_CORR: "'NONE'", OUT_UNITS: "'KM-S'", TIME_TYPE: "'TDB'" });
  let text: string;
  if (process.env.RAW) text = readFileSync(process.env.RAW, "utf8"); // raw Horizons text already on disk
  else {
    const res = await fetch(`https://ssd.jpl.nasa.gov/api/horizons.api?${q}`);
    text = await res.text();
    if (!res.ok || !text.includes("$$SOE")) throw new Error(`Horizons: HTTP ${res.status}\n${text.slice(0, 600)}`);
    mkdirSync("output/a11-horizons", { recursive: true });
    writeFileSync(`output/a11-horizons/horizons-10-wrt-699-1d-${start}.txt`, text);
  }
  if (!text.includes("$$SOE")) throw new Error("no $$SOE in the Horizons text");
  const got = process.env.RAW ? `parsed from ${process.env.RAW.split(/[\\/]/).pop()}` : `fetched ${new Date().toISOString().slice(0, 10)}`;
  const out = { source: `JPL Horizons API: VECTORS COMMAND 10 CENTER 500@699 ecliptic J2000 TDB geometric; 1 d steps ${start} to ${stop}; ${got}`, definition: "see header of scripts/a11/saturn-planet-shadow-on-rings.mts", jd: [] as number[], sunKm: [] as V[] };
  for (const line of text.slice(text.indexOf("$$SOE") + 5, text.indexOf("$$EOE")).split("\n")) {
    const c = line.split(",").map((x) => x.trim());
    if (c.length < 5 || !c[0]) continue;
    out.jd.push(Number(c[0]));
    out.sunKm.push([Number(c[2]), Number(c[3]), Number(c[4])]);
  }
  writeFileSync(REF_PATH, JSON.stringify(out) + "\n");
  console.log(`${out.jd.length} rows -> ${REF_PATH}`);
  process.exit(0);
}
const ref = JSON.parse(readFileSync(REF_PATH, "utf8")) as { jd: number[]; sunKm: V[] };
function refSun(jd: number): V {
  const k = Math.max(0, Math.min(ref.jd.length - 2, Math.floor(jd - ref.jd[0]!)));
  const f = (jd - ref.jd[k]!) / (ref.jd[k + 1]! - ref.jd[k]!);
  if (f < -1e-9 || f > 1 + 1e-9) throw new Error(`JD ${jd} outside the reference window`);
  const a = ref.sunKm[k]!, b = ref.sunKm[k + 1]!;
  return [0, 1, 2].map((i) => a[i]! + f * (b[i]! - a[i]!)) as V; // linear: Saturn moves 0.03°/day
}

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1200 } });
await page.addInitScript("globalThis.__name = (f) => f;");
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 120_000 });
await page.waitForTimeout(7000);
if (EPOCH) {
  // the start epoch replaces the J2000 state once DE440s has been read; wait for positions past 2001
  await page.waitForFunction(() => {
    const a = (window as unknown as { __atlasShadowAxisV1?: (id: string) => { positionsJdTdb: number | null } | null }).__atlasShadowAxisV1?.("saturn");
    return (a?.positionsJdTdb ?? 0) > 2451910;
  }, undefined, { timeout: 180_000, polling: 500 });
}
await page.getByRole("button", { name: "搜索", exact: true }).click();
await page.keyboard.type("土星");
await page.waitForTimeout(800);
const hit = await page.evaluate(() => {
  for (const el of Array.from(document.querySelectorAll("*"))) {
    if (el.children.length || el.textContent?.trim() !== "土星") continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.left < 300) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return null;
}, undefined);
if (!hit) throw new Error("no search result for 土星");
await page.mouse.click(hit.x, hit.y);
await page.waitForTimeout(500);
await page.keyboard.press("Escape").catch(() => {});
await page.waitForTimeout(4000);
await page.evaluate(() => document.querySelector<HTMLButtonElement>('button[aria-label="暂停"]')?.click());
await page.waitForTimeout(1500);

type Probe = { jdTdb: number; positionsJdTdb: number; sunKm: V; bodyRadiusKm: number; ring: number[]; centre: V; displayR: number; projInv: number[]; camWorld: number[]; size: { width: number; height: number } };
const probe = () => page.evaluate(() => (window as unknown as { __atlasRingShadowV1: (id: string) => unknown }).__atlasRingShadowV1("saturn")) as Promise<Probe | null>;

/** per CSS pixel: predicted visible fraction (−1 = pixel not used) */
function predict(p: Probe, sunKm: V): Float32Array {
  const W = p.size.width, H = p.size.height;
  const m = (e: number[], v: number[]) => [0, 1, 2, 3].map((r) => e[r]! * v[0]! + e[4 + r]! * v[1]! + e[8 + r]! * v[2]! + e[12 + r]! * v[3]!);
  const unproject = (x: number, y: number, z: number): V => { const c = m(p.camWorld, m(p.projInv, [x, y, z, 1])); return [c[0]! / c[3]!, c[1]! / c[3]!, c[2]! / c[3]!]; };
  const N = norm([p.ring[0]!, p.ring[1]!, p.ring[2]!]), C = p.centre, R = p.displayR;
  const out = new Float32Array(W * H).fill(-1);
  const globe = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const nx = ((x + 0.5) / W) * 2 - 1, ny = 1 - ((y + 0.5) / H) * 2;
    const o = unproject(nx, ny, -1), f = unproject(nx, ny, 1);
    const d = norm([f[0] - o[0], f[1] - o[1], f[2] - o[2]]);
    const oc: V = [o[0] - C[0], o[1] - C[1], o[2] - C[2]];
    const dn = dot(d, N);
    if (Math.abs(dn) < 1e-9) continue;
    const tr = -dot(oc, N) / dn;
    if (tr <= 0) continue;
    const b = dot(oc, d), disc = b * b - (dot(oc, oc) - R * R);
    // any ray that meets the globe is left out: behind the planet the ring is hidden, and in front
    // of it the thin ring lets the bright globe through, which then dominates the on/off ratio
    if (disc >= 0 && -b - Math.sqrt(disc) > 0) { globe[y * W + x] = 1; continue; }
    const q: V = [(oc[0] + tr * d[0]) / R, (oc[1] + tr * d[1]) / R, (oc[2] + tr * d[2]) / R];
    const r = Math.hypot(...q);
    if (r < 1.24 || r > 2.27 || ringTau(r) < 0.05) continue;
    const pk: V = [q[0] * p.bodyRadiusKm, q[1] * p.bodyRadiusKm, q[2] * p.bodyRadiusKm];
    out[y * W + x] = eclipseVisibility(pk, sunKm, SUN_R_KM, [{ center: [0, 0, 0], radiusKm: p.bodyRadiusKm }])[1];
  }
  // the drawn limb is antialiased: pixels within 2 px of the globe's silhouette are partly planet
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (out[y * W + x]! < 0) continue;
    search: for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const u = x + dx, v = y + dy;
      if (u >= 0 && u < W && v >= 0 && v < H && globe[v * W + u]) { out[y * W + x] = -1; break search; }
    }
  }
  return out;
}
const countShadow = (t: Float32Array) => { let n = 0; for (const v of t) if (v >= 0 && v < 0.5) n++; return n; };

let p = await probe();
if (!p) throw new Error("no __atlasRingShadowV1 for saturn");
// camera direction: `elevDeg` above the ring plane on the Sun's side, `azDeg` from the sub-solar
// direction in the ring plane (180 = straight behind the planet), `radii` display radii out
const view = (q: Probe, elevDeg: number, azDeg: number, radii: number) => {
  const N = norm([q.ring[0]!, q.ring[1]!, q.ring[2]!]), s = norm(q.sunKm);
  const side = dot(s, N) > 0 ? 1 : -1;
  const h = norm([s[0] - dot(s, N) * N[0], s[1] - dot(s, N) * N[1], s[2] - dot(s, N) * N[2]]);
  const k = cross(N, h);
  const a = azDeg * D, e = elevDeg * D * side;
  const dir = [0, 1, 2].map((i) => Math.cos(e) * (Math.cos(a) * h[i]! + Math.sin(a) * k[i]!) + Math.sin(e) * N[i]!);
  return page.evaluate(({ dir, radii }) => (window as unknown as { __atlasBodyViewV1: (id: string, d: number[], r: number) => unknown }).__atlasBodyViewV1("saturn", dir, radii), { dir, radii });
};
const views: [number, number, number][] = [[40, 135, 4.5], [30, 150, 4.5], [50, 120, 5], [25, 160, 5]];
let chosen: [number, number, number] | null = null;
for (const [e, az, rr] of views) {
  await view(p, e, az, rr);
  await page.waitForTimeout(1500);
  p = (await probe())!;
  const n = countShadow(predict(p, p.sunKm));
  console.log(`view elev ${e}° az ${az}° ${rr} radii: ${n} predicted shadow px on the ring`);
  if (n >= 400) { chosen = [e, az, rr]; break; }
}
if (!chosen) throw new Error("planet shadow on the ring not in view for any tried camera");

const setEclipses = (on: boolean) => page.evaluate((v) => (window as unknown as { __atlasEclipseV1: (id: string, on: boolean) => unknown }).__atlasEclipseV1("saturn", v), on);
await setEclipses(true);
await page.waitForTimeout(600);
const before = (await probe())!;
const onPng = await page.screenshot();
await page.screenshot({ path: `${outDir}/${label}-on.jpg`, quality: 90 });
await setEclipses(false);
await page.waitForTimeout(600);
const offPng = await page.screenshot();
if (process.env.SAVE_OFF) await page.screenshot({ path: `${outDir}/${label}-off.jpg`, quality: 90 }); // same instant and camera
await setEclipses(true);
const after = (await probe())!;
const camRel = (q: Probe) => [q.camWorld[12]! - q.centre[0], q.camWorld[13]! - q.centre[1], q.camWorld[14]! - q.centre[2]];
const camShift = Math.hypot(...camRel(before).map((v, i) => v - camRel(after)[i]!)) / after.displayR;
if (before.positionsJdTdb !== after.positionsJdTdb || camShift > 1e-4) throw new Error("positions or camera changed between the on/off captures");
p = after;

const ratio = await page.evaluate(async ({ on, off }) => {
  const load = (b64: string) => new Promise<ImageData>((res) => {
    const img = new Image();
    img.onload = () => { const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const g = c.getContext("2d")!; g.drawImage(img, 0, 0); res(g.getImageData(0, 0, img.width, img.height)); };
    img.src = `data:image/png;base64,${b64}`;
  });
  const A = await load(on), B = await load(off);
  const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const L = (d: Uint8ClampedArray, i: number) => 0.2126 * lin(d[i]!) + 0.7152 * lin(d[i + 1]!) + 0.0722 * lin(d[i + 2]!);
  const out: number[] = new Array(A.width * A.height);
  for (let i = 0; i < out.length; i++) { const b = L(B.data, 4 * i); out[i] = b > 0.003 ? L(A.data, 4 * i) / b : -1; }
  return out;
}, { on: onPng.toString("base64"), off: offPng.toString("base64") });
await browser.close();

const W = p.size.width, H = p.size.height;
function compare(pred: Float32Array) {
  const P = new Uint8Array(W * H), M = new Uint8Array(W * H), valid = new Uint8Array(W * H);
  let penumbra = 0;
  for (let i = 0; i < W * H; i++) {
    if (pred[i]! < 0 || ratio[i]! < 0) continue;
    valid[i] = 1;
    P[i] = pred[i]! < 0.5 ? 1 : 0;
    M[i] = ratio[i]! < 0.5 ? 1 : 0;
    if (pred[i]! > 0.02 && pred[i]! < 0.98) penumbra++;
  }
  let inter = 0, uni = 0, np = 0, nm = 0;
  for (let i = 0; i < W * H; i++) { if (!valid[i]) continue; if (P[i] && M[i]) inter++; if (P[i] || M[i]) uni++; np += P[i]!; nm += M[i]!; }
  const boundary = (S: Uint8Array) => { const b: number[] = []; for (let i = 0; i < W * H; i++) { if (!valid[i] || !S[i]) continue; const x = i % W; for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < W * H && valid[j] && !S[j]) { b.push(i); break; } } return b; };
  const bp = boundary(P), bm = boundary(M);
  const dists = bm.map((i) => { const x = i % W, y = (i - x) / W; let best = Infinity; for (const j of bp) { const u = j % W, v = (j - u) / W; const d2 = (u - x) ** 2 + (v - y) ** 2; if (d2 < best) best = d2; } return Math.sqrt(best); }).sort((a, b) => a - b);
  const q = (f: number) => (dists.length ? dists[Math.min(dists.length - 1, Math.floor(f * dists.length))]! : null);
  // outside the shadow (predicted visible fraction ≥ 0.999) the on/off ratio should stay 1
  const lit: number[] = [];
  for (let i = 0; i < W * H; i++) if (valid[i] && pred[i]! >= 0.999) lit.push(ratio[i]!);
  lit.sort((a, b) => a - b);
  const ql = (f: number) => (lit.length ? lit[Math.min(lit.length - 1, Math.floor(f * lit.length))]! : null);
  const litRatio = { px: lit.length, p1: ql(0.01), median: ql(0.5), p99: ql(0.99), within1Pct: lit.length ? lit.filter((r) => Math.abs(r - 1) <= 0.01).length / lit.length : null };
  return { validPx: valid.reduce((a, b) => a + b, 0), predictedPx: np, measuredPx: nm, iou: uni ? inter / uni : null, penumbraPx: penumbra, boundaryPx: { measured: bm.length, predicted: bp.length, median: q(0.5), p90: q(0.9), p99: q(0.99), max: q(1), over1Px: dists.filter((d) => d > 1.5).length }, litRatio };
}

const jd = p.positionsJdTdb;
const sRef = refSun(jd);
if (process.env.MASK_DEBUG) {
  // diagnostic image: white = both masks, red = predicted only, cyan = measured only, grey = valid
  const sharp = (await import("sharp")).default;
  const pred = predict(p, sRef), img = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    if (pred[i]! < 0 || ratio[i]! < 0) continue;
    const P = pred[i]! < 0.5, M = ratio[i]! < 0.5;
    const c = P && M ? [255, 255, 255] : P ? [255, 40, 40] : M ? [40, 220, 255] : [70, 70, 70];
    img.set(c, 3 * i);
  }
  await sharp(img, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 85 }).toFile(`${outDir}/${label}-mask-diff.jpg`);
}
const angleArcsec = (a: V, b: V) => (Math.atan2(Math.hypot(...cross(norm(a), norm(b))), dot(norm(a), norm(b))) / D) * 3600;
const result = {
  generatedAt: new Date().toISOString(),
  label,
  page: BASE,
  definition: "see header of scripts/a11/saturn-planet-shadow-on-rings.mts",
  instant: { clockJdTdb: p.jdTdb, positionsJdTdb: jd },
  pageSunVsReferenceArcsec: angleArcsec(p.sunKm, sRef),
  // B′: Sun elevation over the ring plane. Page = page Sun on the drawn ring normal (uEclRing);
  // reference = Horizons Sun on the IAU 2015 Saturn pole (RA 40.589°, Dec 83.537°, rotated to the
  // ecliptic with ε = 23.4392911°; the pole's slow precession term is omitted, an approximation)
  sunElevationDeg: (() => {
    const ra = 40.589 * D, de = 83.537 * D, e = 23.4392911 * D;
    const x = Math.cos(de) * Math.cos(ra), y = Math.cos(de) * Math.sin(ra), z = Math.sin(de);
    const iau: V = [x, y * Math.cos(e) + z * Math.sin(e), -y * Math.sin(e) + z * Math.cos(e)];
    const ring = norm([p.ring[0]!, p.ring[1]!, p.ring[2]!]);
    const el = (s: V, n: V) => Math.asin(dot(norm(s), n)) / D;
    const page = el(p.sunKm, ring), reference = el(sRef, iau);
    return { page, reference, pageMinusReference: page - reference, ringNormalVsIauPoleDeg: Math.acos(Math.min(1, Math.abs(dot(ring, iau)))) / D };
  })(),
  camera: { elevationDeg_azimuthDeg_radii: chosen, viewport: `${W}x${H}` },
  maskVsReference: compare(predict(p, sRef)),
  maskVsPageUniforms: compare(predict(p, p.sunKm)),
};
writeFileSync(`${outDir}/${label}.json`, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
