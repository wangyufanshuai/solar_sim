import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  canonicalKerrObservationEnvelopeV560,
  KERR_OBSERVATION_ENVELOPE_API_VERSION_V560,
  parseKerrObservationEnvelopeApiV560,
  parseKerrObservationEnvelopeV560,
} from "./kerrObservationEnvelopeV560";

function readGeneratedManifest(): unknown {
  // The historical science workflow produces this file outside the source tree.
  const path = new URL("../../dist/science/kerr-sparse-observation-envelope-v560/manifest.json", import.meta.url);
  return JSON.parse(readFileSync(path, "utf8"));
}

describe("v560 sparse observation envelope", () => {
  it("parses the immutable sparse authority boundary", () => {
    const artifact = parseKerrObservationEnvelopeV560(readGeneratedManifest());
    expect(artifact.rows).toHaveLength(12);
    expect(artifact.counts).toMatchObject({ measuredRowCount: 0, denseRowCount: 0 });
    expect(artifact.qualification).toMatchObject({
      sparseScientificImageQualified: true, measuredAuthorityGranted: false, denseScienceImageQualified: false,
    });
    expect(canonicalKerrObservationEnvelopeV560(artifact)).not.toContain("generatedAt");
  });

  it("rejects measured and dense promotion", () => {
    const artifact = parseKerrObservationEnvelopeV560(readGeneratedManifest());
    const measured = { ...artifact, qualification: { ...artifact.qualification, measuredAuthorityGranted: true } };
    expect(() => parseKerrObservationEnvelopeV560(measured)).toThrow(/v560-envelope-qualification/);
    const dense = { ...artifact, boundary: { ...artifact.boundary, denseCampaignStatus: "complete-49-of-49" } };
    expect(() => parseKerrObservationEnvelopeV560(dense)).toThrow(/v560-envelope-qualification/);
  });

  it("parses unavailable API states", () => {
    const api = parseKerrObservationEnvelopeApiV560({
      version: KERR_OBSERVATION_ENVELOPE_API_VERSION_V560, available: false, reason: "lite-boundary", summary: null,
    });
    expect(api.reason).toBe("lite-boundary");
  });
});
