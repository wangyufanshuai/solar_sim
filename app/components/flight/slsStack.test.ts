import { describe, expect, it } from "vitest";
import fixture from "../../lib/flight/fixtures/sls-ascent-demonstrator.json";
import { G0_M_S2, PLUME_REF_LENGTH_M } from "./spacecraftDisplay";
import { SLS, boosterMeanThrustN, coreThrustN, slsAnchorM, slsStackState, type SlsTimes, type SlsVehicleParams } from "./slsStack";

const vehicle = fixture.vehicle as SlsVehicleParams;
// elapsed seconds; the state only depends on differences, so liftoff = 0 is enough here
const t: SlsTimes = {
  liftoff: 0, "booster-cutoff": 126, "booster-separation": 132, "fairing-separation": 191, "abort-tower-separation": 196,
  "core-cutoff": 483, "core-separation": 495, "icps-ignition": 3176, "icps-cutoff": 3198, "tli-ignition": 5367,
  "tli-cutoff": 6447, "modeled-payload-separation": 7056,
};
/** archived total thrust of Codex's model (slsMission.ts) at elapsed time s */
function modelThrust(s: number) {
  if (s < 483) {
    const core = vehicle.corePropellantKg / 483;
    const booster = s < 126 ? vehicle.boosterPropellantKg / 126 * (1.14 - 0.28 * s / 126) : 0;
    return G0_M_S2 * (core * vehicle.coreEffectiveIspS + booster * vehicle.boosterEffectiveIspS);
  }
  return (s >= 3176 && s < 3198) || (s >= 5367 && s < 6447) ? vehicle.icpsThrustN : 0;
}

describe("SLS stack dimensions", () => {
  it("fits the public lengths into the 98.1 m stack", () => {
    expect(SLS.core.top - SLS.core.bottom).toBeCloseTo(64.6, 6);
    expect(SLS.booster.tip).toBeCloseTo(54, 6);
    expect(SLS.lvsa.top - SLS.lvsa.bottom).toBeCloseTo(9.1, 6);
    expect(SLS.icps.top - SLS.icps.nozzleBottom).toBeCloseTo(13.7, 6);
    expect(SLS.las.tip).toBe(SLS.heightM);
    expect(2 * SLS.core.radius).toBeCloseTo(8.4, 6);
    expect(2 * SLS.booster.radius).toBeCloseTo(3.71, 6);
    // boosters touch the core but do not intersect it
    expect(SLS.booster.axisOffset - SLS.booster.skirtRadius).toBeGreaterThanOrEqual(SLS.core.radius - 1e-9);
    // the RS-25 bells fit inside the core's outline
    expect(Math.SQRT2 * SLS.rs25.offset + SLS.rs25.exitRadius).toBeLessThan(SLS.core.radius);
  });
});

describe("SLS stack state", () => {
  it("drops parts at their separation events", () => {
    const at = (s: number) => slsStackState(s, modelThrust(s), vehicle, t).attached;
    expect(at(131.9)).toMatchObject({ boosters: true, fairing: true, las: true, core: true, icps: true });
    expect(at(132).boosters).toBe(false);
    expect(at(190.9).fairing).toBe(true);
    expect(at(191).fairing).toBe(false);
    expect(at(196).las).toBe(false);
    expect(at(494.9).core).toBe(true);
    expect(at(495).core).toBe(false);
    expect(at(7055.9).icps).toBe(true);
    expect(at(7056).icps).toBe(false);
  });

  it("draws the trajectory point at the attached stack's lowest nozzle exit", () => {
    const anchor = (s: number) => slsAnchorM(slsStackState(s, modelThrust(s), vehicle, t).attached);
    expect(anchor(0)).toBe(0);
    expect(anchor(494.9)).toBe(0);
    expect(anchor(495)).toBe(SLS.icps.nozzleBottom);
    expect(anchor(7056)).toBeCloseTo(SLS.orionServiceModuleBottom - 1.2, 12);
  });

  it("splits the archived thrust so the engines sum to it", () => {
    const fCore = coreThrustN(vehicle, t);
    expect(fCore).toBeCloseTo(G0_M_S2 * 453 * 987000 / 483, 3);
    for (const s of [0, 30, 100, 125.9, 200, 482.9, 3180, 6000]) {
      const st = slsStackState(s, modelThrust(s), vehicle, t);
      const sum = 2 * st.boosterThrustN + 4 * st.rs25ThrustN + st.rl10ThrustN;
      expect(Math.abs(sum - modelThrust(s)) / Math.max(1, modelThrust(s))).toBeLessThan(1e-12);
    }
    // the boosters' mean over the burn is the reference: a time-average of intensity ≈ 1
    let mean = 0;
    const n = 1260;
    for (let i = 0; i < n; i++) mean += slsStackState((i + 0.5) * 126 / n, modelThrust((i + 0.5) * 126 / n), vehicle, t).booster.intensity / n;
    expect(mean).toBeCloseTo(1, 6);
    expect(boosterMeanThrustN(vehicle, t)).toBeCloseTo(G0_M_S2 * 266 * 1253400 / 126 / 2, 3);
  });

  it("lights each plume only while its engine burns", () => {
    const on = (s: number) => {
      const st = slsStackState(s, modelThrust(s), vehicle, t);
      return [st.booster.intensity > 0, st.rs25.intensity > 0, st.rl10.intensity > 0];
    };
    expect(on(0)).toEqual([true, true, false]);
    expect(on(126)).toEqual([false, true, false]);
    expect(on(483)).toEqual([false, false, false]);
    expect(on(1000)).toEqual([false, false, false]);
    expect(on(3176)).toEqual([false, false, true]);
    expect(on(3198)).toEqual([false, false, false]);
    expect(on(5367)).toEqual([false, false, true]);
    expect(on(6447)).toEqual([false, false, false]);
    const st = slsStackState(3180, vehicle.icpsThrustN, vehicle, t);
    expect(st.rl10.intensity).toBe(1);
    expect(st.rs25.intensity).toBe(0);
    expect(slsStackState(10, modelThrust(10), vehicle, t).rs25.intensity).toBeCloseTo(1, 12);
  });

  it("scales plume length with nozzle size and Isp", () => {
    const st = slsStackState(10, modelThrust(10), vehicle, t);
    expect(st.rs25.lengthM).toBeCloseTo(PLUME_REF_LENGTH_M * (1.15 / 0.6) * 453 / 316, 9);
    expect(st.booster.lengthM).toBeCloseTo(PLUME_REF_LENGTH_M * (1.935 / 0.6) * 266 / 316, 9);
  });
});
