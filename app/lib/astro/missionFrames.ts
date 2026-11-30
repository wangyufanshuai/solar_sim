import series from "./nutation1980Data.json";
import { matMul, mul, transpose, type Mat3 } from "../skyFrame";
import type { TdbTime, Vec3 } from "./contract";
import { fromTdb } from "./timeScales";
import { transformInertialVector } from "./frames";

export type ImportFrame = "ICRF" | "EME2000" | "ECLIPJ2000" | "TEME";
export interface ImportedState {
  readonly tdb: TdbTime;
  readonly posKm: Vec3;
  readonly velKmPerSec: Vec3;
  readonly accelerationKmPerSec2?: Vec3;
}
export function finiteVector(values: readonly number[], label: string): Vec3 {
  if (values.length !== 3 || !values.every(Number.isFinite)) throw new RangeError(`${label} must contain three finite values`);
  return [values[0]!, values[1]!, values[2]!];
}

const AS2R = Math.PI / (180 * 3600), CENTURY_S = 36525 * 86400;
const IDENTITY: Mat3 = [1,0,0,0,1,0,0,0,1];
const ZERO: Mat3 = [0,0,0,0,0,0,0,0,0];
// Passive axis rotations, matching SOFA's matrix convention.
function rx(a: number): Mat3 { const c = Math.cos(a), s = Math.sin(a); return [1,0,0,0,c,s,0,-s,c]; }
function ry(a: number): Mat3 { const c = Math.cos(a), s = Math.sin(a); return [c,0,-s,0,1,0,s,0,c]; }
function rz(a: number): Mat3 { const c = Math.cos(a), s = Math.sin(a); return [c,s,0,-s,c,0,0,0,1]; }
const J2000_FROM_ICRF = matMul(rx(0.0068192 * AS2R), matMul(
  ry(-0.041775 * AS2R * Math.sin(84381.448 * AS2R)), rz(-0.0146 * AS2R)));
export const ICRF_FROM_EME2000 = transpose(J2000_FROM_ICRF);

/** Full 106-term IAU 1980 series, with argument coefficients from ERFA nut80.c. */
function nutation(t: number) {
  const fundamental = (a: number, b: number, c: number, d: number, turns: number) =>
    ((a + (b + (c + d*t)*t)*t)*AS2R + ((turns*t) % 1)*2*Math.PI) % (2*Math.PI);
  const args = [
    fundamental(485866.733,715922.633,31.310,0.064,1325),
    fundamental(1287099.804,1292581.224,-0.577,-0.012,99),
    fundamental(335778.877,295263.137,-13.257,0.011,1342),
    fundamental(1072261.307,1105601.328,-6.891,0.019,1236),
    fundamental(450160.280,-482890.539,7.455,0.008,-5),
  ];
  let longitude = 0, obliquity = 0;
  for (let i = series.terms.length - 1; i >= 0; i--) {
    const row = series.terms[i]!;
    let phase = 0;
    for (let k = 0; k < 5; k++) phase += row[k]! * args[k]!;
    longitude += (row[5]! + row[6]!*t)*Math.sin(phase);
    obliquity += (row[7]! + row[8]!*t)*Math.cos(phase);
  }
  return { longitude: longitude*AS2R/1e4, obliquity: obliquity*AS2R/1e4, omega: args[4]! };
}

/**
 * Classical TEME -> EME2000 -> ICRF: IAU 1976 precession, IAU 1980 nutation,
 * IAU 1994 equation of equinoxes, and IAU 2000 frame bias. No terrestrial/EOP model.
 * This is a named classical approximation, not an IAU 2006/2000A celestial frame.
 */
export function icrfFromTeme(ttSecondsSinceJ2000: number): Mat3 {
  if (!Number.isFinite(ttSecondsSinceJ2000)) throw new RangeError("Frame epoch must be finite TT seconds");
  const t = ttSecondsSinceJ2000 / CENTURY_S;
  const zeta = (2306.2181 + (0.30188 + 0.017998*t)*t)*t*AS2R;
  const z = (2306.2181 + (1.09468 + 0.018203*t)*t)*t*AS2R;
  const theta = (2004.3109 + (-0.42665 - 0.041833*t)*t)*t*AS2R;
  const precession = matMul(rz(-z), matMul(ry(theta), rz(-zeta)));
  const eps = (84381.448 + (-46.8150 + (-0.00059 + 0.001813*t)*t)*t)*AS2R;
  const n = nutation(t);
  const nutationMatrix = matMul(rx(-eps-n.obliquity), matMul(rz(-n.longitude), rx(eps)));
  const equation = n.longitude*Math.cos(eps) + AS2R*(0.00264*Math.sin(n.omega) + 0.000063*Math.sin(2*n.omega));
  return matMul(ICRF_FROM_EME2000, matMul(transpose(matMul(nutationMatrix, precession)), rz(-equation)));
}

/** Rotation and first/second finite-difference rates per TDB second (one-second stencil). */
export function importFrameRotation(frame: ImportFrame, state: Pick<ImportedState, "tdb">): { matrix: Mat3; derivative: Mat3; secondDerivative: Mat3 } {
  if (state.tdb.scale !== "TDB" || !Number.isFinite(state.tdb.secondsSinceJ2000)) throw new RangeError("Frame conversion requires finite TDB");
  if (frame === "ICRF") return { matrix: [...IDENTITY], derivative: [...ZERO], secondDerivative: [...ZERO] };
  if (frame === "EME2000") return { matrix: [...ICRF_FROM_EME2000], derivative: [...ZERO], secondDerivative: [...ZERO] };
  if (frame === "ECLIPJ2000") {
    const columns = [[1,0,0], [0,1,0], [0,0,1]].map(v => transformInertialVector(v as [number,number,number], frame, "ICRF"));
    return { matrix: transpose(columns.flat() as Mat3), derivative: [...ZERO], secondDerivative: [...ZERO] };
  }
  if (frame !== "TEME") throw new RangeError(`Unsupported mission frame ${frame}`);
  const at = (dt: number) => icrfFromTeme(fromTdb({ scale: "TDB", secondsSinceJ2000: state.tdb.secondsSinceJ2000 + dt }).tt.secondsSinceJ2000);
  const matrix = at(0), before = at(-1), after = at(1);
  return { matrix, derivative: after.map((x, i) => (x-before[i]!)/2) as Mat3,
    secondDerivative: after.map((x, i) => x-2*matrix[i]!+before[i]!) as Mat3 };
}

/** Rotate a state, including Rdot*r in velocity and Rddot*r + 2*Rdot*v in acceleration. */
export function importedStateToIcrf(state: ImportedState, frame: ImportFrame): ImportedState {
  const { matrix, derivative, secondDerivative } = importFrameRotation(frame, state);
  const pos = finiteVector(state.posKm, "Source position"), vel = finiteVector(state.velKmPerSec, "Source velocity");
  const position = mul(matrix, [...pos]), rotatedVelocity = mul(matrix, [...vel]), drift = mul(derivative, [...pos]);
  const result: ImportedState = { tdb: { ...state.tdb }, posKm: position,
    velKmPerSec: finiteVector(rotatedVelocity.map((x, i) => x+drift[i]!), "Rotated velocity") };
  if (!state.accelerationKmPerSec2) return result;
  const acceleration = mul(matrix, [...finiteVector(state.accelerationKmPerSec2, "Source acceleration")]);
  const coriolis = mul(derivative, [...vel]), axes = mul(secondDerivative, [...pos]);
  return { ...result, accelerationKmPerSec2: finiteVector(acceleration.map((x, i) => x + 2*coriolis[i]! + axes[i]!), "Rotated acceleration") };
}
