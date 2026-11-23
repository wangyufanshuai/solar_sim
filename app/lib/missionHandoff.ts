import type { MissionPlan } from "./missionDesignerTypes";

export const MISSION_HANDOFF_SCHEMA = "mission-handoff" as const;
export const MISSION_HANDOFF_VERSION = 1 as const;
export const DEFAULT_MECHSPACE_URL = "http://localhost:4187/";
export const SOLAR_SOURCE_COMMIT = process.env.NEXT_PUBLIC_GIT_COMMIT ?? "working-tree";
const MAX_HANDOFF_URL_LENGTH = 2048;

export const MISSION_HANDOFF_UNITS = {
  altitude: "m",
  angle: "rad",
  missionTime: "s",
  position: "m",
  velocity: "m/s",
} as const;

export type MissionHandoffModel = "propagated" | "prescribed" | "ephemeris";
export type MissionHandoffEclipseModel = "cylinder" | "conical";
export type MissionHandoffVector3 = [number, number, number];

export type MissionHandoffV1 = {
  schema: typeof MISSION_HANDOFF_SCHEMA;
  version: typeof MISSION_HANDOFF_VERSION;
  source: {
    app: "solar-sim";
    commit: string;
    solver: string;
    model: MissionHandoffModel;
  };
  mission: {
    profileId: string;
    label: string;
  };
  epochUtc: string;
  missionTimeS: number;
  target: {
    orbit: {
      altitudeM: number;
      eccentricity: number;
      inclinationRad: number;
      raanRad: number;
      argPeriRad: number;
      meanAnomalyRad: number;
    };
  };
  sun: {
    directionEci: MissionHandoffVector3;
    eclipse: boolean;
    eclipseModel: MissionHandoffEclipseModel;
  };
  relative?: {
    gate: string;
    positionM: MissionHandoffVector3;
    velocityMS: MissionHandoffVector3;
    tiltRad: number;
    yawRad: number;
  };
};

export type MissionHandoffInput = Omit<MissionHandoffV1, "schema" | "version">;

export type MissionPlanHandoffOptions = {
  profileId?: string;
  label?: string;
  epochUtc?: string;
  missionTimeS?: number;
  commit?: string;
  solver?: string;
  model?: MissionHandoffModel;
  targetOrbit?: Partial<MissionHandoffV1["target"]["orbit"]>;
  sun?: Partial<MissionHandoffV1["sun"]>;
  relative?: MissionHandoffV1["relative"];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(path: string, message: string): never {
  throw new Error(`Invalid mission-handoff v1 ${path}: ${message}`);
}

function requireRecord(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(path, "expected an object");
  return value;
}

function requireString(value: unknown, path: string): string {
  if (typeof value !== "string" || value.trim().length === 0) fail(path, "expected a non-empty string");
  return value;
}

function requireFiniteNumber(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(path, "expected a finite number");
  return value;
}

function requireVector(value: unknown, path: string): MissionHandoffVector3 {
  if (!Array.isArray(value) || value.length !== 3) fail(path, "expected a 3-element vector");
  return value.map((item, index) => requireFiniteNumber(item, `${path}[${index}]`)) as MissionHandoffVector3;
}

function requireUtc(value: unknown, path: string): string {
  const epochUtc = requireString(value, path);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,})?Z$/.test(epochUtc)) {
    fail(path, "expected an ISO 8601 UTC timestamp ending in Z");
  }
  if (!Number.isFinite(Date.parse(epochUtc))) fail(path, "expected a valid UTC timestamp");
  return epochUtc;
}

function requireEnum<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    fail(path, `expected one of ${allowed.join(", ")}`);
  }
  return value as T;
}

