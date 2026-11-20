export const MISSION_DEEP_LINK_KEYS = ["mission", "t", "focus"] as const;

export type MissionDeepLinkState = {
  active: boolean;
  profileId: string | null;
  missionTimeS: number | null;
  focus: string | null;
  ignoredParams: string[];
  warnings: string[];
};

const EMPTY_STATE: MissionDeepLinkState = {
  active: false,
  profileId: null,
  missionTimeS: null,
  focus: null,
  ignoredParams: [],
  warnings: [],
};

export function parseMissionDeepLink(
  search: string,
  profileIds: readonly string[],
  focusIds: readonly string[],
): MissionDeepLinkState {
  const params = new URLSearchParams(search);
  const keys = new Set(MISSION_DEEP_LINK_KEYS);
  const ignoredParams = Array.from(new Set(Array.from(params.keys()).filter((key) => !keys.has(key as (typeof MISSION_DEEP_LINK_KEYS)[number]))));
  const warnings: string[] = [];
  const rawProfileId = params.get("mission");
  const rawTime = params.get("t");
  const rawFocus = params.get("focus");

  if (!rawProfileId && !rawTime && !rawFocus && ignoredParams.length === 0) return EMPTY_STATE;

  let profileId: string | null = null;
  if (rawProfileId) {
    if (profileIds.includes(rawProfileId)) profileId = rawProfileId;
    else warnings.push(`Unknown mission profile \"${rawProfileId}\"`);
  } else if (rawTime || rawFocus) {
    warnings.push("Mission profile is missing");
  }

  let missionTimeS: number | null = null;
  if (rawTime !== null) {
    const parsed = Number(rawTime);
    if (Number.isFinite(parsed) && parsed >= 0) missionTimeS = parsed;
    else warnings.push("Mission time must be a finite number greater than or equal to zero");
  }

  let focus: string | null = null;
  if (rawFocus) {
    if (focusIds.includes(rawFocus)) focus = rawFocus;
    else warnings.push(`Unknown focus target \"${rawFocus}\"`);
  }

  if (ignoredParams.length > 0) {
    warnings.push(`Ignored query parameter${ignoredParams.length === 1 ? "" : "s"} ${ignoredParams.join(", ")}`);
  }

  return {
    active: true,
    profileId,
    missionTimeS,
    focus,
    ignoredParams,
    warnings,
  };
}
