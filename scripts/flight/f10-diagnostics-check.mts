import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
const require = createRequire(import.meta.url);
const { readMissionExportEvidence } = require("../../app/lib/flight/missionDiagnostics.ts") as typeof import("../../app/lib/flight/missionDiagnostics");

const reportPath = resolve("docs/handoff/f10-e-export-report.json");
const report = JSON.parse(await readFile(reportPath, "utf8")) as unknown;
const cases = ["mixedPointMass", "artemisOpf", "earthMars2028"] as const;
const rows = cases.map((caseId) => {
  const evidence = readMissionExportEvidence(report, caseId);
  if (evidence.gmat.status !== "passed" || evidence.gmatScript?.status !== "generated" || evidence.oem?.status !== "passed") {
    throw new Error(`F10-e evidence is incomplete for ${caseId}`);
  }
  return {
    caseId,
    gmatStatus: evidence.gmat.status,
    oemSamples: evidence.oem?.samples ?? 0,
    positionErrorM: evidence.gmat.max.positionM,
    positionLimitM: evidence.gmat.limits.positionM,
    sourceCommit: evidence.sourceCommit,
  };
});

console.log(JSON.stringify({ report: reportPath, cases: rows }, null, 2));

