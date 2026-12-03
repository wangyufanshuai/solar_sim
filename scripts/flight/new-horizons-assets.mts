import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CartesianNode, DeepSpaceSourceFile, NodeTable } from "../../app/lib/flight/deepSpaceData";
import type { NewHorizonsData } from "../../app/lib/flight/newHorizonsData";
import {
  DAY_S, buildFlyby, cartesianState, closestApproach, deepSpaceFrame, deepSpaceTdb, digest,
  fetchHorizonsFile, horizonsVectorUrl, planetTrack, readDe440, readHorizonsTable, tdbEpoch, utcEpoch, writeFixture,
  type FlybyDefinition,
} from "./deep-space-assets.mts";

const require = createRequire(import.meta.url);
const { norm, subtract } = require("../../app/lib/flight/planetaryConics.ts") as typeof import("../../app/lib/flight/planetaryConics");
const args = new Set(process.argv.slice(2));
const dataDir = process.env.SOLAR_SIM_NEW_HORIZONS_DATA_DIR ?? "D:/SolarSimData/missions/new-horizons-20261202";
mkdirSync(dataDir, { recursive: true });
const files: DeepSpaceSourceFile[] = [];
const planningSource = "https://pdssbn.astro.umd.edu/holdings/pds4-nh_documents-v4.2/mission/documents/nh_mission_overview.pdf#page=6";
const missionSource = "https://science.nasa.gov/mission/new-horizons/";
const plutoRadiusKm = 1188.3, charonRadiusKm = 606;
const target = -98;
const arrokothNumber = 486958, arrokothId = 2486958;
const launchTdb = utcEpoch("2006-01-19T19:00:00Z");
const cruiseStartS = tdbEpoch("2006-01-20T00:00:00").secondsSinceJ2000;
const cruiseEndS = tdbEpoch("2019-03-02T00:00:00").secondsSinceJ2000;

const flybys: readonly (FlybyDefinition & { day: string })[] = [
  {
    id: "nh-jupiter", body: "jupiter", day: "2007-02-28", bodyNaifId: 599, bodyRadiusKm: 71492, gmKm3PerSec2: 126_686_531.9003704,
    published: {
      utc: "2007-02-28T05:43:40Z", distanceKm: 2_300_000, source: missionSource,
      distanceSource: "https://www.nasa.gov/wp-content/uploads/2015/03/168024main_011607_jupiterpresskit.pdf#page=7",
      note: "NASA encounter time and the mission press kit's rounded centre distance of about 2.3 million km.",
    },
  },
  {
    id: "nh-pluto", body: "pluto", day: "2015-07-14", bodyNaifId: 999, bodyRadiusKm: plutoRadiusKm, gmKm3PerSec2: 869.9633756209835,
    published: { utc: "2015-07-14T11:48:28.771Z", distanceKm: 13_674, source: planningSource, note: "NASA PDS spacecraft SPICE circa October 2016, centre distance." },
  },
  {
    id: "nh-charon", body: "charon", day: "2015-07-14", bodyNaifId: 901, bodyRadiusKm: charonRadiusKm, gmKm3PerSec2: 106.1744232879427,
    published: { utc: "2015-07-14T12:02:22.072Z", distanceKm: 29_428, source: planningSource, note: "NASA PDS spacecraft SPICE circa October 2016, centre distance." },
  },
  {
    id: "nh-arrokoth", body: "arrokoth", day: "2019-01-01", bodyNaifId: arrokothId, bodyRadiusKm: null, gmKm3PerSec2: null,
    published: { utc: "2019-01-01T05:33:23Z", distanceKm: 3_539, source: "https://doi.org/10.3847/psj/ac5d45", note: "Closest approach from the New Horizons REX data analysis." },
  },
];

