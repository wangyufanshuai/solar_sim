import type { TdbTime, Vec3 } from "../astro/contract";
import { cubicHermiteState } from "./sourceHermite";

/** A Cartesian state at a table node, in the frame and center of that table. */
export type JwstCartesianNode = readonly [xKm: number, yKm: number, zKm: number,
  vxKmPerSec: number, vyKmPerSec: number, vzKmPerSec: number];

export interface JwstHaloModel {
  readonly massParameter: number;
  readonly sunGmKm3PerSec2: number;
  readonly embGmKm3PerSec2: number;
  readonly distanceUnitKm: number;
  readonly timeUnitS: number;
  readonly l2PositionKm: Vec3;
  readonly initialStateNormalized: readonly [number, number, number, number, number, number];
  readonly periodS: number;
  readonly jacobiConstant: number;
  /** Uniform samples on [0, periodS) in the EMB-centered rotating frame. */
  readonly nodes: readonly JwstCartesianNode[];
  readonly diagnostics: {
    readonly l2AccelerationResidualNormalized: number;
    readonly halfPeriodResidualNormalized: Vec3;
    readonly closurePositionKm: number;
    readonly closureVelocityKmPerSec: number;
    readonly maxJacobiDrift: number;
    readonly maxInterpolationPositionKm: number;
    readonly maxInterpolationVelocityKmPerSec: number;
  };
}

export interface JwstHaloData {
  readonly schema: "jwst-l2-halo";
  readonly source: "NASA/JPL Horizons";
  readonly sourceSha256: { readonly jwst: string; readonly emb: string };
  readonly timeSystem: "TDB";
  readonly frame: "sun-emb-rotating";
  readonly center: "earth-moon-barycenter";
  readonly units: { readonly position: "km"; readonly velocity: "km/s"; readonly elapsedTime: "s" };
  readonly approximation: {
    readonly dynamics: "circular restricted three-body problem";
    readonly alignment: "instantaneous Sun–EMB axes, fixed 1 au model scale";
    readonly limitations: readonly string[];
  };
  readonly model: JwstHaloModel;
  readonly reference: {
    readonly frame: "ICRF";
    readonly center: "sun";
    readonly startTdb: TdbTime;
    readonly endTdb: TdbTime;
    readonly stepS: number;
    readonly files: { readonly jwst: string; readonly emb: string };
    readonly jwstNodes: readonly JwstCartesianNode[];
    readonly embNodes: readonly JwstCartesianNode[];
  };
  readonly comparison: {
    /** TDB seconds from reference.startTdb to the model's first north crossing, modulo its period. */
    readonly phaseOffsetS: number;
    readonly phaseFitNodeCount: number;
    readonly phaseFitRmsKm: number;
    readonly holdoutRmsKm: number;
    readonly rmsKm: number;
    readonly maxErrorKm: number;
    readonly maxErrorIndex: number;
    /** Row i shares the epoch reference.startTdb + i × reference.stepS. */
    readonly nodes: readonly (readonly [modelXKm: number, modelYKm: number, modelZKm: number,
      referenceXKm: number, referenceYKm: number, referenceZKm: number, errorKm: number])[];
  };
}

export async function loadJwstHaloData(): Promise<JwstHaloData> {
  const { default: data } = await import("./fixtures/jwst-l2-reference.json");
  return data as unknown as JwstHaloData;
}

/** Periodic cubic Hermite interpolation of the frozen model, including its final-to-first interval. */
export function sampleJwstHaloModel(model: Pick<JwstHaloModel, "periodS" | "nodes">, elapsedS: number): JwstCartesianNode {
  if (!Number.isFinite(elapsedS)) throw new RangeError("JWST halo time must be finite");
  const remainder = elapsedS % model.periodS;
  const phase = remainder < 0 ? remainder + model.periodS : remainder;
  const stepS = model.periodS / model.nodes.length;
  const i = Math.min(model.nodes.length - 1, Math.floor(phase / stepS));
  const a = model.nodes[i]!;
  const b = model.nodes[(i + 1) % model.nodes.length]!;
  const u = (phase - i * stepS) / stepS;
  if (u === 0) return a;
  const { posKm, velKmPerSec } = cubicHermiteState(
    { posKm: [a[0], a[1], a[2]], velKmPerSec: [a[3], a[4], a[5]] },
    { posKm: [b[0], b[1], b[2]], velKmPerSec: [b[3], b[4], b[5]] },
    stepS, u,
  );
  return [...posKm, ...velKmPerSec];
}
