import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Mainline A Lite sky quality selection", () => {
  it("loads the 8k ICRS sky tier only on desktop, never for Lite delivery", () => {
    const source = readFileSync("app/components/IcrsSkySphere.tsx", "utf8");
    expect(source).toContain('size.width >= 768 && getAtlasDeliveryProfile() !== "vercel-lite"');
    expect(source).toContain("? [ICRS_SKY_TIERS.preview, ICRS_SKY_TIERS.base, ICRS_SKY_TIERS.quality]");
    expect(source).toContain(": [ICRS_SKY_TIERS.preview, ICRS_SKY_TIERS.base];");
  });
});
