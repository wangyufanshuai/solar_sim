import type { Vec3 } from "../astro/contract";

export interface LambertRequest {
  readonly r1Km: Vec3;
  readonly r2Km: Vec3;
  readonly tofS: number;
  readonly muKm3PerSec2: number;
  readonly motion?: "prograde" | "retrograde";
  readonly longWay?: boolean;
  /** Reference normal used to classify prograde versus retrograde. Defaults to +Z. */
  readonly planeNormal?: Vec3;
  /** This first solver deliberately admits only the zero-revolution branch. */
  readonly revolutions?: 0;
}

export interface LambertSolution {
  readonly v1KmPerSec: Vec3;
  readonly v2KmPerSec: Vec3;
  readonly transferAngleRad: number;
  readonly universalVariableZ: number;
  readonly semiMajorAxisKm: number;
  readonly specificEnergyKm2PerSec2: number;
  readonly iterations: number;
  readonly branch: "zero-revolution";
}

/** A valid request for which this zero-revolution solver has no usable branch. */
export class LambertNoSolutionError extends RangeError {
  override readonly name = "LambertNoSolutionError";
}

export interface StumpffValues {
  readonly c: number;
  readonly s: number;
}

const EPS = 1e-12;
const PI2 = Math.PI * Math.PI;

function finiteVector(value: readonly number[], label: string): Vec3 {
  if (value.length !== 3 || !value.every(Number.isFinite)) throw new RangeError(`${label} must be three finite numbers`);
  return [value[0]!, value[1]!, value[2]!];
}
function dot(a: Vec3, b: Vec3): number { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
function cross(a: Vec3, b: Vec3): Vec3 { return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]; }
function scale(a: Vec3, factor: number): Vec3 { return [a[0]*factor, a[1]*factor, a[2]*factor]; }
function subtract(a: Vec3, b: Vec3): Vec3 { return [a[0]-b[0], a[1]-b[1], a[2]-b[2]]; }
function norm(a: Vec3): number { return Math.hypot(...a); }

/** Stumpff C(z), S(z), with series around z=0 and hyperbolic branches for z<0. */
export function stumpff(z: number): StumpffValues {
  if (!Number.isFinite(z)) throw new RangeError("Lambert universal variable must be finite");
  if (Math.abs(z) < 1e-5) {
    const z2 = z*z, z3 = z2*z;
    return { c: 0.5 - z/24 + z2/720 - z3/40320, s: 1/6 - z/120 + z2/5040 - z3/362880 };
  }
  if (z > 0) {
    const root = Math.sqrt(z);
    return { c: (1-Math.cos(root))/z, s: (root-Math.sin(root))/(root*root*root) };
  }
  const root = Math.sqrt(-z);
  if (root > 700) throw new RangeError("Lambert hyperbolic branch overflows Stumpff functions");
  return { c: (Math.cosh(root)-1)/(-z), s: (Math.sinh(root)-root)/(root*root*root) };
}

function transferAngle(request: LambertRequest, r1: Vec3, r2: Vec3): number {
  const normal = finiteVector(request.planeNormal ?? [0,0,1], "Lambert plane normal");
  const normalLength = norm(normal);
  if (!(normalLength > 0)) throw new RangeError("Lambert plane normal must be nonzero");
  const cosine = Math.max(-1, Math.min(1, dot(r1, r2)/(norm(r1)*norm(r2))));
  const base = Math.acos(cosine);
  const orientation = dot(cross(r1, r2), scale(normal, 1/normalLength));
  const prograde = request.motion !== "retrograde";
  let angle = (prograde === (orientation >= 0)) ? base : 2*Math.PI-base;
  if (request.longWay) angle = 2*Math.PI-angle;
  if (angle < EPS || Math.abs(angle-Math.PI) < 1e-10 || 2*Math.PI-angle < EPS) {
    throw new LambertNoSolutionError("Collinear Lambert geometry is singular; use a non-collinear transfer plane");
  }
  return angle;
}

function yAt(z: number, r1: number, r2: number, a: number, stumpffValues: StumpffValues): number | undefined {
  if (!(stumpffValues.c > 0)) return undefined;
  const value = r1 + r2 + a*(z*stumpffValues.s-1)/Math.sqrt(stumpffValues.c);
  return value > 0 && Number.isFinite(value) ? value : undefined;
}

