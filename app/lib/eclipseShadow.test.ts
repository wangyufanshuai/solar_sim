import { describe, expect, it } from "vitest";
import { BODY_RADIUS_KM, discVisibleFraction, ECLIPSE_GLSL, ECLIPSE_OCCLUDERS, ECLIPSE_MAX_OCCLUDERS, eclipseVisibility, limbDarkening, ringTau, ringTransmission } from "./eclipseShadow";

/** Brute-force reference: limb-darkened solar disc on an n×n grid, occluder disc removed. */
function bruteVisible(as: number, ao: number, sep: number, c: number, n = 1200): number {
  let total = 0, seen = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n) * 2 - 1, y = ((j + 0.5) / n) * 2 - 1;
    const r2 = x * x + y * y;
    if (r2 >= 1) continue;
    const w = limbDarkening(Math.sqrt(1 - r2), c);
    total += w;
    const dx = x * as - sep, dy = y * as;
    if (dx * dx + dy * dy > ao * ao) seen += w;
  }
  return seen / total;
}

describe("eclipse shadows (A11)", () => {
  it("annulus quadrature matches a brute-force limb-darkened disc to 0.5 % of the solar flux", () => {
    const as = 1;
    // partial, annular (small occluder inside), total (large occluder), grazing
    const configs: [number, number][] = [[0.5, 1], [0.3, 0.2], [1.05, 0.04], [1.2, 0.5], [0.8, 1.6], [2, 1.2]];
    let worst = 0;
    for (const [ao, sep] of configs) for (let c = 0; c < 3; c++) {
      const ref = bruteVisible(as, ao, sep, c);
      const est = discVisibleFraction(as, ao, sep)[c];
      worst = Math.max(worst, Math.abs(est - ref));
    }
    expect(worst).toBeLessThan(0.005);
  });

  it("umbra and penumbra edges sit at sep = α_occ − α_sun and α_occ + α_sun", () => {
    const as = 1, ao = 1.5;
    expect(discVisibleFraction(as, ao, ao - as - 1e-6)[1]).toBe(0);
    expect(discVisibleFraction(as, ao, ao + as + 1e-6)[1]).toBe(1);
    const mid = discVisibleFraction(as, ao, ao)[1];
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.7);
  });

  it("the deep penumbra is redder than the shallow penumbra (limb darkening is stronger in blue)", () => {
    // deep: only a crescent of the (redder) limb is left; shallow: only a piece of the limb is hidden
    const deep = discVisibleFraction(1, 1.5, 0.8), shallow = discVisibleFraction(1, 1.5, 2.3);
    expect(deep[0] / deep[2]).toBeGreaterThan(1.05);
    expect(shallow[0] / shallow[2]).toBeLessThan(1);
  });

  it("puts the Moon's umbra on Earth along the Sun–Moon line", () => {
    const sun: [number, number, number] = [1.496e8, 0, 0];
    const moonDist = 363300; // perigee-ish: total eclipse
    const occ = [{ center: [moonDist, 0, 0] as const, radiusKm: BODY_RADIUS_KM.moon }];
    const sub = eclipseVisibility([BODY_RADIUS_KM.earth, 0, 0], sun, BODY_RADIUS_KM.sun, occ);
    expect(sub[1]).toBe(0);
    // 3000 km off the axis: in the penumbra, 6000 km: still partial, 9000 km: outside (penumbra radius ≈ 3500 km... 3800 km on the surface)
    const off = (km: number) => eclipseVisibility([BODY_RADIUS_KM.earth * Math.cos(km / BODY_RADIUS_KM.earth), BODY_RADIUS_KM.earth * Math.sin(km / BODY_RADIUS_KM.earth), 0], sun, BODY_RADIUS_KM.sun, occ)[1];
    expect(off(2000)).toBeGreaterThan(0);
    expect(off(2000)).toBeLessThan(1);
    expect(off(9000)).toBe(1);
  });

  it("projects Saturn's ring regions onto the globe along the Sun direction", () => {
    // ring normal +z, Sun 20° above the ring plane on the +x side, so the shadow falls south
    const b = (20 * Math.PI) / 180;
    const sun: [number, number, number] = [Math.cos(b), 0, Math.sin(b)];
    const N: [number, number, number] = [0, 0, 1];
    // point on the sunlit globe at latitude φ (meridian y = 0): ray to the Sun meets z = 0 at
    // r = cos φ − sin φ · cot β (φ < 0)
    const at = (latDeg: number) => {
      const f = (latDeg * Math.PI) / 180;
      return { T: ringTransmission([Math.cos(f), 0, Math.sin(f)], sun, N), r: Math.cos(f) - Math.sin(f) / Math.tan(b) };
    };
    // northern hemisphere faces the Sun from above: no ring in the way
    expect(at(30).T).toBe(1);
    // southern points: transmission is exp(−τ(r)/sin β) with τ from the region table
    for (const lat of [-8, -12, -16, -20, -25]) {
      const { T, r } = at(lat);
      expect(T).toBeCloseTo(Math.exp(-ringTau(r) / Math.sin(b)), 12);
    }
    // B ring (τ = 3) shadow is far darker than the C ring (τ = 0.1)
    const find = (lo: number, hi: number) => { for (let l = -1; l > -60; l -= 0.05) { const { r } = at(l); if (r > lo && r < hi) return at(l).T; } return NaN; };
    expect(find(1.70, 1.85)).toBeLessThan(1e-3);
    expect(find(1.30, 1.45)).toBeGreaterThan(0.7);
  });

  it("lists at most the shader's occluder slots, every one with a radius", () => {
    for (const [receiver, list] of Object.entries(ECLIPSE_OCCLUDERS)) {
      expect(list.length).toBeLessThanOrEqual(ECLIPSE_MAX_OCCLUDERS);
      expect(BODY_RADIUS_KM[receiver]).toBeGreaterThan(0);
      for (const id of list) expect(BODY_RADIUS_KM[id]).toBeGreaterThan(0);
    }
    expect(ECLIPSE_GLSL).toContain(`uniform vec4 uEclOcc[${ECLIPSE_MAX_OCCLUDERS}]`);
  });
});
