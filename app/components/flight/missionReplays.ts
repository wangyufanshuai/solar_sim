/**
 * Roadmap F4 (Claude side): real-data replays on /flight. The source files are read unchanged and
 * turned into contract trajectories only by Codex's import layer (app/lib/flight/missionReplay.ts):
 * `importMission` parses OEM / TLE, `createMissionReplay` converts the native frame to ICRF and
 * attaches the declared auxiliary-data model. Nothing here changes a position or velocity.
 *
 * ISS · OEM: the NASA/JSC TOPO OEM excerpt (31 states, 4 min apart, EME2000, UTC). The replay keeps
 * the source epochs. Mass is the constant from the file's `COMMENT MASS=` line (status "modeled":
 * a source-stated constant, not telemetry); thrust and attitude are not in the file ("unavailable").
 * ISS · TLE: the CelesTrak ISS element set propagated with SGP4 (satellite.js, TEME → ICRF) every
 * 60 s over the same usable interval as the OEM, so the two sources can be switched at the same
 * instant. Mass, thrust and attitude are absent from a TLE ("unavailable").
 * For "unavailable" fields the contract still needs numbers: zero thrust, identity attitude and a
 * 1 kg placeholder mass (so thrust / mass stays finite in the consistency check). The page hides
 * those readouts (`hiddenReadouts`); they never reach the screen.
 *
 * Source cross-check (TLE entry only): the SGP4 positions are evaluated at the OEM's own source
 * epochs and compared point by point with the OEM states after both are in ICRF; the largest
 * distance is shown next to the source. This is the difference between two data sources, not the
 * error of either.
 *
 * Events (F4-c′): the only events on these replays are periapses derived by the import layer
 * (`derivePeriapsisEvents`: a root of the radial velocity of the interpolated source states, found by
 * bisection to 1 µs). They are model events, not source annotations; `eventBasis: "derived"` tells
 * the page to mark them as such.
 *
 * Starlink · GP (P3-v): the same 44714 replay without companions; the page adds Codex's 10,605-object
 * GP snapshot as one point set (gpCloud.ts, GpCatalogCloud.tsx).
 *
 * Starlink · TLE: the first Starlink record of the repository catalogue excerpt (NORAD 44714)
 * propagated with SGP4 every 60 s for 6 h from its own TLE epoch, the same grid as Codex's
 * `real-starlink-sgp4-replay.json`. The other records of the excerpt (three Starlinks and the ISS)
 * are sampled with SGP4 at the same TDB epochs and drawn as companion tracks; the page shows a
 * user-chosen number of them (density control). The full Starlink catalogue is not in the repository.
 *
 * Eclipse events (F4-e): Codex's published penumbra / umbra crossings for exactly these three replays
 * (`scripts/fixtures/f4-eclipse-events.json`, see docs/handoff/f4-eclipse-events.md): finite Sun disc,
 * spherical Earth (6378.137 km) and Sun (695 700 km), geometric same-epoch ICRF, roots of the boundary
 * functions on the replay's cubic-Hermite arc with DE440s Sun positions; 28 crossings, ≤ 0.908 ms
 * from CSPICE `gfoclt_c` on the same model. They are attached only when the fixture's craft, start and
 * end match the replay (to 1 µs); otherwise the replay gets no eclipse events and says why. Times are
 * copied, not recomputed, so they do not depend on which ephemeris the page loaded. The phase at the
 * start of the replay comes with them (`initialPhase`): a replay that starts in shadow shows that
 * state, not an invented entry event.
 *
 * Loading: the fixture files are referenced with `new URL(…, import.meta.url)`, which webpack turns
 * into a static asset fetched when the entry is chosen; under Node (tests) the same URL is a file URL
 * and is read from disk.
 */
import type { TdbTime, Trajectory } from "../../lib/astro/contract";
import {
  createMissionReplay,
  importMission,
  sampleMissionIcrf,
  type MissionReplay,
  type ReplayAncillaryModel,
} from "../../lib/flight/missionReplay";
import type { ImportedEphemeris } from "../../lib/flight/importedEphemeris";
import { parseTleCatalog, tleEpochAtOffset } from "../../lib/flight/tleImport";
import type { EclipseEventSet, EclipseModel } from "../../lib/flight/eclipseEvents";
import { PHASE_NAME, type IlluminationPhase } from "./flightEvents";

