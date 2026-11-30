import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import { de440Manifest, loadDe440Asset, sha256Hex, type Sha256Subtle } from "./de440Asset";

const bytes = new TextEncoder().encode("DE440 test payload").buffer;

function response(payload: ArrayBuffer, init: { status?: number; length?: number; encoding?: string } = {}): Response {
  const headers = new Headers();
  if (init.length !== undefined) headers.set("content-length", String(init.length));
  if (init.encoding) headers.set("content-encoding", init.encoding);
  return new Response(payload, { status: init.status ?? 200, headers });
}

describe("DE440 production asset loader", () => {
  it("computes a manifest hash and loads an uncompressed asset with cache mode", async () => {
    const sha256 = await sha256Hex(bytes, (webcrypto.subtle as unknown as Sha256Subtle));
    const manifest = { ...de440Manifest("https://cdn.example.invalid/de440s.bsp"), byteLength: bytes.byteLength, sha256 };
    let requested: { url: string; cache?: RequestCache } | undefined;
    const loaded = await loadDe440Asset(manifest, async (url, init) => {
      requested = { url: String(url), cache: init?.cache };
      return response(bytes, { length: bytes.byteLength });
    }, (webcrypto.subtle as unknown as Sha256Subtle));
    expect(new Uint8Array(loaded)).toEqual(new Uint8Array(bytes));
    expect(requested).toEqual({ url: manifest.url, cache: "force-cache" });
  });

  it("accepts a compressed transport length and still verifies the decoded bytes", async () => {
    const sha256 = await sha256Hex(bytes, (webcrypto.subtle as unknown as Sha256Subtle));
    const manifest = { ...de440Manifest("https://cdn.example.invalid/de440s.bsp"), byteLength: bytes.byteLength, sha256 };
    await expect(loadDe440Asset(manifest, async () => response(bytes, { length: 7, encoding: "gzip" }), (webcrypto.subtle as unknown as Sha256Subtle))).resolves.toBeInstanceOf(ArrayBuffer);
  });

  it("rejects bad status, size and digest", async () => {
    const sha256 = await sha256Hex(bytes, (webcrypto.subtle as unknown as Sha256Subtle));
    const manifest = { ...de440Manifest("https://cdn.example.invalid/de440s.bsp"), byteLength: bytes.byteLength, sha256 };
    await expect(loadDe440Asset(manifest, async () => response(bytes, { status: 503 }), (webcrypto.subtle as unknown as Sha256Subtle))).rejects.toThrow("503");
    await expect(loadDe440Asset(manifest, async () => response(bytes.slice(0, 2)), (webcrypto.subtle as unknown as Sha256Subtle))).rejects.toThrow("size");
    await expect(loadDe440Asset({ ...manifest, sha256: "0".repeat(64) }, async () => response(bytes), (webcrypto.subtle as unknown as Sha256Subtle))).rejects.toThrow("SHA-256");
  });
});
