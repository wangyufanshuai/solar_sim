import { getLaunchMissionProfile, LEO_VALIDATION_PROFILE_ID } from "./launchMissionProfiles";
import { missionPreviewUtc, type MissionDeepLinkState } from "./missionDeepLink";
import { createMissionHandoffV1, SOLAR_SOURCE_COMMIT, type MissionHandoffV1 } from "./missionHandoff";

export type MissionPreviewTime = {
  profileId: string;
  missionTimeS: number;
  utc: string;
  focus: string | null;
  sourceCommit: string;
};

export function missionPreviewTime(link: MissionDeepLinkState): MissionPreviewTime | null {
  if (!link.profileId) return null;
  const missionTimeS = link.missionTimeS ?? 0;
  return {
    profileId: link.profileId,
    missionTimeS,
    utc: missionPreviewUtc(missionTimeS),
    focus: link.focus,
    sourceCommit: SOLAR_SOURCE_COMMIT,
  };
}

export function missionPreviewHandoff(time: MissionPreviewTime): MissionHandoffV1 | null {
  if (time.profileId !== LEO_VALIDATION_PROFILE_ID || time.focus !== "earth") return null;

  const profile = getLaunchMissionProfile(time.profileId);
  const earthRadiusM = 6_378_137;
  const earthGm = 3.986004418e14;
  const altitudeM = profile.targetAltitudeM;
  const meanMotionRadS = Math.sqrt(earthGm / (earthRadiusM + altitudeM) ** 3);
  return createMissionHandoffV1({
    source: {
      app: "solar-sim",
      commit: time.sourceCommit,
      solver: "leo-validation-circular-preview-v1",
      model: "prescribed",
    },
    mission: { profileId: time.profileId, label: profile.name },
    epochUtc: time.utc,
    missionTimeS: time.missionTimeS,
    target: {
      orbit: {
        altitudeM,
        eccentricity: 0,
        inclinationRad: (profile.targetInclinationDeg ?? 0) * Math.PI / 180,
        raanRad: 0,
        argPeriRad: 0,
        meanAnomalyRad: (meanMotionRadS * time.missionTimeS) % (2 * Math.PI),
      },
    },
    // Fixed teaching inputs. L4 owns ephemeris and physical eclipse calculation.
    sun: { directionEci: [1, 0, 0], eclipse: false, eclipseModel: "cylinder" },
  });
}
