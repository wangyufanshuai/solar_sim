import { sha256Hex } from "../astro/sha256";
import { MAX_GP_JSON_BYTES, parseGpJsonCatalog, type GpJsonCatalog } from "./gpJsonImport";

export interface GpJsonSnapshotManifest {
  readonly format: "GP-JSON";
  readonly sourceFormat: "GP-JSON" | "TLE";
  readonly sourceUrl: string;
  readonly retrievedAt: string;
  readonly revision: string;
  readonly fileName: string;
  readonly byteLength: number;
  readonly sha256: string;
  readonly recordCount: number;
  readonly catalogIdMin: string;
  readonly catalogIdMax: string;
  readonly epochStartTdbSeconds: number;
  readonly epochEndTdbSeconds: number;
}

function summarize(catalog: GpJsonCatalog) {
  let minId = Infinity, maxId = -Infinity;
  let epochStartTdbSeconds = Infinity, epochEndTdbSeconds = -Infinity;
  for (const record of catalog.records) {
    const id = Number(record.catalogId);
    const epoch = record.epochTdb.secondsSinceJ2000;
    minId = Math.min(id, minId);
    maxId = Math.max(id, maxId);
    epochStartTdbSeconds = Math.min(epoch, epochStartTdbSeconds);
    epochEndTdbSeconds = Math.max(epoch, epochEndTdbSeconds);
  }
  return {recordCount: catalog.records.length, catalogIdMin: String(minId), catalogIdMax: String(maxId), epochStartTdbSeconds, epochEndTdbSeconds};
}

export function parseGpJsonSnapshotManifest(value: unknown): GpJsonSnapshotManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new RangeError("GP snapshot manifest must be an object");
  const m = value as GpJsonSnapshotManifest;
  if (m.format !== "GP-JSON" || (m.sourceFormat !== "GP-JSON" && m.sourceFormat !== "TLE") ||
      typeof m.sourceUrl !== "string" || !/^https?:\/\//.test(m.sourceUrl) ||
      typeof m.retrievedAt !== "string" || !Number.isFinite(Date.parse(m.retrievedAt)) ||
      typeof m.revision !== "string" || !m.revision.trim() ||
      typeof m.fileName !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(m.fileName) || m.fileName === "manifest.json" ||
      !Number.isSafeInteger(m.byteLength) || m.byteLength <= 0 || m.byteLength > MAX_GP_JSON_BYTES ||
      typeof m.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(m.sha256) ||
      !Number.isSafeInteger(m.recordCount) || m.recordCount <= 0 ||
      typeof m.catalogIdMin !== "string" || !/^[1-9]\d{0,8}$/.test(m.catalogIdMin) ||
      typeof m.catalogIdMax !== "string" || !/^[1-9]\d{0,8}$/.test(m.catalogIdMax) ||
      Number(m.catalogIdMin) > Number(m.catalogIdMax) ||
      !Number.isFinite(m.epochStartTdbSeconds) || !Number.isFinite(m.epochEndTdbSeconds) ||
      m.epochStartTdbSeconds > m.epochEndTdbSeconds) throw new RangeError("Invalid GP snapshot manifest");
  return Object.freeze({...m});
}

export function createGpJsonSnapshotManifest(
  catalog: GpJsonCatalog, fields: Omit<GpJsonSnapshotManifest, "format" | keyof ReturnType<typeof summarize>>,
): GpJsonSnapshotManifest {
  return parseGpJsonSnapshotManifest({...fields, format: "GP-JSON", ...summarize(catalog)});
}

/** Pin raw bytes before decoding and verify the manifest describes the decoded snapshot. */
export async function validateGpJsonSnapshot(bytes: ArrayBuffer, input: unknown): Promise<GpJsonCatalog> {
  const manifest = parseGpJsonSnapshotManifest(input);
  if (bytes.byteLength !== manifest.byteLength) throw new RangeError("GP snapshot size mismatch");
  if (await sha256Hex(bytes) !== manifest.sha256.toLowerCase()) throw new Error("GP snapshot SHA-256 mismatch");
  const catalog = parseGpJsonCatalog(new TextDecoder("utf-8", {fatal: true}).decode(bytes), manifest.sourceUrl);
  const summary = summarize(catalog);
  for (const key of Object.keys(summary) as (keyof typeof summary)[]) {
    if (summary[key] !== manifest[key]) throw new RangeError(`GP snapshot ${key} mismatch`);
  }
  return catalog;
}
