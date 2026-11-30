/**
 * Roadmap F2 / C2: the sub-observer point of a body as /flight draws it — the body-fixed longitude
 * and latitude of the direction from the target's centre to the observer's centre, using the
 * evaluator's positions and the target's `bodyOrientation` (the same rotation the scene applies to
 * the texture sphere, FlightScene.sceneOrientation).
 *
 * The surface point is where the line from the target's centre to the observer meets the
 * surface. Longitude is east-positive in (−180°, 180°]. Latitude: with `flattening` = 0 (a sphere,
 * the Moon) the direction's latitude; with flattening f the geodetic latitude of that point on the
 * ellipsoid, atan(tan φc / (1 − f)²). That is how Horizons reports the planetodetic sub-observer
 * latitude (checked: with this conversion the Earth's north-south difference drops from 0.16° to
 * 0.0035°, scripts/flight/sub-point-error.mts). Light time and aberration are ignored (≤ 0.006°
 * for the Earth–Moon pair).
 */
import type { EphemerisEvaluator, Vec3 } from "../../lib/astro/contract";
import { tdbTime } from "./calendarLabels";
import { eclipticFromBodyMatrix } from "./provisionalEphemerisService";

const R2D = 180 / Math.PI;

export type SubPoint = { lonDeg: number; latDeg: number };

/** Earth flattening from Horizons' radii 6378.137 / 6356.752 km */
export const EARTH_FLATTENING = 1 - 6356.752 / 6378.137;

export function subObserverPoint(ev: EphemerisEvaluator, targetId: string, observerId: string, tdbSec: number, flattening = 0): SubPoint {
  const t = tdbTime(tdbSec);
  const d = ev.bodyState(observerId, t, "ECLIPJ2000", { bodyId: targetId }).posKm;
  const m = eclipticFromBodyMatrix(ev.bodyOrientation(targetId, t)); // ecliptic <- body, row-major
  // body <- ecliptic is the transpose
  const b: Vec3 = [
    m[0]! * d[0] + m[3]! * d[1] + m[6]! * d[2],
    m[1]! * d[0] + m[4]! * d[1] + m[7]! * d[2],
    m[2]! * d[0] + m[5]! * d[1] + m[8]! * d[2],
  ];
  const r = Math.hypot(...b);
  const latC = Math.asin(b[2] / r);
  const lat = flattening === 0 ? latC : Math.atan(Math.tan(latC) / (1 - flattening) ** 2);
  return { lonDeg: Math.atan2(b[1], b[0]) * R2D, latDeg: lat * R2D };
}

/** great-circle angle between two surface points, degrees */
export function surfaceAngleDeg(a: SubPoint, b: SubPoint): number {
  const D = Math.PI / 180;
  const [p1, p2, dl] = [a.latDeg * D, b.latDeg * D, (a.lonDeg - b.lonDeg) * D];
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  const y = Math.cos(p2) * Math.sin(dl);
  const z = Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl);
  return Math.atan2(Math.hypot(x, y), z) / D;
}
