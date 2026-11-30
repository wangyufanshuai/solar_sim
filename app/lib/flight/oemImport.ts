import { XMLParser, XMLValidator } from "fast-xml-parser";
import { bodyIdForNaif, naifIdForBody } from "../astro/bodyCatalog";
import type { ReferenceCenter } from "../astro/contract";
import { importEpoch, type ImportTimeSystem } from "./importTime";
import { finiteVector, validateImportedEphemeris, type ImportFrame, type ImportedEphemeris, type ImportedSegment, type ImportedState } from "./importedEphemeris";

type Metadata = Record<string, string>;
type RawSegment = { metadata: Metadata; states: string[][] };
const FRAMES = new Set<ImportFrame>(["ICRF", "EME2000", "ECLIPJ2000", "TEME"]);
const SYSTEMS = new Set(["UTC", "TAI", "TT", "TDB"]);
const HEADER_KEYS = new Set(["CCSDS_OEM_VERS", "CREATION_DATE", "ORIGINATOR", "MESSAGE_ID", "CLASSIFICATION"]);
const META_KEYS = new Set(["OBJECT_NAME", "OBJECT_ID", "CENTER_NAME", "REF_FRAME", "REF_FRAME_EPOCH", "TIME_SYSTEM", "START_TIME", "STOP_TIME", "USEABLE_START_TIME", "USEABLE_STOP_TIME", "INTERPOLATION", "INTERPOLATION_DEGREE"]);

/** A named planet and its system barycentre remain distinct. Unknown centres are rejected. */
export function importCenter(name: string): ReferenceCenter {
  const normalized = name.trim().toLowerCase().replaceAll("_", " ").replaceAll(/\s+/g, " ");
  if (["ssb", "solar system barycenter", "solar system barycentre"].includes(normalized)) return "SSB";
  const aliases: Record<string, string> = { "earth moon barycenter": "earth-moon-barycenter", "earth-moon barycenter": "earth-moon-barycenter" };
  const candidate = aliases[normalized] ?? normalized.replace(/ barycent(?:er|re)$/, "-barycenter");
  const id = naifIdForBody(candidate);
  return id === 0 ? "SSB" : { bodyId: bodyIdForNaif(id) ?? `naif:${id}` };
}

function parseKvn(text: string): { header: Metadata; segments: RawSegment[]; comments: string[] } {
  const header: Metadata = {}, segments: RawSegment[] = [];
  const comments: string[] = [];
  let mode: "header" | "metadata" | "data" = "header";
  let segment: RawSegment | undefined;
  for (const [index, raw] of text.replace(/^\uFEFF/, "").split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    if (/^COMMENT(?:\s|$)/.test(line)) { comments.push(line.replace(/^COMMENT\s*/, "")); continue; }
    if (line === "META_START") {
      if (mode === "metadata") throw new RangeError("Nested OEM metadata");
      segment = { metadata: {}, states: [] }; segments.push(segment); mode = "metadata"; continue;
    }
    if (line === "META_STOP") {
      if (mode !== "metadata") throw new RangeError("Unexpected META_STOP");
      mode = "data"; continue;
    }
    // Covariance support is explicit: dropping it silently would imply uncertainty was retained.
    if (line === "COVARIANCE_START") throw new RangeError("OEM covariance blocks are not supported by this importer");
    if (mode === "data") {
      if (line.includes("=")) throw new RangeError(`Unexpected assignment in OEM data at line ${index + 1}`);
      segment!.states.push(line.split(/\s+/));
      continue;
    }
    const assignment = /^([A-Z][A-Z0-9_]*)\s*=\s*(.+)$/.exec(line);
    if (!assignment) throw new RangeError(`Invalid OEM assignment at line ${index + 1}`);
    const key = assignment[1]!, destination = mode === "header" ? header : segment!.metadata;
    if (!(mode === "header" ? HEADER_KEYS : META_KEYS).has(key)) throw new RangeError(`Unsupported OEM keyword ${key}`);
    if (Object.hasOwn(destination, key)) throw new RangeError(`Duplicate OEM keyword ${key}`);
    destination[key] = assignment[2]!.trim();
  }
  if (mode === "metadata") throw new RangeError("Unclosed OEM metadata");
  return { header, segments, comments };
}

