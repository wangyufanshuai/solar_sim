import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { earthMarsRefinementJob } from "../lib/flight/lambertRefinement";
import type { LaunchWindowCell } from "../lib/flight/launchWindows";
import { createLambertRefinementWorkerRuntime, handleLambertRefinementWorkerRequest } from "./lambertRefinement.worker";

const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");

describe.skipIf(!existsSync(kernelPath))("Lambert refinement worker runtime", () => {
  it("refines the grid minimum and distinguishes solver failure from transport failure", () => {
    const {best, kernelRevision} = JSON.parse(readFileSync("docs/handoff/f5-earth-mars-grid.json", "utf8")) as {
      best: LaunchWindowCell; kernelRevision: string;
    };
    const job = earthMarsRefinementJob(0, best);
    const runtime = createLambertRefinementWorkerRuntime();
    const bytes = Uint8Array.from(readFileSync(kernelPath)).buffer;
    expect(handleLambertRefinementWorkerRequest(runtime, {type: "load", requestId: 1, bytes, revision: kernelRevision})).toMatchObject({type: "loaded", requestId: 1});
    const expected = handleLambertRefinementWorkerRequest(runtime, {type: "refine", requestId: 1, job});
    expect(expected).toMatchObject({type: "result", requestId: 1, outcome: {status: "converged"}});
    if (expected.type !== "result" || !expected.outcome.result) throw new Error("Missing refinement result");
    expect(expected.outcome.result.arrivalPositionErrorKm).toBeLessThan(0.01);
    expect(expected.outcome.result.lambertDepartureC3Km2PerSec2).toBeCloseTo(best.c3Km2PerSec2!, 10);
    expect(handleLambertRefinementWorkerRequest(runtime, {type: "refine", requestId: 2, job: {
      ...job, refinement: {...job.refinement, tofS: 1},
    }})).toMatchObject({type: "result", requestId: 2, outcome: {status: "no-lambert-solution"}});
    expect(handleLambertRefinementWorkerRequest(runtime, {type: "refine", requestId: 3, job: {
      ...job, refinement: {...job.refinement, tofS: 0},
    }})).toMatchObject({type: "result", requestId: 3, outcome: {status: "error"}});
  }, 120_000);
});
