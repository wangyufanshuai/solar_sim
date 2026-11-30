import type { NewtonianBody } from "./regularizedChain";

export const BURRAU_INITIAL: readonly NewtonianBody[] = [
  { mass: 3, position: [1, 3, 0], velocity: [0, 0, 0] },
  { mass: 4, position: [-2, -1, 0], velocity: [0, 0, 0] },
  { mass: 5, position: [1, -1, 0], velocity: [0, 0, 0] },
];
export const BURRAU_END = 80;
export const BURRAU_INITIAL_ENERGY = -769 / 60;

// Simó's rounded starting state, in the G = m_i = 1 convention.
export const FIGURE_EIGHT_INITIAL: readonly NewtonianBody[] = [
  { mass: 1, position: [0.97000436, -0.24308753, 0], velocity: [0.466203685, 0.43236573, 0] },
  { mass: 1, position: [-0.97000436, 0.24308753, 0], velocity: [0.466203685, 0.43236573, 0] },
  { mass: 1, position: [0, 0, 0], velocity: [-0.93240737, -0.86473146, 0] },
];
export const FIGURE_EIGHT_PERIOD = 6.32591398;
