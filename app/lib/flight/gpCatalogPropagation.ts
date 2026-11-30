import { json2satrec, sgp4 } from "satellite.js";
import type { TdbTime } from "../astro/contract";
import { importFrameRotation } from "../astro/missionFrames";
import { fromTdb } from "../astro/timeScales";
import { mul } from "../skyFrame";
import { sgp4UtcSeconds } from "./importTime";
import type { GpJsonCatalog, GpJsonRecord } from "./gpJsonImport";

export const GP_SAMPLE_STATUS = {ok: 0, stale: 1, sgp4Error: 2} as const;

export interface GpCatalogObject {
  readonly catalogId: string;
  readonly name: string;
  readonly epochUtc: string;
  readonly epochTdb: TdbTime;
}

export interface GpCatalogSampleRequest {
  readonly tdb: TdbTime;
  /** If supplied, result order follows this selection. Otherwise use snapshot order. */
  readonly catalogIds?: readonly string[];
  /** Absolute elapsed age from each object's epoch in uniform UTC days. */
  readonly maxAgeDays?: number;
}

export interface GpCatalogFrame {
  readonly tdb: TdbTime;
  readonly frame: "ICRF";
  readonly center: {readonly bodyId: "earth"};
  readonly indices: Uint32Array;
  /** x,y,z in km and vx,vy,vz in km/s per row. Rows with nonzero status contain NaN. */
  readonly states: Float64Array;
  readonly status: Uint8Array;
  readonly sgp4ErrorCodes: Uint8Array;
}

const J2000_UNIX_MS = Date.UTC(2000, 0, 1, 12);
type PreparedGpOrbit = {
  readonly epochUtcSeconds: number;
  readonly satrec: ReturnType<typeof json2satrec>;
};

export function createGpSatrec(record: GpJsonRecord): ReturnType<typeof json2satrec> {
  return json2satrec({
    OBJECT_NAME: record.objectName, OBJECT_ID: record.objectId ?? "",
    NORAD_CAT_ID: record.catalogId, ELEMENT_SET_NO: record.elementSetNumber ?? 0,
    // The library initializes its epoch coefficients at millisecond precision. The propagation
    // interval below is calculated from the original fractional UTC epoch, without Date rounding.
    EPOCH: new Date(J2000_UNIX_MS + Math.floor(record.epochUtcSeconds * 1000)).toISOString(),
    MEAN_MOTION: record.meanMotionRevPerDay, ECCENTRICITY: record.eccentricity, INCLINATION: record.inclinationDeg,
    RA_OF_ASC_NODE: record.rightAscensionDeg, ARG_OF_PERICENTER: record.argumentOfPerigeeDeg, MEAN_ANOMALY: record.meanAnomalyDeg,
    BSTAR: record.bstar, MEAN_MOTION_DOT: record.meanMotionDotRevPerDay2 ?? 0, MEAN_MOTION_DDOT: record.meanMotionDdotRevPerDay3 ?? 0,
  });
}

export class GpCatalogPropagator {
  readonly objects: readonly GpCatalogObject[];
  private readonly indexById: Map<string, number>;
  private readonly orbits: (GpJsonRecord | PreparedGpOrbit)[];

  constructor(catalog: GpJsonCatalog) {
    this.objects = catalog.records.map(record => ({
      catalogId: record.catalogId, name: record.objectName, epochUtc: record.epochUtc, epochTdb: record.epochTdb,
    }));
    this.indexById = new Map(this.objects.map((object, index) => [object.catalogId, index]));
    this.orbits = [...catalog.records];
  }

  sample({tdb, catalogIds, maxAgeDays = 7}: GpCatalogSampleRequest): GpCatalogFrame {
    if (!Number.isFinite(maxAgeDays) || maxAgeDays <= 0) throw new RangeError("GP maximum element age must be positive and finite");
    if (catalogIds && new Set(catalogIds).size !== catalogIds.length) throw new RangeError("GP catalogue selection must be unique");
    const seconds = sgp4UtcSeconds(fromTdb(tdb).utc);
    const rotation = importFrameRotation("TEME", {tdb});
    const indices = catalogIds ? Uint32Array.from(catalogIds, id => {
      const index = this.indexById.get(id);
      if (index === undefined) throw new RangeError(`Unknown GP catalogue ID ${id}`);
      return index;
    }) : Uint32Array.from(this.objects, (_object, index) => index);
    const states = new Float64Array(6 * indices.length).fill(NaN);
    const status = new Uint8Array(indices.length), sgp4ErrorCodes = new Uint8Array(indices.length);
    for (let row = 0; row < indices.length; row++) {
      const index = indices[row]!;
      let orbit = this.orbits[index]!;
      const ageS = seconds - orbit.epochUtcSeconds;
      if (Math.abs(ageS) > maxAgeDays * 86400) {
        status[row] = GP_SAMPLE_STATUS.stale;
        continue;
      }
      // Set up coefficients only for requested, in-range objects and release their raw records.
      if (!("satrec" in orbit)) {
        orbit = {epochUtcSeconds: orbit.epochUtcSeconds, satrec: createGpSatrec(orbit)};
        this.orbits[index] = orbit;
      }
      const {satrec} = orbit;
      const state = sgp4(satrec, ageS / 60);
      if (!state || satrec.error !== 0) {
        status[row] = GP_SAMPLE_STATUS.sgp4Error;
        sgp4ErrorCodes[row] = satrec.error;
        continue;
      }
      const {position: p, velocity: v} = state;
      const pos = mul(rotation.matrix, [p.x, p.y, p.z]);
      const vel = mul(rotation.matrix, [v.x, v.y, v.z]);
      const drift = mul(rotation.derivative, [p.x, p.y, p.z]);
      const values = [...pos, vel[0] + drift[0], vel[1] + drift[1], vel[2] + drift[2]];
      if (values.every(Number.isFinite)) states.set(values, row * 6);
      else status[row] = GP_SAMPLE_STATUS.sgp4Error;
    }
    return {tdb, frame: "ICRF", center: {bodyId: "earth"}, indices, states, status, sgp4ErrorCodes};
  }
}
