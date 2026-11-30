import { describe, expect, it } from "vitest";
import type { EphemerisEvaluator, TdbTime, Vec3 } from "../../lib/astro/contract";
import reference from "../../../public/data/horizons-validation-j2000.json";
import { AU_KM, earthRotationAngle, moonGeocentricEclipJ2000 } from "./provisionalEphemeris";
import { HORIZONS_LIMIT_ARCSEC, horizonsErrors } from "./provisionalEphemerisReference";
import { PROVISIONAL_BODIES, provisionalEphemerisService, quaternionFromMat3, bodyToIcrfMatrix } from "./provisionalEphemerisService";

const DAY_S = 86400;
const tdb = (s: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000: s });
const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

async function evaluatorFor(fromS: number, toS: number): Promise<EphemerisEvaluator> {
  return provisionalEphemerisService.prepareWindow({ start: tdb(fromS), end: tdb(toS), bodyIds: [...PROVISIONAL_BODIES], frame: "ECLIPJ2000", center: "SSB" });
}

describe("C3 provisional EphemerisService (Standish + AA Moon, until F2)", () => {
  it("stays within each body's stated error against JPL Horizons at every checkpoint", async () => {
    const rows = await horizonsErrors();
    expect(rows.length).toBe(reference.checkpoints.length * Object.keys(HORIZONS_LIMIT_ARCSEC).length);
    for (const r of rows) expect(r.angleArcsec, `${r.body} at ${r.checkpoint}`).toBeLessThan(HORIZONS_LIMIT_ARCSEC[r.body]!);
  });

  it("gives the Earth's heliocentric velocity at J2000 within 0.1 % of Horizons", async () => {
    const ev = await evaluatorFor(-DAY_S, DAY_S);
    const v = ev.bodyState("earth", tdb(0), "ECLIPJ2000", { bodyId: "sun" }).velKmPerSec;
    const e = reference.checkpoints[0]!.bodies.find((b) => b.id === "earth")!;
    const ref: Vec3 = [e.vx_au_d * AU_KM / DAY_S, e.vy_au_d * AU_KM / DAY_S, e.vz_au_d * AU_KM / DAY_S];
    expect(norm([v[0] - ref[0], v[1] - ref[1], v[2] - ref[2]]) / norm(ref)).toBeLessThan(1e-3);
  });

  it("keeps the geocentric Moon identical to the series the view used before (C1)", async () => {
    const t = 721_900_000;
    const ev = await evaluatorFor(t - DAY_S, t + DAY_S);
    const m = ev.bodyState("moon", tdb(t), "ECLIPJ2000", { bodyId: "earth" }).posKm, ref = moonGeocentricEclipJ2000(t);
    expect(norm([m[0] - ref[0], m[1] - ref[1], m[2] - ref[2]])).toBeLessThan(1e-6);
  });

  it("rotates ECLIPJ2000 into ICRF without changing lengths, and swaps centres consistently", async () => {
    const t = 721_900_000;
    const ev = await evaluatorFor(t - DAY_S, t + DAY_S);
    const ecl = ev.bodyState("mars", tdb(t), "ECLIPJ2000", { bodyId: "earth" });
    const icrf = ev.bodyState("mars", tdb(t), "ICRF", { bodyId: "earth" });
    expect(norm(icrf.posKm)).toBeCloseTo(norm(ecl.posKm), 3);
    expect(icrf.center).toEqual({ bodyId: "earth" });
    const a = ev.bodyState("mars", tdb(t), "ECLIPJ2000", "SSB").posKm, e = ev.bodyState("earth", tdb(t), "ECLIPJ2000", "SSB").posKm;
    for (let k = 0; k < 3; k++) expect(ecl.posKm[k]).toBeCloseTo(a[k]! - e[k]!, 3);
  });

  it("refuses times outside the window, unknown bodies and unsupported frames (R1 / R2)", async () => {
    const ev = await evaluatorFor(0, DAY_S);
    expect(() => ev.bodyState("earth", tdb(DAY_S + 1), "ICRF", "SSB")).toThrow(RangeError);
    expect(() => ev.bodyState("earth", { scale: "TT", secondsSinceJ2000: 10 } as unknown as TdbTime, "ICRF", "SSB")).toThrow(RangeError);
    expect(() => ev.bodyState("earth", tdb(10), "IAU_EARTH", "SSB")).toThrow(RangeError);
    await expect(provisionalEphemerisService.prepareWindow({ start: tdb(0), end: tdb(1), bodyIds: ["pluto"], frame: "ICRF", center: "SSB" })).rejects.toThrow(RangeError);
    await expect(provisionalEphemerisService.prepareWindow({ start: tdb(-7e9), end: tdb(0), bodyIds: ["earth"], frame: "ICRF", center: "SSB" })).rejects.toThrow(RangeError);
    const onlyMoon = await provisionalEphemerisService.prepareWindow({ start: tdb(0), end: tdb(1), bodyIds: ["moon"], frame: "ICRF", center: "SSB" });
    expect(() => onlyMoon.bodyState("moon", tdb(0), "ICRF", { bodyId: "earth" })).toThrow(RangeError);
  });

  it("orients the Earth by the rotation angle about the pole, as a unit [x, y, z, w] quaternion", async () => {
    const t = 721_900_000;
    const ev = await evaluatorFor(t - DAY_S, t + DAY_S);
    const q = ev.bodyOrientation("earth", tdb(t));
    expect(Math.hypot(...q)).toBeCloseTo(1, 12);
    const a = earthRotationAngle(t);
    expect(Math.abs(q[0]) + Math.abs(q[1])).toBeLessThan(1e-12);
    expect(Math.abs(Math.abs(q[2]) - Math.abs(Math.sin(a / 2)))).toBeLessThan(1e-12);
    expect(() => ev.bodyOrientation("mars", tdb(t))).toThrow(RangeError);
    const qm = quaternionFromMat3(bodyToIcrfMatrix("moon", t));
    expect(Math.hypot(...qm)).toBeCloseTo(1, 12);
  });
});
