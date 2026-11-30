import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { De440Kernel, parseDe440Kernel, type Type2Segment } from "./de440Spk";

function syntheticType2Kernel(littleEndian = true, byteOffset = 0): Uint8Array {
  const recordSize = 8;
  const recordCount = 1;
  const data = [0, 10, 1, 2, 3, 4, 5, 6, -10, 20, recordSize, recordCount];
  const arrayStartWord = 385;
  const arrayEndWord = arrayStartWord + data.length - 1;
  const bytes = new Uint8Array(new ArrayBuffer(4096 + byteOffset), byteOffset);
  const view = new DataView(bytes.buffer, byteOffset, bytes.byteLength);
  const int = (offset: number, value: number) => view.setInt32(offset, value, littleEndian);
  const double = (offset: number, value: number) => view.setFloat64(offset, value, littleEndian);
  const writeAscii = (offset: number, value: string) => bytes.set(value.split("").map((character) => character.charCodeAt(0)), offset);
  writeAscii(0, "DAF/SPK ");
  int(8, 2);
  int(12, 6);
  writeAscii(16, "synthetic Type 2 kernel");
  int(76, 2);
  int(80, 2);
  int(84, arrayEndWord + 1);
  writeAscii(88, littleEndian ? "LTL-IEEE" : "BIG-IEEE");

  const summary = 1024;
  double(summary, 0);
  double(summary + 8, 0);
  double(summary + 16, 1);
  double(summary + 24, -5);
  double(summary + 32, 5);
  int(summary + 40, 10);
  int(summary + 44, 0);
  int(summary + 48, 1);
  int(summary + 52, 2);
  int(summary + 56, arrayStartWord);
  int(summary + 60, arrayEndWord);
  writeAscii(2048, "synthetic target 10");
  data.forEach((value, index) => double((arrayStartWord - 1) * 8 + index * 8, value));
  return bytes;
}

describe("DE440 SPK Type 2", () => {
  it.each([
    { architecture: "LTL-IEEE", littleEndian: true, offset: 0 },
    { architecture: "LTL-IEEE", littleEndian: true, offset: 1 },
    { architecture: "BIG-IEEE", littleEndian: false, offset: 0 },
  ])("parses and owns $architecture coefficients at byte offset $offset", ({ architecture, littleEndian, offset }) => {
    const bytes = syntheticType2Kernel(littleEndian, offset);
    const kernel = parseDe440Kernel(bytes);
    expect(kernel.summary).toMatchObject({ idWord: "DAF/SPK", architecture, segmentCount: 1, type2SegmentCount: 1 });
    bytes.fill(0);
    const state = kernel.evaluateSegment(kernel.type2Segments[0]!, 0);
    expect(state.posKm).toEqual([1, 3, 5]);
    expect(state.velKmPerSec).toEqual([0.2, 0.4, 0.6]);
    expect(() => kernel.evaluateSegment(kernel.type2Segments[0]!, 6)).toThrow(RangeError);
  });

  it("reads the approved DE440s kernel and resolves hierarchical centres", () => {
    const directory = process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:\\SolarSimData\\ephemeris";
    const path = `${directory}\\de440s.bsp`;
    if (!existsSync(path)) return;
    const kernel = parseDe440Kernel(readFileSync(path));
    expect(kernel.summary).toMatchObject({ segmentCount: 14, type2SegmentCount: 14 });
    const barycenter = kernel.evaluateBodyRelative("earth-moon-barycenter", "ssb", 0);
    const earth = kernel.evaluateBodyRelative("earth", "ssb", 0);
    const moon = kernel.evaluateBodyRelative("moon", "ssb", 0);
    expect(Math.hypot(...barycenter.posKm)).toBeGreaterThan(1e7);
    expect(Math.hypot(earth.posKm[0] - barycenter.posKm[0], earth.posKm[1] - barycenter.posKm[1], earth.posKm[2] - barycenter.posKm[2])).toBeLessThan(5e5);
    const moonDistanceKm = Math.hypot(moon.posKm[0] - earth.posKm[0], moon.posKm[1] - earth.posKm[1], moon.posKm[2] - earth.posKm[2]);
    expect(moonDistanceKm).toBeGreaterThan(380000);
    expect(moonDistanceKm).toBeLessThan(410000);
  });

  it("rejects a file with a different DAF identity", () => {
    const bytes = syntheticType2Kernel();
    bytes.set(new TextEncoder().encode("DAF/CK "), 0);
    expect(() => new De440Kernel(bytes)).toThrow("Expected DAF/SPK");
  });

  it("rejects inconsistent record domains, nonfinite coefficients and nonfinite epochs", () => {
    const bytes = syntheticType2Kernel();
    new DataView(bytes.buffer).setFloat64(385 * 8, 9, true);
    expect(() => parseDe440Kernel(bytes)).toThrow("domain");
    const nonfinite = syntheticType2Kernel();
    new DataView(nonfinite.buffer).setFloat64((385 - 1 + 2) * 8, NaN, true);
    expect(() => parseDe440Kernel(nonfinite)).toThrow("coefficients must be finite");
    const kernel = parseDe440Kernel(syntheticType2Kernel());
    expect(() => kernel.evaluateBodyRelative("ssb", "ssb", NaN)).toThrow(RangeError);
  });

  it("clips a zero-width window at the final array endpoint", () => {
    const source = parseDe440Kernel(syntheticType2Kernel()).type2Segments[0]!;
    const full = new De440Kernel([{ ...source, startTdbSeconds: -10, endTdbSeconds: 10 }]);
    const clipped = new De440Kernel(full.windowSegments(["sun"], 10, 10));
    expect(clipped.type2Segments[0]!.recordCount).toBe(1);
    expect(clipped.evaluateBodyRelative("sun", "ssb", 10)).toEqual(full.evaluateBodyRelative("sun", "ssb", 10));
  });

  it("preserves last-segment priority and rejects a gap", () => {
    const source = parseDe440Kernel(syntheticType2Kernel()).type2Segments[0]!;
    const newer: Type2Segment = { ...source, data: source.data.slice() };
    newer.data[2] = 100;
    const kernel = new De440Kernel([source, newer]);
    const window = new De440Kernel(kernel.windowSegments(["sun"], -5, 5));
    expect(window.evaluateBodyRelative("sun", "ssb", 0).posKm[0]).toBe(100);
    const gap = new De440Kernel([{ ...source, endTdbSeconds: -1 }, { ...newer, startTdbSeconds: 1 }]);
    expect(() => gap.windowSegments(["sun"], -5, 5)).toThrow("coverage");
  });
});
