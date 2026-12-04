import type { Metadata } from "next";
import DeepSpaceView, { type DeepSpaceMissionId, type DeepSpaceViewData } from "../../components/flight/DeepSpaceView";
import { flybyWindow, sliceTable, tableEndS, tableStartS } from "../../components/flight/deepSpaceDisplay";
import type { CartesianNode, DeepSpaceBodyTrack, DeepSpaceEvent, Flyby, NodeTable } from "../../lib/flight/deepSpaceData";
import { loadNewHorizonsData } from "../../lib/flight/newHorizonsData";
import { loadVoyagerData } from "../../lib/flight/voyagerData";

export const metadata: Metadata = {
  title: "深空飞越 · 旅行者号与新视野号 | Orbit Atlas",
  description: "旅行者 1、2 号与新视野号的 NASA/JPL Horizons 日心轨迹与飞越：黄道面全景、天体中心近景、最近点对公布值的差（路线图 F9）。",
};

const MISSIONS: readonly DeepSpaceMissionId[] = ["voyager-1", "voyager-2", "new-horizons"];
/** Bodies drawn in each panorama: the ones the craft visits, plus Earth for the departure. */
const PLANETS: Record<DeepSpaceMissionId, readonly string[]> = {
  "voyager-1": ["earth", "jupiter", "saturn"],
  "voyager-2": ["earth", "jupiter", "saturn", "uranus", "neptune"],
  "new-horizons": ["earth", "jupiter", "saturn", "uranus", "neptune", "pluto", "arrokoth"],
};

type CraftSource = {
  launchTdb: { secondsSinceJ2000: number };
  patchedConicEndTdb?: { secondsSinceJ2000: number };
  heliocentric: NodeTable;
  flybys: readonly (Flyby & { nBodyCheck?: { maxKm: number; atClosestApproachKm: number } })[];
};

/** Only the selected craft's frozen samples cross to the client; planet tables are cut to the craft's coverage. */
function buildView(mission: DeepSpaceMissionId, data: {
  eclipticFromIcrf: DeepSpaceViewData["eclipticFromIcrf"];
  approximation: DeepSpaceViewData["approximation"];
  planets: Readonly<Record<string, DeepSpaceBodyTrack>>;
  events: readonly DeepSpaceEvent[];
}, craft: CraftSource, satellites: DeepSpaceViewData["satellites"]): DeepSpaceViewData {
  const fromS = Math.min(craft.launchTdb.secondsSinceJ2000, tableStartS(craft.heliocentric));
  const toS = tableEndS(craft.heliocentric);
  return {
    mission,
    eclipticFromIcrf: data.eclipticFromIcrf,
    approximation: data.approximation,
    craft: {
      launchTdbS: craft.launchTdb.secondsSinceJ2000,
      patchedConicEndTdbS: craft.patchedConicEndTdb?.secondsSinceJ2000 ?? null,
      heliocentric: craft.heliocentric,
    },
    planets: PLANETS[mission].map((id) => ({ id, kind: data.planets[id]!.kind, heliocentric: sliceTable(data.planets[id]!.heliocentric, fromS, toS) })),
    flybys: craft.flybys.map((f) => ({
      id: f.id, body: f.body, bodyRadiusKm: f.bodyRadiusKm, closestApproachTdb: f.closestApproachTdb,
      closestApproachKm: f.closestApproachKm, altitudeKm: f.altitudeKm, relativeSpeedKmPerSec: f.relativeSpeedKmPerSec,
      published: f.published, differenceFromPublished: f.differenceFromPublished,
      heliocentricSpeedKmPerSec: f.heliocentricSpeedKmPerSec, bodyCentered: f.bodyCentered, bPlane: f.bPlane,
      nBody: f.nBodyCheck ? { maxKm: f.nBodyCheck.maxKm, atClosestApproachKm: f.nBodyCheck.atClosestApproachKm } : null,
    })),
    satellites,
    events: data.events.filter((e) => e.craft === mission),
  };
}

/** Satellites attach only to flybys whose close-up window overlaps the satellite table. */
const overlapping = (flybys: CraftSource["flybys"], body: string, table: NodeTable) => flybys
  .filter((f) => f.body === body && flybyWindow(f)[0] <= tableEndS(table) && flybyWindow(f)[1] >= tableStartS(table)).map((f) => f.id);

export default async function DeepSpacePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const requested = (await searchParams).mission;
  const mission = MISSIONS.find((id) => id === requested) ?? "voyager-2";
  if (mission === "new-horizons") {
    const data = await loadNewHorizonsData();
    const craft = data.craft["new-horizons"];
    const { charonRelativeToPluto: charon, plutoRadiusKm, charonRadiusKm } = data.plutoSystem;
    // Pluto as seen from Charon: the same PLU058 states with every component negated (exact).
    const pluto: NodeTable = { ...charon, nodes: charon.nodes.map((n) => n.map((v) => -v) as unknown as CartesianNode) };
    return <DeepSpaceView key={mission} data={buildView(mission, data, craft, [
      { id: "charon", flybyIds: overlapping(craft.flybys, "pluto", charon), radiusKm: charonRadiusKm, table: charon },
      { id: "pluto", flybyIds: overlapping(craft.flybys, "charon", pluto), radiusKm: plutoRadiusKm, table: pluto },
    ])} />;
  }
  const data = await loadVoyagerData();
  const craft = data.craft[mission];
  // Titan's Saturn-centred table only spans Voyager 1's Saturn encounter.
  const titan = data.titanInSaturnFrame;
  const titanFlybys = overlapping(craft.flybys, "saturn", titan);
  return <DeepSpaceView key={mission} data={buildView(mission, data, craft, titanFlybys.length ? [{
    id: "titan", flybyIds: titanFlybys, radiusKm: craft.flybys.find((f) => f.body === "titan")?.bodyRadiusKm ?? null, table: titan,
  }] : [])} />;
}
