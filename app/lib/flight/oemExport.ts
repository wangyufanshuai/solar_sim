import { importEpoch } from "./importTime";
import { validateImportedEphemeris, type ImportedSegment } from "./importedEphemeris";

const j2000UnixMs = Date.UTC(2000, 0, 1, 12);

/** Format a TDB calendar label without passing fractional seconds through Date. */
export function formatTdbCalendar(secondsSinceJ2000: number): string {
  const whole = Math.floor(secondsSinceJ2000);
  const nanos = Math.round((secondsSinceJ2000 - whole) * 1e9);
  const second = whole + (nanos === 1e9 ? 1 : 0);
  const calendar = new Date(j2000UnixMs + second * 1000).toISOString().slice(0, 19);
  return calendar + "." + String(nanos % 1e9).padStart(9, "0");
}

/** CCSDS 502.0-B-3 KVN export for geometric Cartesian ICRF/TDB samples. */
export function exportOem({
  objectName, objectId, creationDateUtc, segments,
}: {
  readonly objectName: string;
  readonly objectId: string;
  readonly creationDateUtc: string;
  readonly segments: readonly ImportedSegment[];
}): string {
  importEpoch(creationDateUtc, "UTC");
  if ([objectName, objectId].some(value => !value.trim() || /[\r\n]/u.test(value))) {
    throw new RangeError("OEM identity must fit a single metadata line");
  }
  validateImportedEphemeris({
    craftId: objectId, name: objectName, source: "OEM", sourceReference: "Orbit Atlas", segments, notes: [],
  });
  const lines = ["CCSDS_OEM_VERS = 3.0", "CREATION_DATE = " + creationDateUtc, "ORIGINATOR = ORBIT ATLAS"];
  for (const arc of segments) {
    if (arc.frame !== "ICRF" || arc.timeSystem !== "TDB") throw new RangeError("OEM export requires ICRF/TDB");
    const start = arc.states[0]!.tdb.secondsSinceJ2000, end = arc.states.at(-1)!.tdb.secondsSinceJ2000;
    const center = arc.center === "SSB" ? "SOLAR SYSTEM BARYCENTER" : arc.center.bodyId.replace(/-barycenter$/u, " barycenter").toUpperCase();
    lines.push("", "META_START", "OBJECT_NAME = " + objectName, "OBJECT_ID = " + objectId,
      "CENTER_NAME = " + center, "REF_FRAME = ICRF", "TIME_SYSTEM = TDB",
      "START_TIME = " + formatTdbCalendar(start), "STOP_TIME = " + formatTdbCalendar(end));
    if (start !== arc.usableStart.secondsSinceJ2000) {
      lines.push("USEABLE_START_TIME = " + formatTdbCalendar(arc.usableStart.secondsSinceJ2000));
    }
    if (end !== arc.usableEnd.secondsSinceJ2000) {
      lines.push("USEABLE_STOP_TIME = " + formatTdbCalendar(arc.usableEnd.secondsSinceJ2000));
    }
    if (arc.states.length >= 2) lines.push("INTERPOLATION = HERMITE", "INTERPOLATION_DEGREE = 3");
    lines.push("META_STOP", "");
    for (const state of arc.states) {
      lines.push([formatTdbCalendar(state.tdb.secondsSinceJ2000), ...state.posKm, ...state.velKmPerSec,
        ...state.accelerationKmPerSec2 ?? []].join(" "));
    }
  }
  return lines.join("\n") + "\n";
}
