import type { MissionRun } from "./missionRuntime";

export type CoastGravity = "point-mass" | "j2" | "8x8";
export type PositionResidualKind = "independent" | "gmat" | "archive" | "gmat-archive" | CoastGravity;
export interface PositionResidualSeries {
  readonly kind: PositionResidualKind;
  readonly segments: readonly { readonly id: string; readonly points: readonly (readonly [timeS: number, errorM: number | null])[] }[];
  readonly maxM: number;
}

export interface MissionReferenceComparison {
  readonly id: "preset" | "artemis-coast" | "earth-mars-optimum";
  readonly series: readonly PositionResidualSeries[];
  readonly hours?: readonly number[];
  readonly design?: { readonly deltaVKmPerSec: number; readonly propellantKg: number; readonly flightDays: number };
}

type Segment = { readonly segmentId: string; readonly rows: readonly (readonly (number | null)[])[] };

function residual(kind: PositionResidualKind, source: readonly Segment[], columns: readonly string[], column: string): PositionResidualSeries | null {
  const index = columns.indexOf(column);
  if (index < 1) return null;
  let maxM = -Infinity;
  const segments = source.map(({ segmentId: id, rows }) => ({
    id,
    points: rows.map((row) => {
      const value = row[index] ?? null;
      if (value !== null) maxM = Math.max(maxM, value);
      return [row[0]!, value] as const;
    }),
  }));
  return maxM >= 0 ? { kind, maxM, segments } : null;
}

/** Archived curves are available only for their original completed script and ephemeris. */
export async function loadMissionReferenceComparisons(
  run: Pick<MissionRun, "id" | "scriptSha256">,
  verifiedEphemerisSha256: string | null,
): Promise<readonly MissionReferenceComparison[]> {
  if (run.id === "apollo-free-return" || run.id === "mars2020-tcm3") {
    const { default: ref } = await import("./fixtures/mission-reference-curves.json");
    const data = ref.comparisons.find(item => item.id === run.id && item.scriptSha256 === run.scriptSha256);
    if (!data || (run.id === "mars2020-tcm3" && ref.de440Sha256 !== verifiedEphemerisSha256)) return [];
    return [{ id: "preset", series: [
      residual("independent", data.series, ref.columns, "positionVsIndependentM"),
      residual("archive", data.series, ref.columns, "positionVsArchiveM"),
    ].filter(present) }];
  }
  if (run.id !== "artemis-opf" && run.id !== "earth-mars-2028") return [];
  const { default: gmat } = await import("./fixtures/gmat-reference-curves.json");
  const match = gmat.comparisons.find(item => item.id === run.id && item.scriptSha256 === run.scriptSha256);
  if (!match || gmat.de440Sha256 !== verifiedEphemerisSha256) return [];
  const gmatSeries = residual("gmat", match.series, gmat.columns, "positionVsGmatM");
  if (run.id === "artemis-opf") {
    const { default: coast } = await import("./fixtures/artemis-coast-comparison.json");
    const arc = [{ segmentId: "coast", rows: coast.rows }];
    return [
      { id: "preset", series: [
        gmatSeries, residual("archive", match.series, gmat.columns, "positionVsArchiveM"),
        residual("gmat-archive", match.series, gmat.columns, "gmatVsArchiveM"),
      ].filter(present) },
      { id: "artemis-coast", hours: coast.summary.map(({ hours }) => hours), series: [
        residual("point-mass", arc, coast.columns, "pointMassVsArchiveM"),
        residual("j2", arc, coast.columns, "j2VsArchiveM"),
        residual("8x8", arc, coast.columns, "harmonics8x8VsArchiveM"),
        residual("gmat-archive", arc, coast.columns, "gmatVsArchiveM"),
        residual("gmat", arc, coast.columns, "pointMassVsGmatM"),
      ].filter(present) },
    ];
  }
  const { default: cruise } = await import("./fixtures/earth-mars-reference-curves.json");
  if (cruise.de440Sha256 !== verifiedEphemerisSha256) return [];
  const original = cruise.comparisons.find(({ id }) => id === "earth-mars-2028")!;
  const optimum = cruise.comparisons.find(({ id }) => id === "earth-mars-2028-window-optimum")!;
  const metrics = optimum.metrics!;
  return [
    { id: "preset", series: [gmatSeries, residual("independent", original.series, cruise.columns, "positionVsIndependentM")].filter(present) },
    { id: "earth-mars-optimum", series: [residual("independent", optimum.series, cruise.columns, "positionVsIndependentM")].filter(present),
      design: { deltaVKmPerSec: metrics.totalIdealDeltaVKmPerSec, propellantKg: metrics.remainingPropellantKg, flightDays: metrics.flightDaysToCapture },
    },
  ];
}

function present<T>(item: T | null): item is T { return item !== null; }
