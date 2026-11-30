/**
 * Roadmap F10-v2: display math for /flight/mars.
 *
 * The 2028 mission is Codex's hypothetical five-leg design (app/lib/flight/fixtures/earth-mars-2028.json,
 * docs/handoff/f8-earth-mars-2028.md), read through flightPlayback.ts: Earth departure (Earth-centred),
 * cruise (Sun-centred), Mars approach, capture burn and one orbit (Mars-barycentre-centred), all ICRF,
 * TDB seconds since J2000. Between fixture nodes the playback interpolates; this module only moves
 * those states between centres and lays them out:
 *  - heliocentric = leg state + the centre body's Sun-centred DE440s state, the latter a cubic Hermite
 *    through daily DE440s position and velocity (data/f10-mars.json, scripts/flight/f10-mars-assets.mts
 *    stores the largest half-day error of that Hermite);
 *  - Mars-centred = the leg state on the Mars legs, heliocentric − Mars on the others;
 *  - the near-Mars view projects onto the plane of the insertion orbit (x = periapsis direction,
 *    y = ĥ × x), in which the approach hyperbola also lies (its B·R is zero to 1e-6 km).
 * Mass between nodes is linear in time, exact for a constant-thrust burn at fixed Isp and for coasts.
 */
import type { loadEarthMarsPlayback } from "../../lib/flight/flightPlayback";
import { AU_KM, eclipticXYAu } from "./launchWindowPlot";

export type Vec3 = readonly [number, number, number];
export type EarthMarsPlayback = Awaited<ReturnType<typeof loadEarthMarsPlayback>>;
export type PlanetTrack = { tdb: readonly number[]; posKm: readonly Vec3[]; velKmPerSec: readonly Vec3[] };
export type MarsCruiseId = "mars2020" | "tianwen-1";
export type MarsCruiseData = {
  source: { file: string; sha256: string; url: string; classification: string; revisionDate: string | null };
  published: Record<string, unknown>;
  comparison: {
    referenceRows: number; positionP50Km: number; positionP95Km: number;
    largestPositionDifference: { tdbSeconds: number; km: number };
    inboundApproach?: { modelMinusArchiveS: number | null } | null;
    entryInterfaceComparison?: { modelMinusPublishedEntryS: number } | null;
    byReferenceRevision?: Record<string, { rows: number; positionP50Km: number; positionP95Km: number }> | null;
  };
  launchTdbS: number; targetTdbS: number; revisionDayEndTdbS: number | null;
  referenceTdbS: number[]; referencePosKm: Vec3[]; modelPosKm: Vec3[];
  modelLaunchPosKm: Vec3; modelTargetPosKm: Vec3;
  earthPosKm: Vec3[]; marsPosKm: Vec3[]; earthOrbit: Vec3[]; marsOrbit: Vec3[];
  differenceTdbS: number[]; positionDifferenceKm: number[];
};
export type MarsData = {
  kernel: { file: string; sha256: string };
  recomputeCheck: Record<MarsCruiseId, { epochs: number; worstKm: number }>;
  mission2028: {
    earth: PlanetTrack; mars: PlanetTrack; hermiteMidpointErrorKm: Record<string, number>;
    earthOrbit: Vec3[]; marsOrbit: Vec3[];
  };
  cruises: Record<MarsCruiseId, MarsCruiseData>;
};

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3) => Math.sqrt(dot(a, a));
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const n = norm(a); return [a[0] / n, a[1] / n, a[2] / n]; };

/** cubic Hermite through the bracketing daily nodes (position and velocity); clamped to the track */
export function hermitePlanetKm(track: PlanetTrack, timeS: number): Vec3 {
  const { tdb, posKm, velKmPerSec } = track;
  const t = Math.min(tdb.at(-1)!, Math.max(tdb[0]!, timeS));
  let i = Math.min(tdb.length - 2, Math.max(0, Math.floor((t - tdb[0]!) / (tdb[1]! - tdb[0]!))));
  while (i > 0 && tdb[i]! > t) i--;
  while (i < tdb.length - 2 && tdb[i + 1]! < t) i++;
  const h = tdb[i + 1]! - tdb[i]!, u = (t - tdb[i]!) / h;
  const h00 = 2 * u ** 3 - 3 * u ** 2 + 1, h10 = u ** 3 - 2 * u ** 2 + u, h01 = -2 * u ** 3 + 3 * u ** 2, h11 = u ** 3 - u ** 2;
  const p0 = posKm[i]!, p1 = posKm[i + 1]!, v0 = velKmPerSec[i]!, v1 = velKmPerSec[i + 1]!;
  return [0, 1, 2].map((k) => h00 * p0[k]! + h10 * h * v0[k]! + h01 * p1[k]! + h11 * h * v1[k]!) as unknown as Vec3;
}

