/**
 * Roadmap F5-v: pure helpers of the launch-window page (/flight/windows).
 *
 * Data (scripts/flight/f5-window-assets.mts): Codex's DE440 Earth → Mars-barycentre Lambert C3 grid,
 * one value per (departure date, flight time) cell, copied unchanged, and the full-ephemeris refined
 * transfer for the grid minimum.
 *
 * Heatmap colour: one hue (blue ramp of the dataviz reference palette, steps 100–700), mapped
 * linearly in log10(C3) over [C3_MIN, C3_MAX]. On the dark page the low-C3 (cheap) cells are the
 * light steps, so the window stands out and high cost recedes toward the surface; C3 ≥ C3_MAX takes
 * the darkest step. Cells without a Lambert solution are not on the ramp at all: they are drawn as a
 * hatched grey and listed separately, never as a cheap cell.
 *
 * Preview projection: ICRF positions rotated to the J2000 ecliptic (ECLIPTIC_FROM_ICRS) and viewed
 * from ecliptic north (x right, y up), in AU.
 */
import { ECLIPTIC_FROM_ICRS, mul } from "../../lib/skyFrame";

export const C3_MIN = 8;
export const C3_MAX = 100;
/** blue ramp, light → dark (dataviz reference palette, sequential steps 100…700) */
export const C3_RAMP = ["#cde2fb", "#b7d3f6", "#9ec5f4", "#86b6ef", "#6da7ec", "#5598e7", "#3987e5", "#2a78d6", "#256abf", "#1c5cab", "#184f95", "#104281", "#0d366b"];
export const AU_KM = 149_597_870.7;

export type LaunchWindowGridData = {
  source: string; sourceGeneratedAt: string; ephemerisSource: string; kernelRevision: string;
  target: { departure: string; arrival: string; center: string; frame: string; muKm3PerSec2: number };
  summary: { departureDates: number; timeOfFlightDays: number; cells: number; validCells: number; failedCells: number };
  publicReference: { jplC3Km2PerSec2: number; nasaLowEnergyApproxKm2PerSec2: number; comparisonNote: string };
  departureUtc: string[]; departureTdb: number[]; timeOfFlightDays: number[];
  c3Km2PerSec2: (number | null)[]; departureVInfKmPerSec: (number | null)[]; arrivalVInfKmPerSec: (number | null)[];
  failed: { i: number; status: string; reason?: string }[];
  bestIndex: number;
};

export type TransferData = {
  source: string; method: string; kernelRevision: string; frame: "ICRF"; center: "sun";
  departureUtc: string; arrivalUtc: string; timeOfFlightDays: number;
  arrivalPositionErrorKm: number; departureCorrectionKmPerSec: number; arrivalVInfKmPerSec: number; correctionIterations: number;
  thirdBodyExclusionRadiiM: Record<string, number>; lambertC3Km2PerSec2: number;
  craft: { tdb: number[]; posKm: number[][] };
  earthAtCraftEpochs: number[][]; marsAtCraftEpochs: number[][];
  earthOrbit: number[][]; marsOrbit: number[][];
};

const hex = (h: string) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));

/** ramp position in [0, 1] for a C3 value (0 = cheapest end) */
export function c3RampPosition(c3: number): number {
  const u = (Math.log10(c3) - Math.log10(C3_MIN)) / (Math.log10(C3_MAX) - Math.log10(C3_MIN));
  return Math.min(1, Math.max(0, u));
}

/** heatmap colour of a C3 value (see header); null for a cell without a solution */
export function c3Color(c3: number | null): string | null {
  if (c3 === null || !Number.isFinite(c3)) return null;
  const x = c3RampPosition(c3) * (C3_RAMP.length - 1), i = Math.min(C3_RAMP.length - 2, Math.floor(x)), f = x - i;
  const a = hex(C3_RAMP[i]!), b = hex(C3_RAMP[i + 1]!);
  return `rgb(${a.map((v, k) => Math.round(v + (b[k]! - v) * f)).join(",")})`;
}

export type GridCell = {
  index: number; d: number; t: number; departureUtc: string; arrivalUtc: string; timeOfFlightDays: number;
  c3: number | null; departureVInf: number | null; arrivalVInf: number | null; status: string; reason?: string;
};

/** a cell's values; the arrival date is departure + flight time in UTC days, as in Codex's grid */
export function gridCell(g: LaunchWindowGridData, d: number, t: number): GridCell {
  const index = d * g.timeOfFlightDays.length + t, tof = g.timeOfFlightDays[t]!;
  const f = g.failed.find((x) => x.i === index);
  return {
    index, d, t, departureUtc: g.departureUtc[d]!, timeOfFlightDays: tof,
    arrivalUtc: new Date(Date.parse(g.departureUtc[d]!) + tof * 86400_000).toISOString(),
    c3: g.c3Km2PerSec2[index] ?? null, departureVInf: g.departureVInfKmPerSec[index] ?? null, arrivalVInf: g.arrivalVInfKmPerSec[index] ?? null,
    status: f?.status ?? "ok", reason: f?.reason,
  };
}

/** the solved cell with the lowest C3 (must equal the grid's published best) */
export function lowestC3Index(g: LaunchWindowGridData): number {
  let best = -1;
  g.c3Km2PerSec2.forEach((c, i) => { if (c !== null && (best < 0 || c < g.c3Km2PerSec2[best]!)) best = i; });
  return best;
}

/** ICRF km → ecliptic-north view, AU */
export function eclipticXYAu(posKm: readonly number[]): [number, number] {
  const e = mul(ECLIPTIC_FROM_ICRS, [posKm[0]!, posKm[1]!, posKm[2]!]);
  return [e[0] / AU_KM, e[1] / AU_KM];
}

export const dateLabel = (iso: string) => iso.slice(0, 10);
