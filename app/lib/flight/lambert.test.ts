import { describe, expect, it } from "vitest";
import { solveLambert, stumpff } from "./lambert";
import type { Vec3 } from "../astro/contract";

const MU = 398600.4418;
type State = { r: Vec3; v: Vec3 };
const add = (a: Vec3, b: Vec3): Vec3 => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
const scale = (a: Vec3, f: number): Vec3 => [a[0]*f, a[1]*f, a[2]*f];
const acceleration = (r: Vec3): Vec3 => {
  const radius = Math.hypot(...r), factor = -MU/(radius*radius*radius);
  return scale(r, factor);
};
/** Independent fixed-step RK4 used only to check the Lambert endpoint, not the production integrator. */
function propagate(initial: State, durationS: number, stepS: number): State {
  let state = { r: [...initial.r] as Vec3, v: [...initial.v] as Vec3 };
  const steps = Math.ceil(durationS/stepS), h = durationS/steps;
  const derivative = (value: State): State => ({ r: value.v, v: acceleration(value.r) });
  for (let i=0;i<steps;i++) {
    const k1=derivative(state), k2=derivative({r:add(state.r,scale(k1.r,h/2)),v:add(state.v,scale(k1.v,h/2))});
    const k3=derivative({r:add(state.r,scale(k2.r,h/2)),v:add(state.v,scale(k2.v,h/2))});
    const k4=derivative({r:add(state.r,scale(k3.r,h)),v:add(state.v,scale(k3.v,h))});
    state={r:add(state.r,scale(add(add(k1.r,scale(add(k2.r,k3.r),2)),k4.r),h/6)),v:add(state.v,scale(add(add(k1.v,scale(add(k2.v,k3.v),2)),k4.v),h/6))};
  }
  return state;
}

describe("F5 zero-revolution Lambert", () => {
  it("uses stable Stumpff series around the parabolic limit", () => {
    expect(stumpff(0)).toEqual({ c: 0.5, s: 1/6 });
    expect(stumpff(1e-8).c).toBeCloseTo(0.5, 9);
    expect(stumpff(-1e-8).s).toBeCloseTo(1/6, 9);
  });
  it("propagates the solved departure state to the requested endpoint", () => {
    const request = { r1Km: [7000,0,0] as Vec3, r2Km: [0,8000,1000] as Vec3, tofS: 3600, muKm3PerSec2: MU, motion:"prograde" as const };
    const solution = solveLambert(request);
    const propagated = propagate({r:request.r1Km,v:solution.v1KmPerSec},request.tofS,0.5);
    const error = Math.hypot(...propagated.r.map((value,index)=>value-request.r2Km[index]!));
    expect(error).toBeLessThan(0.02);
    expect(solution.branch).toBe("zero-revolution");
    expect(solution.iterations).toBeLessThan(100);
    expect(solution.v1KmPerSec.every(Number.isFinite)).toBe(true);
  });
  it("selects the requested retrograde and long-way branches", () => {
    const base = { r1Km:[7000,0,0] as Vec3,r2Km:[0,8000,0] as Vec3,tofS:5000,muKm3PerSec2:MU };
    const prograde=solveLambert({...base,motion:"prograde"});
    const retrograde=solveLambert({...base,motion:"retrograde"});
    const longWay=solveLambert({...base,motion:"prograde",longWay:true});
    expect(prograde.transferAngleRad).toBeLessThan(Math.PI);
    expect(retrograde.transferAngleRad).toBeGreaterThan(Math.PI);
    expect(longWay.transferAngleRad).toBeGreaterThan(Math.PI);
    expect(retrograde.v1KmPerSec[1]).toBeLessThan(0);
    expect(longWay.v1KmPerSec[1]).toBeLessThan(0);
  });
  it.each([
    { r1Km:[0,0,0] as Vec3,r2Km:[1,0,0] as Vec3,tofS:1,muKm3PerSec2:1 },
    { r1Km:[1,0,0] as Vec3,r2Km:[0,1,0] as Vec3,tofS:0,muKm3PerSec2:1 },
    { r1Km:[1,0,0] as Vec3,r2Km:[0,1,0] as Vec3,tofS:1,muKm3PerSec2:0 },
    { r1Km:[1,0,0] as Vec3,r2Km:[-1,0,0] as Vec3,tofS:1,muKm3PerSec2:1 },
  ])("rejects invalid or singular geometry", request => {
    expect(() => solveLambert(request)).toThrow(RangeError);
  });
});
