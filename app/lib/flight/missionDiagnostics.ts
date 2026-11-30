import type { MissionOemProvenance } from "./missionOem";
import type { MissionProgramRun } from "./missionProgram";
import type { MissionRun } from "./missionRuntime";
import type { MissionScript } from "./missionScript";
import type { TargetedMissionResult } from "./missionTargeting";

export interface MissionTargetingSummary {
  readonly id: string;
  readonly status: TargetedMissionResult["status"];
  readonly stopReason: TargetedMissionResult["stopReason"];
  readonly controlValues: TargetedMissionResult["controlValues"];
  readonly boundHits: TargetedMissionResult["boundHits"];
  readonly residuals: readonly number[];
  readonly tolerances: readonly number[];
  readonly residualRatios: readonly number[];
  readonly maxResidualRatio: number | null;
  readonly objective: number | null;
  readonly iterations: number;
  readonly evaluations: number;
  readonly errorMessage?: string;
}

export interface MissionProgramSummary {
  readonly status: MissionProgramRun["status"];
  readonly resolvedScript: MissionScript | null;
  readonly run: MissionRun | null;
  readonly targeting: readonly MissionTargetingSummary[];
}

export interface MissionOemEvidence {
  readonly status: string;
  readonly segments: number;
  readonly samples: number;
  readonly events: number;
  readonly sourceHash: string;
  readonly oemSha256: string;
}

export interface MissionGmatEvidence {
  readonly caseId: string;
  readonly status: string;
  readonly tool: string | null;
  readonly clock: string;
  readonly rows: number;
  readonly burnEventsChecked: number;
  readonly max: {
    readonly epochS: number;
    readonly positionM: number;
    readonly velocityMPerSec: number;
    readonly massKg: number;
    readonly burnEventEpochS: number;
  };
  readonly limits: {
    readonly epochS: number;
    readonly positionM: number;
    readonly velocityMPerSec: number;
    readonly massKg: number;
  };
  readonly segmentErrors: readonly {
    readonly id: string;
    readonly startPositionM: number;
    readonly endPositionM: number;
    readonly maxPositionM: number;
    readonly maxVelocityMPerSec: number;
  }[];
}

export interface MissionExportEvidence {
  readonly sourceCommit: string | null;
  readonly oem: MissionOemEvidence | null;
  readonly gmatScript: { readonly status: string; readonly sha256: string } | null;
  readonly gmat: MissionGmatEvidence;
}

export interface MissionDiagnostics {
  readonly program: MissionProgramSummary;
  readonly oemProvenance: MissionOemProvenance | null;
  readonly exportEvidence: MissionExportEvidence | null;
}

/** Summarize a solver result or the targeting array returned by the Worker. */
export function summarizeMissionTargeting(targeting: MissionProgramRun["targeting"]): MissionTargetingSummary[] {
  return targeting.map(({ id, solution }) => ({
    id,
    status: solution.status,
    stopReason: solution.stopReason,
    controlValues: [...solution.controlValues],
    boundHits: [...solution.boundHits],
    residuals: [...solution.residuals],
    tolerances: [...solution.tolerances],
    residualRatios: [...solution.residualRatios],
    maxResidualRatio: solution.maxResidualRatio,
    objective: solution.objective,
    iterations: solution.iterations,
    evaluations: solution.evaluations,
    ...(solution.errorMessage === undefined ? {} : { errorMessage: solution.errorMessage }),
  }));
}

export function summarizeMissionProgram(result: MissionProgramRun): MissionProgramSummary {
  return {
    status: result.status,
    resolvedScript: result.resolvedScript,
    run: result.run,
    targeting: summarizeMissionTargeting(result.targeting),
  };
}

/** Join an optional parsed OEM document and the immutable F10-e report for a page-facing view model. */
export function missionDiagnostics(
  result: MissionProgramRun,
  options: { readonly oemProvenance?: MissionOemProvenance | null; readonly exportEvidence?: MissionExportEvidence | null } = {},
): MissionDiagnostics {
  return {
    program: summarizeMissionProgram(result),
    oemProvenance: options.oemProvenance ?? null,
    exportEvidence: options.exportEvidence ?? null,
  };
}

