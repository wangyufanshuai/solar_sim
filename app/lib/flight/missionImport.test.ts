import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fromTdb, timeScales } from "../astro/timeScales";
import type { TdbTime } from "../astro/contract";
import { importCalendarFixture } from "./missionImportTestSupport";
import { importEpoch, importJulianTdb, parseCalendarEpoch } from "./importTime";
import { sampleImportedSegment, validateImportedEphemeris } from "./importedEphemeris";
import { importCenter, importOem } from "./oemImport";
import { importHorizons } from "./horizonsImport";
import { importTle, parseTleCatalog } from "./tleImport";

const tdb = (secondsSinceJ2000: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000 });
const load = (name: string) => readFileSync(`scripts/fixtures/${name}`, "utf8");
const oemText = load("iss-oem-excerpt.txt"), oemXml = load("iss-oem-excerpt.xml");
const vanguard = load("sgp4-vallado.tle").split(/\r?\n/).filter(line => /^[12] /.test(line)).slice(0, 2).map(line => line.slice(0, 69)).join("\n");
const rawHorizons = JSON.parse(load("f4-horizons-juno.json")) as { sourceReference: string; payload: { result: string } };
const source = "https://nasa-public-data.s3.amazonaws.com/iss-coords/current/ISS_OEM/ISS.OEM_J2K_EPH.txt";
function withChecksum(line: string): string {
  const body = line.slice(0, 68);
  const sum = [...body].reduce((sum, c) => sum + (/\d/.test(c) ? Number(c) : c === "-" ? 1 : 0), 0);
  return body + String(sum % 10);
}

describe("F4 declared source times", () => {
  it("retains sub-millisecond calendar precision, ordinal dates and leap seconds", () => {
    expect(parseCalendarEpoch("2024-060T12:34:56.1234567Z")).toEqual({ year: 2024, month: 2, day: 29, hour: 12, minute: 34, second: 56.1234567 });
    expect(importEpoch("2000-01-01T12:00:00.000001", "TDB").secondsSinceJ2000).toBe(0.000001);
    const leap = importEpoch("2016-366T23:59:60.5Z", "UTC");
    expect(fromTdb(leap).utc.second).toBeCloseTo(60.5, 6);
    const utc = "2026-11-17T00:00:00.123456";
    expect(importEpoch(utc, "UTC")).toEqual(timeScales(parseCalendarEpoch(utc)).tdb);
    expect(importEpoch("2000-01-01T11:59:27.816", "TAI")).toEqual(importEpoch("2000-01-01T12:00:00", "TT"));
  });
  it("splits decimal JD instead of losing interchange precision in a large subtraction", () => {
    expect(importJulianTdb("2451545.000000000001").secondsSinceJ2000).toBeCloseTo(8.64e-8, 16);
  });
  it.each(["2023-366T00:00:00", "2024-000T00:00:00", "2024-02-30T00:00:00", "2024-01-01T24:00:00", "2024-01-01T00:60:00", "2024-01-01T00:00:00+02:00"])("rejects invalid epoch %s", text => {
    expect(() => importEpoch(text, "TDB")).toThrow(RangeError);
  });
  it("rejects UTC leap labels on ordinary days and Z on dynamical scales", () => {
    expect(() => importEpoch("2026-11-17T23:59:60", "UTC")).toThrow();
    expect(() => importEpoch("2016-12-31T23:59:60", "TT")).toThrow();
    expect(() => importEpoch("2000-01-01T12:00:00Z", "TT")).toThrow();
    expect(() => importJulianTdb("2451545x")).toThrow();
  });
});

