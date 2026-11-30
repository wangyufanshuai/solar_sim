import type { ValidatedTle } from "./tleImport";

const ALPHA5_PREFIXES = "ABCDEFGHJKLMNPQRSTUVWXYZ";

function numericId(value: string): number {
  if (/^\d+$/.test(value)) return Number(value);
  return (10 + ALPHA5_PREFIXES.indexOf(value[0]!)) * 10000 + Number(value.slice(1));
}

function fullYear(twoDigits: string): number {
  const year = Number(twoDigits);
  return year < 57 ? 2000 + year : 1900 + year;
}

function impliedDecimalExponent(text: string): number {
  return Number(`${text[0] === "-" ? "-" : ""}0.${text.slice(1, 6)}e${text.slice(6)}`);
}

/** Produce OMM field names without changing the orbital elements of a validated TLE. */
export function gpFieldsFromTle(record: ValidatedTle) {
  const {line1, line2} = record;
  const year = fullYear(line1.slice(18, 20));
  const day = Number(line1.slice(20, 23));
  const microseconds = Number(line1.slice(24, 32)) * 864;
  const seconds = Math.floor(microseconds / 1e6);
  const utc = new Date(Date.UTC(year, 0, day) + seconds * 1000).toISOString().slice(0, 19);
  const fraction = String(microseconds % 1e6).padStart(6, "0");
  const launchId = line1.slice(9, 17).trim();
  return {
    OBJECT_NAME: record.name,
    OBJECT_ID: launchId ? `${fullYear(launchId.slice(0, 2))}-${launchId.slice(2)}` : null,
    NORAD_CAT_ID: String(numericId(record.catalogId)),
    EPOCH: `${utc}.${fraction}Z`,
    MEAN_MOTION: Number(line2.slice(52, 63)),
    ECCENTRICITY: Number(`0.${line2.slice(26, 33)}`),
    INCLINATION: Number(line2.slice(8, 16)),
    RA_OF_ASC_NODE: Number(line2.slice(17, 25)),
    ARG_OF_PERICENTER: Number(line2.slice(34, 42)),
    MEAN_ANOMALY: Number(line2.slice(43, 51)),
    MEAN_MOTION_DOT: Number(line1.slice(33, 43)),
    MEAN_MOTION_DDOT: impliedDecimalExponent(line1.slice(44, 52)),
    BSTAR: impliedDecimalExponent(line1.slice(53, 61)),
    EPHEMERIS_TYPE: Number(line1[62]),
    CLASSIFICATION_TYPE: line1[7],
    ELEMENT_SET_NO: Number(line1.slice(64, 68)),
    REV_AT_EPOCH: Number(line2.slice(63, 68)),
  };
}
