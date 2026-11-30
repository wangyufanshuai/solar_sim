/**
 * Roadmap F / C3: the provisional ephemeris against JPL Horizons (rule 4: error against a
 * reference). Reference: public/data/horizons-validation-j2000.json — Horizons API, heliocentric,
 * J2000 ecliptic, geometric, at J2000, +30 d, +365 d and +10 y. Not imported by the view.
 */
import type { TdbTime, Vec3 } from "../../lib/astro/contract";
import reference from "../../../public/data/horizons-validation-j2000.json";
import { AU_KM } from "./provisionalEphemeris";
import { PROVISIONAL_BODIES, provisionalEphemerisService } from "./provisionalEphemerisService";

const DAY_S = 86400;
const ARCSEC = Math.PI / 180 / 3600;
const tdb = (s: number): TdbTime => ({ scale: "TDB", secondsSinceJ2000: s });
const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

/**
 * Acceptance limits, heliocentric angle (″). Mercury–Saturn: the nominal Table 1 errors JPL lists
 * for 1800–2050 (ssd.jpl.nasa.gov/planets/approx_pos.html). Earth and Moon: the EMB's 20″ plus the
 * Moon series' ≈ 0.3° seen from the Sun. Uranus and Neptune: measured here at 70.9″ and 45.0″ near
 * 2000, above JPL's nominal 50″ and 10″ (the nominal values are typical, not maximum, errors; Table
 * 2a+2b does worse at these epochs: 179″–473″ and 61″–76″). Their limits are the measured maximum
 * plus 25 %, so the test guards against regressions rather than claiming the nominal accuracy.
 */
export const HORIZONS_LIMIT_ARCSEC: Record<string, number> = {
  mercury: 15, venus: 20, earth: 30, moon: 30, mars: 40, jupiter: 400, saturn: 600, uranus: 90, neptune: 60,
};

export type HorizonsErrorRow = { checkpoint: string; body: string; angleArcsec: number; distanceKm: number; positionKm: number };

export async function horizonsErrors(): Promise<HorizonsErrorRow[]> {
  const rows: HorizonsErrorRow[] = [];
  for (const cp of reference.checkpoints) {
    const t = (cp.epochJdTdb - 2451545.0) * DAY_S;
    const ev = await provisionalEphemerisService.prepareWindow({ start: tdb(t - DAY_S), end: tdb(t + DAY_S), bodyIds: [...PROVISIONAL_BODIES], frame: "ECLIPJ2000", center: "SSB" });
    for (const b of cp.bodies) {
      if (!(b.id in HORIZONS_LIMIT_ARCSEC)) continue;
      const ours = ev.bodyState(b.id, tdb(t), "ECLIPJ2000", { bodyId: "sun" }).posKm;
      const ref: Vec3 = [b.x_au * AU_KM, b.y_au * AU_KM, b.z_au * AU_KM];
      const cos = (ours[0] * ref[0] + ours[1] * ref[1] + ours[2] * ref[2]) / (norm(ours) * norm(ref));
      rows.push({
        checkpoint: cp.label,
        body: b.id,
        angleArcsec: Math.acos(Math.min(1, cos)) / ARCSEC,
        distanceKm: Math.abs(norm(ours) - norm(ref)),
        positionKm: norm([ours[0] - ref[0], ours[1] - ref[1], ours[2] - ref[2]]),
      });
    }
  }
  return rows;
}
