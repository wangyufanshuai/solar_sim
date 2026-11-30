/**
 * 美 7 / A11 acceptance: the shadow of Saturn's rings on Saturn, against an ephemeris.
 *
 * Reference (JPL Horizons API, read only; `--fetch` queries it and keeps the raw text in
 * output/a11-horizons/, the parsed values go to scripts/a11/horizons-saturn-ring-reference.json):
 *   - VECTORS, COMMAND 10 (Sun), CENTER 500@699 (Saturn), ecliptic J2000, TDB, geometric, 1-day
 *     steps 2000-01-01 – 2000-03-01: the Sun direction seen from Saturn's centre, ŝ_ref.
 *   - OBSERVER, COMMAND 699, CENTER 500@399, quantity 15 (SunSub-LAT), TT: the planetodetic
 *     latitude φd of the centre of Saturn's disc seen from the Sun (Horizons' footnote; apparent,
 *     i.e. with light time and aberration, about 0.002° here, not removed). The planetocentric
 *     angle of the Sun above the ring plane is B' = atan((b/a)² tan φd), b/a = 54 364 / 60 268
 *     (IAU radii, the ellipsoid Horizons describes for Saturn).
 *   - Ring-plane normal N_ref: the IAU 2015 pole of Saturn (α0 = 40.589° − 0.036° T,
 *     δ0 = 83.537° − 0.004° T, T in Julian centuries TDB from J2000) rotated from ICRF equatorial
 *     to the ecliptic J2000 axes with ε = 84 381.448″, computed here independently of
 *     app/lib/bodyPoles.ts (which uses the constant J2000 pole).
 * TT and TDB are treated as the same scale (they differ by < 2 ms).
 *
 * Check 1 — solar elevation above the ring plane, B' = asin(ŝ·N):
 *   a) reference self-check: asin(ŝ_ref·N_ref) vs Horizons' B' (pole model and frame);
 *   b) the page: the shader's own inputs at the captured instant (uEclSun, uEclRing from
 *      window.__atlasRingShadowV1, AtlasBodyScreenProbe) vs Horizons' B' at the positions' JD,
 *      plus the angle between the page's ŝ and ŝ_ref, and between its N and N_ref.
 *
 * Check 2 — drawn shadow vs predicted shadow. Main scene (?dev=1&opening=0), Saturn focused
 * through 搜索, clock paused, camera placed with window.__atlasBodyViewV1 on the shadowed side of the
 * ring plane (first of a few elevations / azimuths giving ≥ 400 predicted shadow pixels).
 * Captures with eclipses on and off at the same instant (same camera). For each CSS pixel a ray
 * through its centre (camera projectionMatrixInverse and matrixWorld from the probe) meets the
 * display sphere at n (unit direction from the centre; the eclipse shader maps fragments to the
 * physical sphere by direction). Pixels are used when the ray reaches the sphere without first
 * crossing the ring annulus (1.0–2.4 radii, so the ring mesh does not cover them) and the point
 * is lit (n·ŝ > 0.05). Predicted transmission T = exp(−τ(r)/|ŝ·N|), r = |n + t ŝ| with
 * t = −(n·N)/(ŝ·N) > 0 (the sunward ray meets the ring plane), τ(r) from
 * app/lib/saturnRingOptics.ts (the app's own ring-region optical depths; this check tests where
 * the shadow falls, not the τ values). Predicted mask: T < 0.5. Measured mask: the luminance
 * ratio on/off (sRGB decoded to linear, approximation: the tone mapping is not inverted) below 0.6.
 * Two predictions: from the reference (ŝ_ref at the positions' JD, N_ref) — the total error
 * against the ephemeris — and from the page's own uniforms — the rendering error alone.
 * Reported: IoU, centroid offset (px) and the distance from each measured boundary pixel to the
 * nearest predicted boundary pixel (median, p90, px). Pixel → km uses the eclipse radius uEclBodyR / (display radius in px
 * at the disc centre) (approximation: ignores foreshortening).
 *
 * Run: BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/a11/saturn-ring-shadow.mts [--fetch] [outDir]
 * Writes <outDir>/saturn-ring-shadow.json (default docs/handoff/screenshots/m7-ring) and on/off PNGs.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { SATURN_RING_REGIONS } = require("../../app/lib/saturnRingOptics") as typeof import("../../app/lib/saturnRingOptics");

type V = [number, number, number];
const args = process.argv.slice(2);
const fetchRef = args.includes("--fetch");
const outDir = args.find((a) => !a.startsWith("--")) ?? "docs/handoff/screenshots/m7-ring";
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3002") + "/?dev=1&opening=0";
const REF_PATH = "scripts/a11/horizons-saturn-ring-reference.json";
const RAW_DIR = "output/a11-horizons";
const START = "2000-01-01", STOP = "2000-03-01";
const B_OVER_A = 54_364 / 60_268;
const EPS = (84_381.448 / 3600) * (Math.PI / 180);
const D = Math.PI / 180;
mkdirSync(outDir, { recursive: true });

const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V): V => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
const angleArcsec = (a: V, b: V) => { const c = norm(a), d = norm(b); const x: V = [c[1] * d[2] - c[2] * d[1], c[2] * d[0] - c[0] * d[2], c[0] * d[1] - c[1] * d[0]]; return (Math.atan2(Math.hypot(...x), dot(c, d)) / D) * 3600; };

/** IAU 2015 pole of Saturn in ecliptic J2000 axes at JD (TDB) */
function poleRef(jd: number): V {
  const T = (jd - 2451545) / 36525;
  const a = (40.589 - 0.036 * T) * D, d = (83.537 - 0.004 * T) * D;
  const x = Math.cos(d) * Math.cos(a), y = Math.cos(d) * Math.sin(a), z = Math.sin(d);
  return [x, y * Math.cos(EPS) + z * Math.sin(EPS), -y * Math.sin(EPS) + z * Math.cos(EPS)];
}

