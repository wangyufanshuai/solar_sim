import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parseGpJsonSnapshotManifest } from "../../../../lib/flight/gpCatalogAsset";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: {params: Promise<{file: string}>}) {
  const directory = process.env.SOLAR_SIM_GP_CATALOG_DIR?.trim();
  const productionEnabled = process.env.SOLAR_SIM_SERVE_GP_CATALOG === "1";
  if ((process.env.NODE_ENV !== "development" && !productionEnabled) || !directory) {
    return new Response(null, {status: 404});
  }
  const {file} = await context.params;

  try {
    const manifestText = await readFile(join(directory, "manifest.json"), "utf8");
    const manifest = parseGpJsonSnapshotManifest(JSON.parse(manifestText));
    if (file === "manifest.json") {
      return Response.json(manifest, {headers: {"Cache-Control": "no-cache"}});
    }
    if (file !== manifest.fileName) return new Response(null, {status: 404});
    const path = join(directory, manifest.fileName);
    if ((await stat(path)).size !== manifest.byteLength) return new Response(null, {status: 404});
    const bytes = await readFile(path);
    if (bytes.byteLength !== manifest.byteLength) return new Response(null, {status: 404});
    return new Response(new Uint8Array(bytes), {headers: {
      "Content-Type": "application/json",
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    }});
  } catch {
    return new Response(null, {status: 404});
  }
}
