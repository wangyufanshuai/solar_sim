import { describe, expect, it } from "vitest";
import table from "./data/near-stars.json";
import { BRIGHT_STARS_TIER1, BRIGHT_STARS_TIER2 } from "../../data/brightStarCatalog";
import { icrsUnit, type Vec3 } from "../../lib/skyFrame";
import { HEADINGS, LIGHT_YEAR_M } from "./localWorldline";
import { RESOLVED_SWITCH_RAD, drawnAsDisc, dopplerMagnitudeShift, nearStarDrawn, starDisc, nearStarView, parseNearStars, PARSEC_M, shipPositionPc, tripReadout, type NearStarTable } from "./nearStars";

const stars = parseNearStars(table as unknown as NearStarTable);
const byName = (n: string) => { const s = stars.find((x) => x.name === n); if (!s) throw new Error(n); return s; };
/** angle between two directions, atan2(|a × b|, a · b) (accurate for small angles too) */
const angleDeg = (a: Vec3, b: Vec3) => {
  const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return (Math.atan2(Math.hypot(c[0]!, c[1]!, c[2]!), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * 180) / Math.PI;
};

describe("S6 near-star table (Gaia DR3 + Hipparcos)", () => {
  it("holds the Sun at the origin and the stars within 20 pc", () => {
    expect(stars[0]!.name).toBe("Sol");
    expect(Math.hypot(...stars[0]!.pos)).toBe(0);
    expect(stars[0]!.absMagV).toBeCloseTo(4.85, 1);
    for (const s of stars.slice(1)) expect(Math.hypot(...s.pos)).toBeLessThanOrEqual(20.01); // the cut is 1000 / parallax ≤ 20 pc
    expect(stars.length).toBe(2590);
  });

  it("seen from the Sun, reproduces the bright-star catalogue it replaces (position < 0.01°, V < 0.05)", () => {
    const all = [...BRIGHT_STARS_TIER1, ...BRIGHT_STARS_TIER2];
    for (const id of (table as unknown as NearStarTable).brightCatalogIds) {
      const b = all.find((x) => x.id === id)!;
      const at = icrsUnit(b.raHours * 15, b.decDeg);
      const best = stars.slice(1).map((s) => ({ s, v: nearStarView(s, [0, 0, 0]) })).sort((p, q) => angleDeg(p.v.dir, at) - angleDeg(q.v.dir, at))[0]!;
      expect(angleDeg(best.v.dir, at), id).toBeLessThan(0.01);
      expect(Math.abs(best.v.vMag - b.magV), id).toBeLessThan(0.05);
    }
  });
});

describe("S6 parallax geometry", () => {
  const alphaCen = HEADINGS.find((h) => h.id === "alpha-cen")!;
  const end = 11860631410950036; // m, last sample of hypothetical-1g-to-09c (β = 0.9)

  it("puts the ship |S| = distance along the heading", () => {
    const s = shipPositionPc(end, alphaCen.raDeg, alphaCen.decDeg);
    expect(Math.hypot(...s)).toBeCloseTo(end / PARSEC_M, 12);
    expect(angleDeg(s.map((c) => c / Math.hypot(...s)) as Vec3, icrsUnit(alphaCen.raDeg, alphaCen.decDeg))).toBeLessThan(1e-6);
  });

  it("matches the closed form for a star at angle θ from the heading: tan ψ = s sin θ / (d − s cos θ), ΔV = 5 log10(d′/d)", () => {
    const s = shipPositionPc(end, alphaCen.raDeg, alphaCen.decDeg), sLen = Math.hypot(...s);
    const h = icrsUnit(alphaCen.raDeg, alphaCen.decDeg);
    for (const name of ["Sirius", "Procyon", "Altair", "Alpha Centauri A", "Vega"]) {
      const st = byName(name), d = Math.hypot(...st.pos);
      const n0 = nearStarView(st, [0, 0, 0]), n1 = nearStarView(st, s);
      const th = (angleDeg(n0.dir, h) * Math.PI) / 180, cosT = Math.cos(th), sinT = Math.sin(th);
      const psi = (Math.atan2(sLen * sinT, d - sLen * cosT) * 180) / Math.PI;
      expect(angleDeg(n0.dir, n1.dir), name).toBeCloseTo(psi, 9);
      const d1 = Math.sqrt(d * d + sLen * sLen - 2 * d * sLen * cosT);
      expect(n1.vMag - n0.vMag, name).toBeCloseTo(5 * Math.log10(d1 / d), 9);
    }
    // Sirius is 2.64 pc away, ~100° from the heading: it moves by several degrees over the run
    expect(angleDeg(nearStarView(byName("Sirius"), [0, 0, 0]).dir, nearStarView(byName("Sirius"), s).dir)).toBeGreaterThan(5);
  });

  it("shows the Sun behind the ship once it is farther than ~1000 AU, with V from its distance", () => {
    const sun = byName("Sol");
    expect(nearStarDrawn(nearStarView(sun, shipPositionPc(100 * 1.495978707e11, alphaCen.raDeg, alphaCen.decDeg)))).toBe(false);
    const s = shipPositionPc(LIGHT_YEAR_M, alphaCen.raDeg, alphaCen.decDeg), v = nearStarView(sun, s);
    expect(nearStarDrawn(v)).toBe(true);
    expect(angleDeg(v.dir, icrsUnit(alphaCen.raDeg + 180, -alphaCen.decDeg))).toBeLessThan(1e-9);
    expect(v.vMag).toBeCloseTo(sun.absMagV + 5 * Math.log10(LIGHT_YEAR_M / PARSEC_M / 10), 9);
  });
});

describe("S6 trip readout", () => {
  it("aims every target heading at its table star (< 1e-3°)", () => {
    for (const h of HEADINGS.filter((x) => x.targetStar)) {
      expect(angleDeg(icrsUnit(h.raDeg, h.decDeg), nearStarView(byName(h.targetStar!), [0, 0, 0]).dir), h.id).toBeLessThan(1e-3);
    }
  });

  it("gives the target's V from its distance and reaches it at fraction 1", () => {
    const px = byName("Proxima Centauri"), h = HEADINGS.find((x) => x.id === "proxima")!;
    const total = Math.hypot(...px.pos);
    const start = tripReadout(px, [0, 0, 0], 0);
    expect(start.fraction).toBe(0);
    expect(start.vRest).toBeCloseTo(px.absMagV + 5 * Math.log10(total / 10), 12);
    expect(start.vObserved).toBeCloseTo(start.vRest, 12); // β = 0: D = 1
    const half = tripReadout(px, shipPositionPc((total / 2) * PARSEC_M, h.raDeg, h.decDeg), 0);
    expect(half.fraction).toBeCloseTo(0.5, 12);
    expect(half.remainingPc).toBeCloseTo(total / 2, 5);
    expect(half.vRest - start.vRest).toBeCloseTo(5 * Math.log10(0.5), 4); // 1.505 mag brighter at half the distance
    // 0.001 pc short of the star (≈ 206 AU): V = M + 5 lg(1e-4)
    const near = tripReadout(px, shipPositionPc((total - 0.001) * PARSEC_M, h.raDeg, h.decDeg), 0);
    expect(near.vRest).toBeCloseTo(px.absMagV - 20, 2);
  });

  it("Doppler-shifts V like a band integral over a Bessell-type V response (≤ 0.04 mag)", () => {
    // V response, 470–700 nm in 10 nm steps (Bessell 1990 shape)
    const S = [0, 0.03, 0.163, 0.458, 0.78, 0.967, 1, 0.973, 0.898, 0.792, 0.684, 0.574, 0.461, 0.359, 0.27, 0.197, 0.135, 0.081, 0.045, 0.025, 0.017, 0.013, 0.009, 0];
    const h = 6.62607015e-34, k = 1.380649e-23, c = 299_792_458;
    const fNu = (nu: number, T: number) => nu ** 3 / Math.expm1((h * nu) / (k * T));
    const band = (D: number, T: number) => {
      let num = 0, den = 0;
      for (let l = 470; l <= 700; l += 0.5) {
        const i = Math.min(Math.floor((l - 470) / 10), S.length - 2), f = (l - 470 - 10 * i) / 10;
        const w = (S[i]! * (1 - f) + S[i + 1]! * f) / l; // photon counting: ∫ S F_ν dν/ν ∝ ∫ S F_ν dλ/λ
        const nu = c / (l * 1e-9);
        num += w * D * fNu(nu / D, T); den += w * fNu(nu, T); // F′_ν(ν) = D F_ν(ν/D)
      }
      return -2.5 * Math.log10(num / den);
    };
    expect(dopplerMagnitudeShift(1, 5772)).toBeCloseTo(0, 12);
    for (const T of [3000, 5800, 9900]) for (const beta of [0.5, 0.9, 0.95]) {
      const D = Math.sqrt((1 + beta) / (1 - beta));
      expect(Math.abs(dopplerMagnitudeShift(D, T) - band(D, T)), `T ${T} β ${beta}`).toBeLessThan(0.04);
    }
    // a cool target brightens strongly ahead (Wien side), a hot one dims at large D (Rayleigh–Jeans side)
    expect(dopplerMagnitudeShift(Math.sqrt(1.9 / 0.1), 3000)).toBeLessThan(-4);
    expect(dopplerMagnitudeShift(Math.sqrt(1.95 / 0.05), 9900)).toBeGreaterThan(0);
  });
});

describe("S6 arrival: resolved disc", () => {
  it("angular radius asin(R/r), solid angle 2π(1 − cos θ), inside the star flagged", () => {
    const far = starDisc(1, 1e-6);
    expect(far.angularRadiusRad).toBeCloseTo(1e-6, 18);
    expect(far.solidAngleSr / (Math.PI * 1e-12) - 1).toBeLessThan(1e-11); // small-angle πθ², no cancellation
    const near = starDisc(2, 1);
    expect(near.angularRadiusRad).toBeCloseTo(Math.PI / 6, 14);
    expect(near.solidAngleSr).toBeCloseTo(2 * Math.PI * (1 - Math.cos(Math.PI / 6)), 14);
    expect(starDisc(1, 1).inside).toBe(true);
    expect(starDisc(0.5, 1).inside).toBe(true);
  });

  it("drawn as a disc from 0.2° angular radius (Proxima: between 0.05 AU and 0.01 pc)", () => {
    const R = (0.1542 * 6.957e8) / PARSEC_M;
    expect(drawnAsDisc(starDisc(R / Math.sin(RESOLVED_SWITCH_RAD * 1.001), R))).toBe(true);
    expect(drawnAsDisc(starDisc(R / Math.sin(RESOLVED_SWITCH_RAD * 0.999), R))).toBe(false);
    expect(drawnAsDisc(starDisc(0.01, R))).toBe(false);
    expect(drawnAsDisc(starDisc((0.05 * 1.495978707e11) / PARSEC_M, R))).toBe(true);
    expect(drawnAsDisc(starDisc(R / 2, R))).toBe(true);
  });
});