type Ref = { jd: number[]; sunKm: V[]; subSolarLatDetic: number[] };
async function horizons(params: Record<string, string>, raw: string): Promise<string> {
  const q = new URLSearchParams({ format: "text", OBJ_DATA: "'NO'", START_TIME: `'${START}'`, STOP_TIME: `'${STOP}'`, STEP_SIZE: "'1 d'", CSV_FORMAT: "'YES'", ...params });
  const res = await fetch(`https://ssd.jpl.nasa.gov/api/horizons.api?${q}`);
  if (!res.ok) throw new Error(`Horizons: HTTP ${res.status}`);
  const text = await res.text();
  if (!text.includes("$$SOE")) throw new Error(`Horizons: no data\n${text.slice(0, 600)}`);
  writeFileSync(`${RAW_DIR}/${raw}`, text);
  return text.slice(text.indexOf("$$SOE") + 5, text.indexOf("$$EOE"));
}
let ref: Ref;
if (fetchRef) {
  mkdirSync(RAW_DIR, { recursive: true });
  const vec = await horizons({ COMMAND: "'10'", CENTER: "'500@699'", EPHEM_TYPE: "'VECTORS'", REF_PLANE: "'ECLIPTIC'", REF_SYSTEM: "'J2000'", VEC_TABLE: "'1'", VEC_CORR: "'NONE'", OUT_UNITS: "'KM-S'", TIME_TYPE: "'TDB'" }, "horizons-10-wrt-699-1d.txt");
  const obs = await horizons({ COMMAND: "'699'", CENTER: "'500@399'", EPHEM_TYPE: "'OBSERVER'", QUANTITIES: "'15'", TIME_TYPE: "'TT'" }, "horizons-699-sunsub-1d.txt");
  ref = { jd: [], sunKm: [], subSolarLatDetic: [] };
  for (const line of vec.split("\n")) {
    const c = line.split(",").map((x) => x.trim());
    if (c.length < 5 || !c[0]) continue;
    ref.jd.push(Number(c[0]));
    ref.sunKm.push([Number(c[2]), Number(c[3]), Number(c[4])]);
  }
  for (const line of obs.split("\n")) {
    const c = line.split(",").map((x) => x.trim());
    // columns: date, solar-presence flag, lunar-presence flag, SunSub-LON, SunSub-LAT
    if (c.length < 5 || !c[0]) continue;
    ref.subSolarLatDetic.push(Number(c[4]));
  }
  if (ref.jd.length !== ref.subSolarLatDetic.length) throw new Error(`Horizons rows differ: ${ref.jd.length} vs ${ref.subSolarLatDetic.length}`);
  writeFileSync(REF_PATH, JSON.stringify({
    source: `JPL Horizons API: VECTORS COMMAND 10 CENTER 500@699 ecliptic J2000 TDB geometric; OBSERVER COMMAND 699 CENTER 500@399 quantity 15 (SunSub-LAT, planetodetic) TT; 1 d steps ${START} to ${STOP}; fetched ${new Date().toISOString().slice(0, 10)}`,
    definition: "see header of scripts/a11/saturn-ring-shadow.mts",
    ...ref,
  }, null, 1) + "\n");
} else {
  ref = JSON.parse(readFileSync(REF_PATH, "utf8")) as Ref;
}
const bPrimeRef = (latDeticDeg: number) => Math.atan(B_OVER_A * B_OVER_A * Math.tan(latDeticDeg * D)) / D;
function refAt(jd: number): { sun: V; bPrime: number } {
  const k = Math.max(0, Math.min(ref.jd.length - 2, Math.floor(jd - ref.jd[0]!)));
  const f = (jd - ref.jd[k]!) / (ref.jd[k + 1]! - ref.jd[k]!);
  if (f < -1e-9 || f > 1 + 1e-9) throw new Error(`JD ${jd} outside the reference window`);
  const a = ref.sunKm[k]!, b = ref.sunKm[k + 1]!;
  const sun = [0, 1, 2].map((i) => a[i]! + f * (b[i]! - a[i]!)) as V; // linear: Saturn moves 0.03°/day, error ~1e-7 rad
  return { sun, bPrime: bPrimeRef(ref.subSolarLatDetic[k]! + f * (ref.subSolarLatDetic[k + 1]! - ref.subSolarLatDetic[k]!)) };
}