describe("F4 OEM actual NASA data and supported subset", () => {
  it("matches all text/XML ISS source state numbers without changing the origin or frame", () => {
    const text = importOem(oemText, source), xml = importOem(oemXml, source.replace(/txt$/, "xml"));
    expect(text.source).toBe("OEM");
    expect(text.craftId).toBe("1998-067-A");
    expect(text.segments[0]!.frame).toBe("EME2000");
    expect(text.segments[0]!.center).toEqual({ bodyId: "earth" });
    expect(text.segments[0]!.states.length).toBe(31);
    expect(xml.segments[0]!.states.length).toBe(31);
    for (let i = 0; i < 31; i++) {
      const a = text.segments[0]!.states[i]!, b = xml.segments[0]!.states[i]!;
      expect(a.tdb).toEqual(b.tdb);
      expect(Math.hypot(...a.posKm.map((x, k) => x - b.posKm[k]!))).toBeLessThan(2e-12);
      expect(Math.hypot(...a.velKmPerSec.map((x, k) => x - b.velKmPerSec[k]!))).toBeLessThan(2e-14);
    }
  });
  it("supports ordinal TT, accelerations and Fortran exponents in a synthetic test", () => {
    const arc = importOem(importCalendarFixture({ acceleration: true }), "synthetic parser test");
    expect(arc.segments[0]!.states[0]!.accelerationKmPerSec2).toEqual([0.001, 0, 0]);
    expect(arc.segments[0]!.timeSystem).toBe("TT");
  });
  it("keeps segments separate across a maneuver gap and preserves barycentre identity", () => {
    const first = importCalendarFixture({ center: "MARS BARYCENTER" });
    const second = importCalendarFixture({ startSecond: 10, center: "MARS BARYCENTER" }).split("META_START")[1];
    const arc = importOem(`${first}\nMETA_START${second}`, "synthetic segment test");
    expect(arc.segments).toHaveLength(2);
    expect(arc.segments[0]!.center).toEqual({ bodyId: "mars-barycenter" });
    expect(() => sampleImportedSegment(arc.segments[0]!, importEpoch("2000-001T12:00:05", "TT"))).toThrow();
    expect(importCenter("MARS")).toEqual({ bodyId: "mars" });
  });
  it.each([
    ["frame", (x: string) => x.replace("EME2000", "ITRF93")],
    ["time", (x: string) => x.replace("TIME_SYSTEM          = UTC", "TIME_SYSTEM          = UT1")],
    ["centre", (x: string) => x.replace("CENTER_NAME          = Earth", "CENTER_NAME          = unknown")],
    ["epoch order", (x: string) => x + x.split(/\r?\n/).find(line => line.startsWith("2026-11-16T12:00:00.000 ")) + "\n"],
    ["covariance", (x: string) => x + "\nCOVARIANCE_START\n"],
    ["data", (x: string) => x.replace("1133.794497211630", "NaN")],
    ["stop", (x: string) => x.replace(/(STOP_TIME\s*=\s*)2026-11-16T14:00:00.000/g, "$12026-11-16T14:01:00.000")],
  ] as const)("rejects unsupported or corrupted OEM %s", (_label, edit) => {
    expect(() => importOem(edit(oemText), source)).toThrow(RangeError);
  });
  it("rejects XML declarations, mixed units and missing fields", () => {
    expect(() => importOem("<!DOCTYPE oem>" + oemXml, source)).toThrow();
    expect(() => importOem(oemXml.replace('units="km"', 'units="m"'), source)).toThrow();
    expect(() => importOem(oemXml.replace(/<ORIGINATOR>.*?<\/ORIGINATOR>/, ""), source)).toThrow();
  });
});

describe("F4 Horizons geometric CSV", () => {
  it("parses an actual API result and retains all 31 source states exactly", () => {
    const arc = importHorizons(JSON.stringify(rawHorizons.payload), rawHorizons.sourceReference);
    const reference = JSON.parse(load("flight-horizons.json")).cases[0];
    expect(arc.source).toBe("Horizons");
    expect(arc.craftId).toBe("naif:-61");
    expect(arc.segments[0]!.center).toEqual({ bodyId: "sun" });
    expect(arc.segments[0]!.states).toHaveLength(31);
    for (let i = 0; i < 31; i++) {
      expect(arc.segments[0]!.states[i]!.posKm).toEqual(reference.rows[i].posKm);
      expect(arc.segments[0]!.states[i]!.velKmPerSec).toEqual(reference.rows[i].velKmPerSec);
    }
  });
  it("converts explicitly declared AU-D and KM-D units", () => {
    const km = importHorizons(rawHorizons.payload.result, "test").segments[0]!.states[0]!;
    const au = importHorizons(rawHorizons.payload.result.replace("KM-S", "AU-D"), "unit test").segments[0]!.states[0]!;
    expect(au.posKm[0]).toBe(km.posKm[0] * 149597870.7);
    expect(au.velKmPerSec[0]).toBe(km.velKmPerSec[0] * 149597870.7 / 86400);
  });
  it.each([
    (x: string) => x.replace("GEOMETRIC cartesian", "APPARENT cartesian"),
    (x: string) => x.replace("ICRF", "FK4"),
    (x: string) => x.replace("JDTDB", "JDUT"),
    (x: string) => x.replace("KM-S", "M-S"),
    (x: string) => x.replace("BODY CENTER", "TOPOCENTRIC"),
    (x: string) => x.replace("$$EOE", ""),
  ])("rejects incompatible Horizons conventions", edit => {
    expect(() => importHorizons(edit(rawHorizons.payload.result), "test")).toThrow(RangeError);
  });
});

