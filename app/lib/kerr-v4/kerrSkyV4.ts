/**
 * Real sky for the Kerr v4 tracer (roadmap A9): catalogue stars as a cube-face cell
 * texture plus the NASA SVS Milky Way as an equirectangular texture.
 *
 * Star cells use exactly the cube-face split of the shader's sky(): face from the
 * largest |component| of the ICRS direction, uv = the other two components divided by
 * it, grid g = (uv/2 + 1/2)·N. Each cell keeps its two brightest stars: (fractional position
 * in the cell, flux relative to magnitude 0, T_eff). With N = 256 a cell spans ≤ 0.35°;
 * the star count that lost a cell to a brighter neighbour is reported.
 */
import { icrsUnit, type Mat3 } from "../skyFrame";

export const KERR_SKY_CELLS_V4 = 256;
/** Display radiance (before exposure) of a magnitude-0 star at the centre of its PSF. */
export const KERR_SKY_STAR_FLUX_V4 = 24;
/** Display radiance of the Milky Way where the SVS map equals L_ref (its 99.9th percentile). */
export const KERR_SKY_MILKYWAY_GAIN_V4 = 0.012;

export type KerrSkyCatalogV4 = {
  /** [raDeg, decDeg, mag, teffK, name] */
  stars: Array<[number, number, number, number, string | null]>;
  milkyWay: { file: string; lRef: number };
};

export type KerrSkyDataV4 = {
  /** RGBA float texture, width 6N, height N·KERR_SKY_SLOTS_V4 */
  cells: Float32Array;
  n: number;
  dropped: number;
  milkyWayImage: TexImageSource | null;
  /** ICRS-from-KS rotation (row-major) */
  icrsFromKs: Mat3;
};

/** Face and continuous grid coordinate of a unit direction, matching sky() in the shader. */
export function cubeCell(d: readonly [number, number, number], n: number): { face: number; gx: number; gy: number } {
  const ax = Math.abs(d[0]), ay = Math.abs(d[1]), az = Math.abs(d[2]);
  let face: number, u: number, v: number;
  if (ax >= ay && ax >= az) { face = d[0] > 0 ? 0 : 1; u = d[1] / ax; v = d[2] / ax; }
  else if (ay >= az) { face = d[1] > 0 ? 2 : 3; u = d[0] / ay; v = d[2] / ay; }
  else { face = d[2] > 0 ? 4 : 5; u = d[0] / az; v = d[1] / az; }
  return { face, gx: (u * 0.5 + 0.5) * n, gy: (v * 0.5 + 0.5) * n };
}

/** Star slots per cell (stacked as texture rows: slot s occupies rows s·N … s·N + N − 1). */
export const KERR_SKY_SLOTS_V4 = 2;

export function buildKerrStarCellsV4(stars: KerrSkyCatalogV4["stars"], n = KERR_SKY_CELLS_V4): { cells: Float32Array; dropped: number } {
  const cells = new Float32Array(6 * n * n * KERR_SKY_SLOTS_V4 * 4);
  let dropped = 0;
  // brightest first, so a full cell only ever drops the faintest stars
  const order = [...stars].sort((a, b) => a[2] - b[2]);
  for (const [ra, dec, mag, teff] of order) {
    const { face, gx, gy } = cubeCell(icrsUnit(ra, dec), n);
    const cx = Math.min(n - 1, Math.floor(gx)), cy = Math.min(n - 1, Math.floor(gy));
    let placed = false;
    for (let slot = 0; slot < KERR_SKY_SLOTS_V4 && !placed; slot++) {
      const k = ((slot * n + cy) * 6 * n + face * n + cx) * 4;
      if (cells[k + 2] > 0) continue;
      cells[k] = gx - cx;
      cells[k + 1] = gy - cy;
      cells[k + 2] = Math.pow(10, -0.4 * mag);
      cells[k + 3] = teff;
      placed = true;
    }
    if (!placed) dropped++;
  }
  return { cells, dropped };
}

/**
 * Loads the catalogue and the Milky Way image (URLs relative to the page unless absolute)
 * and builds the star cells. Rejects if either is unavailable (e.g. a file:// page), so the
 * caller can keep the procedural sky.
 */
export async function loadKerrSkyV4(icrsFromKs: Mat3, base = ""): Promise<KerrSkyDataV4> {
  const res = await fetch(`${base}data/sky-bright-stars-v1.json`);
  if (!res.ok) throw new Error(`sky catalogue ${res.status}`);
  const catalog = (await res.json()) as KerrSkyCatalogV4;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = `${base}${catalog.milkyWay.file.replace(/^\//, "")}`;
  await img.decode();
  const n = KERR_SKY_CELLS_V4;
  const { cells, dropped } = buildKerrStarCellsV4(catalog.stars, n);
  return { cells, n, dropped, milkyWayImage: img, icrsFromKs };
}
