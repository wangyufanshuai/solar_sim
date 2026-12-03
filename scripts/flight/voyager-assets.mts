import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { DeepSpaceEvent, DeepSpaceSourceFile, NodeTable, PublishedFlyby } from "../../app/lib/flight/deepSpaceData";
import type { VoyagerCraftId, VoyagerData, VoyagerFlyby } from "../../app/lib/flight/voyagerData";
import {
  DAY_S, buildFlyby, cartesianState, closestApproach, deepSpaceFrame, deepSpaceTdb, fetchHorizonsFile, frozenState,
  horizonsVectorUrl, planetTrack, readDe440, readHorizonsTable, tdbEpoch, utcEpoch, writeFixture, type FlybyDefinition,
} from "./deep-space-assets.mts";

const require = createRequire(import.meta.url);
const { DE440_GM } = require("../../app/lib/astro/de440Constants.ts") as typeof import("../../app/lib/astro/de440Constants");
const { De440Evaluator } = require("../../app/lib/astro/de440Ephemeris.ts") as typeof import("../../app/lib/astro/de440Ephemeris");
const { bodyIdForNaif } = require("../../app/lib/astro/bodyCatalog.ts") as typeof import("../../app/lib/astro/bodyCatalog");
const { thirdBodyForceFromEphemeris } = require("../../app/lib/flight/ephemerisForces.ts") as typeof import("../../app/lib/flight/ephemerisForces");
const { integrateSpacecraftTrajectory } = require("../../app/lib/flight/spacecraftDynamics.ts") as typeof import("../../app/lib/flight/spacecraftDynamics");
const { norm, scale, subtract } = require("../../app/lib/flight/planetaryConics.ts") as typeof import("../../app/lib/flight/planetaryConics");

const dataDir = process.env.SOLAR_SIM_VOYAGER_DATA_DIR ?? "D:/SolarSimData/missions/voyager-20261202";
const fixtureUrl = new URL("../../app/lib/flight/fixtures/voyager-flybys.json", import.meta.url);
const planetarySource = "https://nssdc.gsfc.nasa.gov/planetary/voyager-periapse.html";
const radiusNote = "NASA NSSDCA centre distance in published planetary radii, converted with that table's radius.";
const planet = (body: string, id: number, radiusKm: number, gmKm3PerSec2: number) => ({ body, bodyNaifId: id, bodyRadiusKm: radiusKm, gmKm3PerSec2 });
const jupiter = planet("jupiter", 599, 71_492, 126_686_531.9003704);
const saturn = planet("saturn", 699, 60_268, 37_931_206.23436167);
const titan = planet("titan", 606, 2_574.73, 8_978.137095521046);
const uranus = planet("uranus", 799, 25_559, 5_793_951.256527211);
const neptune = planet("neptune", 899, 24_764, 6_835_103.145462294);
const published = (utc: string, radiusCount: number, radius: number): PublishedFlyby => ({
  utc, distanceKm: radiusCount * radius, source: planetarySource, note: radiusNote,
});
const titanReference: PublishedFlyby = {
  utc: "1980-11-12T05:41:00Z", distanceKm: 6_490,
  source: "https://www.nasa.gov/wp-content/uploads/static/history/monograph24.pdf#page=134",
  distanceSource: "https://pdsatmospheres.nmsu.edu/data_and_services/atmospheres_data/saturnvoyager/titan_voyager.html",
  note: "NASA history gives the UTC minute. PDS gives the centre distance.",
};

const craftDefinitions = {
  "voyager-1": {
    prefix: "v1-31", horizonsId: -31, launch: "1977-09-05T12:56:00Z", patchedConicEnd: "1981-01-01T00:00:00",
    dailyCount: 1224, flybys: [
      { ...jupiter, id: "v1-jupiter", published: published("1979-03-05T12:05:26Z", 4.89, 71_398) },
      { ...titan, id: "v1-titan", published: titanReference },
      { ...saturn, id: "v1-saturn", published: published("1980-11-12T23:46:30Z", 3.09, 60_330) },
    ],
  },
  "voyager-2": {
    prefix: "v2-32", horizonsId: -32, launch: "1977-08-20T14:29:44Z", patchedConicEnd: "1989-08-29T08:00:00",
    dailyCount: 4448, flybys: [
      { ...jupiter, id: "v2-jupiter", published: published("1979-07-09T22:29:51Z", 10.11, 71_398) },
      { ...saturn, id: "v2-saturn", published: published("1981-08-26T03:24:57Z", 2.67, 60_330) },
      { ...uranus, id: "v2-uranus", published: published("1986-01-24T17:59:47Z", 4.19, 25_559) },
      { ...neptune, id: "v2-neptune", published: published("1989-08-25T03:56:36Z", 1.18, 24_760) },
    ],
  },
} as const;

