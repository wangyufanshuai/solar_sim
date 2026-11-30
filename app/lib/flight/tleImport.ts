import { sgp4, twoline2satrec } from "satellite.js";
import type { TdbTime, UtcCalendar } from "../astro/contract";
import { fromTdb, timeScales } from "../astro/timeScales";
import { finiteVector, validateImportedEphemeris, type ImportedEphemeris, type ImportedState } from "./importedEphemeris";
import { sgp4UtcSeconds } from "./importTime";

export interface ValidatedTle {
  readonly catalogId: string;
  readonly name: string;
  readonly line1: string;
  readonly line2: string;
  readonly epochTdb: TdbTime;
  /** SGP4 uses 86400-second UTC calendar days, rather than a leap-counted TAI duration. */
  readonly epochUtcSeconds: number;
}
const J2000_UNIX_MS = Date.UTC(2000, 0, 1, 12);

function validateLine(line: string, number: 1 | 2): string {
  if (line.length !== 69 || !line.startsWith(`${number} `) || !/^[ 0-9A-Z.+-]+$/.test(line) || !/\d/.test(line[68]!)) throw new RangeError(`Invalid TLE line ${number} format`);
  let checksum = 0;
  for (const c of line.slice(0, 68)) checksum += /\d/.test(c) ? Number(c) : c === "-" ? 1 : 0;
  if (checksum % 10 !== Number(line[68])) throw new RangeError(`TLE line ${number} checksum mismatch`);
  return line;
}

/** Parse both 2-line and named 3-line TLE catalogues. Invalid records are never silently skipped. */
export function parseTleCatalog(text: string): readonly ValidatedTle[] {
  if (text.length > 32 * 1024 * 1024) throw new RangeError("TLE catalogue exceeds input size limit");
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/).filter(line => line.trim() && !line.trimStart().startsWith("#"));
  const records: ValidatedTle[] = [];
  for (let index = 0; index < lines.length;) {
    let name: string | undefined;
    if (!lines[index]!.startsWith("1 ")) name = lines[index++]!.replace(/^0 /, "").trim();
    if (index + 1 >= lines.length) throw new RangeError("Incomplete TLE pair");
    const line1 = validateLine(lines[index++]!, 1), line2 = validateLine(lines[index++]!, 2);
    const catalogId = line1.slice(2, 7).trim();
    if (!/^(?:\d{1,5}|[A-HJ-NP-Z]\d{4})$/.test(catalogId) || line1.slice(2, 7) !== line2.slice(2, 7)) throw new RangeError("TLE catalogue IDs do not match");
    if (!/^\d{2}\d{3}\.\d{8}$/.test(line1.slice(18, 32))) throw new RangeError("Invalid TLE epoch field");
    const shortYear = Number(line1.slice(18, 20)), year = shortYear < 57 ? shortYear + 2000 : shortYear + 1900;
    const dayOfYear = Number(line1.slice(20, 32));
    const daysInYear = (Date.UTC(year + 1, 0) - Date.UTC(year, 0)) / 86400000;
    if (dayOfYear < 0 || dayOfYear >= daysInYear + 1) throw new RangeError("TLE epoch day outside year");
    const midnight = new Date(Date.UTC(year, 0, Math.floor(dayOfYear)));
    const seconds = (dayOfYear - Math.floor(dayOfYear)) * 86400;
    const hour = Math.floor(seconds / 3600), minute = Math.floor((seconds - hour * 3600) / 60);
    const utc: UtcCalendar = { year: midnight.getUTCFullYear(), month: midnight.getUTCMonth() + 1, day: midnight.getUTCDate(), hour, minute,
      second: seconds - hour * 3600 - minute * 60 };
    const decimal = /^[ +-]?\d*\.\d+$/;
    if (!decimal.test(line1.slice(33, 43).trim()) ||
        !/^[ +-]\d{5}[+-]\d$/.test(line1.slice(44, 52)) || !/^[ +-]\d{5}[+-]\d$/.test(line1.slice(53, 61)) ||
        !/^\d{7}$/.test(line2.slice(26, 33)) ||
        [line2.slice(8, 16), line2.slice(17, 25), line2.slice(34, 42), line2.slice(43, 51), line2.slice(52, 63)].some(field => !decimal.test(field.trim()))) {
      throw new RangeError("Malformed TLE numeric field");
    }
    const record = twoline2satrec(line1, line2);
    const all = [record.ndot, record.nddot, record.bstar, record.inclo, record.nodeo, record.ecco, record.argpo, record.mo, record.no];
    if (!all.every(Number.isFinite) || record.inclo < 0 || record.inclo > Math.PI || record.ecco < 0 || record.ecco >= 1 || record.no <= 0 ||
        [record.nodeo, record.argpo, record.mo].some(value => value < 0 || value >= 2 * Math.PI)) throw new RangeError("Invalid TLE orbital elements");
    records.push({ catalogId, name: name || `NORAD ${catalogId}`, line1, line2, epochTdb: timeScales(utc).tdb, epochUtcSeconds: sgp4UtcSeconds(utc) });
  }
  if (!records.length) throw new RangeError("TLE catalogue is empty");
  return records;
}