// check 1a: reference self-consistency over the window
const selfCheck = ref.jd.map((jd, k) => {
  const s = norm(ref.sunKm[k]!);
  return Math.asin(dot(s, poleRef(jd))) / D - bPrimeRef(ref.subSolarLatDetic[k]!);
});
const selfWorstDeg = Math.max(...selfCheck.map(Math.abs));
console.log(`reference self-check: asin(ŝ·N_IAU) − B'(Horizons), worst ${(selfWorstDeg * 3600).toFixed(1)}″ over ${selfCheck.length} days`);

// --- page -------------------------------------------------------------------------------------
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage({ viewport: { width: 2560, height: 1600 } }); // large canvas: the focus camera fixes the disc at ~12 % of the height
await page.addInitScript("globalThis.__name = (f) => f;"); // tsx keepNames wrapper
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.locator("[data-atlas-app-shell]").waitFor({ timeout: 120_000 });
await page.waitForTimeout(7000);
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

type Geo = { sun: V; normal: V };
type MaskArgs = { p: Probe; geo: Geo; regions: [number, number, number][] };
/** predicted transmission per CSS pixel (−1: not used); runs in the page on plain arrays */
const predictInPage = (a: MaskArgs) => page.evaluate(({ p, geo, regions }) => {
  const W = p.size.width, H = p.size.height;
  const m = (e: number[], v: number[]) => [0, 1, 2, 3].map((r) => e[r]! * v[0]! + e[4 + r]! * v[1]! + e[8 + r]! * v[2]! + e[12 + r]! * v[3]!);
  const unproject = (x: number, y: number, z: number) => { const c = m(p.camWorld, m(p.projInv, [x, y, z, 1])); return [c[0]! / c[3]!, c[1]! / c[3]!, c[2]! / c[3]!]; };
  const sl = Math.hypot(...geo.sun), s = geo.sun.map((v) => v / sl);
  const N = geo.normal, C = p.centre, R = p.displayR;
  const sn = s[0]! * N[0] + s[1]! * N[1] + s[2]! * N[2];
  const tau = (r: number) => { for (const [r0, r1, t] of regions) if (r >= r0 && r < r1) return t; return 0; };
  const out = new Float32Array(W * H).fill(-1);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const nx = ((x + 0.5) / W) * 2 - 1, ny = 1 - ((y + 0.5) / H) * 2;
    const o = unproject(nx, ny, -1), f = unproject(nx, ny, 1);
    let d = [f[0]! - o[0]!, f[1]! - o[1]!, f[2]! - o[2]!];
    const dl = Math.hypot(d[0]!, d[1]!, d[2]!); d = d.map((v) => v / dl);
    const oc = [o[0]! - C[0], o[1]! - C[1], o[2]! - C[2]];
    const b = oc[0]! * d[0]! + oc[1]! * d[1]! + oc[2]! * d[2]!;
    const disc = b * b - (oc[0]! ** 2 + oc[1]! ** 2 + oc[2]! ** 2 - R * R);
    if (disc < 0) continue;
    const t = -b - Math.sqrt(disc);
    if (t <= 0) continue;
    // ring mesh in front of the sphere point? (ray meets the ring plane inside the annulus first)
    const dn = d[0]! * N[0] + d[1]! * N[1] + d[2]! * N[2];
    if (Math.abs(dn) > 1e-9) {
      const tr = -(oc[0]! * N[0] + oc[1]! * N[1] + oc[2]! * N[2]) / dn;
      if (tr > 0 && tr < t) {
        const q = [oc[0]! + tr * d[0]!, oc[1]! + tr * d[1]!, oc[2]! + tr * d[2]!];
        const rr = Math.hypot(q[0]!, q[1]!, q[2]!) / R;
        if (rr >= 1.0 && rr <= 2.4) continue;
      }
    }
    const n = [(oc[0]! + t * d[0]!) / R, (oc[1]! + t * d[1]!) / R, (oc[2]! + t * d[2]!) / R];
    if (n[0]! * s[0]! + n[1]! * s[1]! + n[2]! * s[2]! <= 0.05) continue;
    let T = 1;
    if (Math.abs(sn) > 1e-6) {
      const tt = -(n[0]! * N[0] + n[1]! * N[1] + n[2]! * N[2]) / sn;
      if (tt > 0) T = Math.exp(-tau(Math.hypot(n[0]! + tt * s[0]!, n[1]! + tt * s[1]!, n[2]! + tt * s[2]!)) / Math.abs(sn));
    }
    out[y * W + x] = T;
  }
  return Array.from(out);
}, a);

