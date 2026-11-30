import { describe, expect, it } from "vitest";
import type { GpJsonSnapshotManifest } from "../../lib/flight/gpCatalogAsset";
import type { GpCatalogFrame, GpCatalogObject, GpCatalogSampleRequest } from "../../lib/flight/gpCatalogPropagation";
import { densitySubset, GpCloudModel, sphericalAltitudeKm, type GpCloudService } from "./gpCloud";

const N = 10;
const objects: GpCatalogObject[] = Array.from({ length: N }, (_, i) => ({
  catalogId: String(44714 + i), name: `STARLINK-${i}`, epochUtc: `2026-11-1${i % 3}T00:00:00.000Z`,
  epochTdb: { scale: "TDB", secondsSinceJ2000: 847_713_334 + i * 1000 },
}));

/** a service whose frames the test releases by hand; object i sits at x = 7000 + i km moving +1 km/s in y */
function fakeService(statusOf: (i: number) => number = () => 0) {
  const pending: { req: GpCatalogSampleRequest; resolve: (r: { frame: GpCatalogFrame; computeMs: number }) => void }[] = [];
  const service: GpCloudService = {
    manifest: { revision: "test", retrievedAt: "2026-11-17T03:25:11Z" } as GpJsonSnapshotManifest,
    loaded: Promise.resolve(objects),
    sample: (req) => new Promise((resolve) => pending.push({ req, resolve })),
    dispose: () => {},
  };
  const answer = () => {
    const { req, resolve } = pending.shift()!;
    const ids = req.catalogIds ?? objects.map((o) => o.catalogId);
    const idx = ids.map((id) => objects.findIndex((o) => o.catalogId === id));
    const states = new Float64Array(6 * idx.length), status = new Uint8Array(idx.length);
    idx.forEach((i, r) => {
      status[r] = statusOf(i);
      states.set(status[r] ? [NaN, NaN, NaN, NaN, NaN, NaN] : [7000 + i, 0, 0, 0, 1, 0], 6 * r);
    });
    resolve({
      frame: { tdb: req.tdb, frame: "ICRF", center: { bodyId: "earth" }, indices: Uint32Array.from(idx), states, status, sgp4ErrorCodes: new Uint8Array(idx.length) },
      computeMs: 1,
    });
  };
  return { service, pending, answer };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("P3-v GP catalogue cloud", () => {
  it("spreads a density subset evenly over the snapshot and uses all objects for 'all'", () => {
    expect(Array.from(densitySubset(1000, 500)!.slice(0, 5))).toEqual([0, 2, 4, 6, 8]);
    expect(densitySubset(10_605, 500)!.length).toBe(500);
    expect(densitySubset(10_605, 500)![499]).toBe(Math.floor((499 * 10_605) / 500));
    expect(new Set(densitySubset(10_605, 2000)).size).toBe(2000);
    expect(densitySubset(10_605, "all")).toBeNull();
    expect(densitySubset(300, 500)).toBeNull();
  });

  it("draws only valid rows and counts stale and failed ones", async () => {
    const f = fakeService((i) => (i === 3 ? 1 : i === 7 ? 2 : 0));
    const m = new GpCloudModel(async () => f.service);
    await m.start();
    m.setDensity("all");
    m.tick(100);
    f.answer();
    await flush();
    expect([m.drawn, m.stale, m.failed, m.requested]).toEqual([8, 1, 1, 10]);
    expect(Array.from(m.drawnIndex.subarray(0, m.drawn))).toEqual([0, 1, 2, 4, 5, 6, 8, 9]);
    expect(m.positionAt(m.rowOf(4), 100)).toEqual([7004, 0, 0]);
    expect(m.rowOf(3)).toBe(-1);
    const st = m.getStatus();
    expect(st.phase === "ready" && [st.drawn, st.stale, st.failed, st.epochFirstUtc]).toEqual([8, 1, 1, objects[0]!.epochUtc]);
  });

  it("keeps one request in flight and asks again only when the clock or density changed", async () => {
    const f = fakeService();
    const m = new GpCloudModel(async () => f.service);
    await m.start();
    m.tick(100);
    m.tick(200);
    expect(f.pending.length).toBe(1);
    expect(f.pending[0]!.req.catalogIds).toBeUndefined(); // 500 ≥ 10 objects: all
    f.answer();
    await flush();
    m.tick(100);
    expect(f.pending.length).toBe(0);
    m.tick(160);
    expect(f.pending.length).toBe(1);
    expect(f.pending[0]!.req.tdb.secondsSinceJ2000).toBe(160);
  });

  it("drops a frame requested at another density", async () => {
    const big = Array.from({ length: 1200 }, (_, i) => ({ ...objects[0]!, catalogId: String(50000 + i) }));
    const pending: ((r: { frame: GpCatalogFrame; computeMs: number }) => void)[] = [];
    const service: GpCloudService = {
      manifest: { revision: "t", retrievedAt: "x" } as GpJsonSnapshotManifest, loaded: Promise.resolve(big),
      sample: () => new Promise((resolve) => pending.push(resolve)), dispose: () => {},
    };
    const m = new GpCloudModel(async () => service);
    await m.start();
    m.tick(1);
    m.setDensity("all");
    pending.shift()!({ frame: { tdb: { scale: "TDB", secondsSinceJ2000: 1 }, frame: "ICRF", center: { bodyId: "earth" }, indices: new Uint32Array(500), states: new Float64Array(3000), status: new Uint8Array(500), sgp4ErrorCodes: new Uint8Array(500) }, computeMs: 1 });
    await flush();
    expect(m.version).toBe(0);
    m.tick(1);
    expect(pending.length).toBe(1); // same clock, new density: asked again
  });

  it("moves the last frame to the clock along each velocity, exact while paused", async () => {
    const f = fakeService();
    const m = new GpCloudModel(async () => f.service);
    await m.start();
    m.tick(100);
    f.answer();
    await flush();
    expect(m.positionAt(0, 100)).toEqual([7000, 0, 0]);
    expect(m.positionAt(0, 102.5)).toEqual([7000, 2.5, 0]);
  });

  it("reports a failed load", async () => {
    const m = new GpCloudModel(async () => { throw new Error("GP snapshot HTTP 404"); });
    await m.start();
    expect(m.getStatus()).toEqual({ phase: "failed", message: "GP snapshot HTTP 404" });
  });

  it("spherical altitude is the geocentric distance less 6378.137 km", () => {
    expect(sphericalAltitudeKm([6378.137 + 550, 0, 0])).toBeCloseTo(550, 9);
    expect(sphericalAltitudeKm([3000, 4000, 4000])).toBeCloseTo(Math.hypot(3000, 4000, 4000) - 6378.137, 9);
  });
});
