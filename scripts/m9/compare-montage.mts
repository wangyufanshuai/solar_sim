/**
 * 美 9: same-camera before/after montage from two planet-photometry.mts runs.
 * Each cell is the centre crop of the as-rendered frame (camera at 6 display radii, phase angle α,
 * other bodies hidden); rows are planets, column pairs are α with "before" left and "after" right.
 * Run: npx tsx scripts/m9/compare-montage.mts before2 after3 [alphas=5,60,90,120]
 */
import sharp from "sharp";
import { existsSync, mkdirSync } from "node:fs";

const [before, after, alphaArg] = process.argv.slice(2);
const ALPHAS = (alphaArg ?? "5,60,90,120").split(",").map(Number);
const BODIES = (process.env.BODIES ?? "mercury,venus,earth,mars,jupiter,saturn,uranus,neptune").split(",");
const SRC = "output/playwright/m9";
const OUT = "docs/screenshots/m9-photometry";
const CELL = 220; // crop of the 1200×900 frame around the disc centre (disc radius ≈ 155 px)
const CROP = 360;
const GAP = 4;
const LABEL_H = 26;

mkdirSync(OUT, { recursive: true });
const cols = ALPHAS.length * 2;
const width = cols * CELL + (cols - 1) * GAP + ALPHAS.length * GAP * 2;
const height = LABEL_H + BODIES.length * (CELL + GAP);
const layers: sharp.OverlayOptions[] = [];
const text: string[] = [];
for (const [r, id] of BODIES.entries()) {
  for (const [c, a] of ALPHAS.entries()) {
    for (const [k, label] of [before, after].entries()) {
      const f = `${SRC}/${label}-${id}-${a}-as-rendered.png`;
      const left = (c * 2 + k) * (CELL + GAP) + c * GAP * 2;
      const top = LABEL_H + r * (CELL + GAP);
      if (r === 0) text.push(`<text x="${left + CELL / 2}" y="18" fill="#bbb" font-size="14" font-family="sans-serif" text-anchor="middle">α ${a}° ${k ? "after" : "before"}</text>`);
      if (!existsSync(f)) continue;
      const input = await sharp(f).extract({ left: 600 - CROP / 2, top: 450 - CROP / 2, width: CROP, height: CROP }).resize(CELL, CELL).png().toBuffer();
      layers.push({ input, left, top });
      if (c === 0 && k === 0) text.push(`<text x="${left + 6}" y="${top + 18}" fill="#ddd" font-size="14" font-family="sans-serif">${id}</text>`);
    }
  }
}
const svg = Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${text.join("")}</svg>`);
const file = `${OUT}/compare-${before}-left-${after}-right.jpg`;
await sharp({ create: { width, height, channels: 3, background: "#000" } })
  .composite([...layers, { input: svg, left: 0, top: 0 }])
  .jpeg({ quality: 88 })
  .toFile(file);
console.log(file);
