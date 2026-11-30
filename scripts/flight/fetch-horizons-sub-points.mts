/**
 * Roadmap F2 / C2 reference data: JPL Horizons sub-observer points (observer table quantity 14,
 * "Obs sub-lng & sub-lat") for
 *   - the Moon (301) seen from the Earth's centre (500@399): the sub-Earth point on the Moon;
 *   - the Earth (399) seen from the Moon's centre (500@301): the sub-Moon point on the Earth;
 * every 12 h over two 30-day spans that contain the /flight trajectories (J2000 for the F3 arcs,
 * November 2022 for the Artemis demonstration path). Times are TT; TDB − TT (< 2 ms) is ignored.
 *
 *   npx tsx scripts/flight/fetch-horizons-sub-points.mts [out.json]
 *
 * Read-only queries to https://ssd.jpl.nasa.gov/api/horizons.api; the reply text is kept per query.
 */
import { writeFileSync } from "node:fs";

const out = process.argv[2] ?? "scripts/flight/horizons-sub-points.json";
const SPANS = [
  { start: "2000-01-01 00:00", stop: "2000-01-31 00:00" },
  { start: "2022-11-01 00:00", stop: "2022-12-01 00:00" },
];
const CASES = [
  { id: "moon-sub-earth", target: "301", center: "500@399" },
  { id: "earth-sub-moon", target: "399", center: "500@301" },
];

type Row = { jdTt: number; lonDeg: number; latDeg: number };

async function query(target: string, center: string, start: string, stop: string): Promise<{ rows: Row[]; header: string }> {
  const p = new URLSearchParams({
    format: "json",
    COMMAND: `'${target}'`,
    CENTER: `'${center}'`,
    MAKE_EPHEM: "YES",
    EPHEM_TYPE: "OBSERVER",
    QUANTITIES: "'14'",
    START_TIME: `'${start}'`,
    STOP_TIME: `'${stop}'`,
    STEP_SIZE: "'12 h'",
    TIME_TYPE: "TT",
    TIME_DIGITS: "FRACSEC",
    CAL_FORMAT: "JD",
    ANG_FORMAT: "DEG",
    CSV_FORMAT: "YES",
    EXTRA_PREC: "YES",
  });
  const res = await fetch(`https://ssd.jpl.nasa.gov/api/horizons.api?${p}`);
  if (!res.ok) throw new Error(`Horizons HTTP ${res.status}`);
  const text = ((await res.json()) as { result: string }).result;
  const a = text.indexOf("$$SOE"), b = text.indexOf("$$EOE");
  if (a < 0 || b < 0) throw new Error(`no table in Horizons reply:\n${text.slice(0, 2000)}`);
  const rows = text.slice(a + 5, b).trim().split("\n").map((line) => {
    const f = line.split(",").map((s) => s.trim());
    // JDTT, (solar presence), (lunar presence), ObsSub-LON, ObsSub-LAT
    const nums = f.filter((s) => s !== "" && !Number.isNaN(Number(s))).map(Number);
    return { jdTt: nums[0]!, lonDeg: nums[nums.length - 2]!, latDeg: nums[nums.length - 1]! };
  });
  return { rows, header: text.slice(0, a) };
}

const result: Record<string, unknown> = { fetched: new Date().toISOString(), source: "JPL Horizons API, observer table quantity 14", cases: {} };
for (const c of CASES) {
  const rows: Row[] = [];
  let header = "";
  for (const s of SPANS) {
    const q = await query(c.target, c.center, s.start, s.stop);
    rows.push(...q.rows);
    header ||= q.header;
  }
  (result.cases as Record<string, unknown>)[c.id] = { target: c.target, center: c.center, rows, headerExcerpt: header.split("\n").filter((l) => /Target body|Center body|Sub-|longitude|LON|Ephemeris \/|Target pole|Target radii|Center geodetic/i.test(l)).slice(0, 20) };
  console.log(c.id, rows.length, JSON.stringify(rows[0]));
}
writeFileSync(out, JSON.stringify(result, null, 1));
