import { describe, expect, it } from "vitest";
import { ATLAS_RENDER_STYLE } from "./atlasRenderStyle";
import { atlasRuntimeStore } from "./atlasRuntimeStore";
import { resolveAtlasVisualProfileV299 } from "./atlasVisualProfileV299";

describe("single render style (美 4)", () => {
  it("is the very object the store's default profile resolved to, so the default view is unchanged", () => {
    const initial = atlasRuntimeStore.getServerSnapshot().visualProfile;
    expect(initial).toBe("legacy-v9");
    expect(ATLAS_RENDER_STYLE).toBe(resolveAtlasVisualProfileV299(initial));
  });
});
