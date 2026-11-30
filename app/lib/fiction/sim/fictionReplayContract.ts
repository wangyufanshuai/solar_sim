/** Draft X1 read-only boundary. All times are offsets from the replay epoch. */
export type FictionVector3 = readonly [number, number, number];
export type FictionBodyId = `fiction:${string}`;

export const FICTION_SI = {
  metresPerAu: 149_597_870_700,
  secondsPerJulianYear: 31_557_600,
  metresPerSecondPerAuPerJulianYear: 149_597_870_700 / 31_557_600,
} as const;

interface BodyMetadata {
  readonly id: FictionBodyId;
  readonly name: string;
  readonly counterfactual: true;
  readonly parameterSource: string;
  readonly massSolar: number;
}
export type FictionBody =
  | (BodyMetadata & {
      readonly kind: "star";
      readonly radiusM: number;
      readonly luminosityW: number;
      readonly effectiveTemperatureK: number;
    })
  | (BodyMetadata & {readonly kind: "planet"; readonly radiusM: number})
  | (BodyMetadata & {readonly kind: "moon"; readonly primaryId: FictionBodyId; readonly radiusM: number})
  | (BodyMetadata & {readonly kind: "benchmark-point"});

export interface FictionBodyState {
  readonly id: FictionBodyId;
  readonly posAu: FictionVector3;
  readonly velAuPerJulianYear: FictionVector3;
}

export interface IncidentStarlight {
  readonly starId: FictionBodyId;
  /** Unit vector from planet toward star in the dataset's frame. */
  readonly directionFromPlanet: FictionVector3;
  /** Irradiance on a plane normal to the ray at the centre of the planet. */
  readonly irradianceWm2: number;
}

export interface PlanetEnvironment {
  readonly planetId: FictionBodyId;
  readonly spinAxis: FictionVector3;
  /** Unwrapped (continuous) right-handed angle about spinAxis in radians. */
  readonly spinAngleRad: number;
  readonly lights: readonly IncidentStarlight[];
  /** Zonal temperatures, in replay.latitudeDeg order. */
  readonly temperatureK: readonly number[];
}

export interface FictionOrbitSample {
  readonly elapsedJulianYears: number;
  readonly states: readonly FictionBodyState[];
  readonly planetEnvironment: PlanetEnvironment | null;
}

export interface FictionReplayEvent {
  readonly kind: "closest-approach" | "escape-confirmed";
  readonly elapsedJulianYears: number;
  readonly benchmarkTime: number;
  readonly bodyIds: readonly FictionBodyId[];
}

export interface FictionReplay {
  readonly counterfactual: true;
  readonly scenarioId: FictionBodyId;
  readonly frame: "FICTION_HOURGLASS" | "FICTION_BENCHMARK";
  readonly epoch: "hourglass-era-zero" | "benchmark-start";
  readonly timeUnit: "Julian-year";
  readonly positionUnit: "AU";
  readonly velocityUnit: "AU/Julian-year";
  readonly si: typeof FICTION_SI;
  /** The G=1 demonstration convention can declare its own source-to-display scale. */
  readonly benchmarkUnitScale?: {readonly auPerLengthUnit: number; readonly julianYearsPerTimeUnit: number};
  readonly provenance: {readonly kind: "fixture" | "integrated" | "benchmark"; readonly source: string};
  readonly bodies: readonly FictionBody[];
  readonly latitudeDeg: readonly number[];
  readonly samples: readonly FictionOrbitSample[];
  readonly events?: readonly FictionReplayEvent[];
  readonly diagnostics?: {
    /** Maximum |(E - E0) / E0| over this replay's published samples. */
    readonly maxRelativeEnergyError: number;
    readonly energySampleScope: "replay-knots";
    readonly reportFile: string;
  };
}
