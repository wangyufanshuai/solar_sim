/**
 * Roadmap S6 (parallax): stars at finite distance seen from a ship displaced from the Sun.
 *
 * Every star has a position P (ICRS equatorial axes, parsec, Sun at the origin) and an absolute
 * magnitude M_V. Seen from the ship at S, in the departure rest frame and with light-travel time
 * ignored (the stars are treated as fixed during the flight, proper motion ignored):
 *   direction n = (P − S)/|P − S|,   V = M_V + 5 log10(|P − S| / 10 pc).
 * These are exact for a static star field. Aberration and Doppler of the moving ship are applied
 * afterwards to the rendered rest-frame sky by the A10 camera (relativisticCameraPass.ts), so the
 * observed direction is observedDirection(n, heading, β) (relativisticCamera.ts).
 *
 * The table (data/near-stars.json) is Codex's S6 catalogue of the stars within 20 pc: Gaia DR3
 * positions and parallaxes, Hipparcos (van Leeuwen 2007) for saturated bright stars, Johnson V
 * (scripts/validate-s6-near-stars.mts, docs/handoff/s6-near-stars.md). Stars farther than 20 pc stay
 * in the fixed backdrop texture, so their direction error is at most asin(|S| / 20 pc) (1.1° at the
 * 0.384 pc end of the 0 → 0.9c run).
 */
import { icrsUnit, type Vec3 } from "../../lib/skyFrame";

export const PARSEC_M = 3.0856775814913673e16;
/** the Sun is left out while the ship is closer than this (~1000 AU): it is not a point source there */
export const SUN_MIN_DISTANCE_PC = 0.005;

export type NearStar = { pos: Vec3; absMagV: number; teffK: number; name: string };
export type NearStarTable = {
  version: string;
  radiusPc: number;
  columns: string[];
  brightCatalogIds: string[];
  stars: [number, number, number, number, number, string][];
};

export function parseNearStars(table: NearStarTable): NearStar[] {
  const want = ["xPc", "yPc", "zPc", "absMagV", "teffK", "name"];
  if (want.some((c, i) => table.columns[i] !== c)) throw new Error(`near-star table columns ${table.columns.join(",")} ≠ ${want.join(",")}`);
  return table.stars.map(([x, y, z, m, t, name]) => ({ pos: [x, y, z], absMagV: m, teffK: t, name }));
}

/** ship position (ICRS, pc) after `distanceM` along the heading (α, δ in degrees) */
export function shipPositionPc(distanceM: number, headingRaDeg: number, headingDecDeg: number): Vec3 {
  const u = icrsUnit(headingRaDeg, headingDecDeg), s = distanceM / PARSEC_M;
  return [u[0] * s, u[1] * s, u[2] * s];
}

/** rest-frame view of one star from the ship: ICRS unit direction, distance (pc) and apparent V */
export function nearStarView(star: NearStar, shipPc: Vec3): { dir: Vec3; distancePc: number; vMag: number } {
  const d: Vec3 = [star.pos[0] - shipPc[0], star.pos[1] - shipPc[1], star.pos[2] - shipPc[2]];
  const r = Math.hypot(d[0], d[1], d[2]);
  if (!(r > 0)) return { dir: [1, 0, 0], distancePc: 0, vMag: Infinity };
  return { dir: [d[0] / r, d[1] / r, d[2] / r], distancePc: r, vMag: star.absMagV + 5 * Math.log10(r / 10) };
}

/** a star drawn by the layer: false only for the Sun while the ship is still inside ~1000 AU */
export const nearStarDrawn = (view: { distancePc: number }) => view.distancePc >= SUN_MIN_DISTANCE_PC;

/**
 * S6 arrival: a star of photospheric radius R seen from distance r has angular radius asin(R / r).
 * The layer draws it as a point (Gaussian PSF, σ = 0.7 px) until that reaches RESOLVED_SWITCH_RAD
 * (0.2°, about 3 px at fov 60° on 900 px), then as a disc of uniform radiance E / Ω,
 * Ω = 2π (1 − cos θ), with the same total illuminance E (limb darkening ignored: approximation).
 * The switch radius is a rendering choice: below it a rasterised disc would lose or gain flux at its
 * edge pixels; above it a point source would be visibly smaller than the star.
 */
