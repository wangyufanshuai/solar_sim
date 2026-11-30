import { sha256Utf8HexV566 } from "../sha256BrowserV566";
import { naifIdForBody } from "../astro/bodyCatalog";
import type { TrajectoryEvent, TrajectoryEventKind, TrajectoryOrigin, TrajectorySource, Vec3 } from "../astro/contract";
import { transformInertialState, transformInertialVector } from "../astro/frames";
import type { ImportedEphemeris, ImportedSegment } from "./importedEphemeris";
import type { MissionRun } from "./missionRuntime";
import {
  DEFAULT_MISSION_SAMPLE_STEP_S, STANDARD_GRAVITY_M_PER_SEC2, finiteBurnWindow, validateMissionScript,
  missionEphemerisBodyIds,
  type MissionScript, type MissionSegment, type MissionTimedSegment,
} from "./missionScript";
import { exportOem } from "./oemExport";
import { importOem } from "./oemImport";

const oemUnits = "position=km velocity=km/s acceleration=km/s^2";
const eventKinds = new Set<unknown>(["burn-start", "burn-end", "soi", "periapsis", "eclipse-in", "eclipse-out", "staging"]);
const trajectorySources = new Set<unknown>(["integrated", "DE440", "Horizons", "SGP4", "OEM", "fixture"]);
const segmentKinds = new Set<unknown>(["propagate", "finite-burn", "impulsive-burn"]);
const missionCommentPrefixes = new Set(["F10E-SCHEMA", "F10E-UNITS", "F10E-PROVENANCE", "F10E-PROVENANCE-SHA256", "F10E-SEGMENT", "F10E-EVENT"]);
const sha256Pattern = /^[a-f0-9]{64}$/u;

export interface MissionOemProvenance {
  readonly missionId: string;
  readonly revision: number;
  readonly source: TrajectorySource;
  readonly sourceHash: string;
  readonly ephemerisRevision: string | null;
}

export interface MissionOemSegment extends ImportedSegment {
  readonly id: string;
  readonly kind: MissionSegment["kind"];
  readonly errorVsRefKm?: number;
}

export interface MissionOemDocument extends ImportedEphemeris {
  readonly segments: readonly MissionOemSegment[];
  readonly events: readonly TrajectoryEvent[];
  readonly provenance: MissionOemProvenance;
}

/** The ordinary OEM reader can consume the Cartesian states independently of the mission comments. */
export function createMissionOem({
  run, objectName = run.id, objectId = run.id, creationDateUtc,
}: {
  readonly run: Pick<MissionRun, "id" | "revision" | "scriptSha256" | "ephemerisRevision" | "segments" | "events">;
  readonly objectName?: string;
  readonly objectId?: string;
  readonly creationDateUtc: string;
}): { text: string; provenance: MissionOemProvenance } {
  if ([objectName, objectId].some(value => !value.trim() || /[^ -~]/u.test(value))) {
    throw new RangeError("OEM objectName and objectId require printable ASCII");
  }
  const source = run.segments[0]?.trajectory.provenance.source;
  if (!source || run.segments.some(({ trajectory }) => trajectory.provenance.source !== source)) {
    throw new RangeError("OEM requires segments with one trajectory source");
  }
  const segments = run.segments.map(({ trajectory }): ImportedSegment => {
    const { frame, origin: center, samples } = trajectory;
    if (!samples.length) throw new RangeError("OEM segment requires at least one state");
    const states = samples.map(({ tdb, pos: posKm, vel: velKmPerSec }) => {
      const state = { tdb, posKm, velKmPerSec };
      if (frame === "ICRF") return state;
      const rotated = transformInertialState({ ...state, frame, center }, "ICRF");
      return { tdb, posKm: rotated.posKm, velKmPerSec: rotated.velKmPerSec };
    });
    return { frame: "ICRF", center, timeSystem: "TDB", states, usableStart: states[0]!.tdb, usableEnd: states.at(-1)!.tdb };
  });
  const provenance: MissionOemProvenance = {
    missionId: run.id, revision: run.revision, source, sourceHash: run.scriptSha256, ephemerisRevision: run.ephemerisRevision,
  };
  const provenanceJson = asciiJson(provenance);
  const comments = [
    "COMMENT F10E-SCHEMA 1",
    "COMMENT F10E-UNITS " + oemUnits,
    "COMMENT F10E-PROVENANCE " + provenanceJson,
    "COMMENT F10E-PROVENANCE-SHA256 " + sha256Utf8HexV566(provenanceJson),
    ...run.segments.map(({ id, kind, trajectory }) =>
      "COMMENT F10E-SEGMENT " + asciiJson({ id, kind, errorVsRefKm: trajectory.provenance.errorVsRefKm })),
    ...run.events.map(({ tdb, kind, bodyId, label }) =>
      "COMMENT F10E-EVENT " + asciiJson({ tdb: { scale: tdb.scale, secondsSinceJ2000: tdb.secondsSinceJ2000 }, kind, bodyId, label })),
  ];
  const raw = exportOem({ objectName, objectId, creationDateUtc, segments });
  const message = raw.replace("\n", () => "\n" + comments.join("\n") + "\n");
  // Validate the serialized epochs too, since the shared KVN writer rounds to nanoseconds.
  parseMissionOem(message, run.scriptSha256);
  return { text: message, provenance };
}

