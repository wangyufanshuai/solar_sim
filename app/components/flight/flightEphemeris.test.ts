import { existsSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { DE440S_METADATA } from "../../lib/astro/de440Asset";
import { createDe440EphemerisService } from "../../lib/astro/de440Ephemeris";
import { parseDe440Kernel } from "../../lib/astro/de440Spk";
import {
  de440FailureText,
  de440sRequest,
  getDe440LoadState,
  isBarycenterProxy,
  prepareFlightEphemeris,
  resetDe440LoadForTests,
  subscribeDe440Load,
  withBarycenterProxies,
  type De440LoadDeps,
  type De440LoadState,
} from "./flightEphemeris";
import { PROVISIONAL_BODIES } from "./provisionalEphemerisService";

const KERNEL_PATH = `${process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris"}/de440s.bsp`;

/** in-process service instead of the module worker (Node has no Worker) */
const inProcess: De440LoadDeps["createService"] = (bytes, revision) => createDe440EphemerisService(parseDe440Kernel(bytes), { revision });

/** a fetcher serving `bytes` as a stream of 1 MiB chunks */
function serving(bytes: Uint8Array): typeof fetch {
  return async () => {
    const CHUNK = 1 << 20;
    let at = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(ctl) {
        if (at >= bytes.byteLength) return ctl.close();
        ctl.enqueue(bytes.subarray(at, Math.min(at + CHUNK, bytes.byteLength)));
        at += CHUNK;
      },
    });
    return new Response(body, { status: 200, headers: { "content-length": String(bytes.byteLength) } });
  };
}

/** every state the store passes through while `run` executes */
async function phases(run: () => Promise<unknown>): Promise<De440LoadState[]> {
  const seen: De440LoadState[] = [];
  const off = subscribeDe440Load(() => seen.push(getDe440LoadState()));
  try { await run(); await Promise.resolve(); } finally { off(); }
  return seen;
}

const REQUEST = {
  start: { scale: "TDB" as const, secondsSinceJ2000: -86400 },
  end: { scale: "TDB" as const, secondsSinceJ2000: 86400 },
  bodyIds: [...PROVISIONAL_BODIES],
  frame: "ECLIPJ2000" as const,
  center: { bodyId: "earth" },
};

