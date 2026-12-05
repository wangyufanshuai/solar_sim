import { describe, expect, it } from "vitest";
import { BODY_RADIUS_KM, discVisibleFraction, EARTH_REFRACTION, EARTH_SHADOW_RADIUS_KM, earthRefractedLight, ECLIPSE_GLSL, ECLIPSE_OCCLUDERS, ECLIPSE_MAX_OCCLUDERS, eclipseVisibility, limbDarkening, ringTau, ringTransmission, createEclipseUniforms, updateEclipseUniforms } from "./eclipseShadow";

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

describe("Earth's shadow on the Moon (美 7-b)", () => {
  const arcsec = Math.PI / 180 / 3600;
  const d = 384400, alphaSun = 0.2665 * (Math.PI / 180), alphaE = EARTH_REFRACTION.solidRadiusKm / d;

  it("Danjon radius reproduces NASA's umbra and penumbra radii for 2025-03-14", () => {
    // NASA LE2025Mar14T: Moon HP 54′36.8″, Sun SD 16′05.2″, Sun HP 8.8″ → U 0.6537°, P 1.1899°
    const hp = 3276.8 * arcsec, sd = 965.2 * arcsec, hpSun = 8.8 * arcsec;
    const k = EARTH_SHADOW_RADIUS_KM / 6378.137;
    expect(Math.abs(((k * hp - sd + hpSun) * 180) / Math.PI - 0.6537)).toBeLessThan(1e-4);
    expect(Math.abs(((k * hp + sd + hpSun) * 180) / Math.PI - 1.1899)).toBeLessThan(1e-4);
  });

  it("refracted-light ring integral matches a per-point integration over the solar disc", () => {
    // independent route: Link's per-point weight ((b/d)/t)/(1 + dδ/H), averaged over a grid on the Sun
    const { solidRadiusKm: R, delta0, scaleHeightKm: H, tauZenith } = EARTH_REFRACTION;
    const top = EARTH_SHADOW_RADIUS_KM - R, air = Math.sqrt((2 * Math.PI * R) / H);
    const brute = (theta: number, n = 160) => {
      const out = [0, 0, 0];
      let count = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = ((i + 0.5) / n) * 2 - 1, y = ((j + 0.5) / n) * 2 - 1;
        if (x * x + y * y >= 1) continue;
        count++;
        const t = Math.hypot(theta + alphaSun * x, alphaSun * y);
        for (const side of [-1, 1]) {
          const fn = (h: number) => delta0 * Math.exp(-h / H) - ((R + h) / d + side * t);
          if (fn(0) < 0 || fn(top) > 0) continue;
          let lo = 0, hi = top;
          for (let k = 0; k < 40; k++) { const m = 0.5 * (lo + hi); if (fn(m) > 0) lo = m; else hi = m; }
          const h = 0.5 * (lo + hi), dl = delta0 * Math.exp(-h / H);
          const w = ((R + h) / d / t) / (1 + (d * dl) / H);
          for (let c = 0; c < 3; c++) out[c] += w * Math.exp(-tauZenith[c] * air * (dl / delta0));
        }
      }
      return out.map((v) => v / count);
    };
    for (const f of [0.3, 0.6, 0.85]) {
      const a = earthRefractedLight(d, f * alphaE, alphaSun), b = brute(f * alphaE);
      for (let c = 0; c < 3; c++) expect(Math.abs(a[c] - b[c]) / b[c]).toBeLessThan(0.05);
    }
  });

  it("the umbra is dim and copper-red, darkest at the centre", () => {
    const centre = earthRefractedLight(d, 0, alphaSun), mid = earthRefractedLight(d, 0.5 * alphaE, alphaSun);
    expect(centre[0]).toBeLessThan(1e-3);
    expect(centre[0]).toBeGreaterThan(1e-6);
    expect(mid[0]).toBeGreaterThan(centre[0]);
    for (const c of [centre, mid]) {
      expect(c[1] / c[0]).toBeLessThan(0.5);
      expect(c[2] / c[0]).toBeLessThan(0.1);
    }
  });

  it("eclipseVisibility adds the refracted light only for an occluder marked refracts", () => {
    const sun: [number, number, number] = [-1.496e8, 0, 0];
    const moon: [number, number, number] = [d, 0, 0];
    const earth = { center: [0, 0, 0] as const, radiusKm: EARTH_SHADOW_RADIUS_KM };
    expect(eclipseVisibility(moon, sun, BODY_RADIUS_KM.sun, [earth])[0]).toBe(0);
    const lit = eclipseVisibility(moon, sun, BODY_RADIUS_KM.sun, [{ ...earth, refracts: true }]);
    expect(lit[0]).toBeGreaterThan(1e-6);
    expect(lit[2]).toBeLessThan(lit[0]);
    expect(ECLIPSE_GLSL).toContain("uniform float uEclAtmSlot");
    expect(ECLIPSE_GLSL).toContain("vec3 eclRefracted(");
  });
});

describe("ephemeris override (美 7-c)", () => {
  const ids = ["sun", "jupiter", "io", "europa", "ganymede", "callisto"];
  const indexOf = (id: string) => ids.indexOf(id);
  // N-body positions in AU: everything 1 AU apart so a wrong source is obvious
  const posAu = ids.flatMap((_, i) => [i, 0, 0]);
  const km: Record<string, number[]> = {
    jupiter: [0, 0, 0], sun: [7.4e8, 0, 0], io: [3e5, 2e5, 0], europa: [-6e5, 1e5, 0], ganymede: [0, 1e6, 0], callisto: [0, -1.8e6, 0],
  };

  it("builds Jupiter's and a moon's uniforms from the override, relative to the receiver", () => {
    const jup = createEclipseUniforms("jupiter");
    updateEclipseUniforms(jup, "jupiter", posAu, indexOf, km);
    expect(jup.uEclSun.value.toArray()).toEqual([7.4e8, 0, 0]);
    const slot = ECLIPSE_OCCLUDERS.jupiter.indexOf("io");
    expect(jup.uEclOcc.value[slot]!.toArray()).toEqual([3e5, 2e5, 0, BODY_RADIUS_KM.io]);
    const io = createEclipseUniforms("io");
    updateEclipseUniforms(io, "io", posAu, indexOf, km);
    expect(io.uEclOcc.value[0]!.toArray()).toEqual([-3e5, -2e5, 0, BODY_RADIUS_KM.jupiter]);
  });

  it("falls back to N-body positions when the override lacks an occluder", () => {
    const { callisto: _omit, ...partial } = km;
    const jup = createEclipseUniforms("jupiter");
    updateEclipseUniforms(jup, "jupiter", posAu, indexOf, partial);
    expect(jup.uEclSun.value.x).toBeCloseTo(-149597870.7, 3);
  });
});