export function exportMissionOem(options: Parameters<typeof createMissionOem>[0]): string {
  return createMissionOem(options).text;
}

/** The expected source hash can be supplied by the caller that produced the MissionRun. */
export function parseMissionOem(text: string, expectedSourceHash?: string): MissionOemDocument {
  const imported = importOem(text, "Orbit Atlas F10-e mission OEM");
  const comments = imported.comments ?? [];
  for (const comment of comments) {
    if (comment.startsWith("F10E-") && !missionCommentPrefixes.has(comment.split(/\s/u, 1)[0]!)) {
      throw new RangeError("Unknown F10-e OEM comment");
    }
  }
  if (commentValues(comments, "SCHEMA").join(",") !== "1") throw new RangeError("Expected one F10-e schema 1 comment");
  if (commentValues(comments, "UNITS").join(",") !== oemUnits) throw new RangeError("Invalid F10-e OEM units");
  const provenanceComments = commentValues(comments, "PROVENANCE");
  if (provenanceComments.length !== 1) throw new RangeError("Expected one F10-e provenance comment");
  const provenanceJson = provenanceComments[0]!;
  const { missionId, revision, source, sourceHash, ephemerisRevision } = commentRecord(provenanceJson, "provenance");
  if (typeof sourceHash !== "string" || !sha256Pattern.test(sourceHash) ||
      commentValues(comments, "PROVENANCE-SHA256").join(",") !== sha256Utf8HexV566(provenanceJson) ||
      (expectedSourceHash !== undefined && sourceHash !== expectedSourceHash)) {
    throw new RangeError("Invalid or mismatched F10-e source hash");
  }
  if (typeof missionId !== "string" || !missionId.trim() || typeof revision !== "number" ||
      !Number.isInteger(revision) || revision < 1 || !trajectorySources.has(source) ||
      (ephemerisRevision !== null && (typeof ephemerisRevision !== "string" || !ephemerisRevision.trim()))) {
    throw new RangeError("Invalid F10-e provenance");
  }
  const segmentComments = commentValues(comments, "SEGMENT");
  if (segmentComments.length !== imported.segments.length) throw new RangeError("Expected one F10-e descriptor per OEM segment");
  const ids = new Set<string>();
  const segments = imported.segments.map((segment, index): MissionOemSegment => {
    if (segment.frame !== "ICRF" || segment.timeSystem !== "TDB") throw new RangeError("F10-e OEM requires ICRF/TDB");
    if (index > 0 && segment.usableStart.secondsSinceJ2000 < imported.segments[index - 1]!.usableEnd.secondsSinceJ2000) {
      throw new RangeError("F10-e OEM segment intervals must be ordered and may share endpoints");
    }
    const { id, kind, errorVsRefKm } = commentRecord(segmentComments[index]!, "segment");
    if (typeof id !== "string" || !id.trim() || ids.has(id) || !segmentKinds.has(kind) ||
        (kind === "impulsive-burn" && segment.states.length !== 1) ||
        (errorVsRefKm !== undefined && (typeof errorVsRefKm !== "number" || !Number.isFinite(errorVsRefKm) || errorVsRefKm < 0))) {
      throw new RangeError("Invalid F10-e segment descriptor");
    }
    ids.add(id);
    return { ...segment, id, kind: kind as MissionOemSegment["kind"], ...(errorVsRefKm === undefined ? {} : { errorVsRefKm }) };
  });
  let segmentIndex = 0;
  let previousEpoch = -Infinity;
  const events = commentValues(comments, "EVENT").map((payload): TrajectoryEvent => {
    const { tdb, kind, bodyId, label } = commentRecord(payload, "event");
    const time = tdb as { scale?: unknown; secondsSinceJ2000?: unknown } | null;
    const t = time?.secondsSinceJ2000;
    if (time?.scale !== "TDB" || typeof t !== "number" || !Number.isFinite(t) || t < previousEpoch ||
        !eventKinds.has(kind) || (label !== undefined && typeof label !== "string") ||
        (bodyId !== undefined && (typeof bodyId !== "string" || !bodyId.trim()))) {
      throw new RangeError("Invalid or out-of-order F10-e event");
    }
    const toleranceS = Math.max(1e-9, 2 * Number.EPSILON * Math.abs(t));
    while (segmentIndex < segments.length && t > segments[segmentIndex]!.usableEnd.secondsSinceJ2000 + toleranceS) segmentIndex++;
    const segment = segments[segmentIndex];
    if (!segment || t < segment.usableStart.secondsSinceJ2000 - toleranceS) {
      throw new RangeError("F10-e event lies outside the OEM segment windows");
    }
    previousEpoch = t;
    return { tdb: { scale: "TDB", secondsSinceJ2000: t }, kind: kind as TrajectoryEventKind,
      ...(bodyId === undefined ? {} : { bodyId }), ...(label === undefined ? {} : { label }) };
  });
  return { ...imported, segments, events, provenance: { missionId, revision, source: source as TrajectorySource, sourceHash, ephemerisRevision } };
}