const args = new Set(process.argv.slice(2));
const files: DeepSpaceSourceFile[] = [];
const hashes = new Map(readFileSync(join(dataDir, "SHA256SUMS"), "utf8").trim().split(/\r?\n/).map(line => {
  const parts = /^([0-9a-f]{64}) \*([\w.-]+)$/.exec(line);
  assert.ok(parts, "Malformed Voyager SHA256SUMS row");
  return [parts[2]!, parts[1]!];
}));
assert.equal(hashes.size, 16, "Expected Claude's 16 original Horizons files");

function record(options: Parameters<typeof readHorizonsTable>[1]): NodeTable {
  const { table, file } = readHorizonsTable(dataDir, options);
  files.push(file);
  return table;
}

function original(name: string, target: number, center: number, stepS: number, count: number) {
  const sha256 = hashes.get(name);
  assert.ok(sha256, `Missing original source digest for ${name}`);
  return record({ name, target, center, stepS, count, sha256 });
}

function expandedTitan(target: number, originalTable: NodeTable): NodeTable {
  const startTdbS = tdbEpoch("1980-11-07T00:00:00").secondsSinceJ2000;
  const count = 241, stepS = 3600;
  const name = "horizons-v1-31-titan-hourly-wide.txt";
  const query = horizonsVectorUrl(target, 606, { startTdbS, endTdbS: startTdbS + (count - 1) * stepS, stepS });
  fetchHorizonsFile(dataDir, name, query, args.has("--fetch"));
  const table = record({ name, target, center: 606, stepS, count, startTdbS, query });
  for (const [i, node] of originalTable.nodes.entries()) {
    assert.deepEqual(frozenState(table, originalTable.startTdb.secondsSinceJ2000 + i * stepS), node, "Titan overlapping source nodes");
  }
  return table;
}

const { kernel, file: planetaryKernel } = readDe440();
files.push(planetaryKernel);
const dayGridCount = 61;
const halfWindowDays = 30;
const planetIds = Object.keys(DE440_GM).map(Number).filter(id => id >= 1 && id <= 9);
const gravitatingBodies = planetIds.map(naifId => ({ id: bodyIdForNaif(naifId)!, gm: DE440_GM[naifId]! }));
const origin = { bodyId: "sun" } as const;

function comparison(flybyId: string, target: number, tdbS: number) {
  const startTdbS = tdbS - halfWindowDays * DAY_S;
  const sampleTimesS = Array.from({ length: dayGridCount }, (_, i) => i * DAY_S);
  const epochsTdbS = sampleTimesS.map(elapsed => startTdbS + elapsed);
  const query = horizonsVectorUrl(target, 10, { epochsTdbS });
  const name = `horizons-${flybyId}-sun-comparison.txt`;
  fetchHorizonsFile(dataDir, name, query, args.has("--fetch"));
  const reference = record({ name, target, center: 10, startTdbS, query, stepS: DAY_S, count: dayGridCount });
  const evaluator = new De440Evaluator(kernel, {
    start: reference.startTdb, end: deepSpaceTdb(epochsTdbS.at(-1)!),
    bodyIds: ["sun", ...gravitatingBodies.map(body => body.id)], frame: "ICRF", center: origin,
  }, "de440s-2020-12-21");
  const initial = cartesianState(reference.nodes[0]!);
  const { trajectory } = integrateSpacecraftTrajectory({
    craftId: flybyId, epochTdbSeconds: startTdbS, sampleTimesS, frame: "ICRF", origin,
    initialState: { positionM: scale(initial.posKm, 1000), velocityMPerSec: scale(initial.velKmPerSec, 1000), massKg: 1 },
    model: {
      central: { muM3PerSec2: DE440_GM[10]!, radiusM: 695_700_000 },
      thirdBodies: gravitatingBodies.map(body => thirdBodyForceFromEphemeris(evaluator, body.id, "sun", body.gm)),
      dryMassKg: 1, thrust: () => ({ thrustN: [0, 0, 0], ispS: 1 }),
    },
    geometricEvents: [],
    integrator: { relativeTolerance: 2e-13, maxStepS: 10_800, initialStepS: 300 },
  });
  const positionDifferenceKm = trajectory.samples.map((sample, i) => norm(subtract(sample.pos, cartesianState(reference.nodes[i]!).posKm)));
  assert.equal(positionDifferenceKm.length, dayGridCount);
  assert.ok(positionDifferenceKm[0]! < 1e-6, "The model must share the initial Horizons state");
  return {
    reference,
    check: {
      startTdb: reference.startTdb, stepS: DAY_S, positionDifferenceKm,
      maxKm: Math.max(...positionDifferenceKm), atClosestApproachKm: positionDifferenceKm[halfWindowDays]!,
      note: "DE440 point-mass propagation minus the Horizons archive. The reference across this encounter is a patched-conic design trajectory.",
    },
  };
}

