/**
 * Roadmap F / C2: the flight HUD's time labels. The HUD shows exactly these strings; nothing in
 * the view recomputes a time, so a label matches the time-scale output it was formatted from.
 */
import type { TimeReadout } from "../../lib/astro/contract";
import { labelSeconds, labelToCalendar, tdbToJd, type CalendarParts } from "./calendarLabels";

export type TimeScaleName = "UTC" | "TT" | "TDB";

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** calendar label rounded to `digits` decimals of a second, with carry (23:59:59.9996 → next minute) */
export function formatCalendar(p: CalendarParts, digits = 3): string {
  const unit = 10 ** digits;
  const limit = (p.second >= 60 ? 61 : 60) * unit; // a leap second's minute has 61 s
  let q = p;
  let n = Math.round(p.second * unit);
  if (n >= limit) {
    q = labelToCalendar(labelSeconds({ ...p, second: 0 }) + 60);
    n -= limit;
  }
  const s = Math.floor(n / unit), f = n - s * unit;
  const frac = digits > 0 ? `.${pad(f, digits)}` : "";
  return `${q.year}-${pad(q.month)}-${pad(q.day)} ${pad(q.hour)}:${pad(q.minute)}:${pad(s)}${frac}`;
}

export type TimeLabels = Record<TimeScaleName, string> & { taiMinusUtc: string; tdbMinusTt: string; jdTdb: string };

export function timeLabels(r: TimeReadout, digits = 3): TimeLabels {
  const dUs = r.tdbMinusTtS * 1e6;
  return {
    UTC: `${formatCalendar(r.utc, digits)} UTC`,
    TT: `${formatCalendar(labelToCalendar(r.tt.secondsSinceJ2000), digits)} TT`,
    TDB: `${formatCalendar(labelToCalendar(r.tdb.secondsSinceJ2000), digits)} TDB`,
    taiMinusUtc: `TAI−UTC ${r.taiMinusUtcS} s`,
    tdbMinusTt: `TDB−TT ${dUs >= 0 ? "+" : "−"}${Math.abs(dUs).toFixed(1)} µs`,
    jdTdb: `JD ${tdbToJd(r.tdb).toFixed(6)} TDB`,
  };
}
