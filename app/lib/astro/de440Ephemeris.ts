import type {
  EphemerisEvaluator,
  EphemerisFrame,
  EphemerisService,
  EphemerisWindow,
  EphemerisWindowRequest,
  Quaternion,
  ReferenceCenter,
  StateVector,
  TdbTime,
  TimeReadout,
  TimeScales,
  UtcInput,
} from "./contract";
import { astroTime } from "./timeScales";
import { De440Kernel, type Type2Segment } from "./de440Spk";
import { iauRotation, toIauState } from "./iauOrientation";
import { transformInertialState } from "./frames";

export interface De440EphemerisOptions {
  readonly revision?: string;
}

function assertTdb(tdb: TdbTime): void {
  if (tdb.scale !== "TDB" || !Number.isFinite(tdb.secondsSinceJ2000)) {
    throw new RangeError("Expected finite TDB seconds since J2000");
  }
}

function centerId(center: ReferenceCenter): string {
  return center === "SSB" ? "ssb" : center.bodyId;
}

function assertFrame(frame: EphemerisFrame, seconds: number): void {
  if (frame === "ICRF" || frame === "ECLIPJ2000") return;
  if (typeof frame !== "string" || !frame.startsWith("IAU_")) throw new RangeError(`Unknown frame ${frame}`);
  iauRotation(frame.slice(4), seconds);
}

function assertReferenceCenter(center: ReferenceCenter): void {
  if (center !== "SSB" && (!center.bodyId || center.bodyId === "ssb")) {
    throw new RangeError("Reference center must be SSB or a canonical body ID");
  }
}

export interface PreparedDe440Window {
  readonly window: EphemerisWindow;
  readonly segments: readonly Type2Segment[];
}

export class De440Evaluator implements EphemerisEvaluator {
  readonly window: EphemerisWindow;

  constructor(private readonly kernel: De440Kernel, request: EphemerisWindowRequest, revision: string) {
    assertTdb(request.start);
    assertTdb(request.end);
    if (request.start.secondsSinceJ2000 > request.end.secondsSinceJ2000) throw new RangeError("Ephemeris window start must not exceed end");
    if (request.bodyIds.length === 0 || new Set(request.bodyIds).size !== request.bodyIds.length) throw new RangeError("Ephemeris window body IDs must be non-empty and unique");
    assertFrame(request.frame, request.start.secondsSinceJ2000);
    assertReferenceCenter(request.center);
    if (request.center !== "SSB" && !request.bodyIds.includes(request.center.bodyId)) {
      throw new RangeError("A body reference center must be included in bodyIds");
    }
    for (const bodyId of request.bodyIds) {
      if (!kernel.hasTarget(bodyId, request.start.secondsSinceJ2000) || !kernel.hasTarget(bodyId, request.end.secondsSinceJ2000)) {
        throw new RangeError(`DE440s does not cover body ${bodyId} for this window`);
      }
    }
    this.kernel = new De440Kernel(kernel.windowSegments(request.bodyIds, request.start.secondsSinceJ2000, request.end.secondsSinceJ2000));
    this.window = Object.freeze({
      start: Object.freeze({ ...request.start }),
      end: Object.freeze({ ...request.end }),
      bodyIds: Object.freeze([...request.bodyIds]),
      frame: request.frame,
      center: request.center === "SSB" ? "SSB" : Object.freeze({ ...request.center }),
      source: "DE440",
      revision,
      orientationSource: "PCK00011-text",
      orientationRevision: "PCK00011",
    });
  }

  bodyState(id: string, tdb: TdbTime, frame: EphemerisFrame, center: ReferenceCenter): StateVector {
    assertTdb(tdb);
    assertFrame(frame, tdb.secondsSinceJ2000);
    assertReferenceCenter(center);
    if (!this.window.bodyIds.includes(id)) throw new RangeError(`Body ${id} was not prepared in this window`);
    if (center !== "SSB" && !this.window.bodyIds.includes(center.bodyId)) throw new RangeError(`Center ${center.bodyId} was not prepared in this window`);
    if (tdb.secondsSinceJ2000 < this.window.start.secondsSinceJ2000 || tdb.secondsSinceJ2000 > this.window.end.secondsSinceJ2000) {
      throw new RangeError("TDB epoch is outside the prepared ephemeris window");
    }

    const centerName = centerId(center);
    const state = this.kernel.evaluateBodyRelative(id, centerName, tdb.secondsSinceJ2000);
    const inertialState: StateVector = {
      tdb,
      frame: "ICRF",
      center,
      posKm: state.posKm,
      velKmPerSec: state.velKmPerSec,
    };
    if (frame === "ICRF") return inertialState;
    if (frame === "ECLIPJ2000") return transformInertialState(inertialState, frame);
    const rotated = toIauState(state.posKm, state.velKmPerSec, iauRotation(frame.slice(4), tdb.secondsSinceJ2000));
    return { ...inertialState, ...rotated, frame };
  }

  bodyStates(ids: readonly string[], tdb: TdbTime, frame: EphemerisFrame, center: ReferenceCenter): readonly StateVector[] {
    return ids.map((id) => this.bodyState(id, tdb, frame, center));
  }

  bodyOrientation(id: string, tdb: TdbTime): Quaternion {
    assertTdb(tdb);
    if (!this.window.bodyIds.includes(id)) throw new RangeError(`Body ${id} was not prepared in this window`);
    if (tdb.secondsSinceJ2000 < this.window.start.secondsSinceJ2000 || tdb.secondsSinceJ2000 > this.window.end.secondsSinceJ2000) {
      throw new RangeError("TDB epoch is outside the prepared ephemeris window");
    }
    return iauRotation(id, tdb.secondsSinceJ2000).quaternion;
  }

  coefficients(): PreparedDe440Window {
    return { window: this.window, segments: this.kernel.type2Segments };
  }
}

export function evaluatorFromWindow(prepared: PreparedDe440Window): De440Evaluator {
  return new De440Evaluator(new De440Kernel(prepared.segments), prepared.window, prepared.window.revision);
}

export class De440EphemerisService implements EphemerisService {
  private readonly revision: string;

  constructor(private readonly kernel: De440Kernel, options: De440EphemerisOptions = {}) {
    this.revision = options.revision ?? "de440s-local";
  }

  timeScales(utc: UtcInput): TimeScales {
    return astroTime.timeScales(utc);
  }

  fromTdb(tdb: TdbTime): TimeReadout {
    return astroTime.fromTdb(tdb);
  }

  async prepareWindow(request: EphemerisWindowRequest): Promise<EphemerisEvaluator> {
    return new De440Evaluator(this.kernel, request, this.revision);
  }
}

export function createDe440EphemerisService(kernel: De440Kernel, options?: De440EphemerisOptions): EphemerisService {
  return new De440EphemerisService(kernel, options);
}
