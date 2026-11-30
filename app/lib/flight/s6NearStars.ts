import { icrsUnit, type Vec3 } from "../skyFrame";

export const S6_PARSEC_M = 3.0856775814913673e16;
export const S6_NEAR_STAR_COLUMNS = ["xPc", "yPc", "zPc", "absMagV", "teffK", "name"] as const;
export const S6_NEAR_STAR_FILE = "near-stars.json";
export const S6_PROXIMA_NAME = "Proxima Centauri";
export const S6_PROXIMA_GAIA_ID = "5853498713190525696";
// Reylé et al. (2021), Table 1: Gaia EDR3 astrometry and measured Johnson V for Proxima.
export const S6_PROXIMA_PHOTOMETRY = { apparentV: 11.13, reference: "https://doi.org/10.1051/0004-6361/202140985" };

export type S6NearStarRow = [xPc: number, yPc: number, zPc: number, absMagV: number, teffK: number, name: string];
export interface S6NearStarTable {
  version: string;
  radiusPc: number;
  frame: string;
  distance: string;
  magnitude: string;
  teff: string;
  source: string;
  columns: typeof S6_NEAR_STAR_COLUMNS;
  brightCatalogIds: string[];
  stars: S6NearStarRow[];
}

const MAS_TO_RAD = Math.PI / (180 * 3_600_000);

/** Linear tangent-plane motion to J2000; pmRA is d(RA)/dt times cos(dec), in mas/year. */
export function positionFromParallaxJ2000(
  raDeg: number, decDeg: number, parallaxMas: number, pmRaStarMasYr: number, pmDecMasYr: number, epoch: number,
): Vec3 {
  if (![raDeg, decDeg, parallaxMas, pmRaStarMasYr, pmDecMasYr, epoch].every(Number.isFinite)
    || !(parallaxMas > 0) || Math.abs(decDeg) > 90) {
    throw new RangeError("Invalid ICRS astrometry or parallax");
  }
  const direction = icrsUnit(raDeg, decDeg);
  const east = icrsUnit(raDeg + 90, 0);
  const north = icrsUnit(raDeg + 180, 90 - decDeg);
  const time = (2000 - epoch) * MAS_TO_RAD;
  const displaced = direction.map((value, axis) =>
    value + time * (pmRaStarMasYr * east[axis]! + pmDecMasYr * north[axis]!));
  const scale = (1000 / parallaxMas) / Math.hypot(...displaced);
  return [displaced[0]! * scale, displaced[1]! * scale, displaced[2]! * scale];
}

/** ESA Gaia DR3 Table 5.9, inverse G − V fit with colour capped at the Table 5.10 limits. */
export function gaiaJohnsonV(g: number, bpMinusRp: number): number {
  const colour = Math.min(5, Math.max(-0.5, bpMinusRp));
  return g - (-0.02704 + colour * (0.01424 + colour * (-0.2156 + colour * 0.01426)));
}

export function apparentVisualMagnitude(absMagV: number, distancePc: number): number {
  if (!Number.isFinite(absMagV) || !Number.isFinite(distancePc) || !(distancePc > 0)) {
    throw new RangeError("Point-source apparent magnitude requires a finite positive distance");
  }
  return absMagV + 5 * Math.log10(distancePc / 10);
}

export function proximaFromNearStarTable(source: unknown) {
  const input = source as Partial<S6NearStarTable> | undefined;
  const columns = input?.columns;
  if (!Array.isArray(columns) || columns.length !== S6_NEAR_STAR_COLUMNS.length || !S6_NEAR_STAR_COLUMNS.every(
    (column, index) => columns[index] === column,
  )) throw new RangeError("Unexpected S6 near-star columns");
  if (!Array.isArray(input?.stars)) throw new RangeError("Missing S6 near-star rows");
  const targets = input.stars.filter((row) => Array.isArray(row) && row.length === columns.length && row[5] === S6_PROXIMA_NAME);
  if (targets.length !== 1) throw new RangeError("The S6 catalog must have exactly one Proxima Centauri row");
  const [x, y, z, absMagV, teff] = targets[0]!;
  const distancePc = Math.hypot(x, y, z);
  if (![x, y, z, absMagV, teff, distancePc].every(Number.isFinite) || !(distancePc > 0 && teff > 0)) {
    throw new RangeError("Invalid S6 Proxima Centauri photometry or position");
  }
  return { positionPc: [x, y, z] as Vec3, distancePc, absMagV };
}
