export const MISSION_DEEP_LINK_KEYS = ["mission", "t", "focus"] as const;
export const MISSION_PREVIEW_EPOCH_UTC = "2000-01-01T12:00:00.000Z";

function missionInstant(missionTimeS: number): Date {
  return new Date(Date.parse(MISSION_PREVIEW_EPOCH_UTC) + missionTimeS * 1000);
}

export function missionPreviewUtc(missionTimeS: number): string {
  return missionInstant(missionTimeS).toISOString();
}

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
  const keys = new Set<string>([...MISSION_DEEP_LINK_KEYS, "visualTest"]);
  const ignoredParams = Array.from(new Set(Array.from(params.keys()).filter((key) => !keys.has(key))));
  const warnings: string[] = [];
  const rawProfileId = params.get("mission");
  const rawTime = params.get("t");
  const rawFocus = params.get("focus");

  if (!MISSION_DEEP_LINK_KEYS.some((key) => params.has(key)) && ignoredParams.length === 0) return EMPTY_STATE;

  let profileId: string | null = null;
  if (rawProfileId !== null) {
    if (profileIds.includes(rawProfileId)) profileId = rawProfileId;
    else warnings.push(`Unknown mission profile \"${rawProfileId}\"`);
  } else if (rawTime !== null || rawFocus !== null) {
    warnings.push("Mission profile is missing");
  }

  let missionTimeS: number | null = null;
  if (rawTime !== null) {
    const parsed = Number(rawTime);
    if (!rawTime.trim() || !Number.isFinite(parsed) || parsed < 0) {
      warnings.push("Mission time must be a finite number greater than or equal to zero");
    } else if (!(missionInstant(parsed).getUTCFullYear() <= 9999)) {
      warnings.push("Mission time exceeds the supported UTC range");
    } else {
      missionTimeS = parsed;
    }
  }

  let focus: string | null = null;
  if (rawFocus !== null) {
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
