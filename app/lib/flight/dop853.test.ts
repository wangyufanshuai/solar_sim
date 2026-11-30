import { describe, expect, it } from "vitest";
import { dop853Step } from "./dop853";

describe("DOP853 continuous extension", () => {
  it("matches an analytic exponential at endpoints and within a step", () => {
    const state=new Float64Array([1]);
    const trial=dop853Step((_t,y,out)=>{out[0]=y[0]!;},0,state,0.1,1e-10,[1e-12]);
    for(const x of [0,0.1,0.3,0.7,0.9,1]) expect(Math.abs(trial.interpolate(x)[0]!-Math.exp(0.1*x))).toBeLessThan(2e-13);
    expect(state[0]).toBe(1);
    expect(trial.error).toBeLessThan(1);
  });
  it("rejects a nonfinite derivative instead of retrying forever", () => {
    expect(()=>dop853Step((_t,_y,out)=>{out[0]=NaN;},0,new Float64Array([1]),1,1e-10,[1e-12])).toThrow("nonfinite");
  });
});
