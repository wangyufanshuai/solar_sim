import type { TdbTime } from "../astro/contract";
import { finiteVector } from "../astro/missionFrames";
import type { ImportedState } from "./importedEphemeris";

type CartesianState = Pick<ImportedState, "posKm" | "velKmPerSec">;

/** Cubic position and its time derivative in one Cartesian frame and origin. */
export function cubicHermiteState(a: CartesianState, b: CartesianState, dt: number, u: number): CartesianState {
  const u2 = u * u, u3 = u2 * u;
  const pos = a.posKm.map((x, i) => (2 * u3 - 3 * u2 + 1) * x + (u3 - 2 * u2 + u) * dt * a.velKmPerSec[i]! +
    (-2 * u3 + 3 * u2) * b.posKm[i]! + (u3 - u2) * dt * b.velKmPerSec[i]!);
  const vel = a.posKm.map((x, i) => (6 * u2 - 6 * u) / dt * x + (3 * u2 - 4 * u + 1) * a.velKmPerSec[i]! +
    (-6 * u2 + 6 * u) / dt * b.posKm[i]! + (3 * u2 - 2 * u) * b.velKmPerSec[i]!);
  return { posKm: finiteVector(pos, "Interpolated position"), velKmPerSec: finiteVector(vel, "Interpolated velocity") };
}

type ComponentTable = number[][];

function evaluateComponent(points: readonly ImportedState[], component: 0 | 1 | 2, tdb: TdbTime): { value: number; derivative: number } {
  if (points.length !== 4 || tdb.scale !== "TDB" || !Number.isFinite(tdb.secondsSinceJ2000)) {
    throw new RangeError("Degree-7 Hermite requires four states and a finite TDB epoch");
  }
  const origin = points[0]!.tdb.secondsSinceJ2000;
  const scale = points[3]!.tdb.secondsSinceJ2000 - origin;
  if (!(scale > 0) || !Number.isFinite(scale)) throw new RangeError("Invalid Hermite source interval");

  const z: number[] = [];
  const q: ComponentTable = Array.from({ length: 8 }, () => Array<number>(8).fill(0));
  for (let i = 0; i < 4; i++) {
    const point = points[i]!;
    if (point.tdb.scale !== "TDB" || !Number.isFinite(point.tdb.secondsSinceJ2000) ||
        (i > 0 && point.tdb.secondsSinceJ2000 <= points[i - 1]!.tdb.secondsSinceJ2000)) {
      throw new RangeError("Hermite source epochs must increase");
    }
    const x = (point.tdb.secondsSinceJ2000 - origin) / scale;
    const position = point.posKm[component];
    const velocity = point.velKmPerSec[component];
    if (![x, position, velocity].every(Number.isFinite)) throw new RangeError("Hermite source values must be finite");
    z.push(x, x);
    q[2 * i]![0] = position;
    q[2 * i + 1]![0] = position;
    q[2 * i + 1]![1] = velocity * scale;
    if (i > 0) {
      q[2 * i]![1] = (q[2 * i]![0]! - q[2 * i - 1]![0]!) / (z[2 * i]! - z[2 * i - 1]!);
    }
  }
  for (let order = 2; order < 8; order++) {
    for (let row = order; row < 8; row++) {
      const denominator = z[row]! - z[row - order]!;
      if (!(denominator > 0)) throw new RangeError("Hermite source epochs are not distinct");
      q[row]![order] = (q[row]![order - 1]! - q[row - 1]![order - 1]!) / denominator;
    }
  }

  const x = (tdb.secondsSinceJ2000 - origin) / scale;
  if (x < z[0]! || x > z[7]!) throw new RangeError("Hermite polynomial does not extrapolate");
  let value = q[7]![7]!;
  let derivative = 0;
  for (let row = 6; row >= 0; row--) {
    derivative = derivative * (x - z[row]!) + value;
    value = value * (x - z[row]!) + q[row]![row]!;
  }
  return { value, derivative: derivative / scale };
}

/** Degree-seven Hermite interpolation over four state vectors and their velocities. */
export function hermiteFourPoint(points: readonly ImportedState[], tdb: TdbTime): ImportedState {
  const pos = [0, 1, 2].map(component => evaluateComponent(points, component as 0 | 1 | 2, tdb));
  return {
    tdb: { ...tdb },
    posKm: [pos[0]!.value, pos[1]!.value, pos[2]!.value],
    velKmPerSec: [pos[0]!.derivative, pos[1]!.derivative, pos[2]!.derivative],
  };
}
