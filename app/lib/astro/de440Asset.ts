import { createDe440WorkerService, type De440WorkerService } from "./de440WorkerService";

import { sha256Hex, type Sha256Subtle } from "./sha256";

export { sha256Hex, type Sha256Subtle } from "./sha256";

export interface De440AssetManifest {
  readonly source: "DE440";
  readonly fileName: "de440s.bsp";
  readonly url: string;
  readonly revision: string;
  readonly byteLength: number;
  readonly sha256: string;
  readonly coverageStartTdbSeconds: number;
  readonly coverageEndTdbSeconds: number;
  readonly orientationSource: "PCK00011-text";
  readonly orientationRevision: "PCK00011";
}

export const DE440S_METADATA = Object.freeze({
  source: "DE440" as const,
  fileName: "de440s.bsp" as const,
  revision: "de440s-2020-12-21" as const,
  byteLength: 32_726_016,
  sha256: "c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2",
  coverageStartTdbSeconds: -4_734_072_000,
  coverageEndTdbSeconds: 4_735_368_000,
  orientationSource: "PCK00011-text" as const,
  orientationRevision: "PCK00011" as const,
});

export function de440Manifest(url: string): De440AssetManifest {
  if (!url) throw new RangeError("DE440 asset URL is required");
  return Object.freeze({ ...DE440S_METADATA, url });
}

export async function loadDe440Asset(
  manifest: De440AssetManifest,
  fetcher: typeof fetch = fetch,
  subtle: Sha256Subtle | undefined = globalThis.crypto?.subtle as Sha256Subtle | undefined,
): Promise<ArrayBuffer> {
  if (!manifest.url) throw new RangeError("DE440 asset URL is required");
  const response = await fetcher(manifest.url, { cache: "force-cache" });
  if (!response.ok) throw new Error(`DE440 asset request failed: ${response.status} ${response.statusText}`);
  const bytes = await response.arrayBuffer();
  const contentEncoding = response.headers.get("content-encoding");
  const contentLength = response.headers.get("content-length");
  if (!contentEncoding && contentLength && Number(contentLength) !== manifest.byteLength) {
    throw new RangeError(`DE440 asset Content-Length ${contentLength} does not match ${manifest.byteLength}`);
  }
  if (bytes.byteLength !== manifest.byteLength) {
    throw new RangeError(`DE440 asset size ${bytes.byteLength} does not match ${manifest.byteLength}`);
  }
  const actual = await sha256Hex(bytes, subtle);
  if (actual !== manifest.sha256.toLowerCase()) {
    throw new Error(`DE440 asset SHA-256 mismatch: expected ${manifest.sha256}, received ${actual}`);
  }
  return bytes;
}

export async function createDe440WorkerServiceFromManifest(
  manifest: De440AssetManifest,
  options: { readonly fetcher?: typeof fetch; readonly subtle?: Sha256Subtle } = {},
): Promise<De440WorkerService> {
  const bytes = await loadDe440Asset(manifest, options.fetcher, options.subtle);
  return createDe440WorkerService(bytes, manifest.revision);
}
