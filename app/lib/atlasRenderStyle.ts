import { resolveAtlasVisualProfileV299, type AtlasVisualRendererProfileV299 } from "./atlasVisualProfileV299";

// The one render style of the scene (A5/A6 "美 4"). Every scene component reads
// its tokens (catalog opacities, sky/nebula opacities, solar luminance,
// tone-mapping exposure, Kerr look) from this frozen object instead of
// subscribing to the store's visualProfile, so there is no per-profile branch on
// the render path. It is exactly the tokens the default "legacy-v9" profile
// resolved to before the candidate profiles were dropped from the scene, so the
// default view renders identically.
export const ATLAS_RENDER_STYLE: AtlasVisualRendererProfileV299 = resolveAtlasVisualProfileV299("legacy-v9");
