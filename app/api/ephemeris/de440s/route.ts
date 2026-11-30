/**
 * Roadmap F2 / C3: serves the DE440s SPK kernel to /flight, read from the data directory outside
 * the repository (`SOLAR_SIM_EPHEMERIS_DIR`, see docs/handoff/f2-de440.md).
 *
 * Development route. In a production build it answers 404 unless `SOLAR_SIM_SERVE_EPHEMERIS=1`:
 * how the 32.7 MB kernel reaches the deployed site (whole file, per-window slices, CDN) is a
 * deployment decision for the Codex line. Without the directory or the file it answers 404 and
 * /flight falls back to the provisional ephemeris (and says so).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const dynamic = "force-dynamic";

const FILE = "de440s.bsp";

export async function GET() {
  const dir = process.env.SOLAR_SIM_EPHEMERIS_DIR?.trim();
  if (process.env.NODE_ENV === "production" && process.env.SOLAR_SIM_SERVE_EPHEMERIS !== "1") {
    return Response.json({ error: "ephemeris kernel is not served in production builds" }, { status: 404 });
  }
  if (!dir) return Response.json({ error: "SOLAR_SIM_EPHEMERIS_DIR is not set" }, { status: 404 });
  let bytes: Buffer;
  try {
    bytes = await readFile(join(dir, FILE));
  } catch {
    return Response.json({ error: `${FILE} not found in SOLAR_SIM_EPHEMERIS_DIR` }, { status: 404 });
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
