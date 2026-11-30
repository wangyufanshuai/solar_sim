/**
 * One sky frame for the renderers (roadmap A9).
 *
 * The solar-system scene uses the heliocentric J2000 ecliptic (+X vernal equinox,
 * +Z ecliptic north; positions from Horizons). Sky directions are given in ICRS
 * (α, δ) and rotated into that frame with the J2000 obliquity 84381.448″ (IAU 1976, the value
 * SPICE uses for ECLIPJ2000; IAU 2006 gives 84381.406″, 0.042″ less), so a star
 * seen past a planet is the star that is really there. All matrices here are proper
 * rotations (det +1): the sky is never mirrored. Seen from inside the sphere with
 * celestial north up, east (increasing α) is on the left, as on the real sky.
 *
 * Every celestial layer (sky sphere, bright stars, constellations, labels, deep-sky
 * markers, Gaia) places its directions with `sceneSkyDirection` / `sceneFromGalactic`
 * (roadmap 美 3, 2026-11-13). Before that they used a mirrored equatorial basis
 * L = (cos δ cos α, sin δ, cos δ sin α) with +Y north, and the deep-sky markers used
 * galactic axes directly as scene axes; see docs/ROADMAP.md (A4 known issues).
 */
export type Vec3 = [number, number, number];
/** Row-major 3×3 matrix. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

const D2R = Math.PI / 180;
export const OBLIQUITY_J2000_RAD = 23.439291111 * D2R;

/** Unit vector of (α, δ) in ICRS Cartesian axes (x to α = 0, z to the north celestial pole). */
export function icrsUnit(raDeg: number, decDeg: number): Vec3 {
  const a = raDeg * D2R, d = decDeg * D2R;
  return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
}

export function raDecOf(v: Vec3): [number, number] {
  const n = Math.hypot(...v);
  const ra = (Math.atan2(v[1], v[0]) / D2R + 360) % 360;
  return [ra, Math.asin(v[2] / n) / D2R];
}

export const mul = (m: Mat3, v: Vec3): Vec3 => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
export const transpose = (m: Mat3): Mat3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
export const det = (m: Mat3) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
export const matMul = (a: Mat3, b: Mat3): Mat3 => {
  const r = new Array(9).fill(0) as Mat3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
};

/** ICRS → J2000 ecliptic (the solar-system scene frame): rotation by −ε about x. */
export const ECLIPTIC_FROM_ICRS: Mat3 = (() => {
  const c = Math.cos(OBLIQUITY_J2000_RAD), s = Math.sin(OBLIQUITY_J2000_RAD);
  return [1, 0, 0, 0, c, s, 0, -s, c];
})();
export const ICRS_FROM_ECLIPTIC: Mat3 = transpose(ECLIPTIC_FROM_ICRS);

/** Unit scene direction (J2000 ecliptic) of an ICRS (α, δ) in degrees. */
export function sceneSkyDirection(raDeg: number, decDeg: number): Vec3 {
  return mul(ECLIPTIC_FROM_ICRS, icrsUnit(raDeg, decDeg));
}

/**
 * Galactic → ICRS: transpose of the Hipparcos/Gaia ICRS→galactic matrix A_G
 * (ESA 1997, vol. 1 §1.5.3). Galactic axes: x to the centre (l = 0), z to the NGP.
 */
export const ICRS_FROM_GALACTIC: Mat3 = transpose([
  -0.0548755604162154, -0.8734370902348850, -0.4838350155487132,
  0.4941094278755837, -0.4448296299600112, 0.7469822444972189,
  -0.8676661490190047, -0.1980763734312015, 0.4559837761750669,
]);
export const SCENE_FROM_GALACTIC: Mat3 = matMul(ECLIPTIC_FROM_ICRS, ICRS_FROM_GALACTIC);

/** Unit scene direction of galactic (l, b) in degrees. */
export function sceneFromGalactic(lonDeg: number, latDeg: number): Vec3 {
  const l = lonDeg * D2R, b = latDeg * D2R;
  return mul(SCENE_FROM_GALACTIC, [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)]);
}

/**
 * Scene ← legacy sky basis L = (cos δ cos α, sin δ, cos δ sin α). This is not a rotation
 * (det −1): L is the mirror image of ICRS (swap y and z). Used for geometry whose vertex
 * layout is L, e.g. three's SphereGeometry carrying a plate-carrée ICRS map with
 * u = 0.5 − α/360 (its vertex at u is (−cos 2πu, ·, sin 2πu) = (cos α, ·, sin α)).
 * three flips the front face for negative-determinant world matrices.
 */
export const SCENE_FROM_LEGACY_SKY: Mat3 = matMul(ECLIPTIC_FROM_ICRS, [1, 0, 0, 0, 0, 1, 0, 1, 0]);

/** Galactic centre and north galactic pole (ICRS, IAU 1958 definition carried to J2000). */
export const GALACTIC_CENTRE_RA_DEC: readonly [number, number] = [266.40499, -28.93617];
export const GALACTIC_NORTH_POLE_RA_DEC: readonly [number, number] = [192.85948, 27.12825];

/**
 * ICRS-from-KS rotation for the Kerr tracer when the hole sits in the solar-system scene.
 * `spinAxis` matches KerrRendererV4: "z" → KS axes are the scene axes; "y" → three
 * (x, y, z) maps to KS (x, −z, y), so scene = (x_ks, z_ks, −y_ks).
 */
export function icrsFromKsInScene(spinAxis: "y" | "z"): Mat3 {
  const sceneFromKs: Mat3 = spinAxis === "z" ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : [1, 0, 0, 0, 0, 1, 0, -1, 0];
  return matMul(ICRS_FROM_ECLIPTIC, sceneFromKs);
}

/**
 * Presentation orientation for the standalone Kerr demo (a chosen view, not a location):
 * KS −x (where the default camera at +x looks) points at the galactic centre and KS +z
 * (the spin axis, screen up) at the north galactic pole, so the Milky Way lies along the disk.
 */
export function icrsFromKsGalacticBackdrop(): Mat3 {
  const gc = icrsUnit(...GALACTIC_CENTRE_RA_DEC);
  const ngp0 = icrsUnit(...GALACTIC_NORTH_POLE_RA_DEC);
  const ex: Vec3 = [-gc[0], -gc[1], -gc[2]];
  const k = ngp0[0] * ex[0] + ngp0[1] * ex[1] + ngp0[2] * ex[2];
  const ez0: Vec3 = [ngp0[0] - k * ex[0], ngp0[1] - k * ex[1], ngp0[2] - k * ex[2]];
  const n = Math.hypot(...ez0);
  const ez: Vec3 = [ez0[0] / n, ez0[1] / n, ez0[2] / n];
  const ey: Vec3 = [ez[1] * ex[2] - ez[2] * ex[1], ez[2] * ex[0] - ez[0] * ex[2], ez[0] * ex[1] - ez[1] * ex[0]];
  // columns are the KS basis vectors expressed in ICRS
  return [ex[0], ey[0], ez[0], ex[1], ey[1], ez[1], ex[2], ey[2], ez[2]];
}
