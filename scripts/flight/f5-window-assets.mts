/**
 * Roadmap F5-v: the two small data files behind /flight/windows, derived from Codex's F5 outputs.
 *
 * 1. `app/components/flight/data/f5-launch-windows.json` — the DE440 Earth → Mars Lambert C3 grid of
 *    `docs/handoff/f5-earth-mars-grid.json` (4.8 MB) reduced to what the heatmap draws: departure
 *    dates, flight times, and per cell the C3, the departure / arrival v∞ and the status (cells
 *    without a solution keep their status and reason; nothing is dropped). Values are copied, not
 *    recomputed or rounded.
 * 2. `app/components/flight/data/f5-earth-mars-transfer.json` — the full-ephemeris refined transfer
 *    for the grid minimum. `refineLambertTransfer` (Codex, app/lib/flight/lambertRefinement.ts) is
 *    called with exactly the request of `scripts/validate-de440-refinement.mts`; the run must
 *    reproduce Codex's report (`f5-de440-refinement.json`: arrival residual, correction, v∞). The
 *    refined trajectory is kept every 24 h (its own samples, hourly, decimated — not interpolated),
 *    plus the Sun-centred DE440 Earth and Mars-barycentre positions at the same epochs and, for the
 *    orbit outlines, daily over one Earth year and one Mars year from departure.
 *
 * Needs `de440s.bsp` in SOLAR_SIM_EPHEMERIS_DIR (default D:/SolarSimData/ephemeris).
 *
 *   npx tsx scripts/flight/f5-window-assets.mts
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../../app/lib/astro/de440Spk.ts") as typeof import("../../app/lib/astro/de440Spk");
const { De440EphemerisService } = require("../../app/lib/astro/de440Ephemeris.ts") as typeof import("../../app/lib/astro/de440Ephemeris");
const { timeScales } = require("../../app/lib/astro/timeScales.ts") as typeof import("../../app/lib/astro/timeScales");
const { DE440_GM } = require("../../app/lib/astro/de440Constants.ts") as typeof import("../../app/lib/astro/de440Constants");
const { refineLambertTransfer } = require("../../app/lib/flight/lambertRefinement.ts") as typeof import("../../app/lib/flight/lambertRefinement");

type Cell = {
  departureUtc: string; arrivalUtc: string; timeOfFlightDays: number; status: string;
  c3Km2PerSec2?: number; departureVInfKmPerSec?: number; arrivalVInfKmPerSec?: number; reason?: string;
  departureTdb: { secondsSinceJ2000: number };
};
const src = JSON.parse(readFileSync("docs/handoff/f5-earth-mars-grid.json", "utf8")) as {
  generatedAt: string; kernelRevision: string; summary: Record<string, number>; target: Record<string, unknown>;
  publicReference: Record<string, unknown>; best: Cell; grid: { cells: Cell[]; ephemerisSource: string };
};
const OUT = "app/components/flight/data";
mkdirSync(OUT, { recursive: true });

// 1. grid
const departures = [...new Set(src.grid.cells.map((c) => c.departureUtc))];
const tofs = [...new Set(src.grid.cells.map((c) => c.timeOfFlightDays))].sort((a, b) => a - b);
const idx = (d: number, t: number) => d * tofs.length + t;
const n = departures.length * tofs.length;
if (n !== src.grid.cells.length) throw new Error("grid is not a full departure × flight-time product");
const c3: (number | null)[] = Array(n).fill(null), vDep: (number | null)[] = Array(n).fill(null), vArr: (number | null)[] = Array(n).fill(null);
const failed: { i: number; status: string; reason?: string }[] = [];
const departureTdb: number[] = Array(departures.length);
for (const c of src.grid.cells) {
  const d = departures.indexOf(c.departureUtc), t = tofs.indexOf(c.timeOfFlightDays), i = idx(d, t);
  departureTdb[d] = c.departureTdb.secondsSinceJ2000;
  if (c.status === "ok") { c3[i] = c.c3Km2PerSec2!; vDep[i] = c.departureVInfKmPerSec!; vArr[i] = c.arrivalVInfKmPerSec!; }
  else failed.push({ i, status: c.status, reason: c.reason });
}
const bestIndex = idx(departures.indexOf(src.best.departureUtc), tofs.indexOf(src.best.timeOfFlightDays));
const grid = {
  source: "docs/handoff/f5-earth-mars-grid.json", sourceGeneratedAt: src.generatedAt, ephemerisSource: src.grid.ephemerisSource,
  kernelRevision: src.kernelRevision, target: src.target, summary: src.summary, publicReference: src.publicReference,
  departureUtc: departures, departureTdb, timeOfFlightDays: tofs,
  /** row-major: cell (departure d, flight time t) at d * timeOfFlightDays.length + t */
  c3Km2PerSec2: c3, departureVInfKmPerSec: vDep, arrivalVInfKmPerSec: vArr, failed, bestIndex,
};
writeFileSync(`${OUT}/f5-launch-windows.json`, JSON.stringify(grid) + "\n");