describe("flight ephemeris", () => {
  beforeEach(() => resetDe440LoadForTests());

  it("de440s barycentre proxies: Mars outward, not the Sun, inner planets, Earth or Moon", () => {
    expect(["sun", "mercury", "venus", "earth", "moon"].map(isBarycenterProxy)).toEqual([false, false, false, false, false]);
    expect(["mars", "jupiter", "saturn", "uranus", "neptune"].map(isBarycenterProxy)).toEqual([true, true, true, true, true]);
  });

  it("de440s window over the scene bodies: barycentre targets, addressed with scene IDs", async () => {
    if (!existsSync(KERNEL_PATH)) return;
    const inner = await createDe440EphemerisService(parseDe440Kernel(readFileSync(KERNEL_PATH))).prepareWindow(de440sRequest(REQUEST));
    const ev = withBarycenterProxies(inner, REQUEST.bodyIds);
    expect(ev.window.bodyIds).toEqual(REQUEST.bodyIds);
    const t = { scale: "TDB" as const, secondsSinceJ2000: 0 };
    const states = ev.bodyStates(REQUEST.bodyIds, t, "ECLIPJ2000", { bodyId: "earth" });
    expect(states.every((s) => s.posKm.every(Number.isFinite))).toBe(true);
    // Jupiter's barycentre is within ~1e3 km of Jupiter's centre; Earth–Jupiter distance at J2000 ≈ 4.62 AU
    const j = ev.bodyState("jupiter", t, "ECLIPJ2000", { bodyId: "earth" }).posKm;
    expect(Math.hypot(...j) / 149_597_870.7).toBeCloseTo(4.62, 1);
  });

  it("falls back to the provisional evaluator, with the reason, when the kernel cannot be fetched", async () => {
    const r = await prepareFlightEphemeris(REQUEST, "http://127.0.0.1:9/no-kernel");
    expect(r.de440).toBe(false);
    expect(r.fallbackReason).toBeTruthy();
    expect(r.evaluator.window.source).not.toBe("DE440");
    expect(Math.hypot(...r.evaluator.bodyState("moon", REQUEST.start, "ECLIPJ2000", { bodyId: "earth" }).posKm)).toBeGreaterThan(350_000);
    expect(getDe440LoadState().phase).toBe("failed");
  });

  it("verified kernel: download progress, verify, start, ready; positions from DE440", async () => {
    if (!existsSync(KERNEL_PATH)) return;
    const bytes = new Uint8Array(readFileSync(KERNEL_PATH));
    let r: Awaited<ReturnType<typeof prepareFlightEphemeris>> | undefined;
    const seen = await phases(async () => {
      r = await prepareFlightEphemeris(REQUEST, "https://cdn.example/de440s.bsp", { fetcher: serving(bytes), createService: inProcess });
    });
    expect(r!.de440).toBe(true);
    expect(r!.evaluator.window.revision).toBe(DE440S_METADATA.revision);
    const order = seen.map((s) => s.phase).filter((p, i, a) => p !== a[i - 1]);
    expect(order).toEqual(["downloading", "verifying", "starting", "ready"]);
    const dl = seen.filter((s): s is Extract<De440LoadState, { phase: "downloading" }> => s.phase === "downloading");
    expect(dl.at(-1)!.loadedBytes).toBe(DE440S_METADATA.byteLength);
    expect(dl.every((s, i) => i === 0 || s.loadedBytes >= dl[i - 1]!.loadedBytes)).toBe(true);
    const j = r!.evaluator.bodyState("jupiter", { scale: "TDB", secondsSinceJ2000: 0 }, "ECLIPJ2000", { bodyId: "earth" }).posKm;
    expect(Math.hypot(...j) / 149_597_870.7).toBeCloseTo(4.62, 1);
  });

  it("hash mismatch: right length, wrong bytes -> failed with the SHA-256 reason, provisional kept", async () => {
    const wrong = new Uint8Array(DE440S_METADATA.byteLength);
    const r = await prepareFlightEphemeris(REQUEST, "https://cdn.example/de440s.bsp", { fetcher: serving(wrong), createService: inProcess });
    expect(r.de440).toBe(false);
    expect(r.fallbackReason).toMatch(/SHA-256 mismatch/);
    const st = getDe440LoadState();
    expect(st.phase === "failed" && st.reason).toMatch(/SHA-256 mismatch/);
  });

  it("HTTP error: the dev route's JSON reason reaches the banner text", async () => {
    const fetcher: typeof fetch = async () => Response.json({ error: "SOLAR_SIM_EPHEMERIS_DIR is not set" }, { status: 404 });
    const r = await prepareFlightEphemeris(REQUEST, "/api/ephemeris/de440s", { fetcher, createService: inProcess });
    expect(r.fallbackReason).toBe("DE440 asset request failed: 404 SOLAR_SIM_EPHEMERIS_DIR is not set");
  });

  it("a failed load is retried by the next request", async () => {
    if (!existsSync(KERNEL_PATH)) return;
    const down: typeof fetch = async () => new Response(null, { status: 503, statusText: "Service Unavailable" });
    expect((await prepareFlightEphemeris(REQUEST, "https://cdn.example/de440s.bsp", { fetcher: down, createService: inProcess })).de440).toBe(false);
    const bytes = new Uint8Array(readFileSync(KERNEL_PATH));
    expect((await prepareFlightEphemeris(REQUEST, "https://cdn.example/de440s.bsp", { fetcher: serving(bytes), createService: inProcess })).de440).toBe(true);
  });

  it("failure reasons are summarised in Chinese for the banner", () => {
    expect(de440FailureText("DE440 asset request failed: 404 SOLAR_SIM_EPHEMERIS_DIR is not set")).toBe("服务器返回 HTTP 404（SOLAR_SIM_EPHEMERIS_DIR is not set）");
    expect(de440FailureText("DE440 asset request failed: 503 ")).toBe("服务器返回 HTTP 503");
    expect(de440FailureText("DE440 asset SHA-256 mismatch: expected a, received b")).toMatch(/^文件内容与清单不符/);
    expect(de440FailureText("DE440 asset size 10 does not match 32726016")).toMatch(/^文件大小与清单不符/);
    expect(de440FailureText("Failed to fetch")).toMatch(/^网络请求失败/);
    expect(de440FailureText("something else")).toBe("something else");
  });

  it("?ephemeris=provisional skips the load", async () => {
    const r = await prepareFlightEphemeris(REQUEST, null);
    expect(r.de440).toBe(false);
    expect(getDe440LoadState().phase).toBe("idle");
  });
});