/** Sample one TLE in its native geocentric TEME frame, preserving both position and velocity. */
export function importTle(record: ValidatedTle, epochs: readonly TdbTime[], sourceReference: string, maxAgeDays = 7): ImportedEphemeris {
  if (!epochs.length || epochs.length > 1_000_000) throw new RangeError("SGP4 requires a bounded nonempty epoch list");
  if (!Number.isFinite(maxAgeDays) || maxAgeDays <= 0) throw new RangeError("TLE maximum age must be finite and positive");
  const first = fromTdb(epochs[0]!), last = fromTdb(epochs.at(-1)!);
  if (first.taiMinusUtcS !== last.taiMinusUtcS) throw new RangeError("Split SGP4 replay windows at UTC leap-second boundaries");
  const satrec = twoline2satrec(record.line1, record.line2);
  const states = epochs.map((tdb): ImportedState => {
    const secondsFromEpoch = sgp4UtcSeconds(fromTdb(tdb).utc) - record.epochUtcSeconds;
    if (Math.abs(secondsFromEpoch) > maxAgeDays * 86400) throw new RangeError("TLE epoch age exceeds the requested replay policy");
    const state = sgp4(satrec, secondsFromEpoch / 60);
    if (!state || satrec.error !== 0) throw new RangeError(`SGP4 failed for ${record.catalogId}: code ${satrec.error}`);
    return { tdb: { ...tdb }, posKm: finiteVector([state.position.x, state.position.y, state.position.z], "SGP4 position"),
      velKmPerSec: finiteVector([state.velocity.x, state.velocity.y, state.velocity.z], "SGP4 velocity") };
  });
  return validateImportedEphemeris({ craftId: `norad:${record.catalogId}`, name: record.name, source: "SGP4", sourceReference,
    segments: [{ frame: "TEME", center: { bodyId: "earth" }, timeSystem: "UTC", states,
      usableStart: states[0]!.tdb, usableEnd: states.at(-1)!.tdb }],
    notes: ["SGP4 WGS72, satellite.js 7.0.0. TEME requires an explicit frame conversion.",
      "Prediction age and orbital-fit uncertainty are not inferred from numerical implementation agreement. Mass, thrust and attitude are absent from TLE."] });
}

/** Epoch at a specified SGP4 elapsed UTC-calendar duration, avoiding a large-JD subtraction. */
export function tleEpochAtOffset(record: ValidatedTle, secondsFromEpoch: number): TdbTime {
  if (!Number.isFinite(secondsFromEpoch)) throw new RangeError("SGP4 offset must be finite");
  const seconds = record.epochUtcSeconds + secondsFromEpoch;
  const floor = Math.floor(seconds), date = new Date(J2000_UNIX_MS + floor * 1000);
  return timeScales({ year: date.getUTCFullYear(), month: date.getUTCMonth()+1, day: date.getUTCDate(),
    hour: date.getUTCHours(), minute: date.getUTCMinutes(), second: date.getUTCSeconds()+seconds-floor }).tdb;
}
