/**
 * Shared read-only boundary between the scientific engine and flight visuals.
 *
 * Solar-system dynamic time values use seconds from the J2000 label on their own scale. Julian Date is
 * retained for display and external interchange only. A time value carries
 * its scale so a TAI, TT, or TDB number cannot be passed silently as another
 * scale. Position and velocity units are kilometres and kilometres per second.
 * Exception: LocalRelativisticTrajectory is a hypothetical flat-spacetime worldline in SI
 * units (s, m, m/s), with two clocks zeroed at its departure event and no TimeScale.
 * A quaternion is stored as [x, y, z, w]. Producers publish float64 values.
 */

export type TimeScale = "TAI" | "TT" | "TDB";

export type ScaleTime<S extends TimeScale = TimeScale> = Readonly<{
  scale: S;
  /** Continuous seconds from J2000 2000-01-01T12:00:00 on this scale. */
  secondsSinceJ2000: number;
}>;

export type TaiTime = ScaleTime<"TAI">;
export type TtTime = ScaleTime<"TT">;
export type TdbTime = ScaleTime<"TDB">;

/** UTC supports second >= 60 during an inserted leap second. */
export interface UtcCalendar {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

/** Date is convenient for ordinary instants. UtcCalendar preserves leap seconds. */
export type UtcInput = Date | UtcCalendar;

export interface TimeScales {
  readonly tai: TaiTime;
  readonly tt: TtTime;
  readonly tdb: TdbTime;
}

export interface TimeReadout extends TimeScales {
  readonly utc: UtcCalendar;
  readonly taiMinusUtcS: number;
  readonly tdbMinusTtS: number;
}

export type Vec3 = readonly [x: number, y: number, z: number];

/** Active rotation stored in [x, y, z, w] order. */
export type Quaternion = readonly [x: number, y: number, z: number, w: number];

export type EphemerisFrame = "ICRF" | "ECLIPJ2000" | `IAU_${string}`;

export type ReferenceCenter = "SSB" | { readonly bodyId: string };

export interface StateVector {
  // Geometric state. Light-time and aberration belong to the later observation model.
  /** Epoch expressed as seconds from J2000 on the TDB scale. */
  readonly tdb: TdbTime;
  /** Frame of `posKm` and `velKmPerSec`. */
  readonly frame: EphemerisFrame;
  /** Origin of the position and velocity vectors. */
  readonly center: ReferenceCenter;
  readonly posKm: Vec3;
  readonly velKmPerSec: Vec3;
}

export interface EphemerisWindowRequest {
  readonly start: TdbTime;
  readonly end: TdbTime;
  readonly bodyIds: readonly string[];
  readonly frame: EphemerisFrame;
  readonly center: ReferenceCenter;
}

/** Metadata for a loaded worker window. Coefficient storage stays engine-owned. */
export interface EphemerisWindow {
  readonly start: TdbTime;
  readonly end: TdbTime;
  readonly bodyIds: readonly string[];
  readonly frame: EphemerisFrame;
  readonly center: ReferenceCenter;
  readonly source: "DE440" | "provisional" | "fixture";
  readonly revision: string;
  /** Orientation model used by bodyOrientation, when the provider publishes one. */
  readonly orientationSource?: "PCK00011-text" | "provisional";
  readonly orientationRevision?: string;
}

/**
 * Synchronous evaluator over a window already transferred from a worker.
 * Epochs outside the inclusive window throw RangeError. Rendering prefetches its next window.
 * SSB and bodyIds are valid centres. ICRF and ECLIPJ2000 may be requested from either
 * prepared inertial frame. Unavailable bodies, centres, frames and non-TDB times throw RangeError.
 * Canonical names and NAIF IDs are listed in bodyCatalog.ts.
 */
export interface EphemerisEvaluator {
  readonly window: EphemerisWindow;
  bodyState(id: string, tdb: TdbTime, frame: EphemerisFrame, center: ReferenceCenter): StateVector;
  bodyStates(ids: readonly string[], tdb: TdbTime, frame: EphemerisFrame, center: ReferenceCenter): readonly StateVector[];
  /** Active rotation from body-fixed axes to ICRF axes at this TDB epoch. */
  bodyOrientation(id: string, tdb: TdbTime): Quaternion;
}

/** F1/F2 service. Worker acquisition is asynchronous, rendering evaluation is synchronous. */
export interface EphemerisService {
  timeScales(utc: UtcInput): TimeScales;
  fromTdb(tdb: TdbTime): TimeReadout;
  prepareWindow(request: EphemerisWindowRequest): Promise<EphemerisEvaluator>;
}

export type TrajectoryOrigin = ReferenceCenter;

export interface TrajectorySample {
  readonly tdb: TdbTime;
  /** Position relative to `Trajectory.origin`, in the trajectory frame. */
  readonly pos: Vec3;
  /** Velocity relative to `Trajectory.origin`, in the trajectory frame. */
  readonly vel: Vec3;
  readonly massKg: number;
  /** Inertial thrust vector in newtons, expressed in the trajectory frame. */
  readonly thrustN: Vec3;
  /** Active craft-body to trajectory-frame attitude in [x, y, z, w] order. */
  readonly attitude: Quaternion;
}

export type TrajectoryEventKind =
  | "burn-start"
  | "burn-end"
  | "soi"
  | "periapsis"
  | "eclipse-in"
  | "eclipse-out"
  | "staging";

export interface TrajectoryEvent {
  readonly tdb: TdbTime;
  readonly kind: TrajectoryEventKind;
  /** Present when the event is associated with a specific body. */
  readonly bodyId?: string;
  /** Human-readable display text. It does not affect physical interpretation. */
  readonly label?: string;
}

export type TrajectorySource =
  | "DE440"
  | "Horizons"
  | "SGP4"
  | "OEM"
  | "integrated"
  /** UI-only hand-written data. It cannot carry a reference error claim. */
  | "fixture";

export interface TrajectoryProvenance {
  readonly source: TrajectorySource;
  /** Omit until the trajectory has been compared with an independent reference. */
  readonly errorVsRefKm?: number;
}

export interface Trajectory {
  readonly craftId: string;
  readonly frame: EphemerisFrame;
  readonly origin: TrajectoryOrigin;
  /**
   * Nominal main-engine thrust axis in craft-body coordinates. New integrated producers publish
   * this explicitly. Legacy fixtures omit it and visual adapters interpret them as +X.
   * A gimballed thrust vector may differ from this nominal axis.
   */
  readonly thrustAxisBody?: Vec3;
  readonly samples: readonly TrajectorySample[];
  readonly events: readonly TrajectoryEvent[];
  readonly provenance: TrajectoryProvenance;
}

/** F6 hypothetical worldline; independent of solar-system Trajectory and its absolute epoch. */
export type LocalRelativisticMode = "hypothetical-constant-proper-acceleration";

export interface LocalRelativisticSample {
  /** Ship clock tau, seconds since the initial rest event. Neither UTC, TT nor TDB. */
  readonly properTimeS: number;
  /** Reference clock t of the initial rest frame, seconds since that event. Not TDB. */
  readonly coordinateTimeS: number;
  /** Metres from the initial rest event, in local inertial axes. */
  readonly posM: Vec3;
  /** d posM / d coordinateTimeS, in m/s and local inertial axes. */
  readonly velMPerSec: Vec3;
  /** |velMPerSec| / c, with c = 299 792 458 m/s exactly and 0 <= beta < 1. */
  readonly beta: number;
  /** 1 / sqrt(1 - beta^2) = d coordinateTimeS / d properTimeS. */
  readonly gamma: number;
}

export interface LocalRelativisticSampling {
  readonly sampleCount: number;
  /** The clock in which samples are evenly spaced. */
  readonly parameter: "proper-time" | "coordinate-time";
  /**
   * Position: Hermite in coordinateTimeS with derivative velMPerSec.
   * Proper time: Hermite in coordinateTimeS with derivative 1/gamma.
   * beta and gamma at interpolation points follow the interpolated velocity.
   */
  readonly interpolation: "coordinate-time cubic Hermite";
  /** Largest interval-midpoint error measured against the model; not a global bound. */
  readonly maximumMidpointPositionErrorM: number;
  readonly maximumMidpointProperTimeErrorS: number;
}

/**
 * SI worldline in a local inertial frame. Both clocks are zero at the initial rest event.
 * It has no UTC/TT/TDB epoch and neither clock may be converted to ScaleTime.
 * Local axes are not ICRF or EphemerisFrame axes. A separate display anchor is a scenario
 * assumption; its orientation also affects the apparent sky and must be labelled.
 * No mass, thrust, propellant or attitude are published. Consumers must not infer these
 * from properAccelerationMPerSec2 or adapt this type into TrajectorySample.
 */
export interface LocalRelativisticTrajectory {
  readonly mode: LocalRelativisticMode;
  readonly referenceFrame: "local-inertial";
  readonly origin: "initial-rest-event";
  /** Unit acceleration direction in local axes, not an ICRF heading. */
  readonly travelAxisLocal: Vec3;
  /** Constant input to this hypothetical mode; not a measured engine quantity. */
  readonly properAccelerationMPerSec2: number;
  readonly units: {readonly time:"s"; readonly position:"m"; readonly velocity:"m/s"; readonly acceleration:"m/s^2"};
  readonly provenance: {readonly source:"closed-form"; readonly model:"flat-spacetime-hyperbolic-worldline"; readonly includesGravity:false};
  /** Required for published fixtures; in-memory generators may omit measured sampling errors. */
  readonly sampling?: LocalRelativisticSampling;
  readonly samples: readonly LocalRelativisticSample[];
}