export type MissionImportInfo = MissionReplay["importInfo"];
/** largest |TLE − OEM| over the OEM's source epochs, km, both in ICRF */
export type SourceCrossCheck = { againstFormat: "OEM"; epochs: number; maxKm: number; rmsKm: number };
/** another object of the same source, sampled at the replay's epochs and drawn as a companion track */
export type CompanionTrack = { id: string; label: string; traj: Trajectory };
export type LoadedMissionReplay = {
  traj: Trajectory;
  importInfo: MissionImportInfo;
  /** source format as the user knows it (the contract's provenance names the propagator: SGP4) */
  format: "OEM" | "TLE";
  /** the file the replay was read from, repository path */
  fixturePath: string;
  crossCheck?: SourceCrossCheck;
  /** "derived": every event on `traj` was derived by the import layer, none comes from the source */
  eventBasis: "derived";
  companions?: CompanionTrack[];
  /** F4-e: lighting model and phases for the eclipse events on `traj`, or why there are none */
  eclipse?: EclipseOverlay | { mismatch: string };
  /** P3-v: draw Codex's GP catalogue snapshot around the replay (gpCloud.ts) */
  gpCatalog?: true;
};

/** what the page needs besides the events themselves */
export type EclipseOverlay = {
  initialPhase: IlluminationPhase;
  finalPhase: IlluminationPhase;
  model: EclipseModel;
  ephemerisRevision: string;
  /** largest |derived − CSPICE| over this replay's crossings, s */
  maxCspiceErrorS: number;
  /** grazing contacts reported separately by the search (none on the three replays) */
  contacts: number;
  fixturePath: string;
};

/** Codex's eclipse fixture, the parts read here */
export type EclipseFixture = {
  missions: Record<string, {
    passed: boolean;
    result: EclipseEventSet;
    errors: { boundary: string; rows: { kind: string; derivedTdbSeconds: number; signedErrorS: number }[] }[];
  }>;
};

const ISS_OEM_PATH = "scripts/fixtures/iss-oem-excerpt.txt";
const ISS_TLE_PATH = "scripts/fixtures/mission-catalog.tle";
const issOemUrl = () => new URL("../../../scripts/fixtures/iss-oem-excerpt.txt", import.meta.url);
const tleCatalogUrl = () => new URL("../../../scripts/fixtures/mission-catalog.tle", import.meta.url);
const ECLIPSE_PATH = "scripts/fixtures/f4-eclipse-events.json";
const eclipseUrl = () => new URL("../../../scripts/fixtures/f4-eclipse-events.json", import.meta.url);
const ISS_OEM_REFERENCE = "NASA/JSC/FOD/TOPO ISS.OEM_J2K_EPH.txt（2026-11-17 取得，节选前 31 个状态）";
const TLE_REFERENCE = "CelesTrak GP，NORAD 25544（2026-11-17 取得）";
const ISS_CATALOG_ID = "25544";
/** SGP4 sampling step for the TLE replay, s */
export const TLE_STEP_S = 60;

