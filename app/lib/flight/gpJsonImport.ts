import type { TdbTime } from "../astro/contract";
import { timeScales } from "../astro/timeScales";
import { parseCalendarEpoch, sgp4UtcSeconds } from "./importTime";

export interface GpJsonRecord {
  readonly catalogId: string;
  readonly objectName: string;
  readonly objectId: string | null;
  readonly epochUtc: string;
  readonly epochTdb: TdbTime;
  readonly epochUtcSeconds: number;
  readonly meanMotionRevPerDay: number;
  readonly eccentricity: number;
  readonly inclinationDeg: number;
  readonly rightAscensionDeg: number;
  readonly argumentOfPerigeeDeg: number;
  readonly meanAnomalyDeg: number;
  readonly meanMotionDotRevPerDay2: number | null;
  readonly meanMotionDdotRevPerDay3: number | null;
  readonly bstar: number;
  readonly ephemerisType: number | null;
  readonly classificationType: string | null;
  readonly elementSetNumber: number | null;
  readonly revolutionNumber: number | null;
  readonly centerName: "EARTH";
  readonly referenceFrame: "TEME";
  readonly timeSystem: "UTC";
  readonly meanElementTheory: "SGP4";
}

export interface GpJsonCatalog {
  readonly format: "GP-JSON";
  readonly sourceReference: string;
  readonly records: readonly GpJsonRecord[];
}

export const MAX_GP_JSON_BYTES = 128 * 1024 * 1024;

function recordObject(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new RangeError(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function requiredString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string" || !value.trim()) throw new RangeError(`GP JSON requires ${key}`);
  return value.trim();
}

function optionalString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new RangeError(`GP JSON ${key} must be a string or null`);
  return value.trim() || null;
}

function numberField(record: Record<string, unknown>, key: string, optional = false): number | null {
  const value = record[key];
  if (value === undefined || value === null || value === "") {
    if (optional) return null;
    throw new RangeError(`GP JSON requires ${key}`);
  }
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(number)) throw new RangeError(`GP JSON ${key} must be finite`);
  return number;
}

function integerField(record: Record<string, unknown>, key: string): number | null {
  const value = numberField(record, key, true);
  if (value !== null && !Number.isSafeInteger(value)) throw new RangeError(`GP JSON ${key} must be an integer`);
  return value;
}

function catalogId(record: Record<string, unknown>): string {
  const raw = record.NORAD_CAT_ID;
  const value = typeof raw === "number" && Number.isSafeInteger(raw) ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  if (!/^\d{1,9}$/.test(value) || Number(value) === 0) throw new RangeError("GP JSON NORAD_CAT_ID must be a 1-9 digit string");
  return String(Number(value));
}

function parseRecord(input: unknown, index: number): GpJsonRecord {
  const raw = recordObject(input, `GP JSON record ${index}`);
  const id = catalogId(raw);
  const epochUtc = requiredString(raw, "EPOCH");
  const calendar = parseCalendarEpoch(epochUtc);
  const epochTdb = timeScales(calendar).tdb;
  const epochUtcSeconds = sgp4UtcSeconds(calendar);
  const meanMotionRevPerDay = numberField(raw, "MEAN_MOTION")!;
  const eccentricity = numberField(raw, "ECCENTRICITY")!;
  const inclinationDeg = numberField(raw, "INCLINATION")!;
  const rightAscensionDeg = numberField(raw, "RA_OF_ASC_NODE")!;
  const argumentOfPerigeeDeg = numberField(raw, "ARG_OF_PERICENTER")!;
  const meanAnomalyDeg = numberField(raw, "MEAN_ANOMALY")!;
  if (!(meanMotionRevPerDay > 0) || !(eccentricity >= 0 && eccentricity < 1)) throw new RangeError(`GP JSON orbital elements invalid at record ${index}`);
  if (inclinationDeg < 0 || inclinationDeg > 180 || [rightAscensionDeg, argumentOfPerigeeDeg, meanAnomalyDeg].some(value => value < 0 || value >= 360)) throw new RangeError(`GP JSON angle outside range at record ${index}`);
  const center = optionalString(raw, "CENTER_NAME") ?? "EARTH";
  const frame = optionalString(raw, "REF_FRAME") ?? "TEME";
  const timeSystem = optionalString(raw, "TIME_SYSTEM") ?? "UTC";
  const theory = optionalString(raw, "MEAN_ELEMENT_THEORY") ?? "SGP4";
  if (center !== "EARTH" || frame !== "TEME" || timeSystem !== "UTC" || theory !== "SGP4") throw new RangeError("GP JSON must describe Earth/TEME/UTC/SGP4 data");
  const ephemerisType = integerField(raw, "EPHEMERIS_TYPE");
  if (ephemerisType !== null && ephemerisType !== 0) throw new RangeError("GP JSON requires SGP4 ephemeris type 0");
  return {
    catalogId: id,
    objectName: optionalString(raw, "OBJECT_NAME") ?? `NORAD ${id}`,
    objectId: optionalString(raw, "OBJECT_ID"),
    epochUtc, epochTdb, epochUtcSeconds, meanMotionRevPerDay, eccentricity, inclinationDeg, rightAscensionDeg,
    argumentOfPerigeeDeg, meanAnomalyDeg,
    meanMotionDotRevPerDay2: numberField(raw, "MEAN_MOTION_DOT", true),
    meanMotionDdotRevPerDay3: numberField(raw, "MEAN_MOTION_DDOT", true),
    bstar: numberField(raw, "BSTAR")!,
    ephemerisType,
    classificationType: optionalString(raw, "CLASSIFICATION_TYPE"),
    elementSetNumber: integerField(raw, "ELEMENT_SET_NO"),
    revolutionNumber: integerField(raw, "REV_AT_EPOCH"),
    centerName: "EARTH", referenceFrame: "TEME", timeSystem: "UTC", meanElementTheory: "SGP4",
  };
}

/** Parse CelesTrak GP JSON or JSON-PRETTY without silently dropping malformed records. */
export function parseGpJsonCatalog(text: string, sourceReference: string): GpJsonCatalog {
  if (!sourceReference || text.length > MAX_GP_JSON_BYTES) throw new RangeError("GP JSON source or size is invalid");
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch (error) { throw new RangeError(`GP JSON is invalid: ${error instanceof Error ? error.message : String(error)}`); }
  const root = Array.isArray(parsed) ? null : recordObject(parsed, "GP JSON root");
  const rows = Array.isArray(parsed) ? parsed : root && Array.isArray(root.DATA) ? root.DATA : root && Array.isArray(root.data) ? root.data : null;
  if (!rows || !rows.length) throw new RangeError("GP JSON must contain a nonempty record array");
  const records = rows.map(parseRecord);
  const ids = new Set<string>();
  for (const record of records) {
    if (ids.has(record.catalogId)) throw new RangeError(`Duplicate GP JSON catalogue ID ${record.catalogId}`);
    ids.add(record.catalogId);
  }
  return Object.freeze({format: "GP-JSON", sourceReference, records: Object.freeze(records)});
}
