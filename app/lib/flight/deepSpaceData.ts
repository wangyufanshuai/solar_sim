import type { TdbTime, Vec3 } from "../astro/contract";
import { cubicHermiteState } from "./sourceHermite";

export type CartesianNode = readonly [xKm: number, yKm: number, zKm: number,
  vxKmPerSec: number, vyKmPerSec: number, vzKmPerSec: number];

/** Uniform TDB samples in the containing track's declared axes and centre. */
export interface NodeTable {
  readonly startTdb: TdbTime;
  readonly stepS: number;
  readonly nodes: readonly CartesianNode[];
}

export interface DeepSpaceSourceFile {
  readonly name: string;
  readonly query: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface DeepSpaceBodyTrack {
  readonly naifId: number;
  readonly kind: "body-center" | "system-barycenter";
  readonly radiusKm: number | null;
  readonly heliocentric: NodeTable;
  readonly maxInterpolationPositionKm?: number;
}

export interface DeepSpaceEvent<CraftId extends string = string> {
  readonly id: string;
  readonly craft: CraftId;
  readonly tdb: TdbTime;
  readonly kind: "launch" | "closest-approach" | "segment-change";
  readonly label: string;
}

export interface PublishedFlyby {
  readonly utc: string;
  readonly distanceKm: number;
  readonly source: string;
  readonly distanceSource?: string;
  readonly note: string;
}

export interface Flyby {
  readonly id: string;
  readonly body: string;
  readonly bodyNaifId: number;
  readonly bodyRadiusKm: number | null;
  readonly closestApproachTdb: TdbTime;
  readonly closestApproachState: CartesianNode;
  readonly closestApproachKm: number;
  /** Radial clearance above the declared reference radius. */
  readonly altitudeKm: number | null;
  readonly relativeSpeedKmPerSec: number;
  readonly published: PublishedFlyby;
  /** Horizons closest approach minus published centre range and UTC converted to TDB. */
  readonly differenceFromPublished: { readonly timeS: number; readonly distanceKm: number };
  /** Osculating two-body B plane. T = S × ecliptic north and R = S × T. */
  readonly bPlane: {
    readonly referenceTdb: TdbTime;
    readonly gmKm3PerSec2: number;
    readonly bTKm: number;
    readonly bRKm: number;
    readonly thetaDeg: number;
  } | null;
  readonly heliocentricSpeedKmPerSec: { readonly before: number; readonly after: number; readonly atDays: number };
  /** Geometric ICRF state relative to the physical centre identified by bodyNaifId. */
  readonly bodyCentered: { readonly hourly: NodeTable; readonly minute: NodeTable };
}

export interface DeepSpaceFrame {
  readonly timeSystem: "TDB";
  readonly frame: "ICRF";
  readonly center: "sun";
  readonly eclipticFromIcrf: readonly [Vec3, Vec3, Vec3];
  readonly obliquityRad: number;
}

export function deepSpaceTdb(secondsSinceJ2000: number): TdbTime {
  return { scale: "TDB", secondsSinceJ2000 };
}

export function cartesianState(node: CartesianNode): { posKm: Vec3; velKmPerSec: Vec3 } {
  return { posKm: [node[0], node[1], node[2]], velKmPerSec: [node[3], node[4], node[5]] };
}

/** Read-only Hermite interpolation. An epoch outside the archived table has no state. */
export function sampleDeepSpaceTable(table: NodeTable, tdb: TdbTime): CartesianNode | null {
  if (tdb.scale !== "TDB" || !Number.isFinite(tdb.secondsSinceJ2000)) {
    throw new RangeError("Deep space replay requires a finite TDB epoch");
  }
  const elapsedS = tdb.secondsSinceJ2000 - table.startTdb.secondsSinceJ2000;
  const last = table.nodes.length - 1;
  if (elapsedS < 0 || elapsedS > last * table.stepS) return null;
  const i = Math.floor(elapsedS / table.stepS);
  const fraction = (elapsedS - i * table.stepS) / table.stepS;
  const a = table.nodes[i]!;
  if (fraction === 0) return a;
  const state = cubicHermiteState(cartesianState(a), cartesianState(table.nodes[i + 1]!), table.stepS, fraction);
  return [...state.posKm, ...state.velKmPerSec];
}
