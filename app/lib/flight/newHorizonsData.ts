import type { TdbTime } from "../astro/contract";
import type { DeepSpaceBodyTrack, DeepSpaceEvent, DeepSpaceFrame, DeepSpaceSourceFile, Flyby, NodeTable } from "./deepSpaceData";
import type { VoyagerPlanetId } from "./voyagerData";

export type NewHorizonsPlanetId = VoyagerPlanetId | "pluto" | "arrokoth";

export interface NewHorizonsData extends DeepSpaceFrame {
  readonly schema: "new-horizons-flybys";
  readonly source: "NASA/JPL Horizons";
  readonly files: readonly DeepSpaceSourceFile[];
  readonly approximation: { readonly trajectory: string; readonly limitations: readonly string[] };
  readonly planets: Readonly<Record<NewHorizonsPlanetId, DeepSpaceBodyTrack>>;
  readonly craft: Readonly<Record<"new-horizons", {
    readonly horizonsId: -98;
    readonly launchTdb: TdbTime;
    readonly heliocentric: NodeTable;
    readonly flybys: readonly Flyby[];
  }>>;
  readonly plutoSystem: {
    readonly charonRelativeToPluto: NodeTable;
    readonly plutoRadiusKm: number;
    readonly charonRadiusKm: number;
    readonly source: "NAIF PLU058";
    readonly reference: {
      readonly horizonsRevision: "plu060_merged";
      readonly nodeCount: number;
      readonly maxPositionKm: number;
      readonly rmsPositionKm: number;
      readonly maxVelocityKmPerSec: number;
      readonly maxSpacecraftClosureVsPlu058Km: number;
      readonly maxSpacecraftClosureVsHorizonsKm: number;
    };
  };
  readonly events: readonly DeepSpaceEvent<"new-horizons">[];
}

export async function loadNewHorizonsData(): Promise<NewHorizonsData> {
  const { default: data } = await import("./fixtures/new-horizons-flybys.json");
  return data as unknown as NewHorizonsData;
}