const regions = SATURN_RING_REGIONS.map(([r0, r1, t]) => [r0, r1, t] as [number, number, number]);
let p = await probe();
if (!p) throw new Error("no __atlasRingShadowV1 for saturn");
const countShadow = (t: number[]) => t.filter((v) => v >= 0 && v < 0.5).length;
const pageGeo = (q: Probe): Geo => ({ sun: q.sunKm, normal: [q.ring[0]!, q.ring[1]!, q.ring[2]!] });
// camera on the side of the ring plane the shadow is on (the Sun's opposite side), `elevDeg` above
// or below the ring plane, `azDeg` from the sub-solar meridian, `radii` display radii from the centre
// (the orbit controls may clamp the distance; the probe reports the camera actually used)
const view = (q: Probe, elevDeg: number, azDeg: number, radii: number) => {
  const N = norm([q.ring[0]!, q.ring[1]!, q.ring[2]!]), s = norm(q.sunKm);
  const side = dot(s, N) < 0 ? 1 : -1; // shadow hemisphere: opposite the Sun's side of the ring plane
  const h = norm([s[0] - dot(s, N) * N[0], s[1] - dot(s, N) * N[1], s[2] - dot(s, N) * N[2]]);
  const k: V = [N[1] * h[2] - N[2] * h[1], N[2] * h[0] - N[0] * h[2], N[0] * h[1] - N[1] * h[0]];
  const a = azDeg * D, e = elevDeg * D * side;
  const dir = [0, 1, 2].map((i) => Math.cos(e) * (Math.cos(a) * h[i]! + Math.sin(a) * k[i]!) + Math.sin(e) * N[i]!);
  return page.evaluate(({ dir, radii }) => (window as unknown as { __atlasBodyViewV1: (id: string, d: number[], r: number) => unknown }).__atlasBodyViewV1("saturn", dir, radii), { dir, radii });
};
const views: [number, number, number][] = [[35, 30, 5], [50, 30, 5], [25, -30, 5], [60, 0, 6]];
let chosenView: [number, number, number] | null = null;
for (const [e, az, rr] of views) {
  const placed = await view(p, e, az, rr);
  console.log(`camera placed: ${JSON.stringify(placed)}`);
  await page.waitForTimeout(1500);
  p = (await probe())!;
  const n = countShadow(await predictInPage({ p, geo: pageGeo(p), regions }));
  console.log(`view elev ${e}° az ${az}° ${rr} radii: ${n} predicted shadow px, display radius ${p.displayR.toFixed(3)}`);
  if (n >= 400) { chosenView = [e, az, rr]; break; }
}
if (!chosenView) throw new Error("ring shadow not on screen for any tried camera");

