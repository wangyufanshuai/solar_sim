/** Synthetic polynomial inputs used only for parser edge cases, never presented as a mission. */
export function importCalendarFixture(options: { startSecond?: number; center?: string; acceleration?: boolean } = {}): string {
  const second = options.startSecond ?? 0;
  const start = `2000-001T12:00:${String(second).padStart(2, "0")}`;
  const end = `2000-001T12:00:${String(second + 2).padStart(2, "0")}`;
  return `CCSDS_OEM_VERS = 3.0
CREATION_DATE = 2026-11-17T00:00:00
ORIGINATOR = Synthetic parser test
META_START
OBJECT_NAME = synthetic-polynomial
OBJECT_ID = synthetic-polynomial
CENTER_NAME = ${options.center ?? "EARTH"}
REF_FRAME = ICRF
TIME_SYSTEM = TT
START_TIME = ${start}
STOP_TIME = ${end}
META_STOP
${start} 1 2 3 0 1 2${options.acceleration ? " 1D-3 0 0" : ""}
${end} 9 4 7 12 1 2${options.acceleration ? " 1D-3 0 0" : ""}
`;
}
