import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { det, ECLIPTIC_FROM_ICRS, icrsFromKsGalacticBackdrop, icrsFromKsInScene, icrsUnit, mul, transpose, type Vec3 } from "./skyFrame";

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe("sky frame", () => {
  it("every transform is a proper rotation (det +1, orthonormal)", () => {
    for (const m of [ECLIPTIC_FROM_ICRS, icrsFromKsInScene("z"), icrsFromKsInScene("y"), icrsFromKsGalacticBackdrop()]) {
      expect(det(m)).toBeCloseTo(1, 12);
      const p = mul(transpose(m), mul(m, [0.3, -0.5, 0.8]));
      expect(p[0]).toBeCloseTo(0.3, 12);
    }
  });
  it("north ecliptic pole (α 270°, δ 66.56°) maps to scene +Z; vernal equinox to +X", () => {
    const nep = mul(ECLIPTIC_FROM_ICRS, icrsUnit(270, 90 - 23.439291111));
    expect(nep[2]).toBeCloseTo(1, 9);
    expect(mul(ECLIPTIC_FROM_ICRS, icrsUnit(0, 0))[0]).toBeCloseTo(1, 12);
  });
  it("seen from inside with north up, east (larger α) is on the left: Betelgeuse left of Bellatrix", () => {
    const betelgeuse = icrsUnit(88.793, 7.407), bellatrix = icrsUnit(81.283, 6.35);
    const look = icrsUnit(85, 0), north: Vec3 = [0, 0, 1];
    const right = cross(look, north); // camera right = forward × up
    expect(dot(betelgeuse, right)).toBeLessThan(dot(bellatrix, right));
  });
  it("galactic backdrop: KS −x is the galactic centre and KS +z the north galactic pole", () => {
    const m = icrsFromKsGalacticBackdrop();
    const gc = mul(m, [-1, 0, 0]);
    expect(dot(gc, icrsUnit(266.40499, -28.93617))).toBeCloseTo(1, 12);
    expect(dot(mul(m, [0, 0, 1]), icrsUnit(192.85948, 27.12825))).toBeCloseTo(1, 9);
  });
});

// Regression guard for A9: the legacy mirrored basis (cosδ cosα, sinδ, cosδ sinα) must not
// come back on the default path. The two V590 files are candidate-only (美 4 deletion pending).
describe("no legacy mirrored sky basis outside candidate-only code", () => {
  const LEGACY = /Math\.sin\(dec\),\s*Math\.cos\(dec\)\s*\*\s*Math\.sin\(ra\)/;
  const CANDIDATE_ONLY = new Set(["CelestialRenderingStageV590.tsx", "celestialDeepSpaceV590.ts"]);
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
  it("app/components and app/lib use sceneSkyDirection instead", () => {
    const root = join(__dirname, "..");
    const offenders = [...walk(join(root, "components")), ...walk(join(root, "lib"))]
      .filter((path) => !CANDIDATE_ONLY.has(basename(path)))
      .filter((path) => LEGACY.test(readFileSync(path, "utf8")));
    expect(offenders).toEqual([]);
  });
});
