import data from "./iauOrientationData.json";
import { naifIdForBody } from "./bodyCatalog";
import type { Quaternion, Vec3 } from "./contract";
import { matMul, mul, transpose, type Mat3 } from "../skyFrame";

const DEG_TO_RAD = Math.PI / 180;
const DAY_SECONDS = 86400;
const CENTURY_SECONDS = 36525 * DAY_SECONDS;
const constants: Readonly<Record<string, readonly number[]>> = data.constants;

export interface IauRotation {
  /** Active body-fixed to ICRF rotation and its time derivative, row-major. */
  readonly matrix: Mat3;
  readonly derivative: Mat3;
  readonly quaternion: Quaternion;
}

function axisRotation(axis: "x" | "z", angle: number, rate: number): { matrix: Mat3; derivative: Mat3 } {
  const c = Math.cos(angle), s = Math.sin(angle);
  if (axis === "x") {
    return { matrix: [1, 0, 0, 0, c, -s, 0, s, c],
      derivative: [0, 0, 0, 0, -s * rate, -c * rate, 0, c * rate, -s * rate] };
  }
  return { matrix: [c, -s, 0, s, c, 0, 0, 0, 1],
    derivative: [-s * rate, -c * rate, 0, c * rate, -s * rate, 0, 0, 0, 0] };
}

function quaternionFromMatrix(m: Mat3): Quaternion {
  // Choose the largest component to avoid cancellation near a half turn.
  const candidates = [1 + m[0] - m[4] - m[8], 1 - m[0] + m[4] - m[8],
    1 - m[0] - m[4] + m[8], 1 + m[0] + m[4] + m[8]];
  const index = candidates.indexOf(Math.max(...candidates));
  const component = Math.sqrt(candidates[index]!) / 2;
  const divisor = 4 * component;
  const q: [number, number, number, number][] = [
    [component, (m[1] + m[3]) / divisor, (m[2] + m[6]) / divisor, (m[7] - m[5]) / divisor],
    [(m[1] + m[3]) / divisor, component, (m[5] + m[7]) / divisor, (m[2] - m[6]) / divisor],
    [(m[2] + m[6]) / divisor, (m[5] + m[7]) / divisor, component, (m[3] - m[1]) / divisor],
    [(m[7] - m[5]) / divisor, (m[2] - m[6]) / divisor, (m[3] - m[1]) / divisor, component],
  ];
  return q[index]!;
}

/** NAIF text-PCK IAU orientation model with analytic angular rates. */
export function iauRotation(bodyId: string, tdbSeconds: number): IauRotation {
  if (!Number.isFinite(tdbSeconds)) throw new RangeError("Orientation epoch must be finite TDB seconds");
  const target = naifIdForBody(bodyId);
  const prefix = `BODY${target}_`;
  const poleRa = constants[prefix + "POLE_RA"];
  const poleDec = constants[prefix + "POLE_DEC"];
  const pm = constants[prefix + "PM"];
  if (!poleRa || !poleDec || !pm) throw new RangeError(`No IAU orientation model for ${bodyId}`);
  const century = tdbSeconds / CENTURY_SECONDS;
  const days = tdbSeconds / DAY_SECONDS;
  const polynomial = (coefficients: readonly number[], time: number, unitSeconds: number) => ({
    angle: coefficients[0]! + coefficients[1]! * time + coefficients[2]! * time * time,
    rate: (coefficients[1]! + 2 * coefficients[2]! * time) / unitSeconds,
  });
  const ra = polynomial(poleRa, century, CENTURY_SECONDS);
  const dec = polynomial(poleDec, century, CENTURY_SECONDS);
  const meridian = polynomial(pm, days, DAY_SECONDS);
  const system = Math.floor(target / 100);
  const angles = constants[`BODY${system}_NUT_PREC_ANGLES`] ?? [];
  const width = (constants[`BODY${system}_MAX_PHASE_DEGREE`]?.[0] ?? 1) + 1;
  const raTerms = constants[prefix + "NUT_PREC_RA"] ?? [];
  const decTerms = constants[prefix + "NUT_PREC_DEC"] ?? [];
  const pmTerms = constants[prefix + "NUT_PREC_PM"] ?? [];
  for (let index = 0; index < angles.length / width; index++) {
    const offset = index * width;
    const quadratic = width === 3 ? angles[offset + 2]! : 0;
    const phase = (angles[offset]! + angles[offset + 1]! * century + quadratic * century * century) * DEG_TO_RAD;
    const phaseRate = (angles[offset + 1]! + 2 * quadratic * century) * DEG_TO_RAD / CENTURY_SECONDS;
    const sin = Math.sin(phase), cos = Math.cos(phase);
    ra.angle += (raTerms[index] ?? 0) * sin;
    ra.rate += (raTerms[index] ?? 0) * cos * phaseRate;
    dec.angle += (decTerms[index] ?? 0) * cos;
    dec.rate -= (decTerms[index] ?? 0) * sin * phaseRate;
    meridian.angle += (pmTerms[index] ?? 0) * sin;
    meridian.rate += (pmTerms[index] ?? 0) * cos * phaseRate;
  }
  const a = axisRotation("z", (ra.angle + 90) * DEG_TO_RAD, ra.rate * DEG_TO_RAD);
  const b = axisRotation("x", (90 - dec.angle) * DEG_TO_RAD, -dec.rate * DEG_TO_RAD);
  const c = axisRotation("z", meridian.angle % 360 * DEG_TO_RAD, meridian.rate * DEG_TO_RAD);
  const matrix = matMul(matMul(a.matrix, b.matrix), c.matrix);
  const derivatives = [matMul(matMul(a.derivative, b.matrix), c.matrix),
    matMul(matMul(a.matrix, b.derivative), c.matrix), matMul(matMul(a.matrix, b.matrix), c.derivative)];
  const derivative = matrix.map((_, index) => derivatives.reduce((sum, term) => sum + term[index]!, 0)) as Mat3;
  return { matrix, derivative, quaternion: quaternionFromMatrix(matrix) };
}

/** ICRF state to rotating IAU axes, including dR/dt in the velocity. */
export function toIauState(position: Vec3, velocity: Vec3, rotation: IauRotation): { posKm: Vec3; velKmPerSec: Vec3 } {
  const inverse = transpose(rotation.matrix);
  const posKm = mul(inverse, [...position]);
  const rotatedVelocity = mul(inverse, [...velocity]);
  const derivativeVelocity = mul(transpose(rotation.derivative), [...position]);
  return { posKm, velKmPerSec: rotatedVelocity.map((value, index) => value + derivativeVelocity[index]!) as [number, number, number] };
}