const setEclipses = (on: boolean) => page.evaluate((v) => (window as unknown as { __atlasEclipseV1: (id: string, on: boolean) => unknown }).__atlasEclipseV1("saturn", v), on);
await setEclipses(true);
await page.waitForTimeout(600);
const before = (await probe())!;
const onPng = await page.screenshot({ path: `${outDir}/saturn-ring-shadow-on.png` });
await setEclipses(false);
await page.waitForTimeout(600);
const offPng = await page.screenshot({ path: `${outDir}/saturn-ring-shadow-off.png` });
await setEclipses(true);
const after = (await probe())!;
await page.waitForTimeout(200);
// camera relative to Saturn's centre (the floating origin may shift world coordinates between frames)
const camRel = (q: Probe) => [q.camWorld[12]! - q.centre[0], q.camWorld[13]! - q.centre[1], q.camWorld[14]! - q.centre[2]];
const camShift = Math.hypot(...camRel(before).map((v, i) => v - camRel(after)[i]!)) / after.displayR;
const rotShift = Math.max(...[0, 1, 2, 4, 5, 6, 8, 9, 10].map((i) => Math.abs(before.camWorld[i]! - after.camWorld[i]!)));
console.log(`on/off captures: positions JD ${before.positionsJdTdb} / ${after.positionsJdTdb}, camera moved ${camShift.toExponential(2)} radii, rotation Δ ${rotShift.toExponential(2)}`);
if (before.positionsJdTdb !== after.positionsJdTdb || camShift > 1e-4 || rotShift > 1e-5) throw new Error("positions or camera changed between the on/off captures");
p = after;

// measured ratio on/off in linear light (sRGB decode of luminance)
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
  for (let i = 0; i < out.length; i++) { const b = L(B.data, 4 * i); out[i] = b > 0.01 ? L(A.data, 4 * i) / b : -1; }
  return out;
}, { on: onPng.toString("base64"), off: offPng.toString("base64") });

