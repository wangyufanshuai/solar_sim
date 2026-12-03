import type { TdbTime } from "../astro/contract";
import type { DeepSpaceBodyTrack, DeepSpaceEvent, DeepSpaceFrame, DeepSpaceSourceFile, Flyby, NodeTable } from "./deepSpaceData";

export type VoyagerCraftId = "voyager-1" | "voyager-2";
export type VoyagerPlanetId = "earth" | "jupiter" | "saturn" | "uranus" | "neptune";

export interface VoyagerFlyby extends Flyby {
  readonly bPlane: NonNullable<Flyby["bPlane"]>;
  readonly nBodyCheck: {
    readonly startTdb: TdbTime;
    readonly stepS: number;
    readonly positionDifferenceKm: readonly number[];
    readonly maxKm: number;
    readonly atClosestApproachKm: number;
    readonly note: string;
  };
}

export interface VoyagerData extends DeepSpaceFrame {
  readonly schema: "voyager-flybys";
  readonly source: "NASA/JPL Horizons";
  readonly files: readonly DeepSpaceSourceFile[];
  readonly approximation: { readonly trajectory: string; readonly limitations: readonly string[] };
  readonly planets: Readonly<Record<VoyagerPlanetId, DeepSpaceBodyTrack>>;
  readonly craft: Readonly<Record<VoyagerCraftId, {
    readonly horizonsId: -31 | -32;
    readonly launchTdb: TdbTime;
    readonly patchedConicEndTdb: TdbTime;
    readonly heliocentric: NodeTable;
    readonly flybys: readonly VoyagerFlyby[];
  }>>;
  /** Saturn-centred Titan states derived at common epochs of the two Horizons tables. */
  readonly titanInSaturnFrame: NodeTable;
  readonly events: readonly DeepSpaceEvent<VoyagerCraftId>[];
}

export async function loadVoyagerData(): Promise<VoyagerData> {
  const { default: data } = await import("./fixtures/voyager-flybys.json");
  return data as unknown as VoyagerData;
}
