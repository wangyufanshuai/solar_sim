/**
 * Roadmap 美 11-b: when Orion sees Earth at the Moon's limb, or the Sun behind Earth.
 *
 * Two limb functions of time, from the craft's position (all Earth-centred ICRF, km):
 *   moonLimb(t)  = ∠(Earth, Moon) − asin(R_moon / d_moon): < 0 while Earth's centre is behind the Moon;
 *   earthLimb(t) = ∠(Sun, Earth) − asin(R_earth / d_earth): < 0 while the Sun's centre is behind Earth.
 * Their sign changes are found by sampling every `stepS` seconds and bisecting each bracket to
 * 1 ms. Only centres are tested (a point Sun, Earth's centre), so a crossing is when the centre
 * meets the limb; a pass that starts and ends within one step is missed.
 */
export type Vec3 = readonly number[];
export type LimbEvent = { kind: "earthrise" | "earthset" | "shadow-entry" | "shadow-exit"; tdbS: number };

export const EARTH_RADIUS_KM = 6371.0;
export const MOON_RADIUS_KM = 1737.4;

const sub = (a: Vec3, b: Vec3) => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const norm = (a: Vec3) => Math.hypot(a[0]!, a[1]!, a[2]!);
/** angle between two vectors, rad (atan2 form, accurate near 0) */
export function angle(a: Vec3, b: Vec3) {
  const c = [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
  return Math.atan2(norm(c), a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!);
}

type Bodies = { craftAt: (t: number) => { posKm: Vec3 } | null; moonAt: (t: number) => Vec3; sunAt: (t: number) => Vec3 };

export function moonLimb(t: number, b: Bodies) {
  const c = b.craftAt(t)?.posKm;
  if (!c) return NaN;
  const toMoon = sub(b.moonAt(t), c), toEarth = c.map((x) => -x);
  return angle(toEarth, toMoon) - Math.asin(Math.min(1, MOON_RADIUS_KM / norm(toMoon)));
}

export function earthLimb(t: number, b: Bodies) {
  const c = b.craftAt(t)?.posKm;
  if (!c) return NaN;
  const toEarth = c.map((x) => -x);
  return angle(sub(b.sunAt(t), c), toEarth) - Math.asin(Math.min(1, EARTH_RADIUS_KM / norm(toEarth)));
}

function crossings(f: (t: number) => number, startS: number, endS: number, stepS: number) {
  const out: { tdbS: number; rising: boolean }[] = [];
  let t0 = startS, f0 = f(t0);
  for (let t1 = Math.min(endS, startS + stepS); t0 < endS; t0 = t1, t1 = Math.min(endS, t1 + stepS)) {
    const f1 = f(t1);
    if (Number.isFinite(f0) && Number.isFinite(f1) && (f0 < 0) !== (f1 < 0)) {
      let a = t0, b = t1, fa = f0;
      while (b - a > 1e-3) { const m = (a + b) / 2, fm = f(m); if ((fm < 0) === (fa < 0)) { a = m; fa = fm; } else b = m; }
      out.push({ tdbS: (a + b) / 2, rising: f1 >= 0 });
    }
    f0 = f1;
  }
  return out;
}

/** earthrise / earthset (Earth's centre leaves / enters the Moon's disk) and Earth-shadow entry / exit */
export function limbEvents(b: Bodies, startS: number, endS: number, stepS = 60): LimbEvent[] {
  const events: LimbEvent[] = [
    ...crossings((t) => moonLimb(t, b), startS, endS, stepS).map((c) => ({ kind: c.rising ? "earthrise" as const : "earthset" as const, tdbS: c.tdbS })),
    ...crossings((t) => earthLimb(t, b), startS, endS, stepS).map((c) => ({ kind: c.rising ? "shadow-exit" as const : "shadow-entry" as const, tdbS: c.tdbS })),
  ];
  return events.sort((x, y) => x.tdbS - y.tdbS);
}