const W = p.size.width, H = p.size.height;
function compare(pred: number[]) {
  const P = new Uint8Array(W * H), M = new Uint8Array(W * H), valid = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    if (pred[i]! < 0 || ratio[i]! < 0) continue;
    valid[i] = 1;
    P[i] = pred[i]! < 0.5 ? 1 : 0;
    M[i] = ratio[i]! < 0.6 ? 1 : 0;
  }
  let inter = 0, uni = 0;
  const pc = [0, 0, 0], mc = [0, 0, 0];
  for (let i = 0; i < W * H; i++) {
    if (!valid[i]) continue;
    if (P[i] && M[i]) inter++;
    if (P[i] || M[i]) uni++;
    const x = i % W, y = (i - x) / W;
    if (P[i]) { pc[0]! += x; pc[1]! += y; pc[2]!++; }
    if (M[i]) { mc[0]! += x; mc[1]! += y; mc[2]!++; }
  }
  const boundary = (S: Uint8Array) => { const b: number[] = []; for (let i = 0; i < W * H; i++) { if (!valid[i] || !S[i]) continue; const x = i % W; for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < W * H && valid[j] && !S[j]) { b.push(i); break; } } return b; };
  const bp = boundary(P), bm = boundary(M);
  const dists = bm.map((i) => { const x = i % W, y = (i - x) / W; let best = Infinity; for (const j of bp) { const u = j % W, v = (j - u) / W; const d2 = (u - x) ** 2 + (v - y) ** 2; if (d2 < best) best = d2; } return Math.sqrt(best); }).sort((a, b) => a - b);
  const q = (f: number) => (dists.length ? dists[Math.min(dists.length - 1, Math.floor(f * dists.length))]! : null);
  return {
    validPx: valid.reduce((a, b) => a + b, 0), predictedPx: pc[2], measuredPx: mc[2],
    iou: uni ? inter / uni : null,
    centroidOffsetPx: pc[2] && mc[2] ? Math.hypot(pc[0]! / pc[2]! - mc[0]! / mc[2]!, pc[1]! / pc[2]! - mc[1]! / mc[2]!) : null,
    boundaryPx: { measured: bm.length, predicted: bp.length, median: q(0.5), p90: q(0.9) },
  };
}

const jd = p.positionsJdTdb;
const r = refAt(jd);
const Nref = poleRef(jd);
const pageS = norm(p.sunKm), pageN = norm([p.ring[0]!, p.ring[1]!, p.ring[2]!]);
const bPage = Math.asin(dot(pageS, pageN)) / D;
const bRefVec = Math.asin(dot(norm(r.sun), Nref)) / D;
const fromRef = compare(await predictInPage({ p, geo: { sun: r.sun, normal: Nref }, regions }));
const fromPage = compare(await predictInPage({ p, geo: pageGeo(p), regions }));
await browser.close();

// scale at the disc centre: display radius in px
const centrePx = (() => {
  const e = p.camWorld; // camera world → view: invert rigid transform
  const c = p.centre, t = [e[12]!, e[13]!, e[14]!];
  const rel = [c[0] - t[0]!, c[1] - t[1]!, c[2] - t[2]!];
  const zv = -(rel[0]! * e[8]! + rel[1]! * e[9]! + rel[2]! * e[10]!); // distance along the view axis
  const fy = 1 / p.projInv[5]!; // projectionMatrixInverse[5] = tan(fov/2)
  return (p.displayR / zv) * fy * (H / 2);
})();
const kmPerPx = p.bodyRadiusKm / centrePx;
const result = {
  generatedAt: new Date().toISOString(),
  page: BASE,
  definition: "see header of scripts/a11/saturn-ring-shadow.mts",
  instant: { clockJdTdb: p.jdTdb, positionsJdTdb: jd },
  bPrimeDeg: {
    horizons: r.bPrime,
    referenceVectorsAndIauPole: bRefVec,
    page: bPage,
    pageMinusHorizonsArcsec: (bPage - r.bPrime) * 3600,
    referenceSelfCheckWorstArcsec: selfWorstDeg * 3600,
  },
  pageVsReference: { sunDirectionArcsec: angleArcsec(pageS, r.sun), ringNormalArcsec: angleArcsec(pageN, Nref) },
  camera: { elevationDeg_azimuthDeg_radii: chosenView, saturnRadiusPx: centrePx, kmPerPx },
  maskVsReference: fromRef,
  maskVsPageUniforms: fromPage,
};
writeFileSync(`${outDir}/saturn-ring-shadow.json`, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