function parseXml(text: string): { header: Metadata; segments: RawSegment[]; comments: string[] } {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new RangeError("OEM XML external declarations are not supported");
  if (XMLValidator.validate(text) !== true) throw new RangeError("Invalid OEM XML");
  const xml = new XMLParser({ ignoreAttributes: false, parseTagValue: false, trimValues: true }).parse(text);
  const root = xml.oem ?? xml.ndm?.oem;
  const comments: string[] = [];
  if (!root || !root.header || !root.body) throw new RangeError("Expected a single OEM XML message");
  const scalar = (value: unknown): string => {
    if (typeof value !== "string") throw new RangeError("Expected a scalar OEM field");
    return value;
  };
  const metadata = (value: Record<string, unknown>, keys: Set<string>): Metadata => {
    const result: Metadata = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === "COMMENT") {
        for (const comment of Array.isArray(item) ? item : [item]) comments.push(scalar(comment));
        continue;
      }
      if (!keys.has(key)) throw new RangeError(`Unsupported OEM XML field ${key}`);
      result[key] = scalar(item);
    }
    return result;
  };
  const header = metadata(root.header, HEADER_KEYS);
  header.CCSDS_OEM_VERS = scalar(root["@_version"]);
  const array = (value: unknown): unknown[] => value === undefined ? [] : Array.isArray(value) ? value : [value];
  const segments = array(root.body.segment).map((item): RawSegment => {
    const segment = item as { metadata: Record<string, unknown>; data: Record<string, unknown> };
    if (!segment.metadata || !segment.data) throw new RangeError("OEM XML segment requires metadata and data");
    for (const comment of array(segment.data.COMMENT)) comments.push(scalar(comment));
    if (Object.keys(segment.data).some(key => !["COMMENT", "stateVector"].includes(key))) throw new RangeError("Unsupported OEM XML data block");
    const states = array(segment.data.stateVector).map(item => {
      const state = item as Record<string, unknown>;
      const fields = ["EPOCH", "X", "Y", "Z", "X_DOT", "Y_DOT", "Z_DOT"];
      const acceleration = ["X_DDOT", "Y_DDOT", "Z_DDOT"];
      if (acceleration.some(key => key in state)) fields.push(...acceleration);
      if (Object.keys(state).some(key => !fields.includes(key))) throw new RangeError("Unsupported OEM state field");
      return fields.map(key => {
        const value = state[key];
        if (value && typeof value === "object" && !Array.isArray(value)) {
          const field = value as Record<string, unknown>;
          const expected = key.endsWith("DDOT") ? "km/s**2" : key.endsWith("DOT") ? "km/s" : "km";
          if (field["@_units"] !== expected) throw new RangeError(`OEM ${key} requires ${expected}`);
          return scalar(field["#text"]);
        }
        return scalar(value);
      });
    });
    return { metadata: metadata(segment.metadata, META_KEYS), states };
  });
  return { header, segments, comments };
}

/** Strict CCSDS OEM 2/3 KVN or XML subset: geometric Cartesian states, km and km/s. */
export function importOem(text: string, sourceReference: string): ImportedEphemeris {
  if (text.length > 128 * 1024 * 1024) throw new RangeError("OEM exceeds input size limit");
  const raw = text.trimStart().startsWith("<") ? parseXml(text) : parseKvn(text);
  if (!["2.0", "3.0"].includes(raw.header.CCSDS_OEM_VERS!)) throw new RangeError("Unsupported OEM version");
  if (!raw.header.CREATION_DATE || !raw.header.ORIGINATOR) throw new RangeError("OEM header requires creation date and originator");
  importEpoch(raw.header.CREATION_DATE, "UTC");
  let craftId: string | undefined, name: string | undefined;
  const segments = raw.segments.map(({ metadata: m, states: rows }): ImportedSegment => {
    for (const key of ["OBJECT_NAME", "OBJECT_ID", "CENTER_NAME", "REF_FRAME", "TIME_SYSTEM", "START_TIME", "STOP_TIME"]) {
      if (!m[key]) throw new RangeError(`OEM metadata requires ${key}`);
    }
    if (craftId && craftId !== m.OBJECT_ID) throw new RangeError("OEM segments must refer to one object");
    craftId = m.OBJECT_ID; name = m.OBJECT_NAME;
    const frame = m.REF_FRAME as ImportFrame, timeSystem = m.TIME_SYSTEM as ImportTimeSystem;
    if (!FRAMES.has(frame) || !SYSTEMS.has(timeSystem)) throw new RangeError("Unsupported OEM frame or time system");
    if (m.REF_FRAME_EPOCH) throw new RangeError("OEM REF_FRAME_EPOCH requires an explicit frame adapter");
    const start = importEpoch(m.START_TIME!, timeSystem), end = importEpoch(m.STOP_TIME!, timeSystem);
    const usableStart = importEpoch(m.USEABLE_START_TIME ?? m.START_TIME!, timeSystem);
    const usableEnd = importEpoch(m.USEABLE_STOP_TIME ?? m.STOP_TIME!, timeSystem);
    const states = rows.map((row): ImportedState => {
      if (row.length !== 7 && row.length !== 10) throw new RangeError("OEM state requires epoch and 6 or 9 numbers");
      const values = row.slice(1).map(value => {
        if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eEdD][+-]?\d+)?$/.test(value)) throw new RangeError("Invalid OEM numeric field");
        return Number(value.replace(/[dD]/, "e"));
      });
      return { tdb: importEpoch(row[0]!, timeSystem), posKm: finiteVector(values.slice(0, 3), "OEM position"),
        velKmPerSec: finiteVector(values.slice(3, 6), "OEM velocity"),
        ...(values.length === 9 ? { accelerationKmPerSec2: finiteVector(values.slice(6), "OEM acceleration") } : {}) };
    });
    if (!states.length || states[0]!.tdb.secondsSinceJ2000 !== start.secondsSinceJ2000 ||
        states.at(-1)!.tdb.secondsSinceJ2000 !== end.secondsSinceJ2000) throw new RangeError("OEM START/STOP do not match first/last state epochs");
    if (m.INTERPOLATION_DEGREE && (!/^\d+$/.test(m.INTERPOLATION_DEGREE) || Number(m.INTERPOLATION_DEGREE) < 1)) throw new RangeError("Invalid interpolation degree");
    return { frame, timeSystem, center: importCenter(m.CENTER_NAME!), states, usableStart, usableEnd,
      ...(m.INTERPOLATION ? { interpolation: { method: m.INTERPOLATION, ...(m.INTERPOLATION_DEGREE ? { degree: Number(m.INTERPOLATION_DEGREE) } : {}) } } : {}) };
  });
  return validateImportedEphemeris({ craftId: craftId ?? "", name: name ?? "", source: "OEM", sourceReference, segments,
    comments: raw.comments, notes: ["Source states are retained without interpolation or joining segment gaps. Covariances and unsupported frames require separate adapters."] });
}
