/**
 * Saturn ring radial structure and slab radiative transfer used by the ring shader.
 *
 * Radii are in units of Saturn's equatorial radius R_S = 60 268 km. Boundaries and
 * representative normal optical depths τ follow the Cassini-era ring summaries
 * (e.g. Colwell et al. 2009, "The Structure of Saturn's Rings", in Saturn from
 * Cassini–Huygens); τ values are rounded representative levels per region, not a
 * measured occultation profile. Fine structure inside each region is procedural.
 */
export const SATURN_RING_REGIONS = [
  // [inner R_S, outer R_S, τ, name]
  [1.110, 1.236, 0.01, "D"],
  [1.239, 1.527, 0.10, "C"],
  [1.527, 1.640, 1.00, "B1"],
  [1.640, 1.910, 3.00, "B2-B4"],
  [1.910, 1.951, 1.50, "B5"],
  [1.951, 2.027, 0.12, "Cassini Division"],
  [2.027, 2.214, 0.55, "A inner"],
  [2.214, 2.219, 0.00, "Encke Gap"],
  [2.219, 2.269, 0.45, "A outer"],
  [2.322, 2.330, 0.50, "F"],
] as const;

export const SATURN_RING_INNER_RS = 1.11;
export const SATURN_RING_OUTER_RS = 2.345;

/**
 * Single-scattering slab with isotropic particles (an approximation: real ring
 * particles backscatter strongly and multiple scattering matters in the B ring).
 * mu0, mu: |cos| of the Sun and view directions from the ring normal.
 * Returns reflectance factor I/F on the lit face, or diffuse transmission I/F on the
 * unlit face, per unit single-scattering albedo, and the view opacity 1 − e^{−τ/μ}.
 */
export function ringSlabIoverF(tau: number, mu0: number, mu: number, litFace: boolean) {
  const m0 = Math.max(mu0, 1e-3), m = Math.max(mu, 1e-3);
  const opacity = 1 - Math.exp(-tau / m);
  let iof: number;
  if (litFace) {
    iof = 0.25 * (m0 / (m0 + m)) * (1 - Math.exp(-tau * (1 / m0 + 1 / m)));
  } else if (Math.abs(m0 - m) < 1e-4) {
    iof = 0.25 * (tau / m) * Math.exp(-tau / m);
  } else {
    iof = 0.25 * (m0 / (m0 - m)) * (Math.exp(-tau / m0) - Math.exp(-tau / m));
  }
  return { iof, opacity };
}
