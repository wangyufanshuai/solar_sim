/**
 * Roadmap F / C2: calendar labels for the flight HUD. The time-scale conversions themselves
 * (UTC <-> TAI <-> TT <-> TDB, leap seconds, TDB - TT series) come from Codex's F1
 * `app/lib/astro/timeScales.ts` (validated against SOFA, < 1 us); this file only turns
 * seconds into calendar labels and back.
 *
 * "Label seconds" (contract review B1): seconds since a scale's own 2000-01-01T12:00:00 label,
 * one float64, every calendar day counted as 86,400 s. Inside a UTC leap second the calendar
 * carries `second` >= 60; label seconds are not used for UTC instants.
 */

import type { TdbTime, UtcCalendar } from "../../lib/astro/contract";

/** a calendar label on any scale; `second` may be ≥ 60 inside a UTC leap second */
export type CalendarParts = UtcCalendar;

const DAY_S = 86400;

/** days from 2000-01-01 to a proleptic Gregorian date (H. Hinnant's days_from_civil) */
function daysFromCivil(y: number, m: number, d: number): number {
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 730425; // 730425 = days from 0000-03-01 to 2000-01-01
}

function civilFromDays(z: number): [number, number, number] {
  z += 730425;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d];
}

/** calendar label → label seconds since 2000-01-01T12:00:00 (every day 86,400 s) */
export function labelSeconds(p: CalendarParts): number {
  return (daysFromCivil(p.year, p.month, p.day) * DAY_S - DAY_S / 2) + p.hour * 3600 + p.minute * 60 + p.second;
}

export function labelToCalendar(sec: number): CalendarParts {
  const t = sec + DAY_S / 2;
  const days = Math.floor(t / DAY_S);
  let sod = t - days * DAY_S;
  const [year, month, day] = civilFromDays(days);
  const hour = Math.floor(sod / 3600); sod -= hour * 3600;
  const minute = Math.floor(sod / 60); sod -= minute * 60;
  return { year, month, day, hour, minute, second: sod };
}

/** Julian Date on the TDB scale, for display only (a JD float64 resolves ≈ 24 µs; contract review B1) */
export const tdbToJd = (tdb: TdbTime) => 2451545.0 + tdb.secondsSinceJ2000 / DAY_S;
export const tdbTime = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });
