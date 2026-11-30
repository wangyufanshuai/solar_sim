import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_BRIGHT_STARS } from "./brightStarCatalog";

// The A9 sky catalogue (HYG v4.1, every star to V 6.5) is the reference: each named star must
// sit on a catalogue star with the same V. Omega Centauri is a cluster, absent from HYG.
type SkyStar = [number, number, number, number, string | null];
const sky = (JSON.parse(readFileSync(join(__dirname, "../../public/data/sky-bright-stars-v1.json"), "utf8")) as { stars: SkyStar[] }).stars;
const NOT_IN_HYG = new Set(["cen_omega"]);
const r = Math.PI / 180;
const sepDeg = (ra1: number, de1: number, ra2: number, de2: number) =>
  Math.acos(Math.min(1, Math.sin(de1 * r) * Math.sin(de2 * r) + Math.cos(de1 * r) * Math.cos(de2 * r) * Math.cos((ra1 - ra2) * r))) / r;

describe("bright star catalogue against HYG v4.1", () => {
  it("every entry lies within 0.005° of a catalogue star of the same V (±0.01)", () => {
    const bad = ALL_BRIGHT_STARS.filter((s) => !NOT_IN_HYG.has(s.id)).filter(
      (s) => !sky.some(([ra, dec, mag]) => Math.abs(mag - s.magV) <= 0.01 && sepDeg(ra, dec, s.raHours * 15, s.decDeg) < 0.005),
    );
    expect(bad.map((s) => s.id)).toEqual([]);
  });
  it("ids are unique and no two entries name the same star", () => {
    expect(new Set(ALL_BRIGHT_STARS.map((s) => s.id)).size).toBe(ALL_BRIGHT_STARS.length);
    const pairs: string[] = [];
    ALL_BRIGHT_STARS.forEach((a, i) => ALL_BRIGHT_STARS.slice(i + 1).forEach((b) => {
      if (sepDeg(a.raHours * 15, a.decDeg, b.raHours * 15, b.decDeg) < 0.01) pairs.push(`${a.id}/${b.id}`);
    }));
    expect(pairs).toEqual([]);
  });
});