function asciiJson(value: object): string {
  return JSON.stringify(value).replace(/[^ -~]/g, character => "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0"));
}

function commentValues(comments: readonly string[], key: string): string[] {
  const prefix = "F10E-" + key;
  return comments.filter(comment => comment === prefix || comment.startsWith(prefix + " "))
    .map(comment => comment.slice(prefix.length + 1));
}

function commentRecord(payload: string, key: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(payload); } catch { throw new RangeError("Invalid F10-e " + key + " JSON"); }
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new RangeError("Invalid F10-e " + key);
  return value as Record<string, unknown>;
}

export const GMAT_J2000_TDB_MOD_JULIAN = 21_545;
const secondsPerDay = 86_400;
const cartesianFields = ["X", "Y", "Z", "VX", "VY", "VZ"] as const;
const gmatBodies = new Map([
  [10, "Sun"], [399, "Earth"], [301, "Luna"],
  [1, "Mercury"], [2, "Venus"], [4, "Mars"], [5, "Jupiter"],
  [6, "Saturn"], [7, "Uranus"], [8, "Neptune"], [9, "Pluto"],
  [199, "Mercury"], [299, "Venus"], [499, "Mars"], [599, "Jupiter"],
  [699, "Saturn"], [799, "Uranus"], [899, "Neptune"], [999, "Pluto"],
]);

export interface MissionGmatExportOptions {
  readonly outputFileName?: string;
  readonly ephemerisSpkPath?: string;
  /** Requires the isolated fixed-ICRF startup profile when using the TDB clock. */
  readonly clock?: "native" | "tdb";
}

type GmatPropagator = { force: string; initialStep: number; minStep: number; maxStep: number; accuracy: number };

function gmatPropagatorLines(name: string, { force, initialStep, minStep, maxStep, accuracy }: GmatPropagator): string[] {
  return [`Create Propagator ${name};`, `${name}.FM = ${force};`, `${name}.Type = PrinceDormand78;`,
    `${name}.InitialStepSize = ${initialStep};`, `${name}.Accuracy = ${accuracy};`,
    `${name}.MinStep = ${minStep};`, `${name}.MaxStep = ${maxStep};`,
    `${name}.MaxStepAttempts = 100;`, `${name}.StopIfAccuracyIsViolated = true;`, ""];
}

