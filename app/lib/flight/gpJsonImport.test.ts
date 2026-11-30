import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { importedStateToIcrf } from "../astro/missionFrames";
import { createGpJsonSnapshotManifest, parseGpJsonSnapshotManifest, validateGpJsonSnapshot } from "./gpCatalogAsset";
import { GpCatalogPropagator, GP_SAMPLE_STATUS } from "./gpCatalogPropagation";
import { parseGpJsonCatalog } from "./gpJsonImport";
import { gpFieldsFromTle } from "./gpTleConversion";
import { importTle, parseTleCatalog, tleEpochAtOffset } from "./tleImport";

const fixture = readFileSync("scripts/fixtures/gp-omm-synthetic.json", "utf8");
const source = "https://celestrak.org/NORAD/documentation/gp-data-formats.php";
const tle = parseTleCatalog(readFileSync("scripts/fixtures/mission-catalog.tle", "utf8")).find(record => record.catalogId === "44714")!;

describe("GP/OMM snapshot", () => {
  it("preserves five and six digit catalogue IDs and parses OMM orbital fields", () => {
    const catalog = parseGpJsonCatalog(fixture, source);
    expect(catalog.records.map(record => record.catalogId)).toEqual(["44714", "100001"]);
    expect(catalog.records[0]!.meanMotionRevPerDay).toBe(15.70506521);
    expect(catalog.records[1]!.epochTdb.scale).toBe("TDB");
    expect(catalog.records[1]!.objectId).toBe("2026-001-A");
  });

  it("decodes the fixed TLE columns independently of the GP parser", () => {
    const expected = JSON.parse(fixture)[0];
    const fields = gpFieldsFromTle(tle);
    expect({...fields, NORAD_CAT_ID: Number(fields.NORAD_CAT_ID)}).toMatchObject(
      Object.fromEntries(Object.keys(fields).map(key => [key, expected[key]])),
    );
    const gp = parseGpJsonCatalog(fixture, source).records[0]!;
    expect(Math.abs(gp.epochTdb.secondsSinceJ2000 - tle.epochTdb.secondsSinceJ2000)).toBeLessThanOrEqual(2e-7);
  });

  it("rejects a damaged file, a changed count, and an incorrect epoch interval", async () => {
    const bytes = new TextEncoder().encode(fixture).buffer;
    const catalog = parseGpJsonCatalog(fixture, source);
    const manifest = createGpJsonSnapshotManifest(catalog, {
      sourceUrl: source, sourceFormat: "GP-JSON", retrievedAt: "2026-11-18T00:00:00Z",
      revision: "synthetic-omm", fileName: "fixture.json", byteLength: bytes.byteLength,
      sha256: createHash("sha256").update(fixture).digest("hex"),
    });
    expect(manifest).toMatchObject({recordCount: 2, catalogIdMin: "44714", catalogIdMax: "100001"});
    await expect(validateGpJsonSnapshot(bytes, manifest)).resolves.toEqual(catalog);
    await expect(validateGpJsonSnapshot(bytes.slice(1), manifest)).rejects.toThrow("size mismatch");
    const altered = new Uint8Array(bytes.slice(0));
    altered[0] = altered[0]! + 1;
    await expect(validateGpJsonSnapshot(altered.buffer, manifest)).rejects.toThrow("SHA-256 mismatch");
    await expect(validateGpJsonSnapshot(bytes, {...manifest, recordCount: 3})).rejects.toThrow("recordCount mismatch");
    await expect(validateGpJsonSnapshot(bytes, {...manifest, epochStartTdbSeconds: manifest.epochStartTdbSeconds - 1})).rejects.toThrow("epochStart");
    expect(() => parseGpJsonSnapshotManifest({...manifest, fileName: "../fixture.json"})).toThrow(RangeError);
  });

  it.each([
    ["duplicate", fixture.replace('"NORAD_CAT_ID": "100001"', '"NORAD_CAT_ID": "044714"')],
    ["bad epoch", fixture.replace("2026-11-16T12:25:03.954432Z", "not-an-epoch")],
    ["wrong frame", fixture.replace('"REF_FRAME": "TEME"', '"REF_FRAME": "ITRF"')],
    ["bad orbit", fixture.replace('"ECCENTRICITY": 0.0001614', '"ECCENTRICITY": 1.2')],
    ["missing drag term", fixture.replace('"BSTAR": 0.0017966,', "")],
    ["missing array", JSON.stringify({meta: true})],
  ])("rejects %s", (_label, text) => expect(() => parseGpJsonCatalog(text, source)).toThrow(RangeError));
});

describe("SGP4 multi-object sample", () => {
  it("matches the same-source TLE in ICRF and supports non-monotone queries", () => {
    const propagator = new GpCatalogPropagator(parseGpJsonCatalog(fixture, source));
    const tdb = tleEpochAtOffset(tle, 6 * 3600);
    const request = {tdb, catalogIds: ["100001", "44714"]};
    const frame = propagator.sample(request);
    expect(Array.from(frame.indices)).toEqual([1, 0]);
    expect(Array.from(frame.status)).toEqual([0, 0]);
    const reference = importedStateToIcrf(importTle(tle, [tdb], source).segments[0]!.states[0]!, "TEME");
    const row = frame.states.slice(6);
    expect(Math.hypot(...row.slice(0, 3).map((value, i) => value - reference.posKm[i]!))).toBeLessThan(1e-5);
    expect(Math.hypot(...row.slice(3).map((value, i) => value - reference.velKmPerSec[i]!))).toBeLessThan(1e-8);
    propagator.sample({tdb: tleEpochAtOffset(tle, 0)});
    expect(propagator.sample(request)).toEqual(frame);
    expect(() => propagator.sample({tdb, catalogIds: ["000000"]})).toThrow(/Unknown GP/);
  });

  it("reports stale and decayed objects without polluting valid rows", () => {
    const rows = JSON.parse(fixture) as Record<string, unknown>[];
    rows[1]!.MEAN_MOTION = 17.5;
    const propagator = new GpCatalogPropagator(parseGpJsonCatalog(JSON.stringify(rows), source));
    const tdb = tleEpochAtOffset(tle, 60);
    const frame = propagator.sample({tdb});
    expect(Array.from(frame.status)).toEqual([GP_SAMPLE_STATUS.ok, GP_SAMPLE_STATUS.sgp4Error]);
    expect(frame.sgp4ErrorCodes[1]).toBe(6);
    expect(Array.from(frame.states.slice(6)).every(Number.isNaN)).toBe(true);
    const stale = propagator.sample({tdb: tleEpochAtOffset(tle, 8 * 86400)});
    expect(Array.from(stale.status)).toEqual([GP_SAMPLE_STATUS.stale, GP_SAMPLE_STATUS.stale]);
  });
});
