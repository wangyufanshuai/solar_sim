import { describe, expect, it } from "vitest";
import { BURRAU_INITIAL, BURRAU_INITIAL_ENERGY, FIGURE_EIGHT_INITIAL, FIGURE_EIGHT_PERIOD } from "./benchmarkCases";
import { RegularizedChain, type NewtonianBody } from "./regularizedChain";

describe("X1 logarithmic-Hamiltonian chain", () => {
  it("follows an analytic circular binary and preserves uniform center-of-mass motion", () => {
    const initial: NewtonianBody[] = [
      { mass: 1, position: [1.5, -9, 1], velocity: [2, -Math.SQRT1_2, 0] },
      { mass: 1, position: [2.5, -9, 1], velocity: [2, Math.SQRT1_2, 0] },
    ];
    const s = new RegularizedChain(initial, {gravitationalConstant: 1});
    const time = Math.PI / (2 * Math.SQRT2);
    const {bodies} = s.advanceTo(time);
    expect(bodies[0]!.position[0]).toBeCloseTo(2 + 2 * time, 11);
    expect(bodies[0]!.position[1]).toBeCloseTo(-9.5, 11);
    expect(bodies[1]!.position[1]).toBeCloseTo(-8.5, 11);
    expect(bodies[0]!.velocity[0]).toBeCloseTo(2 + Math.SQRT1_2, 11);
    expect(s.energy()).toBeCloseTo(-0.5, 13);
  });

  it("conserves energy through Burrau's closest-encounter region", () => {
    const s = new RegularizedChain(BURRAU_INITIAL, {gravitationalConstant: 1, relativeTolerance: 1e-14});
    expect(s.energy()).toBeCloseTo(BURRAU_INITIAL_ENERGY, 13);
    let maxRelativeError = 0;
    const state = s.advanceTo(16, (_snapshot, energy) => {
      maxRelativeError = Math.max(maxRelativeError, Math.abs(energy / BURRAU_INITIAL_ENERGY - 1));
    });
    expect(state.time).toBe(16);
    expect(s.statistics.chainChanges).toBeGreaterThan(0);
    expect(maxRelativeError).toBeLessThan(1e-10);
  });

  it("returns all three bodies near the rounded figure-eight initial positions", () => {
    const s = new RegularizedChain(FIGURE_EIGHT_INITIAL, {gravitationalConstant: 1, relativeTolerance: 1e-14});
    const state = s.advanceTo(FIGURE_EIGHT_PERIOD);
    expect(state.time).toBe(FIGURE_EIGHT_PERIOD);
    state.bodies.forEach(({position}, i) => {
      expect(Math.hypot(...position.map((x, axis) => x - FIGURE_EIGHT_INITIAL[i]!.position[axis]!))).toBeLessThan(1e-7);
    });
  });

  it("rejects colliding initial particles and backwards target time", () => {
    expect(() => new RegularizedChain([BURRAU_INITIAL[0]!, BURRAU_INITIAL[0]!], {gravitationalConstant: 1})).toThrow(RangeError);
    const s = new RegularizedChain(BURRAU_INITIAL, {gravitationalConstant: 1});
    expect(() => s.advanceTo(-1)).toThrow(RangeError);
  });
});
