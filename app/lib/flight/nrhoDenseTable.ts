import type { Vec3 } from "../astro/contract";
import { integrateCr3bp, type Cr3bpState, type EarthMoonCr3bpReplay } from "./cr3bp";

export const DENSE_PER_SAMPLE = 16;
export const NRHO_NODE_WIDTH = 9;

export interface NrhoDenseTable {
  readonly step: number;
  readonly nodes: number;
  readonly data: Float64Array;
}

/** Rotating-frame acceleration (DU/TU²) used by the quintic display interpolation. */
export function cr3bpAcceleration(mu: number, [x, y, z]: Vec3, [vx, vy]: Vec3): Vec3 {
  const rE3 = Math.hypot(x + mu, y, z) ** 3, rM3 = Math.hypot(x - 1 + mu, y, z) ** 3;
  const gE = (1 - mu) / rE3, gM = mu / rM3;
  return [2 * vy + x - gE * (x + mu) - gM * (x - 1 + mu), -2 * vx + y - gE * y - gM * y, -gE * z - gM * z];
}

export function nrhoTableGrid(replay: EarthMoonCr3bpReplay) {
  const { samples, periodNormalized } = replay.nrho;
  const first = samples[0];
  const intervals = (samples.length - 1) * DENSE_PER_SAMPLE;
  if (!first || intervals < 1 || !Number.isFinite(periodNormalized) || periodNormalized <= 0) {
    throw new RangeError("An NRHO table requires at least two samples and a positive period");
  }
  const initialState: Cr3bpState = [...first.positionRotatingNormalized, ...first.velocityRotatingNormalized];
  return { step: periodNormalized / intervals, nodes: intervals + 1, initialState, massParameter: replay.parameters.massParameter };
}

/** Integrate one period and store [position, velocity, acceleration] per node. */
export function integrateNrhoDenseTable(replay: EarthMoonCr3bpReplay): NrhoDenseTable {
  const { step, nodes, initialState, massParameter } = nrhoTableGrid(replay);
  const times = Array.from({ length: nodes }, (_, index) => index * step);
  const states = integrateCr3bp(initialState, times, 0.001);
  const data = new Float64Array(NRHO_NODE_WIDTH * nodes);
  states.forEach((state, index) => {
    const pos: Vec3 = [state[0], state[1], state[2]];
    const vel: Vec3 = [state[3], state[4], state[5]];
    data.set([...pos, ...vel, ...cr3bpAcceleration(massParameter, pos, vel)], NRHO_NODE_WIDTH * index);
  });
  return { step, nodes, data };
}

/** Interpolate two packed [position, velocity, acceleration] nodes in a common coordinate system. */
export function quinticHermiteState(
  data: ArrayLike<number>, leftOffset: number, rightOffset: number, h: number, u: number,
): { pos: Vec3; vel: Vec3 } {
  const u2 = u * u, u3 = u2 * u, u4 = u3 * u, u5 = u4 * u;
  // Basis for p0, h·v0, h²·a0, h²·a1, h·v1, p1, and the derivative with respect to u.
  const H = [
    1 - 10 * u3 + 15 * u4 - 6 * u5, u - 6 * u3 + 8 * u4 - 3 * u5, (u2 - 3 * u3 + 3 * u4 - u5) / 2,
    (u3 - 2 * u4 + u5) / 2, -4 * u3 + 7 * u4 - 3 * u5, 10 * u3 - 15 * u4 + 6 * u5,
  ];
  const D = [
    -30 * u2 + 60 * u3 - 30 * u4, 1 - 18 * u2 + 32 * u3 - 15 * u4, (2 * u - 9 * u2 + 12 * u3 - 5 * u4) / 2,
    (3 * u2 - 8 * u3 + 5 * u4) / 2, -12 * u2 + 28 * u3 - 15 * u4, 30 * u2 - 60 * u3 + 30 * u4,
  ];
  const h2 = h * h;
  const pos: [number, number, number] = [0, 0, 0];
  const vel: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const c = [
      data[leftOffset + k]!, h * data[leftOffset + 3 + k]!, h2 * data[leftOffset + 6 + k]!,
      h2 * data[rightOffset + 6 + k]!, h * data[rightOffset + 3 + k]!, data[rightOffset + k]!,
    ];
    for (let j = 0; j < 6; j++) {
      pos[k] += H[j]! * c[j]!;
      vel[k] += D[j]! * c[j]!;
    }
    vel[k] /= h;
  }
  return { pos, vel };
}
