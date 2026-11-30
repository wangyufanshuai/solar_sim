import { bodyIdForNaif } from "../astro/bodyCatalog";
import { importJulianTdb } from "./importTime";
import { finiteVector, validateImportedEphemeris, type ImportFrame, type ImportedEphemeris } from "./importedEphemeris";

const AU_KM = 149597870.7;

/** Horizons API JSON or text, VEC_TABLE=2 / CSV_FORMAT=YES, geometric TDB vectors only. */
export function importHorizons(input: string, sourceReference: string): ImportedEphemeris {
  if (input.length > 128 * 1024 * 1024) throw new RangeError("Horizons response exceeds input size limit");
  let text = input;
  if (input.trimStart().startsWith("{")) {
    const payload = JSON.parse(input) as { result?: unknown; error?: unknown };
    if (payload.error || typeof payload.result !== "string") throw new RangeError("Horizons API returned an error or no result");
    text = payload.result;
  }
  const start = text.indexOf("$$SOE"), end = text.indexOf("$$EOE");
  if (start < 0 || end <= start || text.indexOf("$$SOE", start + 5) >= 0 || text.indexOf("$$EOE", end + 5) >= 0) throw new RangeError("Expected exactly one Horizons vector table");
  const header = text.slice(0, start);
  const field = (key: string) => {
    const matches = [...header.matchAll(new RegExp(`^${key}\\s*:\\s*(.+)$`, "gm"))];
    if (matches.length !== 1) throw new RangeError(`Horizons header requires one ${key}`);
    return matches[0]![1]!.trim();
  };
  const identity = (key: string) => {
    const match = /^(.*?)\s+\((-?\d+)\)(?:\s+\{.*\})?$/.exec(field(key));
    if (!match || !Number.isSafeInteger(Number(match[2]))) throw new RangeError(`Invalid Horizons ${key}`);
    return { name: match[1]!.trim(), id: Number(match[2]) };
  };
  const target = identity("Target body name"), center = identity("Center body name");
  if (field("Center-site name") !== "BODY CENTER") throw new RangeError("Horizons topocentric vectors require a separate station adapter");
  if (field("Output type") !== "GEOMETRIC cartesian states" || !field("Output format").startsWith("2 (position and velocity)")) throw new RangeError("Horizons importer requires geometric position and velocity table 2");
  const frameName = field("Reference frame");
  const frame: ImportFrame = frameName === "ICRF" ? "ICRF" : frameName === "Ecliptic of J2000.0" ? "ECLIPJ2000" : (() => { throw new RangeError(`Unsupported Horizons frame: ${frameName}`); })();
  const units = field("Output units");
  const lengthFactor = units === "AU-D" ? AU_KM : units === "KM-S" || units === "KM-D" ? 1 : NaN;
  const velocityFactor = lengthFactor / (units === "KM-S" ? 1 : 86400);
  if (!Number.isFinite(lengthFactor)) throw new RangeError(`Unsupported Horizons units: ${units}`);
  const columnsLine = header.split(/\r?\n/).find(line => /^\s*JDTDB,/.test(line));
  if (!columnsLine || columnsLine.split(",").map(s => s.trim()).slice(2, 8).join(",") !== "X,Y,Z,VX,VY,VZ") throw new RangeError("Horizons requires TDB CSV columns X,Y,Z,VX,VY,VZ");
  const states = text.slice(start + 5, end).trim().split(/\r?\n/).map(line => {
    const values = line.split(",").map(value => value.trim());
    if (values.length !== 9 || values[8] !== "") throw new RangeError("Malformed Horizons CSV row");
    const numbers = values.slice(2, 8).map(value => {
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) throw new RangeError("Invalid Horizons numeric field");
      return Number(value);
    });
    return { tdb: importJulianTdb(values[0]!), posKm: finiteVector(numbers.slice(0, 3).map(value => value * lengthFactor), "Horizons position"),
      velKmPerSec: finiteVector(numbers.slice(3, 6).map(value => value * velocityFactor), "Horizons velocity") };
  });
  return validateImportedEphemeris({ craftId: `naif:${target.id}`, name: target.name, source: "Horizons", sourceReference,
    segments: [{ frame, center: center.id === 0 ? "SSB" : { bodyId: bodyIdForNaif(center.id) ?? `naif:${center.id}` },
      timeSystem: "TDB", states, usableStart: states[0]!.tdb, usableEnd: states.at(-1)!.tdb }],
    notes: ["Geometric source states. Horizons does not supply mass, thrust, spacecraft attitude or maneuver events in vector table 2."] });
}