describe("F4 strict TLE and SGP4", () => {
  it("supports 2/3 line records and matches official Vallado epoch states", () => {
    const [record] = parseTleCatalog(`0 VANGUARD 1\n${vanguard}`);
    expect(record!.name).toBe("VANGUARD 1");
    expect(record!.catalogId).toBe("00005");
    const result = importTle(record!, [record!.epochTdb], "CelesTrak AIAA-2006-6753");
    const expected = JSON.parse(load("sgp4-vallado-reference.json")).rows.find((row: { file: string; seconds: number }) => row.file === "00005.e" && row.seconds === 0).state;
    const state = result.segments[0]!.states[0]!;
    expect(result.segments[0]!.frame).toBe("TEME");
    expect(Math.hypot(...state.posKm.map((x, i) => x - expected[i]))).toBeLessThan(1e-8);
    expect(Math.hypot(...state.velKmPerSec.map((x, i) => x - expected[i + 3]))).toBeLessThan(1e-9);
  });
  it("accepts the Alpha-5 catalogue identity without numeric truncation", () => {
    const pair = vanguard.split("\n").map(line => withChecksum(line.slice(0, 2) + "A0005" + line.slice(7))).join("\n");
    expect(parseTleCatalog(pair)[0]!.catalogId).toBe("A0005");
  });
  it("rejects bad checksums, mismatched IDs, partial pairs and malformed fields", () => {
    expect(() => parseTleCatalog(vanguard.replace("28098-4", "28099-4"))).toThrow("checksum");
    const pair = vanguard.split("\n");
    expect(() => parseTleCatalog(pair[0]! + "\n" + withChecksum(pair[1]!.replace("00005", "00006")))).toThrow("IDs");
    expect(() => parseTleCatalog(pair[0]!)).toThrow();
    expect(() => parseTleCatalog(withChecksum(pair[0]!.replace(".00000023", ".0000002X")) + "\n" + pair[1]!)).toThrow();
  });
  it("does not interpolate across a UTC leap second or accept reversed epochs", () => {
    const record = parseTleCatalog(vanguard)[0]!;
    expect(() => importTle(record, [timeScales(new Date("2016-12-31T23:59:59Z")).tdb, timeScales(new Date("2017-01-01T00:00:01Z")).tdb], "test")).toThrow("leap-second");
    expect(() => importTle(record, [tdb(record.epochTdb.secondsSinceJ2000 + 10), record.epochTdb], "test")).toThrow("increasing");
  });
});

describe("F4 Hermite interpolation", () => {
  it("matches a cubic and its exact derivative between source states", () => {
    const arc = importOem(importCalendarFixture(), "synthetic Hermite test");
    const t0 = arc.segments[0]!.usableStart.secondsSinceJ2000;
    const segment = { ...arc.segments[0]!, usableStart: tdb(t0), usableEnd: tdb(t0 + 2), states: [
      { tdb: tdb(t0), posKm: [1, 2, 3] as const, velKmPerSec: [0, 1, 2] as const },
      { tdb: tdb(t0 + 2), posKm: [9, 4, 7] as const, velKmPerSec: [12, 1, 2] as const },
    ] };
    const midpoint = sampleImportedSegment(segment, tdb(t0 + 1));
    expect(midpoint.posKm).toEqual([2, 3, 5]);
    expect(midpoint.velKmPerSec).toEqual([3, 1, 2]);
    expect(() => sampleImportedSegment(segment, tdb(NaN))).toThrow();
    expect(() => validateImportedEphemeris({ ...arc, segments: [{ ...segment, usableEnd: tdb(t0 + 3) }] })).toThrow();
  });
});
