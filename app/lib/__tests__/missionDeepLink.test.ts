import { describe, expect, it } from "vitest";
import { parseMissionDeepLink } from "../missionDeepLink";
import { decodeMissionHandoff, missionHandoffLinkOrDownload } from "../missionHandoff";
import { LEO_VALIDATION_PROFILE_ID } from "../launchMissionProfiles";
import { missionPreviewHandoff, missionPreviewTime } from "../missionPreview";

const profiles = ["artemis_ii", "mars_cargo", LEO_VALIDATION_PROFILE_ID] as const;
const focuses = ["sun", "earth", "moon", "mars", "earth-moon"] as const;

describe("mission deep links", () => {
  it("parses a mission, time, and focus target", () => {
    expect(parseMissionDeepLink("?mission=artemis_ii&t=4500&focus=moon", profiles, focuses)).toEqual({
      active: true,
      profileId: "artemis_ii",
      missionTimeS: 4500,
      focus: "moon",
      ignoredParams: [],
      warnings: [],
    });
  });

  it("ignores unknown parameters while preserving valid values", () => {
    const result = parseMissionDeepLink("?mission=mars_cargo&t=12.5&focus=mars&extra=1&debug=true", profiles, focuses);
    expect(result.profileId).toBe("mars_cargo");
    expect(result.missionTimeS).toBe(12.5);
    expect(result.focus).toBe("mars");
    expect(result.ignoredParams).toEqual(["extra", "debug"]);
    expect(result.warnings).toContain("Ignored query parameters extra, debug");
  });

  it("reports invalid known parameters without redirecting", () => {
    const result = parseMissionDeepLink("?mission=unknown&t=-1&focus=pluto&keep=1", profiles, focuses);
    expect(result.active).toBe(true);
    expect(result.profileId).toBeNull();
    expect(result.missionTimeS).toBeNull();
    expect(result.focus).toBeNull();
    expect(result.warnings).toEqual([
      'Unknown mission profile "unknown"',
      "Mission time must be a finite number greater than or equal to zero",
      'Unknown focus target "pluto"',
      "Ignored query parameter keep",
    ]);
  });

  it.each(["", "1e100"])("ignores an unusable time value %j", (time) => {
    const result = parseMissionDeepLink(`?mission=leo_validation&t=${time}&focus=earth`, profiles, focuses);
    expect(result.missionTimeS).toBeNull();
    expect(result.warnings).toHaveLength(1);
  });

  it.each([
    [0, "2000-01-01T12:00:00.000Z"],
    [600, "2000-01-01T12:10:00.000Z"],
  ])("shares clock and handoff identity at T+%i", (seconds, utc) => {
    const link = parseMissionDeepLink(`?mission=leo_validation&t=${seconds}&focus=earth`, profiles, focuses);
    const clock = missionPreviewTime(link)!;
    expect(clock).toMatchObject({ profileId: "leo_validation", missionTimeS: seconds, utc, focus: "earth" });

    const frame = missionPreviewHandoff(clock)!;
    const href = missionHandoffLinkOrDownload(frame, "http://127.0.0.1:4188/?mode=preview")!;
    const url = new URL(href);
    expect(url.origin).toBe("http://127.0.0.1:4188");
    expect(url.searchParams.get("mode")).toBe("preview");
    expect(decodeMissionHandoff(url.searchParams.get("handoff")!)).toEqual(frame);
    expect(frame).toMatchObject({
      mission: { profileId: clock.profileId },
      missionTimeS: clock.missionTimeS,
      epochUtc: clock.utc,
      source: { commit: clock.sourceCommit, model: "prescribed" },
      target: { orbit: { altitudeM: 220_000, eccentricity: 0, inclinationRad: 28.6 * Math.PI / 180 } },
    });
    expect(frame.target.orbit.meanAnomalyRad).toBeCloseTo(seconds === 0 ? 0 : 0.70675, 3);
    expect(frame).not.toHaveProperty("relative");
  });

  it("allows the app to download oversized frames and keeps the preview export scoped to LEO Earth", () => {
    const clock = missionPreviewTime(parseMissionDeepLink("?mission=leo_validation&focus=earth", profiles, focuses))!;
    const frame = missionPreviewHandoff(clock)!;
    expect(missionHandoffLinkOrDownload({ ...frame, mission: { ...frame.mission, label: "x".repeat(2048) } })).toBeNull();
    expect(missionHandoffLinkOrDownload(frame, "javascript:void(0)")).toBeNull();
    expect(missionPreviewHandoff({ ...clock, focus: "moon" })).toBeNull();
    expect(missionPreviewHandoff({ ...clock, profileId: "artemis_ii" })).toBeNull();
  });
});