function validateOrbit(value: unknown): MissionHandoffV1["target"]["orbit"] {
  const orbit = requireRecord(value, "target.orbit");
  const altitudeM = requireFiniteNumber(orbit.altitudeM, "target.orbit.altitudeM");
  const eccentricity = requireFiniteNumber(orbit.eccentricity, "target.orbit.eccentricity");
  if (altitudeM <= 0) fail("target.orbit.altitudeM", "must be greater than zero");
  if (eccentricity < 0 || eccentricity >= 1) fail("target.orbit.eccentricity", "must be in [0, 1)");
  return {
    altitudeM,
    eccentricity,
    inclinationRad: requireFiniteNumber(orbit.inclinationRad, "target.orbit.inclinationRad"),
    raanRad: requireFiniteNumber(orbit.raanRad, "target.orbit.raanRad"),
    argPeriRad: requireFiniteNumber(orbit.argPeriRad, "target.orbit.argPeriRad"),
    meanAnomalyRad: requireFiniteNumber(orbit.meanAnomalyRad, "target.orbit.meanAnomalyRad"),
  };
}

function validateRelative(value: unknown): NonNullable<MissionHandoffV1["relative"]> {
  const relative = requireRecord(value, "relative");
  return {
    gate: requireString(relative.gate, "relative.gate"),
    positionM: requireVector(relative.positionM, "relative.positionM"),
    velocityMS: requireVector(relative.velocityMS, "relative.velocityMS"),
    tiltRad: requireFiniteNumber(relative.tiltRad, "relative.tiltRad"),
    yawRad: requireFiniteNumber(relative.yawRad, "relative.yawRad"),
  };
}

export function parseMissionHandoff(value: unknown): MissionHandoffV1 {
  const frame = requireRecord(value, "frame");
  if (frame.schema !== MISSION_HANDOFF_SCHEMA) fail("schema", `expected ${MISSION_HANDOFF_SCHEMA}`);
  if (frame.version !== MISSION_HANDOFF_VERSION) fail("version", "expected version 1");

  const source = requireRecord(frame.source, "source");
  if (source.app !== "solar-sim") fail("source.app", "expected solar-sim");
  const sourceModel = requireEnum(source.model, "source.model", ["propagated", "prescribed", "ephemeris"] as const);
  const mission = requireRecord(frame.mission, "mission");
  const sun = requireRecord(frame.sun, "sun");
  const directionEci = requireVector(sun.directionEci, "sun.directionEci");
  if (directionEci.every((value) => value === 0)) fail("sun.directionEci", "must not be the zero vector");

  const normalized: MissionHandoffV1 = {
    schema: MISSION_HANDOFF_SCHEMA,
    version: MISSION_HANDOFF_VERSION,
    source: {
      app: "solar-sim",
      commit: requireString(source.commit, "source.commit"),
      solver: requireString(source.solver, "source.solver"),
      model: sourceModel,
    },
    mission: {
      profileId: requireString(mission.profileId, "mission.profileId"),
      label: requireString(mission.label, "mission.label"),
    },
    epochUtc: requireUtc(frame.epochUtc, "epochUtc"),
    missionTimeS: requireFiniteNumber(frame.missionTimeS, "missionTimeS"),
    target: { orbit: validateOrbit(requireRecord(frame.target, "target").orbit) },
    sun: {
      directionEci,
      eclipse: sun.eclipse === true || sun.eclipse === false ? sun.eclipse : (() => fail("sun.eclipse", "expected a boolean"))(),
      eclipseModel: requireEnum(sun.eclipseModel, "sun.eclipseModel", ["cylinder", "conical"] as const),
    },
  };
  if (normalized.missionTimeS < 0) fail("missionTimeS", "must be greater than or equal to zero");
  if (frame.relative !== undefined) normalized.relative = validateRelative(frame.relative);
  return normalized;
}

export function createMissionHandoffV1(input: MissionHandoffInput): MissionHandoffV1 {
  return parseMissionHandoff({ schema: MISSION_HANDOFF_SCHEMA, version: MISSION_HANDOFF_VERSION, ...input });
}