async function fixtureText(url: URL): Promise<string> {
  if (url.protocol === "file:") {
    const { readFile } = await import(/* webpackIgnore: true */ "node:fs/promises");
    return readFile(url, "utf8");
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url.pathname}: HTTP ${r.status}`);
  return r.text();
}

const ZERO_THRUST = [0, 0, 0] as const;
const IDENTITY = [0, 0, 0, 1] as const;
/** contract placeholder for an unavailable mass; never displayed */
const PLACEHOLDER_MASS_KG = 1;

/** the OEM's `COMMENT MASS=<kg>` value; throws when the file states none */
export function oemCommentMassKg(arc: ImportedEphemeris): number {
  for (const c of arc.comments ?? []) {
    const m = /\bMASS=([0-9.]+)/.exec(c);
    if (m) return Number(m[1]);
  }
  throw new Error("OEM has no MASS comment");
}

export function issOemReplay(text: string): LoadedMissionReplay {
  const arc = importMission({ format: "OEM", content: text, sourceReference: ISS_OEM_REFERENCE });
  const massKg = oemCommentMassKg(arc);
  const ancillary: ReplayAncillaryModel = {
    status: { mass: "modeled", thrust: "unavailable", attitude: "unavailable" },
    description: `质量取 OEM 注释 MASS=${massKg} kg 的常值（源文件声明，不是遥测）；源文件没有推力和姿态。`,
    sample: () => ({ massKg, thrustN: [...ZERO_THRUST], attitude: [...IDENTITY] }),
  };
  const { trajectory, importInfo } = createMissionReplay(arc, { segmentIndex: 0, ancillary, derivePeriapsis: true });
  return { traj: trajectory, importInfo, format: "OEM", fixturePath: ISS_OEM_PATH, eventBasis: "derived" };
}

const TLE_ANCILLARY: ReplayAncillaryModel = {
  status: { mass: "unavailable", thrust: "unavailable", attitude: "unavailable" },
  description: "TLE 只有平均根数，没有质量、推力和姿态。",
  sample: () => ({ massKg: PLACEHOLDER_MASS_KG, thrustN: [...ZERO_THRUST], attitude: [...IDENTITY] }),
};

/**
 * epochs start + k·step, then `end` itself; a grid point within step/1000 of `end` is replaced by
 * `end` (no microsecond-long last segment from rounding)
 */
function epochGrid(start: TdbTime, end: TdbTime, step: number): TdbTime[] {
  const a = start.secondsSinceJ2000, b = end.secondsSinceJ2000, out: TdbTime[] = [];
  for (let k = 0; a + k * step < b - step / 1000; k++) out.push({ scale: "TDB", secondsSinceJ2000: a + k * step });
  out.push({ scale: "TDB", secondsSinceJ2000: b });
  return out;
}

/** the ISS TLE propagated with SGP4 over the OEM's usable interval, plus the point-by-point source comparison */
export function issTleReplay(tleText: string, oemText: string): LoadedMissionReplay {
  const oem = importMission({ format: "OEM", content: oemText, sourceReference: ISS_OEM_REFERENCE });
  const seg = oem.segments[0]!;
  const tle = importMission({ format: "TLE", content: tleText, sourceReference: TLE_REFERENCE, catalogId: ISS_CATALOG_ID, epochs: epochGrid(seg.usableStart, seg.usableEnd, TLE_STEP_S) });
  const { trajectory, importInfo } = createMissionReplay(tle, { segmentIndex: 0, ancillary: TLE_ANCILLARY, derivePeriapsis: true });
  // SGP4 evaluated at the OEM's own epochs (not interpolated), both converted to ICRF by the import layer
  const oemEpochs = seg.states.map((s) => s.tdb);
  const atOem = importMission({ format: "TLE", content: tleText, sourceReference: TLE_REFERENCE, catalogId: ISS_CATALOG_ID, epochs: oemEpochs });
  let max = 0, sum2 = 0;
  oemEpochs.forEach((tdb) => {
    const a = sampleMissionIcrf(atOem, 0, tdb).posKm, b = sampleMissionIcrf(oem, 0, tdb).posKm;
    const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    max = Math.max(max, d);
    sum2 += d * d;
  });
  return {
    traj: trajectory, importInfo, format: "TLE", fixturePath: ISS_TLE_PATH, eventBasis: "derived",
    crossCheck: { againstFormat: "OEM", epochs: oemEpochs.length, maxKm: max, rmsKm: Math.sqrt(sum2 / oemEpochs.length) },
  };
}

const STARLINK_REFERENCE = "CelesTrak GP，STARLINK 组（2026-11-17 取得，仓库内节选前 4 颗）";
const STARLINK_PRIMARY_ID = "44714";
/** Starlink replay length and SGP4 step, s (same grid as real-starlink-sgp4-replay.json) */
export const STARLINK_SPAN_S = 21600;
export const STARLINK_STEP_S = 60;

/** Starlink 44714 over 6 h from its TLE epoch; the catalogue's other records as companions at the same epochs */
export function starlinkTleReplay(tleText: string): LoadedMissionReplay {
  const records = parseTleCatalog(tleText);
  const primary = records.find((r) => r.catalogId === STARLINK_PRIMARY_ID);
  if (!primary) throw new Error(`TLE catalogue has no NORAD ${STARLINK_PRIMARY_ID}`);
  const epochs: TdbTime[] = [];
  for (let k = 0; k * STARLINK_STEP_S <= STARLINK_SPAN_S; k++) epochs.push(tleEpochAtOffset(primary, k * STARLINK_STEP_S));
  const arc = importMission({ format: "TLE", content: tleText, sourceReference: STARLINK_REFERENCE, catalogId: primary.catalogId, epochs });
  const { trajectory, importInfo } = createMissionReplay(arc, { segmentIndex: 0, ancillary: TLE_ANCILLARY, derivePeriapsis: true });
  // Starlinks first (same shell as the primary), then the rest of the excerpt
  const others = records.filter((r) => r.catalogId !== primary.catalogId)
    .sort((a, b) => Number(!a.name.startsWith("STARLINK")) - Number(!b.name.startsWith("STARLINK")));
  const companions = others.map((r): CompanionTrack => {
    const eph = importMission({ format: "TLE", content: tleText, sourceReference: STARLINK_REFERENCE, catalogId: r.catalogId, epochs });
    return { id: r.catalogId, label: `${r.name}（NORAD ${r.catalogId}）`, traj: createMissionReplay(eph, { segmentIndex: 0, ancillary: TLE_ANCILLARY }).trajectory };
  });
  return { traj: trajectory, importInfo, format: "TLE", fixturePath: ISS_TLE_PATH, eventBasis: "derived", companions };
}

/** crossings match a replay when the craft and both ends agree to this, s */
const ECLIPSE_MATCH_S = 1e-6;
const PHASE_LABEL = (p: string) => PHASE_NAME[p as IlluminationPhase] ?? p;

/**
 * The replay with Codex's eclipse crossings for `key` added to its events (labels rewritten in
 * Chinese with each crossing's CSPICE difference; time, kind, boundary and body unchanged).
 */
export function withEclipseEvents(replay: LoadedMissionReplay, fixture: EclipseFixture, key: string): LoadedMissionReplay {
  const entry = fixture.missions[key];
  const traj = replay.traj;
  const a = traj.samples[0]!.tdb.secondsSinceJ2000, b = traj.samples[traj.samples.length - 1]!.tdb.secondsSinceJ2000;
  const why = !entry ? `夹具里没有 ${key}`
    : !entry.passed ? `${key} 在夹具里未通过 CSPICE 对照`
    : entry.result.craftId !== traj.craftId ? `夹具航天器 ${entry.result.craftId} ≠ 回放 ${traj.craftId}`
    : Math.abs(entry.result.start.secondsSinceJ2000 - a) > ECLIPSE_MATCH_S || Math.abs(entry.result.end.secondsSinceJ2000 - b) > ECLIPSE_MATCH_S
      ? "夹具的起止时刻与回放不一致" : null;
  if (why || !entry) return { ...replay, eclipse: { mismatch: why ?? "" } };
  const r = entry.result;
  const rows = entry.errors.flatMap((g) => g.rows);
  const cspice = (t: number) => rows.find((row) => Math.abs(row.derivedTdbSeconds - t) < 1e-9)?.signedErrorS;
  const events = r.events.map((e) => {
    const d = cspice(e.tdb.secondsSinceJ2000);
    return { ...e, label: `有限日盘 · ${PHASE_LABEL(e.boundary)}边界${d === undefined ? "" : ` · 对 CSPICE ${d >= 0 ? "+" : "−"}${Math.abs(d * 1e3).toFixed(2)} ms`}` };
  });
  return {
    ...replay,
    traj: { ...traj, events: [...traj.events, ...events].sort((x, y) => x.tdb.secondsSinceJ2000 - y.tdb.secondsSinceJ2000) },
    eclipse: {
      initialPhase: r.initialPhase, finalPhase: r.finalPhase, model: r.model, ephemerisRevision: r.provenance.ephemerisRevision,
      maxCspiceErrorS: Math.max(0, ...rows.map((row) => Math.abs(row.signedErrorS))), contacts: r.contacts.length, fixturePath: ECLIPSE_PATH,
    },
  };
}

const eclipseFixture = async () => JSON.parse(await fixtureText(eclipseUrl())) as EclipseFixture;

export const loadStarlinkTle = async () => {
  const [tle, ecl] = await Promise.all([fixtureText(tleCatalogUrl()), eclipseFixture()]);
  return withEclipseEvents(starlinkTleReplay(tle), ecl, "starlinkTle");
};

/**
 * P3-v: the Starlink 44714 replay as the clock and main track, with the full GP catalogue drawn
 * around it by the page (gpCloud.ts) instead of the excerpt's companion tracks.
 */
export const loadStarlinkGp = async (): Promise<LoadedMissionReplay> => ({ ...(await loadStarlinkTle()), companions: undefined, gpCatalog: true });

export const loadIssOem = async () => {
  const [oem, ecl] = await Promise.all([fixtureText(issOemUrl()), eclipseFixture()]);
  return withEclipseEvents(issOemReplay(oem), ecl, "issOem");
};
export const loadIssTle = async () => {
  const [tle, oem, ecl] = await Promise.all([fixtureText(tleCatalogUrl()), fixtureText(issOemUrl()), eclipseFixture()]);
  return withEclipseEvents(issTleReplay(tle, oem), ecl, "issTle");
};

/** readouts the page must not show for this replay (contract: hide unavailable auxiliary data) */
export function hiddenReadouts(info: MissionImportInfo | undefined): { mass: boolean; thrust: boolean; attitude: boolean } {
  return { mass: info?.ancillary.mass === "unavailable", thrust: info?.ancillary.thrust === "unavailable", attitude: info?.ancillary.attitude === "unavailable" };
}
