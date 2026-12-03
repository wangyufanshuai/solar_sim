export const ATLAS_PROXY_CONTRACT_VERSION_V562 = "v562-proxy-semantic-contract" as const;

export type AtlasProxyPathDecisionV562 = "next" | "redirect-root";
export type AtlasProxyDeliveryProfileV562 = "standalone-full" | "vercel-lite" | "local-shadow";

export const ATLAS_PROXY_SEMANTIC_CASES_V562 = Object.freeze([
  { id: "root", method: "GET", pathname: "/", decision: "next" },
  { id: "downloads", method: "GET", pathname: "/downloads", decision: "next" },
  { id: "relativity-lab", method: "GET", pathname: "/lab", decision: "next" },
  { id: "flight-view", method: "GET", pathname: "/flight", decision: "next" },
  { id: "flight-launch-windows", method: "GET", pathname: "/flight/windows", decision: "next" },
  { id: "flight-relativistic", method: "GET", pathname: "/flight/relativistic", decision: "next" },
  { id: "flight-gr-deflection", method: "GET", pathname: "/flight/gr", decision: "next" },
  { id: "flight-earth-moon", method: "GET", pathname: "/flight/earth-moon", decision: "next" },
  { id: "flight-mars", method: "GET", pathname: "/flight/mars", decision: "next" },
  { id: "flight-mission", method: "GET", pathname: "/flight/mission", decision: "next" },
  { id: "flight-jwst", method: "GET", pathname: "/flight/jwst", decision: "next" },
  { id: "flight-deep-space", method: "GET", pathname: "/flight/deep-space", decision: "next" },
  { id: "fiction-hourglass", method: "GET", pathname: "/fiction/hourglass", decision: "next" },
  { id: "fiction-signals", method: "GET", pathname: "/fiction/signals", decision: "next" },
  { id: "fiction-agents", method: "GET", pathname: "/fiction/agents", decision: "next" },
  { id: "fiction-timeline", method: "GET", pathname: "/fiction/timeline", decision: "next" },
  { id: "api", method: "GET", pathname: "/api/atlas/current", decision: "next" },
  { id: "next-assets", method: "GET", pathname: "/_next/static/chunk.js", decision: "next" },
  { id: "textures", method: "GET", pathname: "/textures/ktx2/earth.ktx2", decision: "next" },
  { id: "favicon", method: "GET", pathname: "/favicon.ico", decision: "next" },
  { id: "public-file", method: "GET", pathname: "/manifest.json", decision: "next" },
  { id: "post", method: "POST", pathname: "/mission", decision: "next" },
  { id: "local-shadow", method: "GET", pathname: "/local-shadow-v562", deliveryProfile: "local-shadow", decision: "next" },
  { id: "local-shadow-closed", method: "GET", pathname: "/local-shadow-v562", deliveryProfile: "standalone-full", decision: "redirect-root" },
  { id: "local-shadow-v587", method: "GET", pathname: "/local-shadow-v587", deliveryProfile: "local-shadow", decision: "next" },
  { id: "local-shadow-v587-closed", method: "GET", pathname: "/local-shadow-v587", deliveryProfile: "standalone-full", decision: "redirect-root" },
  { id: "local-shadow-v588", method: "GET", pathname: "/local-shadow-v588", deliveryProfile: "local-shadow", decision: "next" },
  { id: "local-shadow-v588-closed", method: "GET", pathname: "/local-shadow-v588", deliveryProfile: "standalone-full", decision: "redirect-root" },
  { id: "spa-path", method: "GET", pathname: "/mission/earth", decision: "redirect-root" },
] as const);

export function classifyAtlasProxyPathV562(
  method: string,
  pathname: string,
  deliveryProfile: AtlasProxyDeliveryProfileV562 = "standalone-full",
): AtlasProxyPathDecisionV562 {
  if (method !== "GET" && method !== "HEAD") return "next";
  if (deliveryProfile === "local-shadow" && /^\/local-shadow-v\d+(?:\/|$)/.test(pathname)) return "next";
  if (pathname === "/" || pathname === "/downloads" || pathname === "/lab" || pathname === "/flight" || pathname === "/flight/windows" || pathname === "/flight/relativistic" || pathname === "/flight/gr" || pathname === "/flight/earth-moon" || pathname === "/flight/mars" || pathname === "/flight/mission" || pathname === "/flight/jwst" || pathname === "/flight/deep-space" || pathname === "/fiction/hourglass" || pathname === "/fiction/signals" || pathname === "/fiction/agents" || pathname === "/fiction/timeline" || pathname.startsWith("/api/") || pathname.startsWith("/_next") || pathname.startsWith("/textures") || pathname === "/favicon.ico" || /\.[a-zA-Z0-9]{1,10}$/.test(pathname)) return "next";
  return "redirect-root";
}

export const ATLAS_PROXY_AUTHORITY_BOUNDARY_V562 = Object.freeze({
  version: ATLAS_PROXY_CONTRACT_VERSION_V562,
  canonicalRuntimeEntry: "proxy.ts",
  middlewareShimAllowed: false,
  desktopAuthorizationBeforePathRouting: true,
  apiNeverSpaRedirected: true,
  nextAssetsNeverSpaRedirected: true,
  publicFilesNeverSpaRedirected: true,
  localShadowRoutesRequireLocalShadowProfile: true,
});