function gmatLegConfiguration(script: MissionScript) {
  const naifIds = new Map<string, number>();
  const massParameters = new Map<string, number>();
  const frames = new Map<string, string>();
  const propNames = new Map<string, string>();
  const propagators = new Map<string, GmatPropagator>();
  const propLines: string[] = [];
  const resourceSuffix = (index: number) => index === 0 ? "" : String(index + 1);
  const bodyName = (id: string) => {
    const naif = naifIdForBody(id);
    const name = gmatBodies.get(naif);
    if (!name) throw new RangeError("GMAT F10-e export does not map body " + id);
    const previous = naifIds.get(name);
    if (previous !== undefined && previous !== naif) {
      throw new RangeError("GMAT cannot use both the physical center and barycenter of " + name + " in one script");
    }
    naifIds.set(name, naif);
    return name;
  };
  const centerName = (origin: TrajectoryOrigin) => {
    if (origin === "SSB") throw new RangeError("GMAT F10-e export requires a supported body-centered origin");
    const name = bodyName(origin.bodyId);
    if (!frames.has(name)) frames.set(name, "MissionICRF" + resourceSuffix(frames.size));
    return name;
  };
  const setMu = (name: string, mu: number) => {
    if (!Number.isFinite(mu) || mu <= 0) throw new RangeError("GMAT requires positive GM for " + name);
    const previous = massParameters.get(name);
    if (previous !== undefined && previous !== mu) {
      throw new RangeError("GMAT requires the same GM for " + name + " in all legs");
    }
    massParameters.set(name, mu);
  };

  let center = centerName(script.origin);
  const legs = script.segments.map(segment => {
    if (segment.kind === "impulsive-burn") return { center, frame: frames.get(center)!, propName: undefined };
    if (segment.events?.some(event => event.kind === "staging")) {
      throw new RangeError("GMAT F10-e export cannot represent the source dry-mass staging");
    }
    center = centerName(segment.origin ?? script.origin);
    const { central, thirdBodies = [], radiationPressure, circularThirdBody, gravityField, atmosphere } = segment.forceModel ?? script.forceModel;
    if ((central.zonalCoefficients ?? [central.j2 ?? 0]).some(coefficient => coefficient !== 0) || ("harmonicGravity" in central)) {
      throw new RangeError("GMAT F10-e point-mass export cannot represent the source zonal or harmonic field");
    }
    if (central.includeSchwarzschild1PN) throw new RangeError("GMAT F10-e export cannot match the source static-center 1PN force");
    if (gravityField) throw new RangeError("GMAT F10-e point-mass export cannot represent the selected harmonic gravity field");
    if (atmosphere && atmosphere.areaM2 * atmosphere.dragCoefficient > 0) {
      throw new RangeError("GMAT F10-e point-mass export cannot represent source atmospheric drag");
    }
    if (radiationPressure && radiationPressure.areaM2 * (radiationPressure.coefficientOfReflectivity ?? 1) > 0) {
      throw new RangeError("GMAT F10-e point-mass export cannot represent source radiation pressure");
    }
    if (circularThirdBody) throw new RangeError("GMAT F10-e point-mass export requires ephemeris-driven third bodies");
    const pointMasses = new Set([center]);
    setMu(center, central.muM3PerSec2);
    for (const body of thirdBodies) {
      if ((body.distanceSofteningM ?? 0) !== 0 || (body.distanceExclusionRadiusM ?? 0) !== 0) {
        throw new RangeError("GMAT F10-e export cannot represent softened or excluded third-body forces");
      }
      const name = bodyName(body.id);
      if (pointMasses.has(name)) throw new RangeError("Duplicate GMAT force body " + name);
      setMu(name, body.muM3PerSec2);
      pointMasses.add(name);
    }
    const integrator = segment.integrator ?? script.integrator;
    const maxStep = integrator?.maxStepS ?? 60;
    const minStep = integrator?.minStepS ?? 1e-9;
    const initialStep = Math.max(minStep, Math.min(maxStep, integrator?.initialStepS ?? 1));
    const accuracy = integrator?.relativeTolerance ?? 1e-10;
    const pointMassList = [...pointMasses].join(", ");
    const key = JSON.stringify([pointMassList, initialStep, minStep, maxStep, accuracy]);
    let propName = propNames.get(key);
    if (!propName) {
      const suffix = resourceSuffix(propNames.size);
      const force = "MissionForces" + suffix;
      propName = "MissionProp" + suffix;
      propNames.set(key, propName);
      const propagator = { force, initialStep, minStep, maxStep, accuracy };
      propagators.set(propName, propagator);
      propLines.push(
        `Create ForceModel ${force};`,
        `${force}.CentralBody = ${center};`,
        `${force}.PrimaryBodies = {};`,
        `${force}.PointMasses = {${pointMassList}};`,
        `${force}.Drag = None;`,
        `${force}.SRP = Off;`,
        `${force}.RelativisticCorrection = Off;`,
        `${force}.ErrorControl = RSSStep;`,
        ...gmatPropagatorLines(propName, propagator),
      );
    }
    return { center, frame: frames.get(center)!, propName };
  });
  return { legs, frames, naifIds, massParameters, propLines, propagators };
}