function fromHorizons(
  label: string, command: number | `${number};`, center: number, startTdbS: number, stepS: number, count: number, exactEpochs = false,
) {
  const name = `horizons-${label}.txt`;
  const minorPlanet = typeof command === "string" ? Number(command.slice(0, -1)) : undefined;
  const query = horizonsVectorUrl(command, center, exactEpochs
    ? { epochsTdbS: Array.from({ length: count }, (_, i) => startTdbS + i * stepS) }
    : { startTdbS, endTdbS: startTdbS + (count - 1) * stepS, stepS });
  fetchHorizonsFile(dataDir, name, query, args.has("--fetch"), minorPlanet);
  const { file, table } = readHorizonsTable(dataDir, {
    name, target: typeof command === "number" ? command : 2_000_000 + minorPlanet!, center,
    startTdbS, stepS, count, query, numberedMinorPlanet: minorPlanet,
  });
  files.push(file);
  return table;
}

const heliocentric = fromHorizons("nh-98-sun-daily", target, 10, cruiseStartS, DAY_S, (cruiseEndS - cruiseStartS) / DAY_S + 1);
const encounters = flybys.map(definition => {
  const hourStart = tdbEpoch(`${definition.day}T00:00:00`).secondsSinceJ2000 - 5 * DAY_S;
  const hourly = fromHorizons(`${definition.id}-hourly`, target, definition.bodyNaifId, hourStart, 3600, 241);
  // The public epoch locates the six-hour window. The minimum is recomputed from its state vectors.
  const minuteStart = Math.floor(utcEpoch(definition.published.utc).secondsSinceJ2000 / 60) * 60 - 3 * 3600;
  const minute = fromHorizons(`${definition.id}-minute`, target, definition.bodyNaifId, minuteStart, 60, 361);
  const nearest = closestApproach(minute);
  const solar = fromHorizons(`${definition.id}-solar-speed`, target, 10, nearest.seconds - 5 * DAY_S, 5 * DAY_S, 3, true);
  return buildFlyby(definition, { hourly, minute }, solar, nearest);
});

const { kernel, file: de440 } = readDe440();
files.push(de440);
const planet = (name: Exclude<keyof NewHorizonsData["planets"], "arrokoth">) =>
  planetTrack(kernel, name, launchTdb.secondsSinceJ2000, cruiseEndS);

const arrokoth = fromHorizons("arrokoth-486958-sun", `${arrokothNumber};`, 10, cruiseStartS - DAY_S, 5 * DAY_S,
  Math.ceil((cruiseEndS - cruiseStartS + DAY_S) / (5 * DAY_S)) + 1);

const plutoFlyby = encounters.find(row => row.body === "pluto")!;
const charonFlyby = encounters.find(row => row.body === "charon")!;
const hourGrid = plutoFlyby.bodyCentered.hourly;
const { startTdb, stepS } = hourGrid;
const charonFromHorizons = fromHorizons("charon-901-pluto-999", 901, 999, startTdb.secondsSinceJ2000, stepS, hourGrid.nodes.length);
const horizonsRevision = "plu060_merged" as const;
const charonHeader = readFileSync(join(dataDir, "horizons-charon-901-pluto-999.txt"), "utf8").split("$$SOE")[0]!;
assert.match(charonHeader, /^Target body name: Charon \(901\) +\{source: plu060_merged\}/m);
assert.match(charonHeader, /^Center body name: Pluto \(999\) +\{source: plu060_merged\}/m);
const plu058: DeepSpaceSourceFile = {
  name: "plu058.bsp", bytes: 45_627_392, sha256: "1a00f2d4776bc6e4c74b7c95cc7804667c2728d22ed325ec4542da7ba137819e",
  query: "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/satellites/a_old_versions/plu058.bsp",
};
const spkPath = join(dataDir, plu058.name);
const rawSpk = readFileSync(spkPath);
assert.equal(rawSpk.length, plu058.bytes);
assert.equal(digest(rawSpk), plu058.sha256);
files.push(plu058);
const computed = spawnSync("python", [
  "-B", fileURLToPath(new URL("./sample-deep-space-spk.py", import.meta.url)),
  "--kernel", spkPath, "--target", "901", "--center", "999",
  `--start=${startTdb.secondsSinceJ2000}`, "--step", String(stepS), "--count", String(hourGrid.nodes.length),
], { encoding: "utf8", timeout: 30_000 });
assert.equal(computed.status, 0, computed.error?.message ?? computed.stderr);
const charonNodes = JSON.parse(computed.stdout) as CartesianNode[];
assert.equal(charonNodes.length, hourGrid.nodes.length);
assert.ok(charonNodes.every(node => node.length === 6 && node.every(Number.isFinite)));
const charonRelativeToPluto: NodeTable = { startTdb, stepS, nodes: charonNodes };
let maxPositionKm = 0, sumSquaredPositionKm = 0, maxVelocityKmPerSec = 0;
let maxSpacecraftClosureVsPlu058Km = 0, maxSpacecraftClosureVsHorizonsKm = 0;
for (const [i, node] of charonNodes.entries()) {
  const spk = cartesianState(node), reference = cartesianState(charonFromHorizons.nodes[i]!);
  const craftFromCharon = cartesianState(charonFlyby.bodyCentered.hourly.nodes[i]!);
  const craftFromPluto = cartesianState(hourGrid.nodes[i]!);
  const positionError = norm(subtract(spk.posKm, reference.posKm));
  maxPositionKm = Math.max(maxPositionKm, positionError);
  sumSquaredPositionKm += positionError ** 2;
  maxVelocityKmPerSec = Math.max(maxVelocityKmPerSec, norm(subtract(spk.velKmPerSec, reference.velKmPerSec)));
  const inferredCharon = subtract(craftFromPluto.posKm, craftFromCharon.posKm);
  maxSpacecraftClosureVsPlu058Km = Math.max(maxSpacecraftClosureVsPlu058Km, norm(subtract(inferredCharon, spk.posKm)));
  maxSpacecraftClosureVsHorizonsKm = Math.max(maxSpacecraftClosureVsHorizonsKm, norm(subtract(inferredCharon, reference.posKm)));
}
assert.ok(maxSpacecraftClosureVsHorizonsKm < 1e-5, "Same-source Pluto and Charon tracks must close on the physical centres");