/** Read the checked-in F10-e report without allowing absent or non-finite values to look valid. */
export function readMissionExportEvidence(raw: unknown, caseId: string): MissionExportEvidence {
  const root = record(raw, "F10-e report");
  const gmatRoot = record(root.gmat, "F10-e GMAT report");
  const cases = record(gmatRoot.cases, "F10-e GMAT cases");
  const caseRecord = record(cases[caseId], `F10-e GMAT case ${caseId}`);
  const max = finiteRecord(caseRecord.max, ["epochS", "positionM", "velocityMPerSec", "massKg", "burnEventEpochS"]);
  const limits = finiteRecord(caseRecord.limits, ["epochS", "positionM", "velocityMPerSec", "massKg"]);
  const segmentErrors = Array.isArray(caseRecord.segmentErrors) ? caseRecord.segmentErrors.map((segment, index) => {
    const item = record(segment, `F10-e segment error ${index}`);
    const values = finiteRecord(item, ["startPositionM", "endPositionM", "maxPositionM", "maxVelocityMPerSec"]);
    if (typeof item.id !== "string" || !item.id.trim()) throw new RangeError(`F10-e segment error ${index} has no id`);
    return { id: item.id, ...values };
  }) : (() => { throw new RangeError(`F10-e GMAT case ${caseId} has no segmentErrors`); })();
  const oemRaw = caseId === "mixedPointMass" ? root.oem : caseRecord.oem;
  const oem = oemRaw === undefined ? null : parseOemEvidence(oemRaw);
  const gmatScript = caseId === "mixedPointMass"
    ? (root.gmatScript === undefined ? null : parseHashStatus(root.gmatScript, "gmatScript"))
    : (caseRecord.scriptSha256 === undefined ? null : parseHashStatus({ status: "generated", sha256: caseRecord.scriptSha256 }, "gmatScript"));
  return {
    sourceCommit: typeof root.sourceCommit === "string" ? root.sourceCommit : null,
    oem,
    gmatScript,
    gmat: {
      caseId,
      status: stringValue(caseRecord.status, `F10-e GMAT case ${caseId}.status`),
      tool: typeof gmatRoot.tool === "string" ? gmatRoot.tool : null,
      clock: stringValue(caseRecord.clock, `F10-e GMAT case ${caseId}.clock`),
      rows: integerValue(caseRecord.rows, `F10-e GMAT case ${caseId}.rows`),
      burnEventsChecked: integerValue(caseRecord.burnEventsChecked, `F10-e GMAT case ${caseId}.burnEventsChecked`),
      max, limits, segmentErrors,
    },
  };
}

/** Return fixed independent evidence only when the run used the same script and verified ephemeris. */
export async function matchingMissionExportEvidence(
  run: Pick<MissionRun, "id" | "scriptSha256">,
  verifiedEphemerisSha256: string | null,
): Promise<MissionExportEvidence | null> {
  const caseId = run.id === "artemis-opf" ? "artemisOpf" : run.id === "earth-mars-2028" ? "earthMars2028" : null;
  if (caseId === null || verifiedEphemerisSha256 === null) return null;
  const { default: report } = await import("../../../docs/handoff/f10-e-export-report.json");
  const benchmark = report.gmat.cases[caseId];
  if (benchmark.status !== "passed" || benchmark.oem.sourceHash !== run.scriptSha256 ||
      benchmark.ephemerisSha256 !== verifiedEphemerisSha256) return null;
  return readMissionExportEvidence(report, caseId);
}

function parseOemEvidence(raw: unknown): MissionOemEvidence {
  const value = record(raw, "F10-e OEM evidence");
  const hashes = ["sourceHash", "oemSha256"];
  for (const key of hashes) if (typeof value[key] !== "string" || !/^[a-f0-9]{64}$/u.test(value[key] as string)) {
    throw new RangeError(`F10-e OEM evidence has invalid ${key}`);
  }
  return {
    status: stringValue(value.status, "F10-e OEM status"),
    segments: integerValue(value.segments, "F10-e OEM segments"),
    samples: integerValue(value.samples, "F10-e OEM samples"),
    events: integerValue(value.events, "F10-e OEM events"),
    sourceHash: value.sourceHash as string,
    oemSha256: value.oemSha256 as string,
  };
}

function parseHashStatus(raw: unknown, label: string) {
  const value = record(raw, label);
  if (typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(value.sha256)) throw new RangeError(`${label}.sha256 is invalid`);
  return { status: stringValue(value.status, `${label}.status`), sha256: value.sha256 };
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new RangeError(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function stringValue(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new RangeError(`${label} must be a non-empty string`);
  return value;
}

function integerValue(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new RangeError(`${label} must be a non-negative integer`);
  return value as number;
}

function finiteRecord<const Keys extends readonly string[]>(value: unknown, keys: Keys): { [Key in Keys[number]]: number } {
  const item = record(value, "F10-e numeric record");
  const output = {} as { [Key in Keys[number]]: number };
  for (const key of keys) {
    if (typeof item[key] !== "number" || !Number.isFinite(item[key])) throw new RangeError(`F10-e numeric field ${key} is invalid`);
    output[key as Keys[number]] = item[key] as number;
  }
  return output;
}

