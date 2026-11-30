import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  EARTH_GEOMETRIC_ALBEDO,
  EARTH_SHELL_PPHI,
  LATITUDE_TABLE_SIZE,
  PHASE_TABLE_SIZE,
  PHOTOMETRY_REFERENCE,
  VENUS_DECK_ALBEDO,
  albedoScale,
  albedoScaleTable,
  bisectorLatitudeDeg,
  earthSurfaceShare,
  gainAt,
  lambertPhase,
  latitudeScaleAt,
  photometricGainTable,
  photometricTables,
  referenceGeometricAlbedo,
  referencePhase,
} from "./planetPhotometry";

describe("planet photometry reference (Mallama & Hilton 2018)", () => {
  it("geometric albedos from V(1,0) match the published V-band values", () => {
    // Mallama et al. 2017, Table 3 (V band). Mercury differs: Mallama & Hilton 2018 revised its
    // V(1,0) from −0.694 to −0.613 (their §3.1), which gives 0.132 instead of 0.142.
    const published: Record<string, number> = { venus: 0.689, earth: 0.434, mars: 0.17, jupiter: 0.538, saturn: 0.499, uranus: 0.488, neptune: 0.442 };
    for (const [id, p] of Object.entries(published)) expect(referenceGeometricAlbedo(id), id).toBeCloseTo(p, 1);
    for (const [id, p] of Object.entries(published)) expect(Math.abs(referenceGeometricAlbedo(id) / p - 1), id).toBeLessThan(0.06);
    expect(referenceGeometricAlbedo("mercury")).toBeCloseTo(0.132, 3);
  });

  it("phase functions start at 1 and fall with phase angle inside the published ranges", () => {
    for (const id of Object.keys(PHOTOMETRY_REFERENCE)) {
      expect(referencePhase(id, 0)).toBe(1);
      let prev = 1;
      for (let a = 20; a <= PHOTOMETRY_REFERENCE[id].maxAlphaDeg; a += 10) {
        const f = referencePhase(id, a);
        expect(f, `${id} ${a}°`).toBeLessThan(prev);
        prev = f;
      }
    }
  });

  it("Jupiter's two published segments join at 12°", () => {
    expect(Math.abs(PHOTOMETRY_REFERENCE.jupiter.v(12 - 1e-9) - PHOTOMETRY_REFERENCE.jupiter.v(12 + 1e-9))).toBeLessThan(0.005);
  });

  // Linear interpolation on the 5° table: worst case 1.84 % (Uranus, 147.5°), Mercury 1.71 % at 2.5°
  // where its opposition term bends fastest.
  it("the shader table reproduces k·Φ/Φ_L to 2 % inside the published range", () => {
    for (const id of ["mercury", "mars", "jupiter", "saturn", "uranus", "neptune"]) {
      const table = photometricGainTable(id)!;
      expect(table.length).toBe(PHASE_TABLE_SIZE);
      const k = albedoScale(id);
      for (let a = 0; a <= PHOTOMETRY_REFERENCE[id].maxAlphaDeg; a += 0.5) {
        const exact = (k * referencePhase(id, a)) / lambertPhase((a * Math.PI) / 180);
        expect(Math.abs(gainAt(table, a) / exact - 1), `${id} ${a}°`).toBeLessThan(0.02);
      }
    }
  });

  it("a Lambert sphere with the mean map albedo, times the gain, has the reference disc brightness", () => {
    // disc-integrated: (2/3)·⟨A⟩·Φ_L(α)·gain(α) = p·Φ(α)
    for (const id of ["mercury", "mars", "jupiter", "saturn", "uranus", "neptune"]) {
      const k = albedoScale(id);
      const meanA = referenceGeometricAlbedo(id) / ((2 / 3) * k);
      for (const a of [0, 30, 60, 90]) {
        const al = (a * Math.PI) / 180;
        const rendered = (2 / 3) * meanA * lambertPhase(al) * (k * referencePhase(id, a) / lambertPhase(al));
        expect(rendered / (referenceGeometricAlbedo(id) * referencePhase(id, a))).toBeCloseTo(1, 10);
      }
    }
  });
});