const craft = "new-horizons" as const;
const data: NewHorizonsData = {
  ...deepSpaceFrame, schema: "new-horizons-flybys", source: "NASA/JPL Horizons", files,
  approximation: {
    trajectory: "Geometric JPL Horizons NH_merged state archive.",
    limitations: [
      "The launch is a historical marker before the sampled interplanetary track.",
      "The deep-space overview uses DE440s system barycentres for outer planets and Pluto.",
      "Close-up snapshots use physical centres. Charon's Pluto-centred track is sampled from NAIF PLU058.",
      "Arrokoth's irregular body is represented by its centre. A spherical altitude and two-body B plane are unspecified.",
    ],
  },
  planets: {
    earth: planet("earth"), jupiter: planet("jupiter"), saturn: planet("saturn"), uranus: planet("uranus"), neptune: planet("neptune"),
    pluto: planet("pluto"), arrokoth: { naifId: arrokothId, kind: "body-center", radiusKm: null, heliocentric: arrokoth },
  },
  craft: { [craft]: { horizonsId: target, launchTdb, heliocentric, flybys: encounters } },
  plutoSystem: { source: "NAIF PLU058", plutoRadiusKm, charonRadiusKm, charonRelativeToPluto,
    reference: { horizonsRevision, nodeCount: charonNodes.length, maxPositionKm,
      rmsPositionKm: Math.sqrt(sumSquaredPositionKm / charonNodes.length),
      maxVelocityKmPerSec, maxSpacecraftClosureVsPlu058Km, maxSpacecraftClosureVsHorizonsKm } },
  events: [
    { id: "nh-launch", craft, tdb: launchTdb, kind: "launch", label: "Launch" },
    ...encounters.map(row => ({ id: row.id, craft, tdb: row.closestApproachTdb, kind: "closest-approach" as const, label: row.body })),
  ],
};
console.log(JSON.stringify({
  fixture: writeFixture(new URL("../../app/lib/flight/fixtures/new-horizons-flybys.json", import.meta.url), data, args.has("--check")),
  cruiseNodes: heliocentric.nodes.length, files: files.length, charon: data.plutoSystem.reference,
  encounters: encounters.map(({ id, closestApproachTdb, closestApproachKm, differenceFromPublished }) =>
    ({ id, closestApproachTdb, closestApproachKm, differenceFromPublished })),
}, null, 2));