export type MarsLegId = EarthMarsPlayback["segments"][number]["id"];
export const MARS_LEG_LABEL: Record<string, string> = {
  "earth-departure": "地球出发", cruise: "日心巡航", "mars-approach": "火星接近", "mars-capture": "捕获点火", "mars-orbit": "环火轨道",
};
export const MARS_EVENT_LABEL: Record<string, string> = {
  "departure-ignition": "地球出发点火",
  "departure-cutoff": "出发点火关机",
  "cruise-start": "转入日心巡航",
  "b-plane-estimate": "B 平面估计（近火点前 36 h）",
  "capture-ignition": "火星捕获点火",
  "capture-cutoff": "捕获点火关机",
  "one-design-period": "环火一圈",
};

/** clock clamped to the mission span */
export const clampTime = (pb: EarthMarsPlayback, timeS: number) => Math.min(pb.endS, Math.max(pb.startS, timeS));

function centreKm(data: MarsData, bodyId: string, timeS: number): Vec3 {
  if (bodyId === "sun") return [0, 0, 0];
  if (bodyId === "earth") return hermitePlanetKm(data.mission2028.earth, timeS);
  if (bodyId === "mars-barycenter") return hermitePlanetKm(data.mission2028.mars, timeS);
  throw new RangeError(`no centre track for ${bodyId}`);
}

export type MarsCraftState = {
  timeS: number; legId: string; originBodyId: string;
  relPosKm: Vec3; relVelKmPerSec: Vec3; helioPosKm: Vec3; marsPosKm: Vec3; earthPosKm: Vec3; massKg: number; thrustN: number;
};

export function craftState(pb: EarthMarsPlayback, data: MarsData, timeS: number): MarsCraftState {
  const t = clampTime(pb, timeS);
  const s = pb.stateAt(t)!;
  const originBodyId = (s.origin as { bodyId: string }).bodyId;
  const rel = s.posKm as unknown as Vec3;
  const helio = add(rel, centreKm(data, originBodyId, t));
  const { massKg, thrustN } = massAndThrust(pb, s.segmentId, t);
  return {
    timeS: t, legId: s.segmentId, originBodyId, relPosKm: rel, relVelKmPerSec: s.velKmPerSec as unknown as Vec3, helioPosKm: helio,
    marsPosKm: hermitePlanetKm(data.mission2028.mars, t), earthPosKm: hermitePlanetKm(data.mission2028.earth, t), massKg, thrustN,
  };
}

type LegSample = { tdb: { secondsSinceJ2000: number }; massKg: number; thrustN: readonly number[] };
/** mass linear in time between nodes; thrust of the interval's start node (the fixture's burns are piecewise constant) */
export function massAndThrust(pb: EarthMarsPlayback, legId: string, timeS: number) {
  const samples = pb.segments.find((g) => g.id === legId)!.samples as unknown as readonly LegSample[];
  let i = 0;
  while (i < samples.length - 2 && samples[i + 1]!.tdb.secondsSinceJ2000 <= timeS) i++;
  const a = samples[i]!, b = samples[Math.min(samples.length - 1, i + 1)]!;
  const ta = a.tdb.secondsSinceJ2000, tb = b.tdb.secondsSinceJ2000;
  const u = tb > ta ? Math.min(1, Math.max(0, (timeS - ta) / (tb - ta))) : 0;
  const burning = norm(a.thrustN as unknown as Vec3) > 0 && norm(b.thrustN as unknown as Vec3) > 0;
  return { massKg: a.massKg + u * (b.massKg - a.massKg), thrustN: burning || timeS === ta ? norm(a.thrustN as unknown as Vec3) : 0 };
}

/** Mars-centred position: the leg state on the Mars legs, heliocentric − Mars otherwise */
export function marsCentredKm(s: MarsCraftState): Vec3 {
  return s.originBodyId === "mars-barycenter" ? s.relPosKm : sub(s.helioPosKm, s.marsPosKm);
}

/** the insertion orbit's plane: x along periapsis, y = ĥ × x */
export function orbitPlaneBasis(el: { eccentricityVector: readonly number[]; angularMomentumDirection: readonly number[] }) {
  const x = unit(el.eccentricityVector as unknown as Vec3), h = unit(el.angularMomentumDirection as unknown as Vec3);
  return { x, y: cross(h, x), h };
}
export type PlaneBasis = ReturnType<typeof orbitPlaneBasis>;
export const toPlane = (p: Vec3, b: PlaneBasis): [number, number] => [dot(p, b.x), dot(p, b.y)];

/** heliocentric ecliptic view, AU */
export const helioXY = (p: Vec3) => eclipticXYAu(p);

/** per leg, the samples (and `subdivide` − 1 interpolated points between them) moved to the Sun (AU, ecliptic) and to Mars (insertion plane, km) */
export function missionPaths(pb: EarthMarsPlayback, data: MarsData, basis: PlaneBasis, subdivide = 4) {
  const helio: { legId: string; times: number[]; xy: [number, number][] }[] = [];
  const nearMars: { legId: string; times: number[]; xy: [number, number][] }[] = [];
  for (const seg of pb.segments) {
    const times: number[] = [];
    const nodes = (seg.samples as unknown as readonly LegSample[]).map((s) => s.tdb.secondsSinceJ2000);
    for (let i = 0; i < nodes.length - 1; i++) for (let k = 0; k < subdivide; k++) times.push(nodes[i]! + (k / subdivide) * (nodes[i + 1]! - nodes[i]!));
    times.push(nodes.at(-1)!);
    const states = times.map((t) => {
      const s = pb.stateAt(t, seg.id)!;
      const origin = (s.origin as { bodyId: string }).bodyId, rel = s.posKm as unknown as Vec3;
      const h = add(rel, centreKm(data, origin, t));
      return { h, m: origin === "mars-barycenter" ? rel : sub(h, hermitePlanetKm(data.mission2028.mars, t)) };
    });
    helio.push({ legId: seg.id, times, xy: states.map((s) => helioXY(s.h)) });
    nearMars.push({ legId: seg.id, times, xy: states.map((s) => toPlane(s.m, basis)) });
  }
  return { helio, nearMars };
}

