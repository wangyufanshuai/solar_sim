import type { EphemerisService, TdbTime, TimeReadout, TimeScales, UtcCalendar, UtcInput } from "./contract";
import { tdbMinusTtSeconds } from "./tdbModel";

const DAY_SECONDS = 86400;
const UNIX_DAY_AT_J2000 = 10957;
const MJD_AT_UNIX_EPOCH = 40587;
const TT_MINUS_TAI_SECONDS = 32.184;

type UtcOffset = readonly [year: number, month: number, offsetSeconds: number, driftMjd?: number, driftPerDay?: number];

/**
 * TAI-UTC history from ERFA/SOFA dat.c, effective from 1960-01-01.
 * Pre-1972 rows include the UTC frequency drift. Later rows are leap seconds.
 * Dates after the last entry assume its offset until this table is updated.
 * https://github.com/liberfa/erfa/blob/master/src/dat.c
 * Leap rows checked against IERS Bulletin 72 (July 2026).
 * https://hpiers.obspm.fr/iers/bul/bulc/Leap_Second.dat
 */
export const UTC_OFFSETS: readonly UtcOffset[] = [
  [1960, 1, 1.4178180, 37300, 0.001296],
  [1961, 1, 1.4228180, 37300, 0.001296],
  [1961, 8, 1.3728180, 37300, 0.001296],
  [1962, 1, 1.8458580, 37665, 0.0011232],
  [1963, 11, 1.9458580, 37665, 0.0011232],
  [1964, 1, 3.2401300, 38761, 0.001296],
  [1964, 4, 3.3401300, 38761, 0.001296],
  [1964, 9, 3.4401300, 38761, 0.001296],
  [1965, 1, 3.5401300, 38761, 0.001296],
  [1965, 3, 3.6401300, 38761, 0.001296],
  [1965, 7, 3.7401300, 38761, 0.001296],
  [1965, 9, 3.8401300, 38761, 0.001296],
  [1966, 1, 4.3131700, 39126, 0.002592],
  [1968, 2, 4.2131700, 39126, 0.002592],
  [1972, 1, 10], [1972, 7, 11], [1973, 1, 12], [1974, 1, 13],
  [1975, 1, 14], [1976, 1, 15], [1977, 1, 16], [1978, 1, 17],
  [1979, 1, 18], [1980, 1, 19], [1981, 7, 20], [1982, 7, 21],
  [1983, 7, 22], [1985, 7, 23], [1988, 1, 24], [1990, 1, 25],
  [1991, 1, 26], [1992, 7, 27], [1993, 7, 28], [1994, 7, 29],
  [1996, 1, 30], [1997, 7, 31], [1999, 1, 32], [2006, 1, 33],
  [2009, 1, 34], [2012, 7, 35], [2015, 7, 36], [2017, 1, 37],
];

function utcDayOffset(unixDay: number): { offset: number; drift: number } {
  const date = new Date(unixDay * DAY_SECONDS * 1000);
  const yearMonth = date.getUTCFullYear() * 12 + date.getUTCMonth() + 1;
  for (let index = UTC_OFFSETS.length - 1; index >= 0; index--) {
    const [year, month, offset, driftMjd = 0, drift = 0] = UTC_OFFSETS[index];
    if (yearMonth >= year * 12 + month) {
      return { offset: offset + (unixDay + MJD_AT_UNIX_EPOCH - driftMjd) * drift, drift };
    }
  }
  throw new RangeError("UTC conversion requires a date on or after 1960-01-01");
}

function utcDay(unixDay: number) {
  const { offset, drift } = utcDayOffset(unixDay);
  const next = utcDayOffset(unixDay + 1);
  return {
    epochSeconds: (unixDay - UNIX_DAY_AT_J2000) * DAY_SECONDS - DAY_SECONDS / 2,
    offset,
    drift,
    leap: next.offset - (offset + drift),
  };
}

function utcCalendar(input: UtcInput): UtcCalendar {
  if (!(input instanceof Date)) return input;
  if (!Number.isFinite(input.getTime())) throw new RangeError("UTC Date must be valid");
  return {
    year: input.getUTCFullYear(), month: input.getUTCMonth() + 1, day: input.getUTCDate(),
    hour: input.getUTCHours(), minute: input.getUTCMinutes(),
    second: input.getUTCSeconds() + input.getUTCMilliseconds() / 1000,
  };
}

function calendarToDay(utc: UtcCalendar): number {
  const { year, month, day, hour, minute, second } = utc;
  if (![year, month, day, hour, minute].every(Number.isInteger) || !Number.isFinite(second)) {
    throw new RangeError("UTC fields must be finite and calendar fields must be integers");
  }
  const midnight = new Date(Date.UTC(year, month - 1, day));
  if (midnight.getUTCFullYear() !== year || midnight.getUTCMonth() + 1 !== month ||
      midnight.getUTCDate() !== day || hour < 0 || hour >= 24 || minute < 0 || minute >= 60 || second < 0) {
    throw new RangeError("UTC calendar is invalid");
  }
  const unixDay = midnight.getTime() / (DAY_SECONDS * 1000);
  const finalMinute = hour === 23 && minute === 59;
  const secondLimit = 60 + (finalMinute ? utcDay(unixDay).leap : 0);
  if (second >= secondLimit) throw new RangeError("UTC second is outside this minute");
  return unixDay;
}

