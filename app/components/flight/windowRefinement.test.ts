import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LambertRefinementCancelledError, type LambertRefinementJob } from "../../lib/flight/lambertRefinement";
import type { LambertRefinementWorkerResult } from "../../lib/flight/lambertRefinementWorkerService";
import { DE440S_METADATA } from "../../lib/astro/de440Asset";
import { CellRefinementController, cellRefinementJob, sameKernel, type RefinementService, type RefinementState } from "./windowRefinement";
import { gridCell, type LaunchWindowGridData } from "./launchWindowPlot";

const grid = JSON.parse(readFileSync("app/components/flight/data/f5-launch-windows.json", "utf8")) as LaunchWindowGridData;
const codex = JSON.parse(readFileSync("docs/handoff/f5-earth-mars-grid.json", "utf8")) as {
  grid: { cells: { departureTdb: { secondsSinceJ2000: number }; arrivalTdb: { secondsSinceJ2000: number } }[] };
};
const nt = grid.timeOfFlightDays.length;
const cellAt = (i: number) => gridCell(grid, Math.floor(i / nt), i % nt);

/** a service whose answers the test releases by hand */
function fakeService() {
  const pending: { job: LambertRefinementJob; resolve: (r: LambertRefinementWorkerResult) => void; reject: (e: Error) => void }[] = [];
  let cancels = 0;
  const service: RefinementService = {
    refine: (job) => new Promise((resolve, reject) => {
      // like Codex's service: a new request cancels the live one
      pending.forEach((p) => p.reject(new LambertRefinementCancelledError()));
      pending.length = 0;
      pending.push({ job, resolve, reject });
    }),
    cancel: () => { cancels++; pending.forEach((p) => p.reject(new LambertRefinementCancelledError())); pending.length = 0; return true; },
    dispose: () => {},
  };
  const answer = (c3 = 9.5, status: "converged" | "not-converged" = "converged") => {
    const p = pending.shift()!;
    p.resolve({
      status, requestId: 1, cellIndex: p.job.cellIndex, departureTdb: p.job.refinement.departureTdb, timeOfFlightS: p.job.refinement.tofS,
      kernelRevision: "de440s-2020-12-21", cacheHit: false,
      result: status === "converged" ? ({ refinedDepartureC3Km2PerSec2: c3 } as LambertRefinementWorkerResult["result"]) : undefined,
    });
  };
  return { service, pending, answer, cancels: () => cancels };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("F5-w cell refinement", () => {
  it("builds Codex's job with the grid's exact TDB instants for every cell", () => {
    for (let i = 0; i < codex.grid.cells.length; i++) {
      const job = cellRefinementJob(cellAt(i));
      const src = codex.grid.cells[i]!;
      expect(job.cellIndex).toBe(i);
      expect(job.refinement.departureTdb.secondsSinceJ2000).toBe(src.departureTdb.secondsSinceJ2000);
      expect(job.refinement.tofS).toBe(src.arrivalTdb.secondsSinceJ2000 - src.departureTdb.secondsSinceJ2000);
    }
  });

  it("accepts the grid's kernel name for the manifest's file and nothing else", () => {
    expect(sameKernel(grid.kernelRevision, DE440S_METADATA)).toBe(true);
    expect(sameKernel(DE440S_METADATA.revision, DE440S_METADATA)).toBe(true);
    expect(sameKernel("de440s-00000000", DE440S_METADATA)).toBe(false);
    expect(sameKernel(null, DE440S_METADATA)).toBe(false);
  });

  it("queues while the kernel loads, then computes and keeps the converged result", async () => {
    const f = fakeService();
    let release!: (s: RefinementService) => void;
    const states: RefinementState[] = [];
    const c = new CellRefinementController(() => new Promise((r) => { release = r; }), (s) => states.push(s));
    void c.request(cellAt(2530));
    expect(c.state.phase).toBe("queued");
    release(f.service);
    await flush();
    expect(c.state.phase).toBe("computing");
    f.answer(9.566);
    await flush();
    expect(c.state).toMatchObject({ phase: "done", cellIndex: 2530 });
    expect(c.refined.get(2530)?.result?.refinedDepartureC3Km2PerSec2).toBe(9.566);
    expect(states.map((s) => s.phase)).toEqual(["queued", "computing", "done"]);
  });

  it("drops the answer of a cancelled request", async () => {
    const f = fakeService();
    const c = new CellRefinementController(async () => f.service, () => {});
    void c.request(cellAt(2529));
    await flush();
    const stale = f.pending[0]!;
    c.cancel();
    expect(c.state).toMatchObject({ phase: "cancelled", cellIndex: 2529 });
    // even if the old promise still resolved, the state and the session table stay put
    stale.resolve({ status: "converged", cellIndex: 2529, result: { refinedDepartureC3Km2PerSec2: 1 } } as LambertRefinementWorkerResult);
    await flush();
    expect(c.state.phase).toBe("cancelled");
    expect(c.refined.has(2529)).toBe(false);
  });

  it("replaces a running request with the newly selected cell", async () => {
    const f = fakeService();
    const c = new CellRefinementController(async () => f.service, () => {});
    void c.request(cellAt(2529));
    await flush();
    void c.request(cellAt(2531));
    await flush();
    expect(f.cancels()).toBe(1);
    expect(c.state).toMatchObject({ phase: "computing", cellIndex: 2531 });
    f.answer(9.8);
    await flush();
    expect(c.state).toMatchObject({ phase: "done", cellIndex: 2531 });
    expect([...c.refined.keys()]).toEqual([2531]);
  });

  it("does not store an unconverged result and reports a failed kernel load", async () => {
    const f = fakeService();
    const c = new CellRefinementController(async () => f.service, () => {});
    void c.request(cellAt(2530));
    await flush();
    f.answer(0, "not-converged");
    await flush();
    expect(c.state).toMatchObject({ phase: "done" });
    expect(c.refined.size).toBe(0);
    const broken = new CellRefinementController(async () => { throw new Error("SHA-256 mismatch"); }, () => {});
    await broken.request(cellAt(2530));
    expect(broken.state).toMatchObject({ phase: "failed", cellIndex: 2530 });
    expect((broken.state as { message: string }).message).toContain("SHA-256");
  });
});
