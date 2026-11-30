import { describe, expect, it } from "vitest";
import type { MissionProgramRun } from "./missionProgram";
import exportReport from "../../../docs/handoff/f10-e-export-report.json";
import { matchingMissionExportEvidence, readMissionExportEvidence, summarizeMissionProgram } from "./missionDiagnostics";

const solution = {
  status: "feasible" as const,
  stopReason: "converged" as const,
  controlValues: [12],
  goalValues: [100],
  residuals: [0.01],
  tolerances: [0.1],
  residualRatios: [0.1],
  normalizedResiduals: [0.1],
  objective: 0.005,
  maxResidualRatio: 0.1,
  jacobianRank: 1,
  jacobian: [[1]],
  jacobianAtControlValues: [12],
  boundHits: [null],
  iterations: 2,
  evaluations: 5,
};

describe("mission diagnostics data contract", () => {
  it("summarizes targeting and keeps the resolved script only for feasible runs", () => {
    const result = {
      status: "feasible" as const,
      resolvedScript: { id: "demo", revision: 1 } as never,
      run: { id: "demo", revision: 1 } as never,
      targeting: [{ id: "aim", solution }],
    } satisfies MissionProgramRun;

    expect(summarizeMissionProgram(result)).toEqual({
      status: "feasible",
      resolvedScript: result.resolvedScript,
      run: result.run,
      targeting: [{
        id: "aim",
        status: "feasible",
        stopReason: "converged",
        controlValues: [12],
        boundHits: [null],
        residuals: [0.01],
        tolerances: [0.1],
        residualRatios: [0.1],
        maxResidualRatio: 0.1,
        objective: 0.005,
        iterations: 2,
        evaluations: 5,
      }],
    });

    const failed = {
      status: "constraint-violation" as const,
      resolvedScript: null,
      run: null,
      targeting: [{ id: "aim", solution: { ...solution, status: "constraint-violation" as const, stopReason: "bound-limited" as const, boundHits: ["upper" as const], errorMessage: "at bound" } }],
    } satisfies MissionProgramRun;
    expect(summarizeMissionProgram(failed)).toMatchObject({ status: "constraint-violation", resolvedScript: null, run: null });
    expect(summarizeMissionProgram(failed).targeting[0]).toMatchObject({ status: "constraint-violation", stopReason: "bound-limited", boundHits: ["upper"], errorMessage: "at bound" });
  });

  it("selects OEM and GMAT evidence for a named preset", () => {
    const report = {
      sourceCommit: "abc123",
      oem: { status: "passed", segments: 4, samples: 16, events: 4, sourceHash: "a".repeat(64), oemSha256: "b".repeat(64) },
      gmatScript: { status: "generated", sha256: "c".repeat(64) },
      gmat: {
        status: "passed",
        tool: "GMAT R2026a",
        cases: {
          mixedPointMass: {
            status: "passed", clock: "native", rows: 16, burnEventsChecked: 4,
            max: { epochS: 1, positionM: 2, velocityMPerSec: 3, massKg: 4, burnEventEpochS: 5 },
            limits: { epochS: 6, positionM: 7, velocityMPerSec: 8, massKg: 9 },
            segmentErrors: [],
          },
        },
      },
    };

    expect(readMissionExportEvidence(report, "mixedPointMass")).toMatchObject({
      sourceCommit: "abc123",
      oem: { status: "passed", samples: 16 },
      gmat: { caseId: "mixedPointMass", status: "passed", max: { positionM: 2 }, limits: { positionM: 7 }, tool: "GMAT R2026a" },
      gmatScript: { status: "generated" },
    });
  });

  it("binds frozen GMAT measurements to the original script and DE440 kernel", async () => {
    const original = exportReport.gmat.cases.artemisOpf;
    const run = { id: "artemis-opf", scriptSha256: original.oem.sourceHash };
    const evidence = await matchingMissionExportEvidence(run, original.ephemerisSha256);
    expect(evidence?.gmat.max.positionM).toBe(original.max.positionM);
    expect(evidence?.gmatScript?.sha256).toBe(original.scriptSha256);
    expect(await matchingMissionExportEvidence({ ...run, scriptSha256: "0".repeat(64) }, original.ephemerisSha256)).toBeNull();
    expect(await matchingMissionExportEvidence(run, null)).toBeNull();
    expect(await matchingMissionExportEvidence(run, "0".repeat(64))).toBeNull();
    expect(await matchingMissionExportEvidence({ ...run, id: "mars2020-tcm3" }, original.ephemerisSha256)).toBeNull();
  });
  it("rejects malformed GMAT evidence instead of creating a plausible result", () => {
    expect(() => readMissionExportEvidence({ gmat: { status: "passed", cases: {} } }, "missing"))
      .toThrow(/GMAT case/i);
  });
});