export type MarsTick = { id: string; kind: string; legId: string; label: string; timeS: number };
/** one tick per playback event, in playback order */
export function marsTimeline(pb: EarthMarsPlayback): MarsTick[] {
  return pb.events.map((e, i) => {
    const src = e.source as { kind: string; legId: string };
    return { id: `${src.kind}-${i}`, kind: src.kind, legId: src.legId, label: MARS_EVENT_LABEL[src.kind] ?? src.kind, timeS: e.timeS };
  });
}

/** B-plane impact parameter of a hyperbola with periapsis radius r: b = r √(1 + 2μ / (r v∞²)) */
export const impactParameterKm = (rKm: number, muKm3PerSec2: number, vInfKmPerSec: number) =>
  rKm * Math.sqrt(1 + (2 * muKm3PerSec2) / (rKm * vInfKmPerSec ** 2));

/**
 * Sample mean and covariance of 2-D points and the ellipse {x : (x−m)ᵀ Σ⁻¹ (x−m) = k²}: semi-axes
 * k√λ along the eigenvectors of Σ. k² = 5.991 is the 95 % quantile of χ² with 2 degrees of freedom
 * (the probability for a Gaussian, not a count of these samples — `insideFraction` is that count).
 */
export function dispersionEllipse(points: readonly (readonly [number, number])[], k2: number) {
  const n = points.length;
  const mx = points.reduce((s, p) => s + p[0], 0) / n, my = points.reduce((s, p) => s + p[1], 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of points) { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my); }
  sxx /= n - 1; syy /= n - 1; sxy /= n - 1;
  const tr = sxx + syy, det = sxx * syy - sxy * sxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
  const l1 = tr / 2 + disc, l2 = tr / 2 - disc;
  const angle = Math.abs(sxy) < 1e-300 ? (sxx >= syy ? 0 : Math.PI / 2) : Math.atan2(l1 - sxx, sxy);
  const inside = points.filter(([x, y]) => {
    const dx = x - mx, dy = y - my;
    return (syy * dx * dx - 2 * sxy * dx * dy + sxx * dy * dy) / det <= k2;
  }).length;
  return {
    mean: [mx, my] as [number, number], sigma: [Math.sqrt(sxx), Math.sqrt(syy)] as [number, number], correlation: sxy / Math.sqrt(sxx * syy),
    semiAxes: [Math.sqrt(k2 * l1), Math.sqrt(k2 * l2)] as [number, number], angleRad: angle, insideFraction: inside / n,
  };
}
export const CHI2_2DOF_95 = 5.991464547107979;

/** ellipse outline for drawing */
export function ellipsePoints(e: ReturnType<typeof dispersionEllipse>, n = 96): [number, number][] {
  const c = Math.cos(e.angleRad), s = Math.sin(e.angleRad);
  return Array.from({ length: n + 1 }, (_, k) => {
    const a = (2 * Math.PI * k) / n, x = e.semiAxes[0] * Math.cos(a), y = e.semiAxes[1] * Math.sin(a);
    return [e.mean[0] + c * x - s * y, e.mean[1] + s * x + c * y];
  });
}

export const kmToAu = (km: number) => km / AU_KM;

/** TDB calendar date of seconds since J2000 (no leap seconds in TDB, so plain Date arithmetic is exact) */
export function tdbCalendar(timeS: number, withTime = true): string {
  const iso = new Date(Date.UTC(2000, 0, 1, 12) + timeS * 1000).toISOString();
  return withTime ? `${iso.slice(0, 10)} ${iso.slice(11, 19)}` : iso.slice(0, 10);
}

/** elapsed time as D 天 H 时 MM 分 SS 秒 (seconds shown below one hour) */
export function formatMissionElapsed(seconds: number): string {
  const s = Math.max(0, seconds);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (d > 0) return `${d} 天 ${h} 时 ${String(m).padStart(2, "0")} 分`;
  if (h > 0) return `${h} 时 ${String(m).padStart(2, "0")} 分`;
  return `${m} 分 ${sec.toFixed(1)} 秒`;
}

/** index of the stored epoch nearest to timeS */
export function nearestIndex(times: readonly number[], timeS: number): number {
  let lo = 0, hi = times.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid]! <= timeS) lo = mid; else hi = mid; }
  return Math.abs(times[hi]! - timeS) < Math.abs(times[lo]! - timeS) ? hi : lo;
}