export const RESOLVED_SWITCH_RAD = (0.2 * Math.PI) / 180;
export type StarDisc = { angularRadiusRad: number; solidAngleSr: number; inside: boolean };
export function starDisc(distancePc: number, radiusPc: number): StarDisc {
  if (!(distancePc > radiusPc)) return { angularRadiusRad: Math.PI / 2, solidAngleSr: 2 * Math.PI, inside: true };
  const th = Math.asin(radiusPc / distancePc);
  // 1 − cos θ = 2 sin²(θ/2), without cancellation for small θ
  return { angularRadiusRad: th, solidAngleSr: 4 * Math.PI * Math.sin(th / 2) ** 2, inside: false };
}
/** the point layer leaves the star out when it is resolved (drawn as a disc) or the ship is inside it */
export const drawnAsDisc = (d: StarDisc) => d.inside || d.angularRadiusRad >= RESOLVED_SWITCH_RAD;

const H_PLANCK = 6.62607015e-34, K_BOLTZMANN = 1.380649e-23, C_LIGHT = 299_792_458;
/** effective wavelength used for the V band in dopplerMagnitudeShift */
export const V_BAND_EFFECTIVE_M = 551e-9;

/**
 * Change of the apparent V magnitude of a blackbody point source when the observer, at the same
 * event, is boosted so that the source's Doppler factor is D = ν_obs / ν_rest.
 * Exact transformation: I_ν / ν³ is invariant and solid angles scale as 1/D², so the observed
 * spectral flux is F′_ν(ν) = D · F_ν(ν / D) (bolometric flux × D²). For a blackbody of temperature T
 * this is F′_ν(ν) / F_ν(ν) = D⁻² · expm1(x) / expm1(x / D), x = hν / kT.
 * Approximation: the V band is replaced by the single wavelength V_BAND_EFFECTIVE_M. Against a
 * photon-counting integral over a Bessell-type V response the difference is ≤ 0.04 mag for
 * T = 3000–9900 K and β ≤ 0.95 (nearStars.test.ts).
 */
export function dopplerMagnitudeShift(dopplerFactor: number, teffK: number, lambdaM = V_BAND_EFFECTIVE_M): number {
  const x = (H_PLANCK * C_LIGHT) / (lambdaM * K_BOLTZMANN * teffK);
  const ratio = Math.expm1(x) / Math.expm1(x / dopplerFactor) / (dopplerFactor * dopplerFactor);
  return -2.5 * Math.log10(ratio);
}

/** S6 trip readout for a heading aimed at `target` (whose direction from the Sun is the heading) */
export type TripReadout = {
  /** Sun → target distance, rest frame */
  totalPc: number;
  /** ship → target distance, rest frame */
  remainingPc: number;
  /** travelled / total */
  fraction: number;
  /** apparent V of the target in the departure rest frame at the ship's position (distance only) */
  vRest: number;
  /** Doppler factor of the target, straight ahead: √((1 + β)/(1 − β)) */
  doppler: number;
  /** apparent V seen from the moving ship (vRest + dopplerMagnitudeShift, single-wavelength approximation) */
  vObserved: number;
};
export function tripReadout(target: NearStar, shipPc: Vec3, beta: number): TripReadout {
  const totalPc = Math.hypot(target.pos[0], target.pos[1], target.pos[2]);
  const view = nearStarView(target, shipPc);
  // the Doppler factor is the straight-ahead one: the heading is the target's direction from the Sun
  // (to the 1e-4° of the HEADINGS table), so the target stays on the axis of motion
  const doppler = Math.sqrt((1 + beta) / (1 - beta));
  return {
    totalPc, remainingPc: view.distancePc, fraction: Math.hypot(shipPc[0], shipPc[1], shipPc[2]) / totalPc,
    vRest: view.vMag, doppler, vObserved: view.vMag + dopplerMagnitudeShift(doppler, target.teffK),
  };
}

/**
 * Radius of the disc taken out of the backdrop texture around a near star (as seen from the Sun):
 * the NASA map's star images fall to the background level within ~9 px of the 8k tier (0.4°) for
 * the brightest stars (measured on sky-icrs-display-8k.jpg); fainter stars are smaller. Only stars
 * with V ≤ NEAR_STAR_MASK_V_MAX are masked: fainter ones are ≥ 1.6 mag fainter still in the texture
 * (skyPhotometry.ts) and below what the night exposure shows.
 */
export const NEAR_STAR_MASK_V_MAX = 5;
export const nearStarMaskRadiusDeg = (vFromSun: number) => (vFromSun < 1 ? 0.5 : vFromSun < 2.5 ? 0.4 : vFromSun < 4 ? 0.3 : 0.2);
