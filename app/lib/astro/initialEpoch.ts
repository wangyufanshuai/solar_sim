import type { TdbTime, UtcCalendar } from "./contract";
import { fromTdb, timeScales } from "./timeScales";

export type InitialEpoch = Readonly<{
  input: string;
  utc: UtcCalendar;
  tdb: TdbTime;
}>;

const UTC_EPOCH = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2}(?:\.\d{1,9})?)Z)?$/;

/** An unqualified date starts at midnight UTC. J2000 explicitly denotes zero TDB seconds. */
export function parseInitialEpoch(value: string | null): InitialEpoch | null {
  const input = value?.trim() ?? "";
  if (input === "J2000") {
    const tdb: TdbTime = { scale: "TDB", secondsSinceJ2000: 0 };
    return { input, utc: fromTdb(tdb).utc, tdb };
  }

  const match = UTC_EPOCH.exec(input);
  if (!match) return null;
  const [, year, month, day, hour = "0", minute = "0", second = "0"] = match;
  const utc = { year: Number(year), month: Number(month), day: Number(day),
    hour: Number(hour), minute: Number(minute), second: Number(second) };
  try {
    return { input, utc, tdb: timeScales(utc).tdb };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return null;
  }
}
