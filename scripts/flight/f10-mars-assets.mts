/**
 * Roadmap F10-v2: the data file behind /flight/mars, `app/components/flight/data/f10-mars.json`.
 *
 * 1. Planets for the 2028 mission (Codex fixture app/lib/flight/fixtures/earth-mars-2028.json, which
 *    carries the craft but no planets): Sun-centred DE440s ICRF position and velocity of Earth and the
 *    Mars barycentre every 24 h from one day before departure to one day after the last orbit sample,
 *    for the page's cubic Hermite (marsMission.ts). The script checks that Hermite at every half-day
 *    against a direct DE440s evaluation and stores the largest error. Orbit outlines: positions every
 *    4 days over one Earth year and one Mars year from departure (chord sag < 0.002 AU).
 * 2. Perseverance and Tianwen-1 cruise (Codex F8, off-repo D:/SolarSimData/missions/<id>/
 *    <id>-transfer-comparison.json): the archived reference states (JPL Horizons) every 24 h — kept
 *    rows, not interpolated — and the model at the same epochs from Codex's createMarsCruisePlayback,
 *    the DE440s Earth and Mars barycentre there, orbit outlines as above, and Codex's
 *    position-difference rows every 6 h (copied). The script recomputes |model − reference| at the kept epochs and requires it to match
 *    Codex's row at that epoch, so the drawn markers and the drawn curve come from the same numbers.
 *
 * Needs de440s.bsp in SOLAR_SIM_EPHEMERIS_DIR (default D:/SolarSimData/ephemeris) and the two
 * comparison files under SOLAR_SIM_DATA_DIR (default D:/SolarSimData).
 *
 *   npx tsx scripts/flight/f10-mars-assets.mts
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../../app/lib/astro/de440Spk.ts") as typeof import("../../app/lib/astro/de440Spk");
const { De440EphemerisService } = require("../../app/lib/astro/de440Ephemeris.ts") as typeof import("../../app/lib/astro/de440Ephemeris");
const { createMarsCruisePlayback } = require("../../app/lib/flight/flightPlayback.ts") as typeof import("../../app/lib/flight/flightPlayback");
const { hermitePlanetKm } = require("../../app/components/flight/marsMission.ts") as typeof import("../../app/components/flight/marsMission");

const DAY = 86400;
const EPH = process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris";
const DATA = process.env.SOLAR_SIM_DATA_DIR ?? "D:/SolarSimData";
const kernelBytes = readFileSync(`${EPH}/de440s.bsp`);
const kernelSha256 = createHash("sha256").update(kernelBytes).digest("hex");
const service = new De440EphemerisService(parseDe440Kernel(kernelBytes), { revision: `de440s-${kernelSha256.slice(0, 8)}` });
const sun = { bodyId: "sun" } as const;
type V3 = [number, number, number];

async function evaluatorFor(startS: number, endS: number) {
  const ev = await service.prepareWindow({
    start: { scale: "TDB", secondsSinceJ2000: startS }, end: { scale: "TDB", secondsSinceJ2000: endS },
    bodyIds: ["sun", "earth", "mars-barycenter"], frame: "ICRF", center: "SSB",
  });
  return (id: string, t: number) => {
    const s = ev.bodyState(id, { scale: "TDB", secondsSinceJ2000: t }, "ICRF", sun);
    return { posKm: [...s.posKm] as V3, velKmPerSec: [...s.velKmPerSec] as V3 };
  };
}
const OUTLINE_STEP = 4 * DAY;
const range = (a: number, b: number, step: number) => Array.from({ length: Math.floor((b - a) / step + 1e-9) + 1 }, (_, k) => a + k * step);

// 1. 2028 planets
const fixture = JSON.parse(readFileSync("app/lib/flight/fixtures/earth-mars-2028.json", "utf8")) as {
  legs: { id: string; trajectory: { samples: { tdb: { secondsSinceJ2000: number } }[] } }[];
};
const t0 = fixture.legs[0]!.trajectory.samples[0]!.tdb.secondsSinceJ2000;
const t1 = fixture.legs.at(-1)!.trajectory.samples.at(-1)!.tdb.secondsSinceJ2000;
const MARS_YEAR_S = 687 * DAY;
const helio2028 = await evaluatorFor(t0 - 2 * DAY, Math.max(t1 + 2 * DAY, t0 + MARS_YEAR_S + DAY));
const nodes = range(t0 - DAY, t1 + 2 * DAY, DAY);
const track = (id: string) => {
  const st = nodes.map((t) => helio2028(id, t));
  return { tdb: nodes, posKm: st.map((s) => s.posKm), velKmPerSec: st.map((s) => s.velKmPerSec) };
};
const earth = track("earth"), mars = track("mars-barycenter");
const hermiteCheck: Record<string, number> = {};
for (const [id, tr] of [["earth", earth], ["mars-barycenter", mars]] as const) {
  let worst = 0;
  for (let k = 0; k < nodes.length - 1; k++) {
    const t = nodes[k]! + DAY / 2, p = hermitePlanetKm(tr, t), q = helio2028(id, t).posKm;
    worst = Math.max(worst, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
  }
  hermiteCheck[id] = worst;
}
const mission2028 = {
  earth, mars, hermiteMidpointErrorKm: hermiteCheck,
  earthOrbit: range(t0, t0 + 366 * DAY, OUTLINE_STEP).map((t) => helio2028("earth", t).posKm),
  marsOrbit: range(t0, t0 + MARS_YEAR_S, OUTLINE_STEP).map((t) => helio2028("mars-barycenter", t).posKm),
};

// 2. measured cruises
type Comparison = Parameters<typeof createMarsCruisePlayback>[0] & { source: { file: string; url: string; classification: string; revisionDate?: string } };
const cruises: Record<string, unknown> = {};
const recomputeCheck: Record<string, { epochs: number; worstKm: number }> = {};
for (const id of ["mars2020", "tianwen-1"] as const) {
  const path = `${DATA}/missions/${id}/${id}-transfer-comparison.json`;
  const bytes = readFileSync(path);
  const cmp = JSON.parse(bytes.toString("utf8")) as Comparison;
  const pb = createMarsCruisePlayback(cmp);
  const report = JSON.parse(readFileSync(`docs/handoff/f8-${id}-transfer-report.json`, "utf8")) as {
    model: { launchEpochTdb: { secondsSinceJ2000: number }; targetedArrivalEpochTdb: { secondsSinceJ2000: number } };
    comparison: Record<string, unknown>; published: Record<string, unknown>; source: Record<string, unknown>;
    dataset: { sha256: string };
  };
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== report.dataset.sha256) throw new Error(`${id}: comparison file sha256 differs from Codex's report`);
  const refs = cmp.referenceStates.filter((_, i) => i % 24 === 0 || i === cmp.referenceStates.length - 1);
  const epochs = refs.map((r) => r.tdb.secondsSinceJ2000);
  const modelPos = epochs.map((t) => [...pb.model.stateAt(t)!.posKm] as V3);
  const rowAt = new Map(cmp.comparisonRows.map((r) => [r[0], r]));
  let worst = 0;
  refs.forEach((r, k) => {
    const m = modelPos[k]!, d = Math.hypot(m[0] - r.posKm[0], m[1] - r.posKm[1], m[2] - r.posKm[2]);
    const row = rowAt.get(r.tdb.secondsSinceJ2000);
    if (!row) throw new Error(`${id}: no comparison row at ${r.tdb.secondsSinceJ2000}`);
    worst = Math.max(worst, Math.abs(d - row[1]));
  });
  if (worst > 1e-6) throw new Error(`${id}: |model − reference| differs from Codex's rows by ${worst} km`);
  recomputeCheck[id] = { epochs: epochs.length, worstKm: worst };
  const launch = report.model.launchEpochTdb.secondsSinceJ2000, target = report.model.targetedArrivalEpochTdb.secondsSinceJ2000;
  const helio = await evaluatorFor(Math.min(launch, epochs[0]!) - DAY, Math.max(target, epochs.at(-1)!) + MARS_YEAR_S + DAY);
  const modelSamples = cmp.modelTrajectory.samples;
  const rows6h = cmp.comparisonRows.filter((_, i) => i % 6 === 0 || i === cmp.comparisonRows.length - 1);
  cruises[id] = {
    source: { file: `${id}-transfer-comparison.json`, sha256: sha, url: cmp.source.url, classification: cmp.source.classification, revisionDate: cmp.source.revisionDate ?? null },
    published: report.published, comparison: report.comparison,
    launchTdbS: launch, targetTdbS: target, revisionDayEndTdbS: cmp.revisionDayEndTdb?.secondsSinceJ2000 ?? null,
    referenceTdbS: epochs, referencePosKm: refs.map((r) => [...r.posKm]), modelPosKm: modelPos,
    modelLaunchPosKm: [...modelSamples[0]!.pos], modelTargetPosKm: [...modelSamples.at(-1)!.pos],
    earthPosKm: epochs.map((t) => helio("earth", t).posKm), marsPosKm: epochs.map((t) => helio("mars-barycenter", t).posKm),
    earthOrbit: range(launch, launch + 366 * DAY, OUTLINE_STEP).map((t) => helio("earth", t).posKm),
    marsOrbit: range(launch, launch + MARS_YEAR_S, OUTLINE_STEP).map((t) => helio("mars-barycenter", t).posKm),
    differenceTdbS: rows6h.map((r) => r[0]), positionDifferenceKm: rows6h.map((r) => r[1]),
  };
}

const out = {
  kernel: { file: "de440s.bsp", sha256: kernelSha256 },
  fixture: "app/lib/flight/fixtures/earth-mars-2028.json",
  recomputeCheck,
  mission2028,
  cruises,
};
writeFileSync("app/components/flight/data/f10-mars.json", JSON.stringify(out) + "\n");
console.log(JSON.stringify({ nodes: nodes.length, hermiteCheck, recomputeCheck }, null, 2));