function timeResidual(z: number, r1: number, r2: number, a: number, mu: number, tof: number): number | undefined {
  const stumpffValues = stumpff(z), y = yAt(z, r1, r2, a, stumpffValues);
  if (y === undefined) return undefined;
  return Math.pow(y/stumpffValues.c, 1.5)*stumpffValues.s + a*Math.sqrt(y) - Math.sqrt(mu)*tof;
}

function bracketRoot(r1: number, r2: number, a: number, mu: number, tof: number): [number, number] {
  for (const limit of [4*PI2, 16*PI2, 64*PI2, 256*PI2]) {
    const samples = 512;
    let previous: { z: number; residual: number } | undefined;
    for (let index = 0; index <= samples; index++) {
      const z = -limit + 2*limit*index/samples;
      const residual = timeResidual(z, r1, r2, a, mu, tof);
      if (residual === undefined) continue;
      if (Math.abs(residual) < 1e-10) return [z, z];
      if (previous && Math.sign(previous.residual) !== Math.sign(residual)) return [previous.z, z];
      previous = { z, residual };
    }
  }
  throw new LambertNoSolutionError("Lambert zero-revolution branch has no bracket for this time of flight");
}

/** Solve the zero-revolution Lambert problem with universal variables. Units are km, s, km³/s². */
export function solveLambert(request: LambertRequest): LambertSolution {
  const r1 = finiteVector(request.r1Km, "Lambert r1");
  const r2 = finiteVector(request.r2Km, "Lambert r2");
  const radius1 = norm(r1), radius2 = norm(r2);
  if (!(radius1 > 0) || !(radius2 > 0)) throw new RangeError("Lambert endpoint radii must be positive");
  if (!(request.tofS > 0) || !Number.isFinite(request.tofS)) throw new RangeError("Lambert time of flight must be positive");
  if (!(request.muKm3PerSec2 > 0) || !Number.isFinite(request.muKm3PerSec2)) throw new RangeError("Lambert gravitational parameter must be positive");
  if (request.revolutions !== undefined && request.revolutions !== 0) throw new RangeError("Only zero-revolution Lambert is implemented");
  const angle = transferAngle(request, r1, r2);
  const sine = Math.sin(angle), cosine = Math.cos(angle);
  const a = sine*Math.sqrt(radius1*radius2/(1-cosine));
  if (Math.abs(a) < EPS) throw new LambertNoSolutionError("Lambert geometry has a singular A parameter");
  const [lower, upper] = bracketRoot(radius1, radius2, a, request.muKm3PerSec2, request.tofS);
  let z = lower, iterations = 0;
  if (lower !== upper) {
    let lo = lower, hi = upper;
    let flo = timeResidual(lo, radius1, radius2, a, request.muKm3PerSec2, request.tofS)!;
    for (; iterations < 100; iterations++) {
      z = (lo+hi)/2;
      const fz = timeResidual(z, radius1, radius2, a, request.muKm3PerSec2, request.tofS);
      if (fz === undefined) { lo = z; continue; }
      if (Math.abs(fz) < 1e-11 || hi-lo < 1e-12*Math.max(1,Math.abs(z))) break;
      if (Math.sign(fz) === Math.sign(flo)) { lo = z; flo = fz; } else hi = z;
    }
  }
  const stumpffValues = stumpff(z), y = yAt(z, radius1, radius2, a, stumpffValues);
  if (y === undefined) throw new LambertNoSolutionError("Lambert root produced a nonphysical y");
  const f = 1-y/radius1, g = a*Math.sqrt(y/request.muKm3PerSec2), gDot = 1-y/radius2;
  if (Math.abs(g) < EPS) throw new LambertNoSolutionError("Lambert root produced a singular g function");
  const v1 = scale(subtract(r2, scale(r1, f)), 1/g);
  const v2 = scale(subtract(scale(r2, gDot), r1), 1/g);
  const energy = dot(v1,v1)/2-request.muKm3PerSec2/radius1;
  return { v1KmPerSec: finiteVector(v1,"Lambert departure velocity"), v2KmPerSec: finiteVector(v2,"Lambert arrival velocity"),
    transferAngleRad: angle, universalVariableZ: z, semiMajorAxisKm: Math.abs(energy) < 1e-14 ? Infinity : -request.muKm3PerSec2/(2*energy),
    specificEnergyKm2PerSec2: energy, iterations, branch:"zero-revolution" };
}
