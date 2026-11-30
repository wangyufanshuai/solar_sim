/**
 * C11: X1-v before / after Codex moved 游瞳's outer orbit from a_out = 55 AU to 64 AU (49df08bf).
 *
 * 1. HUD quantities from both integrated replays at the screenshot time t = 0.5 yr (and min / max over
 *    the two-year window): 旱海–游瞳 distance, 游瞳–inner-binary barycentre distance (mass-weighted
 *    with the bodies' massSolar, as the page does), and the 游瞳 irradiance the replay stores. The
 *    "before" replay is read from Git (`git show <beforeRev>:<fixture>`), the "after" one from the
 *    working tree. The naive expectations 64/55 (distance) and (55/64)² (irradiance) only hold if
 *    the orbital phase and eccentricity were unchanged, so the ratios are reported, not asserted.
 * 2. The live page's HUD (after) is read at t = 0.5 and compared with the values computed here.
 * 3. Same-camera montage: x1v-hourglass-check.mts writes system / heng / planet shots of the integrated
 *    replay with fixed camera dir + distance; the 55 AU set is a copy taken before the merge.
 *
 *   PW_CHANNEL=msedge npx tsx scripts/fiction/x1v-orbit-compare.mts <beforeRev> [beforeShots] [afterShots] [outDir] [baseUrl]
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import sharp from "sharp";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { sampleFictionReplay } = require("../../app/lib/fiction/sim/fictionReplay.ts") as typeof import("../../app/lib/fiction/sim/fictionReplay");
type Replay = import("../../app/lib/fiction/sim/fictionReplayContract").FictionReplay;
type Sample = ReturnType<typeof sampleFictionReplay>;

const [beforeRev, beforeShots = "output/playwright/x1v-55au", afterShots = "output/playwright/x1v", outDir = "docs/handoff/screenshots/x1v", base = "http://127.0.0.1:3002"] = process.argv.slice(2);
if (!beforeRev) throw new Error("usage: x1v-orbit-compare.mts <beforeRev> [beforeShots] [afterShots] [outDir] [baseUrl]");
mkdirSync(outDir, { recursive: true });
const FIXTURE = "app/lib/fiction/fixtures/hourglass-trajectory.json";
const before = JSON.parse(execFileSync("git", ["show", `${beforeRev}:${FIXTURE}`], { encoding: "utf8", maxBuffer: 1 << 28 })) as Replay;
const after = JSON.parse(readFileSync(FIXTURE, "utf8")) as Replay;
const T = 0.5;
const PLANET = "fiction:planet/hanhai", HENG = "fiction:star/heng", BANHUO = "fiction:star/banhuo", YOUTONG = "fiction:star/youtong";

const pos = (s: Sample | Replay["samples"][number], id: string) => s.states.find((x) => x.id === id)!.posAu;
const d = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
const quantities = (r: Replay, s: Sample | Replay["samples"][number]) => {
  const m = (id: string) => { const b = r.bodies.find((x) => x.id === id)!; return "massSolar" in b ? (b.massSolar as number) : 0; };
  const mh = m(HENG), mb = m(BANHUO), ph = pos(s, HENG), pb = pos(s, BANHUO);
  const bary = [0, 1, 2].map((i) => (mh * ph[i]! + mb * pb[i]!) / (mh + mb));
  const light = s.planetEnvironment!.lights.find((l) => l.starId === YOUTONG)!;
  return { planetYoutongAu: d(pos(s, PLANET), pos(s, YOUTONG)), youtongBinaryAu: d(pos(s, YOUTONG), bary), youtongIrradianceWm2: light.irradianceWm2 };
};
const summary = (r: Replay) => {
  const all = r.samples.map((s) => quantities(r, s));
  const range = (k: keyof (typeof all)[number]) => ({ min: Math.min(...all.map((q) => q[k])), max: Math.max(...all.map((q) => q[k])) });
  return { atT: quantities(r, sampleFictionReplay(r, T)), window: { planetYoutongAu: range("planetYoutongAu"), youtongBinaryAu: range("youtongBinaryAu"), youtongIrradianceWm2: range("youtongIrradianceWm2") } };
};
const b = summary(before), a = summary(after);
const ratios = {
  planetYoutongAu: a.atT.planetYoutongAu / b.atT.planetYoutongAu,
  youtongBinaryAu: a.atT.youtongBinaryAu / b.atT.youtongBinaryAu,
  youtongIrradianceWm2: a.atT.youtongIrradianceWm2 / b.atT.youtongIrradianceWm2,
  naiveDistance: 64 / 55, naiveIrradiance: (55 / 64) ** 2,
  // irradiance ∝ 1/r² from the same star, so this is 1 when the replay's E and its positions agree
  inverseSquareConsistency: (a.atT.youtongIrradianceWm2 / b.atT.youtongIrradianceWm2) * (a.atT.planetYoutongAu / b.atT.planetYoutongAu) ** 2,
};

// 2: the live page after the merge
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript("globalThis.__name = (f) => f;");
await page.goto(`${base}/fiction/hourglass?scenario=hourglass&view=planet`, { waitUntil: "networkidle" });
await page.waitForFunction("!!globalThis.__fiction && globalThis.__fiction.ready()", undefined, { timeout: 120_000 });
await page.evaluate(`globalThis.__fiction.setT(${T})`);
await page.waitForTimeout(500);
const distText = (await page.getByTestId("fiction-distances").innerText()).replace(/\s+/g, " ");
const lightText = (await page.getByTestId("fiction-lights").innerText()).replace(/\s+/g, " ");
await browser.close();
const num = (re: RegExp, s: string) => { const m = re.exec(s); return m ? Number(m[1]) : NaN; };
const hud = {
  distances: distText, lights: lightText,
  planetYoutongAu: num(/旱海–游瞳\s*([\d.]+)\s*AU/, distText),
  youtongBinaryAu: num(/游瞳–内双星质心\s*([\d.]+)\s*AU/, distText),
  youtongIrradianceWm2: num(/游瞳[^W]*?([\d.]+e[-+]\d+|[\d.]+)\s*W\/m²/, lightText),
};
const hudOk = Math.abs(hud.planetYoutongAu - a.atT.planetYoutongAu) <= 5e-5 && Math.abs(hud.youtongBinaryAu - a.atT.youtongBinaryAu) <= 5e-4
  && Math.abs(hud.youtongIrradianceWm2 / a.atT.youtongIrradianceWm2 - 1) <= 5e-3;

// 3: montage
const W = 560, H = 350, GAP = 4, LABEL = 24;
const cells = (["system", "heng", "planet"] as const).flatMap((v) => {
  const name = { system: "三星全景", heng: "衡附近", planet: "旱海近景" }[v];
  return [{ src: `${beforeShots}/${v}-integrated.png`, label: `${name} · a_out = 55 AU（before）` }, { src: `${afterShots}/${v}-integrated.png`, label: `${name} · a_out = 64 AU（after）` }];
});
const layers: sharp.OverlayOptions[] = [], text: string[] = [];
for (const [i, c] of cells.entries()) {
  const left = (i % 2) * (W + GAP), top = Math.floor(i / 2) * (H + LABEL + GAP);
  layers.push({ input: await sharp(c.src).resize(W, H).png().toBuffer(), left, top: top + LABEL });
  text.push(`<text x="${left + 6}" y="${top + 17}" fill="#ddd" font-size="14" font-family="sans-serif">${c.label}</text>`);
}
const width = 2 * W + GAP, height = 3 * (H + LABEL + GAP);
const montage = `${outDir}/x1v-55au-vs-64au.jpg`;
await sharp({ create: { width, height, channels: 3, background: "#000" } })
  .composite([...layers, { input: Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${text.join("")}</svg>`), left: 0, top: 0 }])
  .jpeg({ quality: 86 }).toFile(montage);

const result = { generatedAt: new Date().toISOString(), beforeRev, t: T, before: b, after: a, ratios, hud: { ...hud, ok: hudOk }, montage };
writeFileSync(`${outDir}/x1v-55au-vs-64au.json`, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ before: b.atT, after: a.atT, ratios, hudOk }, null, 2));
if (!hudOk) process.exitCode = 1;