// 2. refined transfer, same request as scripts/validate-de440-refinement.mts
const report = JSON.parse(readFileSync("docs/handoff/f5-de440-refinement.json", "utf8")) as {
  arrivalPositionErrorKm: number; departureCorrectionKmPerSec: number; arrivalVInfKmPerSec: number; correctionIterations: number;
  thirdBodyExclusionRadiiM: Record<string, number>; source: string;
};
const departureDate = new Date(src.best.departureUtc), departureTdbT = timeScales(departureDate).tdb;
const arrivalDate = new Date(departureDate.getTime() + src.best.timeOfFlightDays * 86400 * 1000), arrivalTdbT = timeScales(arrivalDate).tdb;
const kernelPath = `${process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris"}/de440s.bsp`;
const service = new De440EphemerisService(parseDe440Kernel(readFileSync(kernelPath)), { revision: src.kernelRevision });
const MARS_YEAR_S = 687 * 86400, DAY = 86400;
const evaluator = await service.prepareWindow({
  start: departureTdbT, end: { scale: "TDB", secondsSinceJ2000: departureTdbT.secondsSinceJ2000 + MARS_YEAR_S + DAY },
  bodyIds: ["sun", "earth", "mars-barycenter"], frame: "ICRF", center: "SSB",
});
const result = refineLambertTransfer({
  evaluator, departureBodyId: "earth", arrivalBodyId: "mars-barycenter", centralBodyId: "sun", departureTdb: departureTdbT,
  tofS: arrivalTdbT.secondsSinceJ2000 - departureTdbT.secondsSinceJ2000, centralMuKm3PerSec2: DE440_GM[10]! / 1e9,
  perturbingBodies: [{ id: "earth", muM3PerSec2: DE440_GM[399]!, distanceExclusionRadiusM: 924e6 }, { id: "mars-barycenter", muM3PerSec2: DE440_GM[4]!, distanceExclusionRadiusM: 577e6 }],
  sampleStepS: 3600, maxCorrectionIterations: 5, positionToleranceKm: 0.05, shootingDeltaVStepKmPerSec: 1e-5, thirdBodyDistanceSofteningM: 0,
  ephemerisRevision: src.kernelRevision,
});
const reproduced = {
  arrivalPositionErrorKm: [result.arrivalPositionErrorKm, report.arrivalPositionErrorKm],
  departureCorrectionKmPerSec: [result.departureCorrectionKmPerSec, report.departureCorrectionKmPerSec],
  arrivalVInfKmPerSec: [result.arrivalVInfKmPerSec, report.arrivalVInfKmPerSec],
};
for (const [k, [a, b]] of Object.entries(reproduced)) if (Math.abs(a! - b!) > 1e-9 * Math.max(1, Math.abs(b!))) throw new Error(`refinement does not reproduce Codex's report: ${k} ${a} vs ${b}`);

const sun = { bodyId: "sun" } as const;
const helio = (id: string, t: number) => evaluator.bodyState(id, { scale: "TDB", secondsSinceJ2000: t }, "ICRF", sun).posKm;
const samples = result.trajectory.samples;
const t0 = samples[0]!.tdb.secondsSinceJ2000;
const kept = samples.filter((s, i) => i === samples.length - 1 || Math.round(s.tdb.secondsSinceJ2000 - t0) % DAY === 0);
const daily = (spanS: number) => Array.from({ length: Math.floor(spanS / DAY) + 1 }, (_, k) => t0 + k * DAY);
const transfer = {
  source: "refineLambertTransfer (app/lib/flight/lambertRefinement.ts), request of scripts/validate-de440-refinement.mts",
  method: report.source, kernelRevision: src.kernelRevision, frame: "ICRF", center: "sun",
  departureUtc: departureDate.toISOString(), arrivalUtc: arrivalDate.toISOString(), timeOfFlightDays: src.best.timeOfFlightDays,
  arrivalPositionErrorKm: result.arrivalPositionErrorKm, departureCorrectionKmPerSec: result.departureCorrectionKmPerSec,
  arrivalVInfKmPerSec: result.arrivalVInfKmPerSec, correctionIterations: result.correctionIterations,
  thirdBodyExclusionRadiiM: result.thirdBodyExclusionRadiiM, lambertC3Km2PerSec2: src.best.c3Km2PerSec2,
  craft: { tdb: kept.map((s) => s.tdb.secondsSinceJ2000), posKm: kept.map((s) => [...s.pos]) },
  earthAtCraftEpochs: kept.map((s) => helio("earth", s.tdb.secondsSinceJ2000)),
  marsAtCraftEpochs: kept.map((s) => helio("mars-barycenter", s.tdb.secondsSinceJ2000)),
  earthOrbit: daily(366 * DAY).map((t) => helio("earth", t)),
  marsOrbit: daily(MARS_YEAR_S).map((t) => helio("mars-barycenter", t)),
};
writeFileSync(`${OUT}/f5-earth-mars-transfer.json`, JSON.stringify(transfer) + "\n");
console.log(JSON.stringify({ cells: n, failed: failed.length, best: { index: bestIndex, c3: c3[bestIndex] }, reproduced, transferPoints: kept.length, hourlySamples: samples.length }));
