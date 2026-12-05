import type { MissionForceModel, MissionScript, MissionSegment, MissionTimedSegment } from "./missionScript";

function filterForceModel(forceModel: MissionForceModel, allowed: ReadonlySet<string>): MissionForceModel {
  const circular = forceModel.circularThirdBody;
  return {
    ...forceModel,
    thirdBodies: (forceModel.thirdBodies ?? []).filter((body) => allowed.has(body.id)),
    ...(circular && allowed.has(circular.id) ? { circularThirdBody: circular } : { circularThirdBody: undefined }),
  };
}

function filterSegment(segment: MissionSegment, allowed: ReadonlySet<string>): MissionSegment {
  if (segment.kind === "impulsive-burn") return segment;
  const timed = segment as MissionTimedSegment;
  return timed.forceModel ? { ...timed, forceModel: filterForceModel(timed.forceModel, allowed) } : timed;
}

/**
 * Creates a mission copy with a selected third-body force set. The selection
 * is applied to both the global model and segment overrides, while origins,
 * state schedules, thrust and integrator settings stay identical.
 */
export function filterMissionThirdBodies(script: MissionScript, allowedIds: readonly string[]): MissionScript {
  const allowed = new Set(allowedIds);
  return {
    ...script,
    forceModel: filterForceModel(script.forceModel, allowed),
    segments: script.segments.map((segment) => filterSegment(segment, allowed)),
  };
}