/** Translate point-mass arcs and prescribed burns to GMAT R2026a. */
export function exportMissionGmatScript(script: MissionScript, options: MissionGmatExportOptions = {}): string {
  validateMissionScript(script);
  const { legs, frames, naifIds, massParameters, propLines, propagators } = gmatLegConfiguration(script);
  const useTdbClock = options.clock === "tdb";
  if ((useTdbClock || missionEphemerisBodyIds(script).length) && !options.ephemerisSpkPath) {
    throw new RangeError("Origin changes, ephemeris forces and the TDB clock require an explicit SPICE kernel path");
  }
  const epoch = (seconds: number) => GMAT_J2000_TDB_MOD_JULIAN + seconds / secondsPerDay;
  const toIcrf = (vector: Vec3) => transformInertialVector(vector, script.frame, "ICRF");
  const { initialState, spacecraft } = script;
  const cartesianKm = [...toIcrf(initialState.positionM), ...toIcrf(initialState.velocityMPerSec)].map(value => value / 1000);
  const fuelKg = initialState.massKg - spacecraft.dryMassKg;
  const output = gmatPath(options.outputFileName ?? "f10-e-output.csv");
  const lines = [
    "% Orbit Atlas F10-e for GMAT R2026a. Mission " + asciiJson({ id: script.id, revision: script.revision }),
    "% CSV: segment (1-based), TDBModJulian, X,Y,Z (km), VX,VY,VZ (km/s), total mass (kg).",
    "% PrinceDormand78 uses its own scalar RSSStep error control.",
    ...(useTdbClock ? ["% TDB intervals require the Orbit Atlas fixed ICRF startup profile."] : []),
    options.ephemerisSpkPath === undefined
      ? "SolarSystem.EphemerisSource = 'DE405';"
      : "SolarSystem.EphemerisSource = 'SPICE';",
    ...(options.ephemerisSpkPath === undefined ? [] : ["SolarSystem.SPKFilename = " + gmatPath(options.ephemerisSpkPath) + ";"]),
    "SolarSystem.EphemerisUpdateInterval = 0;",
    ...[...naifIds].filter(([, id]) => id < 10).map(([name, id]) => `${name}.NAIFId = ${id};`),
    ...[...massParameters].map(([body, mu]) => `${body}.Mu = ${mu / 1e9};`),
    "",
    ...[...frames].flatMap(([body, frame]) => [
      `Create CoordinateSystem ${frame};`, `${frame}.Origin = ${body};`, `${frame}.Axes = ICRF;`,
    ]),
    "Create Spacecraft MissionVehicle;",
    "MissionVehicle.DateFormat = TDBModJulian;",
    `MissionVehicle.Epoch = '${epoch(script.epochTdbS)}';`,
    "MissionVehicle.CoordinateSystem = MissionICRF;",
    "MissionVehicle.DisplayStateType = Cartesian;",
    ...cartesianFields.map((field, i) => `MissionVehicle.${field} = ${cartesianKm[i]};`),
    `MissionVehicle.DryMass = ${spacecraft.dryMassKg};`,
    "",
    ...propLines,
  ];
  if (fuelKg > 0) lines.push(
    "Create ChemicalTank MissionTank;",
    "MissionTank.AllowNegativeFuelMass = false;",
    `MissionTank.FuelMass = ${fuelKg};`,
    `MissionTank.Volume = ${1 + fuelKg / 1000};`,
    "MissionTank.FuelDensity = 1000;",
    "MissionTank.PressureModel = PressureRegulated;",
    "MissionVehicle.Tanks = {MissionTank};",
    "",
  );
  const engines: string[] = [];
  let impulses = 0;
  const burnNames = script.segments.map((segment, legIndex) => {
    if (segment.kind === "propagate") return undefined;
    const { center, frame } = legs[legIndex]!;
    const isFinite = segment.kind === "finite-burn";
    const vector = toIcrf(isFinite ? segment.thrustN : segment.deltaVMPerSec);
    const magnitude = Math.hypot(...vector);
    if (magnitude === 0) return undefined;
    if (!Number.isFinite(magnitude) || fuelKg === 0) throw new RangeError("Invalid thrust or missing propellant for " + segment.id);
    if (isFinite) {
      const index = engines.length + 1;
      const engine = "FiniteBurnEngine" + index;
      const burn = "FiniteBurn" + index;
      engines.push(engine);
      const direction = segment.steering
        ? [segment.steering === "retrograde" ? -1 : 1, 0, 0]
        : vector.map(value => value / magnitude);
      const axes = segment.steering
        ? [`${engine}.CoordinateSystem = Local;`, `${engine}.Origin = ${center};`, `${engine}.Axes = VNB;`]
        : [`${engine}.CoordinateSystem = ${frame};`];
      lines.push(
        `Create ChemicalThruster ${engine};`,
        ...axes,
        ...direction.map((value, axis) => `${engine}.ThrustDirection${axis + 1} = ${value};`),
        `${engine}.DutyCycle = 1;`, `${engine}.ThrustScaleFactor = 1;`,
        `${engine}.Tank = {MissionTank};`, `${engine}.DecrementMass = true;`,
        `${engine}.GravitationalAccel = ${STANDARD_GRAVITY_M_PER_SEC2};`,
        `${engine}.C1 = ${magnitude};`, `${engine}.K1 = ${segment.ispS};`,
        `Create FiniteBurn ${burn};`, `${burn}.Thrusters = {${engine}};`, "",
      );
      return burn;
    }
    const burn = "Impulse" + ++impulses;
    lines.push(
      `Create ImpulsiveBurn ${burn};`, `${burn}.CoordinateSystem = ${frame};`,
      ...vector.map((value, axis) => `${burn}.Element${axis + 1} = ${value / 1000};`),
      `${burn}.Tank = {MissionTank};`, `${burn}.DecrementMass = true;`,
      `${burn}.Isp = ${segment.ispS};`, `${burn}.GravitationalAccel = ${STANDARD_GRAVITY_M_PER_SEC2};`, "",
    );
    return burn;
  });
  if (engines.length) lines.push(`MissionVehicle.Thrusters = {${engines.join(", ")}};`, "");
  lines.push(
    "Create Variable MissionLeg;",
    "Create ReportFile MissionOutput;",
    `MissionOutput.Filename = ${output};`,
    "MissionOutput.Precision = 17;",
    "MissionOutput.WriteHeaders = false;",
    "MissionOutput.FixedWidth = false;",
    "MissionOutput.Delimiter = ',';",
    "",
  );
  const mission: string[] = ["BeginMissionSequence;"];
  const fixedNames = new Map<string, string>();
  const fixedResources: string[] = [];
  const stateFields = cartesianFields.map(field => "ClockState" + field);
  let startS = 0;
  let previousTime = script.epochTdbS;
  let previousTarget = epoch(script.epochTdbS);
  for (const [index, segment] of script.segments.entries()) {
    const { center, frame, propName } = legs[index]!;
    const report = [
      "Report MissionOutput MissionLeg MissionVehicle.TDBModJulian",
      ...cartesianFields.map(field => `MissionVehicle.${frame}.${field}`),
      "MissionVehicle.TotalMass;",
    ].join(" ");
    mission.push(`% Segment ${asciiJson({ id: segment.id, kind: segment.kind })}`, `MissionLeg = ${index + 1};`);
    const burn = burnNames[index];
    if (segment.kind === "impulsive-burn") {
      if (burn) mission.push(`Maneuver ${burn}(MissionVehicle);`);
      mission.push(report);
      continue;
    }
    const start = script.epochTdbS + startS;
    const end = script.epochTdbS + segment.endS;
    const samples = new Set([start]);
    for (const offset of sampleOffsets(segment, end - start)) {
      const sample = start + offset;
      if (samples.has(sample)) throw new RangeError("Duplicate absolute sample epoch in " + segment.id);
      samples.add(sample);
    }
    const window = burn && segment.kind === "finite-burn" ? finiteBurnWindow(segment, script.epochTdbS, startS) : undefined;
    const stops = window ? [...new Set([...samples, window.ignition, window.cutoff])].sort((a, b) => a - b) : samples;
    for (const time of stops) {
      if (time !== start) {
        const target = epoch(time);
        if (!(target > previousTarget)) throw new RangeError("Stop spacing is below GMAT time precision in " + segment.id);
        if (useTdbClock) {
          const duration = time - previousTime;
          const config = propagators.get(propName!)!;
          const activeBurn = window !== undefined && previousTime >= window.ignition && time <= window.cutoff;
          const bound = Math.min(config.maxStep, activeBurn ? 4 : center === "Sun" ? 1800 : 20);
          // Limit the A1/TDB drift inside long heliocentric intervals, independently of sample cadence.
          const clockIntervals = center === "Sun" ? Math.ceil(duration / 10_800) : 1;
          const clockIntervalS = duration / clockIntervals;
          const steps = Math.ceil(clockIntervalS / bound);
          if (!Number.isSafeInteger(steps)) throw new RangeError("Invalid GMAT interval step count in " + segment.id);
          const step = clockIntervalS / steps;
          const key = JSON.stringify([propName, step]);
          let fixed = fixedNames.get(key);
          if (!fixed) {
            fixed = "MissionFixedProp" + (fixedNames.size + 1);
            fixedNames.set(key, fixed);
            fixedResources.push(...gmatPropagatorLines(fixed, { ...config, initialStep: step, minStep: step, maxStep: step }));
          }
          const properties = cartesianFields.map(field => `MissionVehicle.${frame}.${field}`);
          // GMAT advances A1 seconds. Propagate the requested TDB interval, then correct the epoch while
          // retaining the propagated Cartesian state in the active force center's inertial frame.
          const alignClock = (epochExpression: string) => [
            ...stateFields.map((field, i) => `${field} = ${properties[i]};`),
            `MissionVehicle.TDBModJulian = ${epochExpression};`,
            ...stateFields.map((field, i) => `${properties[i]} = ${field};`),
          ];
          if (clockIntervals > 1) {
            mission.push(`For MissionClockInterval = 1:${clockIntervals - 1};`,
              `For MissionStep = 1:${steps};`, `Propagate ${fixed}(MissionVehicle);`, "EndFor;",
              `ClockTarget = ${previousTarget} + MissionClockInterval * ${clockIntervalS / secondsPerDay};`,
              ...alignClock("ClockTarget"), "EndFor;");
          }
          mission.push(`For MissionStep = 1:${steps};`, `Propagate ${fixed}(MissionVehicle);`, "EndFor;", ...alignClock(String(target)));
        } else {
          mission.push(`Propagate ${propName}(MissionVehicle) {MissionVehicle.TDBModJulian = ${target}, StopTolerance = 1e-11};`);
        }
        previousTime = time;
        previousTarget = target;
      }
      if (time === window?.ignition) mission.push(`BeginFiniteBurn ${burn}(MissionVehicle);`);
      if (time === window?.cutoff) mission.push(`EndFiniteBurn ${burn}(MissionVehicle);`);
      if (samples.has(time)) mission.push(report);
    }
    startS = segment.endS;
  }
  if (useTdbClock) lines.push(...fixedResources, `Create Variable MissionStep MissionClockInterval ClockTarget ${stateFields.join(" ")};`);
  return [...lines, ...mission].join("\n") + "\n";
}

function* sampleOffsets(segment: MissionTimedSegment, duration: number): Generator<number> {
  if (segment.sampleTimesS !== undefined) {
    // Use the exact mission endpoint after rounding the absolute epoch to Float64.
    yield* segment.sampleTimesS.slice(1, -1);
  } else {
    const step = segment.sampleStepS ?? DEFAULT_MISSION_SAMPLE_STEP_S;
    for (let i = 1; i * step < duration; i++) yield i * step;
  }
  yield duration;
}

function gmatPath(path: string): string {
  if (!path.trim() || /[^ -~]|['%]/u.test(path)) throw new RangeError("GMAT path requires printable ASCII without apostrophes or percent signs");
  return "'" + path.replaceAll("\\", "/") + "'";
}