const events: DeepSpaceEvent<VoyagerCraftId>[] = [];
function readCraft(id: VoyagerCraftId): VoyagerData["craft"][VoyagerCraftId] {
  const spec = craftDefinitions[id];
  const heliocentric = original(`horizons-${spec.prefix}-sun-daily.txt`, spec.horizonsId, 10, DAY_S, spec.dailyCount);
  const launchTdb = utcEpoch(spec.launch);
  const patchedConicEndTdb = tdbEpoch(spec.patchedConicEnd);
  events.push(
    { id: `${id}-launch`, craft: id, tdb: launchTdb, kind: "launch", label: "Launch" },
    { id: `${id}-reconstructed`, craft: id, tdb: patchedConicEndTdb, kind: "segment-change", label: "Tracking-data refit begins" },
  );
  const flybys = spec.flybys.map((def: FlybyDefinition): VoyagerFlyby => {
    const prefix = `horizons-${spec.prefix}-${def.body}`;
    const minute = original(`${prefix}-minute.txt`, spec.horizonsId, def.bodyNaifId, 60, 361);
    const isTitan = def.body === "titan";
    const hourlyOriginal = original(`${prefix}-hourly.txt`, spec.horizonsId, def.bodyNaifId, 3600, isTitan ? 49 : 241);
    const hourly = isTitan ? expandedTitan(spec.horizonsId, hourlyOriginal) : hourlyOriginal;
    const periapsis = closestApproach(minute);
    const { check, reference } = comparison(def.id, spec.horizonsId, periapsis.seconds);
    const result = buildFlyby(def, { hourly, minute }, reference, periapsis);
    assert.ok(result.bPlane, "Voyager targets have known GM");
    events.push({ id: def.id, craft: id, tdb: result.closestApproachTdb, kind: "closest-approach", label: def.body });
    return { ...result, bPlane: result.bPlane, nBodyCheck: check };
  });
  return { horizonsId: spec.horizonsId, launchTdb, patchedConicEndTdb, heliocentric, flybys };
}

const voyager1 = readCraft("voyager-1"), voyager2 = readCraft("voyager-2");
const start = Math.min(voyager1.launchTdb.secondsSinceJ2000, voyager2.launchTdb.secondsSinceJ2000);
const end = voyager2.heliocentric.startTdb.secondsSinceJ2000 + (voyager2.heliocentric.nodes.length - 1) * DAY_S;
const track = (name: keyof VoyagerData["planets"]) => planetTrack(kernel, name, start, end);
const titanTable = voyager1.flybys.find(flyby => flyby.body === "titan")!.bodyCentered.hourly;
const saturnTable = voyager1.flybys.find(flyby => flyby.body === "saturn")!.bodyCentered.hourly;
assert.deepEqual(saturnTable.startTdb, titanTable.startTdb);
assert.equal(saturnTable.stepS, titanTable.stepS);
assert.equal(saturnTable.nodes.length, titanTable.nodes.length);
const titanInSaturnFrame: NodeTable = {
  startTdb: titanTable.startTdb, stepS: titanTable.stepS,
  nodes: titanTable.nodes.map((node, i) => {
    const craftFromTitan = cartesianState(node), craftFromSaturn = cartesianState(saturnTable.nodes[i]!);
    return [...subtract(craftFromSaturn.posKm, craftFromTitan.posKm), ...subtract(craftFromSaturn.velKmPerSec, craftFromTitan.velKmPerSec)];
  }),
};
const data: VoyagerData = {
  ...deepSpaceFrame, schema: "voyager-flybys", source: "NASA/JPL Horizons", files,
  approximation: {
    trajectory: "Patched-conic mission design up to each craft's recorded boundary, then a 2022 tracking-data refit.",
    limitations: [
      "Both cruise tables start after launch. Launch is a historical marker before sampled coverage.",
      "Use the hourly body-centred table for encounters and the minute table within its coverage. The heliocentric cruise cadence is one day.",
      "DE440s outer planet locations are system barycentres. The encounter tables use physical planet centres.",
      "The comparison integrates nine DE440 planetary system point masses and the Sun. It omits manoeuvres, radiation pressure, zonal gravity and resolved moons.",
      "The heliocentric speed change over ±5 days reflects the whole encounter window, including both Titan and Saturn during Voyager 1's Saturn encounter.",
    ],
  },
  planets: { earth: track("earth"), jupiter: track("jupiter"), saturn: track("saturn"), uranus: track("uranus"), neptune: track("neptune") },
  craft: { "voyager-1": voyager1, "voyager-2": voyager2 },
  titanInSaturnFrame,
  events: events.sort((a, b) => a.tdb.secondsSinceJ2000 - b.tdb.secondsSinceJ2000),
};

console.log(JSON.stringify({
  fixture: writeFixture(fixtureUrl, data, args.has("--check")),
  files: files.length,
  planetInterpolationKm: Object.fromEntries(Object.entries(data.planets).map(([id, body]) => [id, body.maxInterpolationPositionKm])),
  flybys: [...voyager1.flybys, ...voyager2.flybys].map(({ id, closestApproachTdb, closestApproachKm, differenceFromPublished, nBodyCheck }) => ({
    id, closestApproachTdb, closestApproachKm, differenceFromPublished,
    comparisonAtClosestKm: nBodyCheck.atClosestApproachKm, comparisonMaxKm: nBodyCheck.maxKm,
  })),
}, null, 2));
