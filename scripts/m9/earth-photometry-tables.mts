/**
 * 美 9 (Earth, Venus): the constants app/lib/planetPhotometry.ts embeds for the overview's Earth.
 *
 * 1. Earth composite albedo by latitude. The overview draws Earth as the day map with a cloud layer
 *    of uniform reflectance (sRGB 231, ≈ 0.80 linear) over it, coverage = the cloud alpha map's
 *    green channel (three.js alphaMap). The composite linear albedo is A_s·(1 − a) + 0.80·a. Its
 *    disc mean at latitude β uses the weight of Codex's ice-giant table
 *    (scripts/m9/planet-photometry-reference.mts): subsolar = subobserver latitude β, rotation
 *    averaged, ∝ max(0, cos i)²·cos φ. k(β) = p / ((2/3)·mean). The cloud alpha read here is the
 *    desktop WebP fallback; the dev server serves the same image as KTX2 (approximation: the two
 *    encodings are assumed to agree, the v588 and v589 WebPs give identical means).
 * 2. The single-scattering shell's share of Earth's disc brightness, pΦ_shell(α), from the CPU
 *    reference in app/lib/earthAtmosphere.ts: the in-scattered luminance (Rec. 709 weights) summed
 *    over parallel view rays through the whole shell (impact parameter < top radius), divided by
 *    the ground radius² — the same normalisation as p·Φ of a Lambert disc. Grid 120 × 90 on the
 *    disc and 60 × 90 on the limb annulus; doubling the grid or using 64/32 samples per ray changes
 *    the result by < 0.4 %.
 *
 * Run: node --import tsx scripts/m9/earth-photometry-tables.mts
 */
import sharp from "sharp";

const mod = await import("../../app/lib/earthAtmosphere.ts");
const { singleScattering, ATMOSPHERE } = ((mod as { default?: typeof mod }).default ?? mod) as typeof import("../../app/lib/earthAtmosphere");

const EARTH_P = 0.434; // Mallama, Krobusek & Pavlov (2017) table 7, V band
const CLOUD_SRGB = 231;
const lin = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

async function compositeK() {
  const W = 1024, H = 512;
  const surf = await sharp("public/atlas-lite/textures/planets/earth.jpg").resize({ width: W, height: H, fit: "fill" }).removeAlpha().raw().toBuffer();
  const alpha = await sharp("public/textures/candidate-v588/fallback/desktop/earth-cloud-alpha.webp").resize({ width: W, height: H, fit: "fill" }).removeAlpha().raw().toBuffer();
  const cloud = lin(CLOUD_SRGB);
  const rows = new Float64Array(H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const j = (y * W + x) * 3;
    const s = 0.2126 * lin(surf[j]!) + 0.7152 * lin(surf[j + 1]!) + 0.0722 * lin(surf[j + 2]!);
    const a = alpha[j + 1]! / 255;
    rows[y]! += (s * (1 - a) + cloud * a) / W;
  }
  return Array.from({ length: 13 }, (_, n) => {
    const beta = ((n - 6) * 15 * Math.PI) / 180;
    let sum = 0, weights = 0;
    for (let y = 0; y < H; y++) {
      const phi = (0.5 - (y + 0.5) / H) * Math.PI;
      const a = Math.sin(phi) * Math.sin(beta), b = Math.cos(phi) * Math.cos(beta);
      let w = 0;
      for (let j = 0; j < 720; j++) w += Math.max(0, a + b * Math.cos(((j + 0.5) * Math.PI) / 360)) ** 2;
      w *= Math.cos(phi);
      sum += w * rows[y]!;
      weights += w;
    }
    return { latitudeDeg: (n - 6) * 15, discMean: sum / weights, k: EARTH_P / ((2 / 3) * (sum / weights)) };
  });
}

function shellPPhi(alphaDeg: number) {
  const Rg = ATMOSPHERE.groundRadiusKm, Rt = ATMOSPHERE.topRadiusKm;
  const a = (alphaDeg * Math.PI) / 180;
  const sun = [Math.sin(a), 0, Math.cos(a)] as const, d = [0, 0, -1] as const;
  let total = 0;
  for (const [b0, b1, nr] of [[0, Rg, 120], [Rg, Rt, 60]] as const) {
    const nt = 90, dA = (Math.PI * (b1 * b1 - b0 * b0)) / nr / nt;
    for (let i = 0; i < nr; i++) {
      const b = Math.sqrt(b0 * b0 + ((b1 * b1 - b0 * b0) * (i + 0.5)) / nr);
      for (let j = 0; j < nt; j++) {
        const th = ((j + 0.5) * 2 * Math.PI) / nt;
        const L = singleScattering([b * Math.cos(th), b * Math.sin(th), 2 * Rt], d, sun);
        total += (0.2126 * L[0] + 0.7152 * L[1] + 0.0722 * L[2]) * dA;
      }
    }
  }
  return total / (Rg * Rg);
}

const k = await compositeK();
console.log("EARTH_COMPOSITE_K (latitude −90…90 step 15):");
console.log(`[${k.map((r) => r.k.toFixed(4)).join(", ")}]`);
console.log("disc means:", k.map((r) => `${r.latitudeDeg}:${r.discMean.toFixed(4)}`).join(" "));
const shell = Array.from({ length: 31 }, (_, i) => shellPPhi(i * 5));
console.log("EARTH_SHELL_PPHI (α 0…150 step 5):");
console.log(`[${shell.map((v) => v.toExponential(4)).join(", ")}]`);
