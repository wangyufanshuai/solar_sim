import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluatorFromWindow } from "../lib/astro/de440Ephemeris";
import { handleDe440WorkerRequest, createDe440WorkerRuntime } from "./de440Ephemeris.worker";

const path = `${process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris"}/de440s.bsp`;

describe.skipIf(!existsSync(path))("DE440 worker coefficient transport", () => {
  it("transfers a compact window and preserves the worker's kernel for subsequent requests", () => {
    const runtime = createDe440WorkerRuntime();
    const file = readFileSync(path);
    const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
    expect(handleDe440WorkerRequest(runtime, { type: "load", requestId: 1, bytes }).type).toBe("loaded");
    const request = {
      start: { scale: "TDB", secondsSinceJ2000: -86400 },
      end: { scale: "TDB", secondsSinceJ2000: 86400 },
      bodyIds: ["sun", "earth", "moon", "jupiter-barycenter"], frame: "ICRF", center: "SSB",
    } as const;
    const prepared = handleDe440WorkerRequest(runtime, { type: "prepareWindow", requestId: 2, request, revision: "test" });
    expect(prepared.type).toBe("windowReady");
    if (prepared.type !== "windowReady") throw new Error("Missing coefficient window");
    const transferredBytes = prepared.prepared.segments.reduce((sum, segment) => sum + segment.data.byteLength, 0);
    expect(transferredBytes).toBeLessThan(100_000);
    const transferred = structuredClone(prepared, { transfer: prepared.prepared.segments.map((segment) => segment.data.buffer as ArrayBuffer) });
    const evaluator = evaluatorFromWindow(transferred.prepared);
    for (const seconds of [-86400, 0, 86400]) {
      const local = evaluator.bodyState("moon", { scale: "TDB", secondsSinceJ2000: seconds }, "ICRF", { bodyId: "earth" });
      const original = runtime.kernel!.evaluateBodyRelative("moon", "earth", seconds);
      expect(local.posKm).toEqual(original.posKm);
      expect(local.velKmPerSec).toEqual(original.velKmPerSec);
    }
    expect(prepared.prepared.segments.every((segment) => segment.data.byteLength === 0)).toBe(true);
    expect(handleDe440WorkerRequest(runtime, { type: "prepareWindow", requestId: 3, request, revision: "next" }).type).toBe("windowReady");
  });

  it("returns a RangeError for an uncovered physical centre", () => {
    const runtime = createDe440WorkerRuntime();
    const bytes = readFileSync(path);
    handleDe440WorkerRequest(runtime, { type: "load", requestId: 1, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer });
    const response = handleDe440WorkerRequest(runtime, { type: "prepareWindow", requestId: 2, revision: "test", request: {
      start: { scale: "TDB", secondsSinceJ2000: 0 }, end: { scale: "TDB", secondsSinceJ2000: 0 },
      bodyIds: ["jupiter"], frame: "ICRF", center: "SSB",
    } });
    expect(response).toMatchObject({ type: "error", name: "RangeError", requestId: 2 });
  });
});
