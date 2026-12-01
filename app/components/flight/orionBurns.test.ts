import { describe, expect, it } from "vitest";
import { angleDeg, burnAt, estimateBurns, gravityKmS2, orionAttitude, type BurnSources, type OrionBurn } from "./orionBurns";

const MOON = [384_400, 0, 0];
const DIR = [0.3, 0.9, 0.3].map((x) => x / Math.hypot(0.3, 0.9, 0.3));
const THRUST_KN = 26.7, VE_KM_S = (315.1 * 9.80665) / 1000;

/**
 * A finite burn near the Moon (fixed Moon, no Sun): RK4 at 0.05 s with thrust F/m along DIR for
 * start ≤ t < start + duration and the mass dropping at F/vₑ, sampled every 120 s like the archive,
 * read back between samples by cubic Hermite interpolation. Returns the sources and the true Δv (m/s).
 */
function syntheticBurn(startS: number, durationS: number) {
  let y = [MOON[0]!, 1900, 0, -2.2, 0, 0.3], m = 23_012, t = 0, dvTrue = 0;
  const h = 0.05, nodes: { t: number; p: number[]; v: number[] }[] = [];
  const on = (tt: number) => tt >= startS && tt < startS + durationS;
  const f = (s: number[], tt: number) => {
    const g = gravityKmS2(s.slice(0, 3), MOON, null), a = on(tt) ? THRUST_KN / m : 0;
    return [s[3]!, s[4]!, s[5]!, g[0] + a * DIR[0]!, g[1] + a * DIR[1]!, g[2] + a * DIR[2]!];
  };
  for (let k = 0; t <= 600 + 1e-9; k++) {
    if (k % 2400 === 0) nodes.push({ t, p: y.slice(0, 3), v: y.slice(3) });
    const k1 = f(y, t), k2 = f(y.map((x, i) => x + (h / 2) * k1[i]!), t + h / 2);
    const k3 = f(y.map((x, i) => x + (h / 2) * k2[i]!), t + h / 2), k4 = f(y.map((x, i) => x + h * k3[i]!), t + h);
    y = y.map((x, i) => x + (h / 6) * (k1[i]! + 2 * k2[i]! + 2 * k3[i]! + k4[i]!));
    if (on(t + h / 2)) { dvTrue += (THRUST_KN / m) * h * 1000; m -= (THRUST_KN / VE_KM_S) * h; }
    t += h;
  }
  const craftAt = (tt: number) => {
    let i = 0;
    while (nodes[i + 1] && nodes[i + 1]!.t <= tt) i++;
    const a = nodes[i]!, b = nodes[Math.min(i + 1, nodes.length - 1)]!;
    if (a === b) return { posKm: a.p, velKmPerSec: a.v };
    const dt = b.t - a.t, u = (tt - a.t) / dt;
    const [h00, h10, h01, h11] = [2 * u ** 3 - 3 * u ** 2 + 1, u ** 3 - 2 * u ** 2 + u, -2 * u ** 3 + 3 * u ** 2, u ** 3 - u ** 2];
    const [d00, d10, d01, d11] = [(6 * u ** 2 - 6 * u) / dt, 3 * u ** 2 - 4 * u + 1, (-6 * u ** 2 + 6 * u) / dt, 3 * u ** 2 - 2 * u];
    return {
      posKm: [0, 1, 2].map((j) => h00 * a.p[j]! + h10 * dt * a.v[j]! + h01 * b.p[j]! + h11 * dt * b.v[j]!),
      velKmPerSec: [0, 1, 2].map((j) => d00 * a.p[j]! + d10 * a.v[j]! + d01 * b.p[j]! + d11 * b.v[j]!),
    };
  };
  const src: BurnSources = { nodes: nodes.map((n) => n.t), craftAt, moonAt: () => MOON };
  return { src, dvTrue };
}

const burn = (id: string, startS: number, endS: number, directionIcrf: OrionBurn["directionIcrf"] = [1, 0, 0]): OrionBurn =>
  ({ id, label: id, startS, endS, nodeA: 0, nodeB: 0, deltaVMPerSec: 0, directionIcrf });

describe("orionBurns", () => {
  it("recovers a synthetic finite burn's Δv and direction from 120 s samples", () => {
    const { src, dvTrue } = syntheticBurn(203.18, 149.6);
    const [b] = estimateBurns(src, [
      { id: "tli", label: "TLI", kind: "burn-start", timeS: 10 },
      { id: "opf", label: "OPF", kind: "burn-start", timeS: 203.18 },
      { id: "opf-end", label: "OPF end", timeS: 203.18 + 149.6 },
    ]);
    expect(b!.id).toBe("opf"); // TLI has no end event, so it is not an Orion burn
    expect(b!.nodeA).toBeCloseTo(120, 6);
    expect(b!.nodeB).toBeCloseTo(360, 6);
    expect(Math.abs(b!.deltaVMPerSec - dvTrue)).toBeLessThan(0.01);
    expect(angleDeg(b!.directionIcrf, DIR)).toBeLessThan(0.002);
  });

  it("burnAt covers start ≤ t < end", () => {
    const burns = [burn("a", 100, 150), burn("b", 300, 400)];
    expect(burnAt(burns, 99.999)).toBeNull();
    expect(burnAt(burns, 100)?.id).toBe("a");
    expect(burnAt(burns, 149.999)?.id).toBe("a");
    expect(burnAt(burns, 150)).toBeNull();
    expect(burnAt(burns, 350)?.id).toBe("b");
  });

  it("orionAttitude: orthonormal right-handed axes, nose on the burn or the velocity, Sun in x–y", () => {
    const d = [0, 0.6, 0.8] as [number, number, number];
    const burns = [burn("a", 100, 150, d)];
    const vel = [1, 2, -0.5], sun = [1e8, -3e7, 2e7];
    for (const [t, nose] of [[120, d], [200, vel.map((x) => x / Math.hypot(...vel))]] as const) {
      const { x, y, z } = orionAttitude(t, vel, sun, burns);
      for (const [a, b, want] of [[x, x, 1], [y, y, 1], [z, z, 1], [x, y, 0], [y, z, 0], [x, z, 0]] as const)
        expect(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]).toBeCloseTo(want, 12);
      expect(angleDeg(x, nose)).toBeLessThan(1e-9);
      expect(z[0] * sun[0]! + z[1] * sun[1]! + z[2] * sun[2]!).toBeCloseTo(0, 3); // Sun has no z component
      expect(y[0] * sun[0]! + y[1] * sun[1]! + y[2] * sun[2]!).toBeGreaterThan(0);
    }
    // Sun along the nose: roll falls back to ICRF +z
    const along = orionAttitude(200, [1, 0, 0], [1e8, 0, 0], []);
    expect(along.z.every(Number.isFinite)).toBe(true);
  });
});
