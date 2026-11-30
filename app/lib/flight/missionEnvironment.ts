import type { TrajectoryOrigin, Vec3 } from "../astro/contract";
import { transformInertialVector } from "../astro/frames";
import { matMul, type Mat3 } from "../skyFrame";
import coefficients from "./fixtures/gravity-coefficients.json";
import type { BodyFixedAxes, HarmonicGravityField } from "./harmonicGravity";
import type { InertialFrame, SpacecraftForceModel } from "./spacecraftDynamics";
import { exponentialDensity, type ExponentialDensityParameters } from "./spacecraftForces";

export type MissionGravityBody = keyof typeof coefficients;
export interface MissionGravitySelection {
  readonly body: MissionGravityBody;
  readonly degree?: number;
  readonly order?: number;
}

export interface MissionExponentialAtmosphere extends ExponentialDensityParameters {
  readonly areaM2: number;
  readonly dragCoefficient: number;
  readonly rotationRadPerSec?: number;
}

export interface MissionOrientationProvider {
  /** The source realization is ITRF93 for Earth or MOON_PA_DE421 for Moon, in ICRF axes. */
  readonly axesAt: (body: "earth" | "moon", tdbSeconds: number) => BodyFixedAxes;
  readonly revision: string;
}

export interface MissionGravitySource {
  readonly name: string;
  readonly coefficientSha256: string;
  readonly orientation: string;
  readonly degree: number;
  readonly order: number;
}

const degreesToRadians = Math.PI / 180;
const rotateZ = (r: number): Mat3 => [Math.cos(r), -Math.sin(r), 0, Math.sin(r), Math.cos(r), 0, 0, 0, 1];
const rotateX = (r: number): Mat3 => [1, 0, 0, 0, Math.cos(r), -Math.sin(r), 0, Math.sin(r), Math.cos(r)];

/** Secular MRO120D orientation from its PDS product label. Nutation and seasonal spin terms are omitted. */
export function mro120dSecularAxes(tdbSeconds: number): BodyFixedAxes {
  const days = tdbSeconds / 86_400;
  const matrix = [
    rotateZ(3.37919183 * degreesToRadians),
    rotateX(24.67682669 * degreesToRadians),
    rotateZ((81.9683988032 - 0.0000057863 * days) * degreesToRadians),
    rotateX((25.1893822930 - 0.000000001 * days) * degreesToRadians),
    rotateZ(((133.386276647 + 350.891985307 * days) % 360) * degreesToRadians),
  ].reduce(matMul);
  return { x: [matrix[0], matrix[3], matrix[6]], y: [matrix[1], matrix[4], matrix[7]], z: [matrix[2], matrix[5], matrix[8]] };
}

export function gravityForMission(
  selection: MissionGravitySelection, origin: TrajectoryOrigin,
  frame: InertialFrame, orientations?: MissionOrientationProvider,
): { field: HarmonicGravityField; source: MissionGravitySource } {
  const { body, degree = 8, order = degree } = selection;
  const data = coefficients[body];
  if (!data || origin === "SSB" ||
      (origin.bodyId !== body && !(body === "mars" && origin.bodyId === "mars-barycenter"))) {
    throw new RangeError("Gravity coefficients must match the central body");
  }
  if (!Number.isInteger(degree) || !Number.isInteger(order) || degree < 0 || degree > data.degree ||
      order < 0 || order > Math.min(degree, data.order)) throw new RangeError("Invalid mission gravity degree or order");
  if (body !== "mars" && !orientations) throw new RangeError("Load the F10 body orientation asset for " + body);
  const axesInFrame = (time: number): BodyFixedAxes => {
    const axes = body === "mars" ? mro120dSecularAxes(time) : orientations!.axesAt(body, time);
    if (frame === "ICRF") return axes;
    const convert = (vector: Vec3) => transformInertialVector(vector, "ICRF", frame);
    return { x: convert(axes.x), y: convert(axes.y), z: convert(axes.z) };
  };
  const truncate = (rows: readonly (readonly number[])[]) =>
    rows.slice(0, degree + 1).map(row => row.slice(0, order + 1));
  const field: HarmonicGravityField = {
    muM3PerSec2: body === "mars" && origin.bodyId === "mars" ? 42_828.3750104 * 1e9 : data.muM3PerSec2,
    referenceRadiusM: data.referenceRadiusM,
    degree, order, normalization: "fully-normalized", Cnm: truncate(data.Cnm), Snm: truncate(data.Snm),
    bodyFixedAxesAt: axesInFrame, poleAt: time => axesInFrame(time).z, source: data.source,
  };
  return { field, source: { name: data.source.name, coefficientSha256: data.source.sha256, degree, order,
    orientation: body === "mars" ? "MRO120D secular rotation" :
      `${body === "earth" ? "ITRF93" : "MOON_PA_DE421"} · ${orientations!.revision}` } };
}

export function atmosphereForMission(input: MissionExponentialAtmosphere): NonNullable<SpacecraftForceModel["atmosphere"]> {
  return { densityKgPerM3: exponentialDensity(input),
    areaM2: input.areaM2, dragCoefficient: input.dragCoefficient, rotationRadPerSec: input.rotationRadPerSec };
}
