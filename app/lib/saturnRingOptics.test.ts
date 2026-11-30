import { describe, expect, it } from "vitest";
import { ringSlabIoverF, SATURN_RING_REGIONS } from "./saturnRingOptics";

describe("saturn ring optics", () => {
  it("regions are ordered and non-overlapping", () => {
    for (let i = 1; i < SATURN_RING_REGIONS.length; i++) expect(SATURN_RING_REGIONS[i][0]).toBeGreaterThanOrEqual(SATURN_RING_REGIONS[i - 1][1]);
  });
  it("opaque B ring is bright on the lit face and dark on the unlit face", () => {
    const lit = ringSlabIoverF(3, 0.4, 0.5, true), unlit = ringSlabIoverF(3, 0.4, 0.5, false);
    expect(lit.iof).toBeGreaterThan(10 * unlit.iof);
    expect(lit.opacity).toBeGreaterThan(0.99);
  });
  it("thin C ring transmits: unlit face nearly as bright as lit face", () => {
    const lit = ringSlabIoverF(0.1, 0.4, 0.5, true), unlit = ringSlabIoverF(0.1, 0.4, 0.5, false);
    expect(unlit.iof / lit.iof).toBeGreaterThan(0.6);
  });
  it("optically thin limit: I/F → τ/(4μ) on both faces", () => {
    const tau = 1e-4, mu0 = 0.3, mu = 0.6;
    expect(ringSlabIoverF(tau, mu0, mu, true).iof).toBeCloseTo(tau / (4 * mu), 7);
    expect(ringSlabIoverF(tau, mu0, mu, false).iof).toBeCloseTo(tau / (4 * mu), 7);
  });
});
