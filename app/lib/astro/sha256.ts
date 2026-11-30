export interface Sha256Subtle {
  digest(algorithm: "SHA-256", data: ArrayBuffer): Promise<ArrayBuffer>;
}

export async function sha256Hex(bytes: ArrayBuffer, subtle: Sha256Subtle | undefined = globalThis.crypto?.subtle as Sha256Subtle | undefined): Promise<string> {
  if (!subtle) throw new Error("Web Crypto SHA-256 is unavailable");
  const digest = await subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}
