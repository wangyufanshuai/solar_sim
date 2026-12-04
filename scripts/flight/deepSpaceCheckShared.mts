/**
 * Shared by the F9 /flight/deep-space checks (deep-space-check.mts, deep-space-playback-check.mts): the frozen
 * fixtures, a page snapshot of every drawn marker, and the reprojection of each marker against the position this
 * script computes from the full, untrimmed fixture (same Hermite sampler, own ecliptic projection, the SVG's own
 * screen matrix).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as deepSpaceModule from "../../app/lib/flight/deepSpaceData";
import type { NewHorizonsData } from "../../app/lib/flight/newHorizonsData";
import type { VoyagerData } from "../../app/lib/flight/voyagerData";

// The app module is CommonJS under tsx here, so its named exports arrive on `default`.
export const ds = ((deepSpaceModule as { default?: typeof deepSpaceModule }).default ?? deepSpaceModule);
export const rawVoyager = readFileSync(new URL("../../app/lib/flight/fixtures/voyager-flybys.json", import.meta.url));
export const rawNewHorizons = readFileSync(new URL("../../app/lib/flight/fixtures/new-horizons-flybys.json", import.meta.url));
export const voyager = JSON.parse(rawVoyager.toString("utf8")) as VoyagerData;
export const newHorizons = JSON.parse(rawNewHorizons.toString("utf8")) as NewHorizonsData;
export const sample = (table: deepSpaceModule.NodeTable, t: number) => ds.sampleDeepSpaceTable(table, ds.deepSpaceTdb(t));
export type CraftId = "voyager-1" | "voyager-2" | "new-horizons";
type Source = {
  data: VoyagerData | NewHorizonsData;
  craft: { heliocentric: deepSpaceModule.NodeTable; patchedConicEndTdb?: { secondsSinceJ2000: number }; flybys: readonly deepSpaceModule.Flyby[] };
  /** Moon position in the close-up body's frame, or null when none is drawn. */
  moon: (body: string, t: number) => number[] | null;
};
const voyagerMoon = (body: string, t: number) => body === "saturn" ? sample(voyager.titanInSaturnFrame, t) : null;
export const SOURCES: Record<CraftId, Source> = {
  "voyager-1": { data: voyager, craft: voyager.craft["voyager-1"], moon: voyagerMoon },
  "voyager-2": { data: voyager, craft: voyager.craft["voyager-2"], moon: voyagerMoon },
  "new-horizons": { data: newHorizons, craft: newHorizons.craft["new-horizons"], moon: (body, t) => {
    const charon = sample(newHorizons.plutoSystem.charonRelativeToPluto, t);
    return !charon ? null : body === "pluto" ? charon : body === "charon" ? charon.map((v) => -v) : null;
  } },
};
export const projector = (m: VoyagerData["eclipticFromIcrf"]) => (p: readonly number[]): [number, number] =>
  [m[0][0] * p[0]! + m[0][1] * p[1]! + m[0][2] * p[2]!, m[1][0] * p[0]! + m[1][1] * p[1]! + m[1][2] * p[2]!];

// Passed as a string: tsx's keep-names helper (__name) does not exist inside the page.
export const SNAPSHOT = `(() => {
  const center = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  const plot = (id) => {
    const svg = document.querySelector('[data-testid="' + id + '"]');
    if (!svg) return null;
    const c = svg.getScreenCTM();
    return { scale: Number(svg.dataset.scale), originX: Number(svg.dataset.originX), originY: Number(svg.dataset.originY),
      flyby: svg.dataset.flyby || null, ctm: [c.a, c.b, c.c, c.d, c.e, c.f] };
  };
  const one = (id) => { const el = document.querySelector('[data-testid="' + id + '"]'); return el ? center(el) : null; };
  return {
    t: Number(document.querySelector('[data-testid="ds-cursor"]').dataset.tdbSeconds),
    panorama: plot("ds-panorama"), closeup: plot("ds-closeup"),
    craft: one("ds-craft-marker"), end: one("ds-patched-end-marker"),
    planets: [...document.querySelectorAll('[data-testid="ds-planet-marker"]')].map((el) => ({ id: el.dataset.body, xy: center(el) })),
    closeCraft: one("ds-closeup-craft-marker"), closeCa: one("ds-closeup-ca-marker"),
    satellite: one("ds-closeup-satellite-marker"),
  };
})()`;
export type Plot = { scale: number; originX: number; originY: number; flyby: string | null; ctm: number[] };
export type Snap = { t: number; panorama: Plot; closeup: Plot | null; craft: number[] | null; end: number[] | null;
  planets: { id: string; xy: number[] }[]; closeCraft: number[] | null; closeCa: number[] | null; satellite: number[] | null };

/** Expected screen point of an ecliptic (x, y) in km, through the plot frame and the SVG's screen matrix. */
export function screen(plot: Plot, xy: [number, number]): [number, number] {
  const [a, b, c, d, e, f] = plot.ctm as [number, number, number, number, number, number];
  const vx = plot.originX + xy[0] * plot.scale, vy = plot.originY - xy[1] * plot.scale;
  return [a * vx + c * vy + e, b * vx + d * vy + f];
}
export const err = (shown: number[] | null, expected: [number, number]) => {
  assert.ok(shown, "marker drawn");
  return Math.hypot(shown[0]! - expected[0], shown[1]! - expected[1]);
};

export function checkMarkers(craftId: CraftId, s: Snap) {
  const { data, craft, moon } = SOURCES[craftId];
  const ecl = projector(data.eclipticFromIcrf);
  const out: Record<string, number> = {};
  const state = sample(craft.heliocentric, s.t);
  if (state) out.craft = err(s.craft, screen(s.panorama, ecl(state)));
  else assert.equal(s.craft, null, "no craft marker outside the archived coverage");
  if (craft.patchedConicEndTdb) out.patchedConicEnd = err(s.end, screen(s.panorama, ecl(sample(craft.heliocentric, craft.patchedConicEndTdb.secondsSinceJ2000)!)));
  else assert.equal(s.end, null, "no patched-conic marker for this craft");
  const planets = data.planets as Record<string, { heliocentric: deepSpaceModule.NodeTable }>;
  for (const planet of s.planets) out[planet.id] = err(planet.xy, screen(s.panorama, ecl(sample(planets[planet.id]!.heliocentric, s.t)!)));
  if (s.closeup) {
    const flyby = craft.flybys.find((f) => f.id === s.closeup!.flyby)!;
    const local = (t: number) => sample(flyby.bodyCentered.minute, t) ?? sample(flyby.bodyCentered.hourly, t);
    out.closeUpCraft = err(s.closeCraft, screen(s.closeup, ecl(local(s.t)!)));
    out.closestApproach = err(s.closeCa, screen(s.closeup, ecl(local(flyby.closestApproachTdb.secondsSinceJ2000)!)));
    // The frozen closest-approach state itself, not only the resampled one.
    out.closestApproachFrozen = err(s.closeCa, screen(s.closeup, ecl(flyby.closestApproachState)));
    const moonState = moon(flyby.body, s.t);
    if (moonState) out.moon = err(s.satellite, screen(s.closeup, ecl(moonState)));
    else assert.equal(s.satellite, null, "no moon marker outside its table");
  }
  for (const [k, v] of Object.entries(out)) assert.ok(v < 0.5, `${craftId} t=${s.t} ${k}: ${v} px ≥ 0.5`);
  return out;
}