function normalizeVector(vector: readonly number[]): MissionHandoffVector3 {
  const magnitude = Math.hypot(...vector);
  if (!Number.isFinite(magnitude) || magnitude === 0) return [1, 0, 0];
  return vector.map((value) => value / magnitude) as MissionHandoffVector3;
}

function j2000DaysToUtc(days: number): string {
  return new Date(Date.UTC(2000, 0, 1, 12) + days * 86_400_000).toISOString();
}

export function missionPlanToHandoff(plan: MissionPlan, options: MissionPlanHandoffOptions = {}): MissionHandoffV1 {
  const departure = plan.segments[0]?.departurePositionAu ?? [1, 0, 0];
  const sunDirection = normalizeVector(departure.map((value) => -value));
  const parkingAltitudeM = Math.max(1, plan.engineeringConstraints.parkingOrbitAltitudeKm * 1000);
  return createMissionHandoffV1({
    source: {
      app: "solar-sim",
      commit: options.commit ?? SOLAR_SOURCE_COMMIT,
      solver: options.solver ?? "mission-workbench-lambert-v1",
      model: options.model ?? "ephemeris",
    },
    mission: {
      profileId: options.profileId ?? plan.id,
      label: options.label ?? plan.name,
    },
    epochUtc: options.epochUtc ?? j2000DaysToUtc(plan.solverProvenance.epochSimDays),
    missionTimeS: options.missionTimeS ?? Math.max(0, plan.departureDay * 86_400),
    target: {
      orbit: {
        altitudeM: parkingAltitudeM,
        eccentricity: 0,
        inclinationRad: 0,
        raanRad: 0,
        argPeriRad: 0,
        meanAnomalyRad: 0,
        ...options.targetOrbit,
      },
    },
    sun: {
      directionEci: sunDirection,
      eclipse: false,
      eclipseModel: "cylinder",
      ...options.sun,
    },
    relative: options.relative,
  });
}

export function missionHandoffToJson(frame: MissionHandoffV1): string {
  return JSON.stringify(parseMissionHandoff(frame), null, 2);
}

export function parseMissionHandoffJson(json: string): MissionHandoffV1 {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error("Invalid mission-handoff JSON: malformed JSON");
  }
  return parseMissionHandoff(value);
}

function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}

function decodeBase64Utf8(value: string): string {
  const binary = atob(value);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeMissionHandoff(frame: MissionHandoffV1): string {
  return encodeBase64Utf8(missionHandoffToJson(frame))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/g, "");
}

export function decodeMissionHandoff(value: string): MissionHandoffV1 {
  if (typeof value !== "string" || value.length === 0 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("Invalid mission-handoff encoding: expected base64url text");
  }
  const padded = value.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  try {
    return parseMissionHandoffJson(decodeBase64Utf8(padded));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Invalid mission-handoff v1")) throw error;
    throw new Error("Invalid mission-handoff encoding: unable to decode payload");
  }
}

export function missionHandoffToMechSpaceLink(
  frame: MissionHandoffV1,
  baseUrl = DEFAULT_MECHSPACE_URL,
): string {
  const url = new URL(baseUrl);
  url.searchParams.set("handoff", encodeMissionHandoff(frame));
  return url.toString();
}

export function missionHandoffLinkOrDownload(
  frame: MissionHandoffV1,
  baseUrl?: string,
): string | null {
  let url: URL;
  try {
    url = new URL(baseUrl?.trim() || DEFAULT_MECHSPACE_URL);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const link = missionHandoffToMechSpaceLink(frame, url.href);
  return link.length <= MAX_HANDOFF_URL_LENGTH ? link : null;
}

export function downloadMissionHandoff(frame: MissionHandoffV1): void {
  const safeName = frame.mission.profileId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "mission";
  const blob = new Blob([missionHandoffToJson(frame)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${safeName}-mission-handoff-v1.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}
