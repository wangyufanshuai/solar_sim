import type { FictionBodyId } from "./fictionReplayContract";
import { HANHAI_ID, HOURGLASS_ID } from "./hourglassSystem";

export interface HourglassClimateNode {
  readonly elapsedJulianYears: number;
  readonly irradianceWm2ByStar: readonly number[];
  readonly temperatureK: readonly number[];
}

export interface HourglassClimateSeries {
  readonly counterfactual: true;
  readonly scenarioId: typeof HOURGLASS_ID;
  readonly planetId: typeof HANHAI_ID;
  readonly epoch: "hourglass-era-zero";
  readonly outerSemimajorAxisAu: number;
  readonly outerPeriodJulianYears: number;
  readonly innerPeriodJulianYears: number;
  readonly nodeStepJulianYears: number;
  readonly climateStepsPerJulianYear: number;
  /** Beam-normal irradiance is stored in this star order. */
  readonly starIds: readonly FictionBodyId[];
  /** Temperatures are stored in this equal-area latitude grid. */
  readonly latitudeDeg: readonly number[];
  /** Index of this window's first node in the full published series. */
  readonly sourceNodeOffset?: number;
  readonly nodes: readonly HourglassClimateNode[];
}

export interface HourglassClimateReading {
  readonly nodeIndex: number;
  readonly nodeJulianYears: number;
  readonly temperatureK: number;
  readonly irradianceWm2ByStar: readonly number[];
}

export function validateHourglassClimateSeries(series: HourglassClimateSeries): void {
  const { nodes, starIds, latitudeDeg, nodeStepJulianYears, outerPeriodJulianYears } = series;
  const offset = series.sourceNodeOffset ?? 0;
  if (!series.counterfactual || series.scenarioId !== HOURGLASS_ID || series.planetId !== HANHAI_ID ||
      series.epoch !== "hourglass-era-zero" || !Number.isFinite(series.outerSemimajorAxisAu) ||
      series.outerSemimajorAxisAu <= 0 || !Number.isFinite(series.innerPeriodJulianYears) ||
      series.innerPeriodJulianYears <= 0 || !Number.isFinite(outerPeriodJulianYears) || outerPeriodJulianYears <= 0 ||
      !Number.isFinite(nodeStepJulianYears) || nodeStepJulianYears <= 0 || nodeStepJulianYears > outerPeriodJulianYears / 50 ||
      !Number.isSafeInteger(series.climateStepsPerJulianYear) || series.climateStepsPerJulianYear < 1 ||
      !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(offset + nodes.length - 1) ||
      starIds.length !== 3 || new Set(starIds).size !== starIds.length ||
      latitudeDeg.length === 0 || latitudeDeg.some((lat, i) => !Number.isFinite(lat) ||
        Math.abs(lat) > 90 || (i > 0 && lat <= latitudeDeg[i - 1]!)) || nodes.length < 2) {
    throw new RangeError("Invalid Hourglass climate series or sampling grid");
  }
  const firstNodeJulianYears = nodes[0]!.elapsedJulianYears;
  const invalidNode = nodes.find((node, i) => node.elapsedJulianYears !== firstNodeJulianYears + i * nodeStepJulianYears ||
      node.irradianceWm2ByStar.length !== starIds.length || node.temperatureK.length !== latitudeDeg.length ||
      node.irradianceWm2ByStar.some(value => !Number.isFinite(value) || value < 0) ||
      node.temperatureK.some(value => !Number.isFinite(value) || value <= 0));
  if (invalidNode) {
    throw new RangeError(`Invalid Hourglass climate node at ${invalidNode.elapsedJulianYears}`);
  }}

/** A node summarizes the interval ending at its timestamp. Use the latest completed interval. */
export function readHourglassClimate(
  series: HourglassClimateSeries, latitudeBandIndex: number, timeJulianYears: number,
): HourglassClimateReading {
  if (!Number.isInteger(latitudeBandIndex) || latitudeBandIndex < 0 || latitudeBandIndex >= series.latitudeDeg.length ||
      !Number.isFinite(timeJulianYears) ||
      timeJulianYears < series.nodes[0]!.elapsedJulianYears ||
      timeJulianYears > series.nodes.at(-1)!.elapsedJulianYears) {
    throw new RangeError("Hourglass climate read lies outside the available time or latitude range");
  }
  let low = 0, high = series.nodes.length - 1;
  while (low < high) {
    const middle = low + Math.ceil((high - low) / 2);
    if (series.nodes[middle]!.elapsedJulianYears > timeJulianYears) high = middle - 1;
    else low = middle;
  }
  const node = series.nodes[low]!;
  return { nodeIndex: (series.sourceNodeOffset ?? 0) + low, nodeJulianYears: node.elapsedJulianYears,
    temperatureK: node.temperatureK[latitudeBandIndex]!, irradianceWm2ByStar: node.irradianceWm2ByStar };
}

export async function loadHourglassClimate(window: "full" | "narrative" = "full"): Promise<HourglassClimateSeries> {
  const { default: data } = window === "narrative"
    ? await import("../fixtures/fiction-narrative-climate.json")
    : await import("../fixtures/hourglass-climate.json");
  const series = data as HourglassClimateSeries;
  validateHourglassClimateSeries(series);
  return series;
}
