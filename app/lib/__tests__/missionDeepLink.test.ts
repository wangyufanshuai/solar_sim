import { describe, expect, it } from "vitest";
import { parseMissionDeepLink } from "../missionDeepLink";

const profiles = ["artemis_ii", "mars_cargo"] as const;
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
});