describe("美 9 second part: latitude scale, Venus deck, Earth composite + shell", () => {
  it("ice-giant k(β) tables are Codex's reference rows", () => {
    const ref = JSON.parse(readFileSync("docs/handoff/m9-photometry-reference.json", "utf8")) as {
      oppositionTexture: { body: string; rows: { latitudeDeg: number; k: number }[] }[];
    };
    for (const t of ref.oppositionTexture) {
      const table = albedoScaleTable(t.body)!;
      expect(table.length).toBe(LATITUDE_TABLE_SIZE);
      t.rows.forEach((row, i) => {
        expect(row.latitudeDeg).toBe(-90 + i * 15);
        expect(Math.abs(table[i]! / row.k - 1), `${t.body} ${row.latitudeDeg}°`).toBeLessThan(1e-4);
      });
    }
  });

  it("bodies without a latitude table get the equator-on k at every β", () => {
    for (const id of ["mercury", "mars", "jupiter", "saturn"]) {
      const t = photometricTables(id)!;
      for (const b of [-90, -37, 0, 52, 90]) expect(latitudeScaleAt(t.latitude, b)).toBeCloseTo(albedoScale(id), 5);
      // the phase table is unchanged from the first part
      const first = photometricGainTable(id)!;
      t.phase.forEach((g, i) => expect(g * latitudeScaleAt(t.latitude, 0)).toBeCloseTo(first[i]!, 5));
    }
  });

  it("the bisector latitude is the sub-solar latitude at opposition and the bisector's otherwise", () => {
    const pole = [0, 1, 0];
    const s = [Math.cos(0.3), Math.sin(0.3), 0];
    expect(bisectorLatitudeDeg(s, s, pole)).toBeCloseTo((0.3 * 180) / Math.PI, 10);
    expect(bisectorLatitudeDeg([1, 0, 0], [0, 1, 0], pole)).toBeCloseTo(45, 10);
  });

  it("Venus: the uniform deck times the gain has the reference disc brightness", () => {
    expect(VENUS_DECK_ALBEDO).toBeCloseTo(0.8835, 3);
    const t = photometricTables("venus")!;
    for (const a of [0, 5, 30, 60, 90, 120, 150]) {
      const rendered = (2 / 3) * VENUS_DECK_ALBEDO * lambertPhase((a * Math.PI) / 180) * gainAt(t.phase, a) * latitudeScaleAt(t.latitude, 0);
      const target = referenceGeometricAlbedo("venus") * referencePhase("venus", a);
      expect(Math.abs(rendered / target - 1), `${a}°`).toBeLessThan(a % 5 === 0 ? 1e-6 : 0.02);
    }
  });

  it("Earth: composite surface + clouds times the gain, plus the shell, has the reference disc brightness at the nodes", () => {
    const t = photometricTables("earth")!;
    for (let n = 0; n < LATITUDE_TABLE_SIZE; n++) {
      const meanA = EARTH_GEOMETRIC_ALBEDO / ((2 / 3) * t.latitude[n]!);
      for (let a = 0; a <= 150; a += 5) {
        const shell = EARTH_SHELL_PPHI[a / 5]!;
        const rendered = (2 / 3) * meanA * lambertPhase((a * Math.PI) / 180) * t.latitude[n]! * gainAt(t.phase, a) + shell;
        expect(Math.abs(rendered / (EARTH_GEOMETRIC_ALBEDO * referencePhase("earth", a)) - 1), `β node ${n}, ${a}°`).toBeLessThan(1e-5);
      }
    }
    // the shell never exceeds Earth's whole brightness inside the published range
    for (let a = 0; a <= 150; a += 1) expect(earthSurfaceShare(a), `${a}°`).toBeGreaterThan(0);
  });

  it("the embedded shell table is the CPU single-scattering disc integral", async () => {
    const { singleScattering, ATMOSPHERE } = await import("./earthAtmosphere");
    const Rg = ATMOSPHERE.groundRadiusKm, Rt = ATMOSPHERE.topRadiusKm;
    // coarser grid than the generator (60 × 45 disc, 30 × 45 limb): agreement within 1 %
    for (const a of [0, 60, 120]) {
      const r = (a * Math.PI) / 180, sun = [Math.sin(r), 0, Math.cos(r)] as const;
      let total = 0;
      for (const [b0, b1, nr] of [[0, Rg, 60], [Rg, Rt, 30]] as const) {
        const nt = 45, dA = (Math.PI * (b1 * b1 - b0 * b0)) / nr / nt;
        for (let i = 0; i < nr; i++) {
          const b = Math.sqrt(b0 * b0 + ((b1 * b1 - b0 * b0) * (i + 0.5)) / nr);
          for (let j = 0; j < nt; j++) {
            const th = ((j + 0.5) * 2 * Math.PI) / nt;
            const L = singleScattering([b * Math.cos(th), b * Math.sin(th), 2 * Rt], [0, 0, -1], sun);
            total += (0.2126 * L[0] + 0.7152 * L[1] + 0.0722 * L[2]) * dA;
          }
        }
      }
      expect(Math.abs(total / (Rg * Rg) / EARTH_SHELL_PPHI[a / 5]! - 1), `${a}°`).toBeLessThan(0.01);
    }
  });
});
