import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
describe("v446 instrument metrology airlock", () => { it("declares authority and raster boundaries", () => { const source = readFileSync("app/components/KerrDetectorObservationInputsV446.tsx", "utf8"); expect(source).toContain("data-atlas-v446-authority-join=\"false\""); expect(source).toContain("data-atlas-v446-electron-expectation=\"false\""); expect(source).toContain("data-atlas-v446-science-raster=\"false\""); expect(source).toContain("double-counted response is rejected"); }); });
