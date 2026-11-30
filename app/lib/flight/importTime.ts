import type { TdbTime, UtcCalendar } from "../astro/contract";
import { tdbMinusTtSeconds } from "../astro/tdbModel";
import { timeScales } from "../astro/timeScales";

export type ImportTimeSystem = "UTC" | "TAI" | "TT" | "TDB";
const DAY = 86400;
const J2000_UNIX_MS = Date.UTC(2000, 0, 1, 12);

/** SGP4 uses uniform 86400-second UTC calendar days and has no leap-second label. */
export function sgp4UtcSeconds(utc: UtcCalendar): number {
  if (utc.second >= 60) throw new RangeError("SGP4 does not define a UTC leap-second label");
  return (Date.UTC(utc.year, utc.month - 1, utc.day, utc.hour, utc.minute) - J2000_UNIX_MS) / 1000 + utc.second;
}

/** CCSDS calendar/ordinal epoch. Fractional seconds never pass through Date milliseconds. */
export function parseCalendarEpoch(text: string): UtcCalendar {
  const match = /^(\d{4})-(?:(\d{2})-(\d{2})|(\d{3}))T(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)(Z)?$/.exec(text);
  if (!match) throw new RangeError(`Unsupported calendar epoch: ${text}`);
  const year = Number(match[1]);
  let month = Number(match[2]), day = Number(match[3]);
  if (match[4]) {
    const ordinal = Number(match[4]);
    const date = new Date(Date.UTC(year, 0, ordinal));
    if (ordinal < 1 || date.getUTCFullYear() !== year) throw new RangeError("Invalid ordinal epoch");
    month = date.getUTCMonth() + 1;
    day = date.getUTCDate();
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  const hour = Number(match[5]), minute = Number(match[6]), second = Number(match[7]);
  if (year < 1960 || date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month ||
      date.getUTCDate() !== day || hour >= 24 || minute >= 60 || second >= 61) {
    throw new RangeError(`Invalid calendar epoch: ${text}`);
  }
  return { year, month, day, hour, minute, second };
}

/** Convert a declared, supported source time scale to the contract's continuous TDB seconds. */
export function importEpoch(text: string, system: ImportTimeSystem): TdbTime {
  const calendar = parseCalendarEpoch(text);
  if (system === "UTC") return timeScales(calendar).tdb;
  if (text.endsWith("Z")) throw new RangeError("Z is reserved for UTC calendar epochs");
  if (calendar.second >= 60) throw new RangeError("Leap-second labels are only valid in UTC");
  const seconds = (Date.UTC(calendar.year, calendar.month - 1, calendar.day, calendar.hour, calendar.minute) - J2000_UNIX_MS) / 1000 + calendar.second;
  if (system === "TDB") return { scale: "TDB", secondsSinceJ2000: seconds };
  if (system !== "TT" && system !== "TAI") throw new RangeError(`Unsupported time system ${system}`);
  const tt = seconds + (system === "TAI" ? 32.184 : 0);
  return { scale: "TDB", secondsSinceJ2000: tt + tdbMinusTtSeconds(tt) };
}

/** Split decimal JD before subtracting J2000, retaining sub-millisecond interchange precision. */
export function importJulianTdb(text: string): TdbTime {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(text.trim());
  if (!match) throw new RangeError(`Invalid TDB Julian date: ${text}`);
  const seconds = (Number(match[1]) - 2451545) * DAY + Number(`0.${match[2] || "0"}`) * DAY;
  if (!Number.isFinite(seconds) || !Number.isSafeInteger(Number(match[1]))) throw new RangeError("Julian date outside the supported numeric range");
  return { scale: "TDB", secondsSinceJ2000: seconds };
}
