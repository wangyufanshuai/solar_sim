import { describe, expect, it } from "vitest";
import { sampleDeepSpaceTable, type NodeTable } from "./deepSpaceData";
import { loadNewHorizonsData } from "./newHorizonsData";
import { loadVoyagerData } from "./voyagerData";

const tdb = (secondsSinceJ2000: number) => ({ scale: "TDB", secondsSinceJ2000 } as const);

describe("deep space replay tables", () => {
  it("retains source nodes and samples only within the table's coverage", () => {
    const table: NodeTable = {
      startTdb: tdb(-620_000_000),
      stepS: 10,
      nodes: [[1, 2, 3, 2, 0, 0], [21, 2, 3, 2, 0, 0]],
    };
    expect(sampleDeepSpaceTable(table, tdb(-620_000_000))).toBe(table.nodes[0]);
    expect(sampleDeepSpaceTable(table, tdb(-619_999_995))).toEqual([11, 2, 3, 2, 0, 0]);
    expect(sampleDeepSpaceTable(table, tdb(-619_999_990))).toBe(table.nodes[1]);
    expect(sampleDeepSpaceTable(table, tdb(-620_000_001))).toBeNull();
    expect(sampleDeepSpaceTable(table, tdb(-619_999_989))).toBeNull();
    expect(() => sampleDeepSpaceTable(table, tdb(NaN))).toThrow(RangeError);
  });

  it("publishes all Voyager flybys with a sampled stationarity check and uniform model comparison", async () => {
    const data = await loadVoyagerData();
    const v1 = data.craft["voyager-1"];
    const v2 = data.craft["voyager-2"];
    expect(v1.heliocentric.nodes).toHaveLength(1224);
    expect(v2.heliocentric.nodes).toHaveLength(4448);
    expect(data.planets.earth.naifId).toBe(399);
    expect(data.planets.jupiter).toMatchObject({ naifId: 5, kind: "system-barycenter" });
    expect([...v1.flybys, ...v2.flybys].map(({ id }) => id)).toEqual([
      "v1-jupiter", "v1-titan", "v1-saturn", "v2-jupiter", "v2-saturn", "v2-uranus", "v2-neptune",
    ]);
    for (const flyby of [...v1.flybys, ...v2.flybys]) {
      const { closestApproachTdb, bodyCentered, nBodyCheck } = flyby;
      const state = sampleDeepSpaceTable(bodyCentered.minute, closestApproachTdb);
      expect(state).toEqual(flyby.closestApproachState);
      const [x, y, z, vx, vy, vz] = state!;
      expect(Math.hypot(x, y, z)).toBe(flyby.closestApproachKm);
      expect(Math.abs(x * vx + y * vy + z * vz) / (Math.hypot(x, y, z) * Math.hypot(vx, vy, vz)))
        .toBeLessThan(1e-8);
      expect(data.events.find(({ id }) => id === flyby.id)?.tdb).toEqual(closestApproachTdb);
      expect(bodyCentered.hourly.nodes).toHaveLength(241);
      expect(nBodyCheck.positionDifferenceKm).toHaveLength(61);
      expect(nBodyCheck.stepS).toBe(86400);
      expect(nBodyCheck.atClosestApproachKm).toBe(nBodyCheck.positionDifferenceKm[30]);
    }
  });

  it("provides physical-centre New Horizons encounters and a PLU058 Charon track", async () => {
    const data = await loadNewHorizonsData();
    const mission = data.craft["new-horizons"];
    expect(mission.horizonsId).toBe(-98);
    expect(mission.flybys.map(({ bodyNaifId }) => bodyNaifId)).toEqual([599, 999, 901, 2486958]);
    expect(data.planets.pluto).toMatchObject({ naifId: 9, kind: "system-barycenter" });
    expect(data.planets.arrokoth).toMatchObject({ naifId: 2486958, kind: "body-center" });
    expect(data.plutoSystem.charonRelativeToPluto.nodes).toHaveLength(241);
    expect(data.plutoSystem.reference).toMatchObject({ nodeCount: 241, horizonsRevision: "plu060_merged" });
    expect(data.plutoSystem.reference.maxSpacecraftClosureVsHorizonsKm).toBeLessThan(1e-5);
    expect(data.plutoSystem.reference.maxSpacecraftClosureVsPlu058Km).toBeCloseTo(data.plutoSystem.reference.maxPositionKm, 6);
    for (const flyby of mission.flybys) {
      expect(data.events.find(({ id }) => id === flyby.id)?.tdb).toEqual(flyby.closestApproachTdb);
      expect(sampleDeepSpaceTable(flyby.bodyCentered.minute, flyby.closestApproachTdb)).toEqual(flyby.closestApproachState);
    }
    expect(mission.flybys.at(-1)).toMatchObject({ altitudeKm: null, bPlane: null });
  });
});