/** UTC calendar or Date to continuous TAI, TT and geocentric model TDB. */
export function timeScales(input: UtcInput): TimeScales {
  const utc = utcCalendar(input);
  const day = utcDay(calendarToDay(utc));
  const secondsOfDay = utc.hour * 3600 + utc.minute * 60 + utc.second;
  const taiWithinDay = secondsOfDay * (1 + day.drift / DAY_SECONDS) + day.offset;
  const ttWithinDay = taiWithinDay + TT_MINUS_TAI_SECONDS;
  const ttSeconds = day.epochSeconds + ttWithinDay;
  const tdbMinusTt = tdbMinusTtSeconds(ttSeconds);
  return {
    tai: { scale: "TAI", secondsSinceJ2000: day.epochSeconds + taiWithinDay },
    tt: { scale: "TT", secondsSinceJ2000: ttSeconds },
    tdb: { scale: "TDB", secondsSinceJ2000: day.epochSeconds + (ttWithinDay + tdbMinusTt) },
  };
}

function midnightTdb(day: ReturnType<typeof utcDay>): number {
  const ttWithinDay = day.offset + TT_MINUS_TAI_SECONDS;
  return day.epochSeconds + (ttWithinDay + tdbMinusTtSeconds(day.epochSeconds + ttWithinDay));
}

function taiToUtc(tai: { daySeconds: number; remainder: number }, tdbSeconds: number): { utc: UtcCalendar; offset: number } {
  let unixDay = UNIX_DAY_AT_J2000 + Math.floor((tai.daySeconds + tai.remainder + DAY_SECONDS / 2) / DAY_SECONDS);
  // UTC and TAI differ by less than a minute over the published table.
  for (let attempt = 0; attempt < 3; attempt++) {
    const day = utcDay(unixDay);
    const startTdb = midnightTdb(day);
    if (tdbSeconds < startTdb) {
      unixDay--;
      continue;
    }
    const next = utcDay(unixDay + 1);
    if (tdbSeconds >= midnightTdb(next)) {
      unixDay++;
      continue;
    }
    // Select UTC days in TDB so a rounded midnight maps back to the same date.
    const secondsOfDay = tdbSeconds === startTdb ? 0 :
      (tai.daySeconds - day.epochSeconds + tai.remainder - day.offset) / (1 + day.drift / DAY_SECONDS);
    const date = new Date(unixDay * DAY_SECONDS * 1000);
    const hour = Math.min(23, Math.floor(secondsOfDay / 3600));
    const minute = Math.min(59, Math.floor((secondsOfDay - hour * 3600) / 60));
    return {
      utc: {
        year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(),
        hour, minute, second: secondsOfDay - hour * 3600 - minute * 60,
      },
      offset: day.offset + secondsOfDay / DAY_SECONDS * day.drift,
    };
  }
  throw new RangeError("TAI instant could not be resolved into the UTC table");
}

/** Model TDB to UTC, preserving 23:59:60.x instead of coercing it into Date. */
export function fromTdb(tdb: TdbTime): TimeReadout {
  if (tdb.scale !== "TDB" || !Number.isFinite(tdb.secondsSinceJ2000)) {
    throw new RangeError("Expected finite TDB seconds since J2000");
  }
  const daySeconds = Math.floor((tdb.secondsSinceJ2000 + DAY_SECONDS / 2) / DAY_SECONDS) * DAY_SECONDS - DAY_SECONDS / 2;
  const tdbWithinDay = tdb.secondsSinceJ2000 - daySeconds;
  let ttWithinDay = tdbWithinDay;
  for (let iteration = 0; iteration < 3; iteration++) {
    ttWithinDay = tdbWithinDay - tdbMinusTtSeconds(daySeconds + ttWithinDay);
  }
  const ttSeconds = daySeconds + ttWithinDay;
  const taiWithinDay = ttWithinDay - TT_MINUS_TAI_SECONDS;
  const taiSeconds = daySeconds + taiWithinDay;
  const { utc, offset } = taiToUtc({ daySeconds, remainder: taiWithinDay }, tdb.secondsSinceJ2000);
  return {
    utc,
    tai: { scale: "TAI", secondsSinceJ2000: taiSeconds },
    tt: { scale: "TT", secondsSinceJ2000: ttSeconds },
    tdb,
    taiMinusUtcS: offset,
    tdbMinusTtS: tdbMinusTtSeconds(ttSeconds),
  };
}

export const astroTime = { timeScales, fromTdb } satisfies Pick<EphemerisService, "timeScales" | "fromTdb">;
