"use client";

import { useSyncExternalStore } from "react";

/**
 * Developer-only UI (visual A/B profiles, rights review, performance
 * lifecycle, governance status lines) is hidden from public visitors.
 *
 * Resolution order:
 *   1. URL `?dev` (any value except `0` turns it on, `?dev=0` off); the
 *      choice is stored in localStorage `atlas-dev` so it survives navigation;
 *   2. a stored `atlas-dev` of `1` / `0`;
 *   3. default: on under `next dev`, off in production builds.
 */
const STORAGE_KEY = "atlas-dev";

function readDevMode(): boolean {
  const devBuild = process.env.NODE_ENV !== "production";
  if (typeof window === "undefined") return devBuild;
  try {
    const param = new URLSearchParams(window.location.search).get("dev");
    if (param !== null) {
      const on = param !== "0";
      if (on) window.localStorage.setItem(STORAGE_KEY, "1");
      else window.localStorage.setItem(STORAGE_KEY, "0");
      return on;
    }
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === "1") return true;
    if (stored === "0") return false;
  } catch {
    // Storage unavailable (privacy mode): fall through to the build default.
  }
  return devBuild;
}

let cached: boolean | null = null;

export function isAtlasDevMode(): boolean {
  if (cached === null) cached = readDevMode();
  return cached;
}

const subscribe = () => () => {};

export function useAtlasDevMode(): boolean {
  return useSyncExternalStore(subscribe, isAtlasDevMode, () => process.env.NODE_ENV !== "production");
}
