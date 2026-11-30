import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { deliveredSignalsAt } from "../../lib/fiction/sim/fictionSignalReplay";
import type { FictionSignalReplay } from "../../lib/fiction/sim/fictionSignalReplay";
import demo from "../../lib/fiction/fixtures/fiction-signal-demo.json";
import {
  fitPlanView, formatYears, pendingDeliveries, receiverIds, sceneBounds, signalLetter, siteName, wavefrontRadiusLy, wavefrontRingRadius,
} from "./signalsDisplay";

const replay = demo as unknown as FictionSignalReplay;
const RECEIVER = "fiction:civ/receiver" as const;

describe("X2-v signal display helpers", () => {
  it("names signals and sites", () => {
    expect(replay.emissions.map((e) => signalLetter(e.id))).toEqual(["A", "C", "B"]);
    const reply = (to: string) => `fiction:signal/reply/${encodeURIComponent("fiction:civ/receiver")}/3/${encodeURIComponent(to)}`;
    expect(signalLetter(reply("fiction:signal/a"))).toBe("↩A");
    expect(signalLetter(reply(reply("fiction:signal/a")))).toBe("↩↩A");
    expect(signalLetter(reply(reply(reply(reply("fiction:signal/b")))))).toBe("↩4·B");
    expect(siteName("fiction:civ/source-b")).toBe("发送站 B");
    expect(receiverIds(replay)).toEqual([RECEIVER]);
  });

  it("wavefront radius is t − t_emit after emission and absent before", () => {
    const b = replay.emissions.find((e) => e.id === "fiction:signal/b")!;
    expect(wavefrontRadiusLy(b, 8.3)).toBeNull();
    expect(wavefrontRadiusLy(b, 5)).toBeNull();
    expect(wavefrontRadiusLy(b, 10)).toBeCloseTo(1.7, 12);
    expect(wavefrontRingRadius(b, 11.3)).toBeCloseTo(3, 12);
    // an emitter off the plane: the sphere meets z = 0 in a smaller circle
    expect(wavefrontRingRadius({ ...b, positionLy: [0, 0, 3] }, 13.3)).toBeCloseTo(4, 12);
    expect(wavefrontRingRadius({ ...b, positionLy: [0, 0, 3] }, 10)).toBeNull();
  });

  it("A and B reach the receiver together at 11.3 in ID order; C stays pending in [0, 12]", () => {
    expect(deliveredSignalsAt(replay, RECEIVER, 11.3 - 1e-9)).toEqual([]);
    expect(deliveredSignalsAt(replay, RECEIVER, 11.3).map((d) => signalLetter(d.signalId))).toEqual(["A", "B"]);
    for (let t = 0; t <= 12; t += 0.25) {
      expect(pendingDeliveries(replay, RECEIVER, t).map((d) => [signalLetter(d.signalId), formatYears(d.arrivesAtJulianYears)])).toContainEqual(["C", "13.3"]);
    }
  });

  it("formats years with the decimals they need", () => {
    expect(formatYears(13.3)).toBe("13.3");
    expect(formatYears(2)).toBe("2.0");
    expect(formatYears(11.25)).toBe("11.25");
  });

  it("plan-view fit puts the scene bounds inside the free part of the screen (real three.js projection)", () => {
    const viewport = { width: 1440, height: 900 }, insets = { left: 376, top: 12, right: 12, bottom: 96 };
    const bounds = sceneBounds(replay);
    expect(bounds.min[0]).toBeCloseTo(-12, 12);
    expect(bounds.max[1]).toBeCloseTo(12, 12);
    const fit = fitPlanView(bounds, viewport, insets, 40);
    const camera = new THREE.PerspectiveCamera(40, viewport.width / viewport.height, 0.01, 1e4);
    camera.up.set(0, 1, 0);
    camera.position.set(fit.target[0], fit.target[1], fit.distance);
    camera.lookAt(fit.target[0], fit.target[1], 0);
    camera.updateMatrixWorld();
    const px = (x: number, y: number) => {
      const v = new THREE.Vector3(x, y, 0).project(camera);
      return [((v.x + 1) / 2) * viewport.width, ((1 - v.y) / 2) * viewport.height] as const;
    };
    const [x0, y0] = px(bounds.min[0], bounds.max[1]), [x1, y1] = px(bounds.max[0], bounds.min[1]);
    expect(x0).toBeGreaterThanOrEqual(insets.left);
    expect(x1).toBeLessThanOrEqual(viewport.width - insets.right);
    expect(y0).toBeGreaterThanOrEqual(insets.top);
    expect(y1).toBeLessThanOrEqual(viewport.height - insets.bottom);
    // one light-year in the plane is pixelsPerLy pixels
    expect(px(1, 0)[0] - px(0, 0)[0]).toBeCloseTo(fit.pixelsPerLy, 9);
  });
});
