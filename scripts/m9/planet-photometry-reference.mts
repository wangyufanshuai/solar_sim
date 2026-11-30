/** Johnson V reference curves for the four remaining Mei 9 targets. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import sharp from "sharp";

const AU_KM = 149_597_870.7;
const SUN_V = -26.75;
const radians = Math.PI / 180;

export const sources = {
  phase: "Mallama and Hilton (2018), doi:10.1016/j.ascom.2018.08.002, arXiv:1808.01973",
  earthAlbedo: "Mallama, Krobusek and Pavlov (2017), doi:10.1016/j.icarus.2016.09.023, V-band albedo column",
  seasons: "Irwin et al. (2024), doi:10.1093/mnras/stad3761, filter-dependent seasonal photometry",
};

const models = {
  earth: { range: [0, 150], radiiKm: [6378.137, 6356.752], coefficients: [-3.99, -0.00106, 0.0002054], equation: "5" },
  venus: { range: [0, 178.9], radiiKm: [6051.8, 6051.8], coefficients: [-4.384, -0.001044, 0.0003687, -2.814e-6, 8.938e-9], equation: "3–4" },
  uranus: { range: [0, 154], radiiKm: [25559, 24973], coefficients: [-7.11, 0.006587, 0.0001045], equation: "15" },
  neptune: { range: [0, 133], radiiKm: [24764, 24341], coefficients: [-7, 0.007944, 0.00009617], equation: "17" },
} as const;

export type PhotometryBody = keyof typeof models;
export const bodies = Object.keys(models) as PhotometryBody[];
export const measurementPhases = [5, 30, 60, 90, 120] as const;
export const iceGiants = ["uranus", "neptune"] as const;

function polynomial(coefficients: readonly number[], value: number): number {
  return coefficients.reduceRight((total, coefficient) => total * value + coefficient, 0);
}

function fluxFromMagnitude(deltaMagnitude: number): number {
  return 10 ** (-0.4 * deltaMagnitude);
}

export function lambertPhase(angleDeg: number): number {
  const angle = angleDeg * radians;
  return (Math.sin(angle) + (Math.PI - angle) * Math.cos(angle)) / Math.PI;
}

export function decodeSrgbByte(byte: number): number {
  const value = byte / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function referencePhotometry(body: PhotometryBody, phaseDeg: number, subsolarDeg = 0, subobserverDeg = 0) {
  const model = models[body];
  const [low, high] = model.range;
  // Eq. 4 is published up to (but excluding) 179°. The table stops at 178.9°.
  if (!Number.isFinite(phaseDeg) || phaseDeg < low || (body === "venus" ? phaseDeg >= 179 : phaseDeg > high)) {
    throw new RangeError(`${body} reference phase out of range: ${phaseDeg}°`);
  }
  if (![subsolarDeg, subobserverDeg].every((latitude) => Number.isFinite(latitude) && Math.abs(latitude) <= 90)) {
    throw new RangeError("Planetographic latitudes must lie within ±90°");
  }
  const coefficients = body === "venus" && phaseDeg > 163.7
    ? [236.05828, -2.81914, 0.00839034]
    : model.coefficients;
  const latitudeTermV = body === "uranus" ? -0.00084 * (Math.abs(subsolarDeg) + Math.abs(subobserverDeg)) / 2 : 0;
  const vAtFullPhase = model.coefficients[0] + latitudeTermV;
  const magnitudeV = polynomial(coefficients, phaseDeg) + latitudeTermV;
  const [equatorialKm, polarKm] = model.radiiKm;
  const pAtFullPhase = body === "earth" ? 0.434 : fluxFromMagnitude(vAtFullPhase - SUN_V) * AU_KM ** 2 / (equatorialKm * polarKm);
  return { magnitudeV, pAtFullPhase, pPhi: pAtFullPhase * fluxFromMagnitude(magnitudeV - vAtFullPhase) };
}

async function oppositionTextureTable(body: (typeof iceGiants)[number]) {
  const texturePath = `public/atlas-lite/textures/planets/${body}.jpg`;
  const bytes = readFileSync(texturePath);
  const { data, info } = await sharp(bytes).toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const rowMeans = Array.from({ length: height }, (_, row) => {
    let sum = 0;
    for (let column = 0; column < width; column++) {
      const i = (row * width + column) * channels;
      sum += 0.2126 * decodeSrgbByte(data[i]) + 0.7152 * decodeSrgbByte(data[i + 1]) + 0.0722 * decodeSrgbByte(data[i + 2]);
    }
    return sum / width;
  });
  const nodes = Array.from({ length: 13 }, (_, index) => (index - 6) * 15);
  const rows = nodes.map((latitudeDeg) => {
    const beta = latitudeDeg * radians;
    let weighted = 0;
    let weightSum = 0;
    for (const [row, mean] of rowMeans.entries()) {
      const phi = (0.5 - (row + 0.5) / height) * Math.PI;
      const a = Math.sin(phi) * Math.sin(beta);
      const b = Math.cos(phi) * Math.cos(beta);
      let weight = 0;
      // Rotation-averaged longitude integral of max(0, cos incidence)^2 at opposition.
      for (let j = 0; j < 720; j++) {
        const longitude = (j + 0.5) * Math.PI / 360;
        weight += Math.max(0, a + b * Math.cos(longitude)) ** 2;
      }
      weight *= Math.cos(phi);
      weighted += weight * mean;
      weightSum += weight;
    }
    const textureDiscMean = weighted / weightSum;
    const { pAtFullPhase, magnitudeV } = referencePhotometry(body, 0, latitudeDeg, latitudeDeg);
    return { latitudeDeg, textureDiscMean, magnitudeV, pAtFullPhase, k: pAtFullPhase / ((2 / 3) * textureDiscMean) };
  });
  return { body, texturePath, sha256: createHash("sha256").update(bytes).digest("hex"), rows };
}

export async function buildPhotometryReferenceTable() {
  const phaseCurves = bodies.map((body) => {
    const model = models[body];
    const end = model.range[1];
    const phases = Array.from({ length: Math.floor(end / 5) + 1 }, (_, index) => index * 5);
    phases.push(end);
    if (body === "venus") phases.push(163.7, 163.8);
    const distinctPhases = [...new Set(phases)].sort((a, b) => a - b);
    return {
      body,
      equation: model.equation,
      rows: distinctPhases.map((phaseDeg) => ({ phaseDeg, ...referencePhotometry(body, phaseDeg) })),
    };
  });
  const oppositionTexture = [];
  for (const body of iceGiants) oppositionTexture.push(await oppositionTextureTable(body));
  return {
    band: "Johnson V",
    magnitudeConvention: "Sun–planet and observer–planet distances each normalized to 1 AU. Baseline curves use zero planetographic sublatitudes.",
    textureConvention: "Spherical Lambert opposition, identical subsolar/subobserver latitudes. k calibrates the listed local texture only. Neptune's V magnitude uses the post-2000 plateau without a seasonal latitude term.",
    sources,
    phaseCurves,
    oppositionTexture,
  };
}
