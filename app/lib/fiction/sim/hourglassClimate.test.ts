import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import {
  defaultFictionCivilizationAgents, loadHanhaiCivilizationDemo, observationsFor,
  rerunFictionCivilizationReplay, runFictionCivilizationReplay,
} from "./fictionCivilizationReplay";
import { loadFictionSignalDemo } from "./fictionSignalReplay";
import { loadHourglassClimate, readHourglassClimate } from "./hourglassClimate";

const hanhai = "fiction:civ/receiver" as const;
const sourceA = "fiction:civ/source-a" as const;
const sourceB = "fiction:civ/source-b" as const;

function climateAgent(agents: ReturnType<typeof defaultFictionCivilizationAgents>, band: number) {
  return agents.map(agent => agent.id === hanhai ? { ...agent, latitudeBandIndex: band } : agent);
}

describe("X2-c Hourglass climate and civilization replay", () => {
  it("publishes the full 10,000 years and samples only completed climate nodes", async () => {
    const series = await loadHourglassClimate();
    expect(series.outerSemimajorAxisAu).toBe(64);
    expect(series.latitudeDeg).toHaveLength(32);
    expect(series.starIds).toEqual(["fiction:star/heng", "fiction:star/banhuo", "fiction:star/youtong"]);
    expect(series.nodes).toHaveLength(6_836);
    expect(series.nodes[0]!.elapsedJulianYears).toBe(-3_670);
    expect(series.nodes.at(-1)!.elapsedJulianYears).toBe(10_000);
    const forwardOffset = series.nodes.findIndex(node => node.elapsedJulianYears === 0);
    expect(forwardOffset).toBe(1_835);
    expect(series.nodeStepJulianYears).toBeLessThanOrEqual(series.outerPeriodJulianYears / 50);
    expect(readHourglassClimate(series, 16, -3_669.999)).toMatchObject({ nodeIndex: 0, nodeJulianYears: -3_670 });
    expect(readHourglassClimate(series, 16, -3_668)).toEqual({
      nodeIndex: 1, nodeJulianYears: -3_668, temperatureK: series.nodes[1]!.temperatureK[16],
      irradianceWm2ByStar: series.nodes[1]!.irradianceWm2ByStar,
    });
    expect(readHourglassClimate(series, 16, 1.999)).toMatchObject({ nodeIndex: forwardOffset, nodeJulianYears: 0 });
    expect(readHourglassClimate(series, 16, 2)).toEqual({
      nodeIndex: forwardOffset + 1, nodeJulianYears: 2, temperatureK: series.nodes[forwardOffset + 1]!.temperatureK[16],
      irradianceWm2ByStar: series.nodes[forwardOffset + 1]!.irradianceWm2ByStar,
    });
    expect(readHourglassClimate(series, 16, 10_000).nodeIndex).toBe(6_835);
    expect(() => readHourglassClimate(series, 16, 10_000.01)).toThrow(RangeError);
  });

  it("raises next-step resources monotonically with warmth and irradiance for the same decision", async () => {
    const [series, signals] = await Promise.all([loadHourglassClimate(), loadFictionSignalDemo()]);
    const band = 16;
    const forwardOffset = series.nodes.findIndex(node => node.elapsedJulianYears === 0);
    const agents = climateAgent(defaultFictionCivilizationAgents(signals), band);
    const simulate = (temperature: number, flux: number) => runFictionCivilizationReplay({
      signalReplay: { ...signals, emissions: [], deliveries: [] }, agents, seed: 7, endJulianYears: 2, stepJulianYears: 2,
      climateSeries: { ...series, nodes: series.nodes.slice(forwardOffset, forwardOffset + 2).map(node => ({ ...node,
        temperatureK: node.temperatureK.map((value, index) => index === band ? temperature : value),
        irradianceWm2ByStar: [flux, 10, 1],
      })) },
    }).snapshots[1]!.states.find(state => state.id === hanhai)!;

    const baseline = simulate(260, 1000);
    const warmer = simulate(280, 1000);
    const brighter = simulate(260, 1500);
    expect(warmer.action).toBe(baseline.action);
    expect(brighter.action).toBe(baseline.action);
    expect(warmer.water).toBeGreaterThan(baseline.water);
    expect(warmer.energy).toBeGreaterThan(baseline.energy);
    expect(brighter.energy).toBeGreaterThan(baseline.energy);
    expect(brighter.water).toBe(baseline.water);
    expect(warmer.climate).toMatchObject({ nodeIndex: 1, temperatureK: 280 });
  });

  it("rejects missing climate coverage, invalid latitude assignments and gaps", async () => {
    const [series, signals] = await Promise.all([loadHourglassClimate(), loadFictionSignalDemo()]);
    const options = { signalReplay: signals, seed: 7, stepJulianYears: 2 } as const;
    const agents = climateAgent(defaultFictionCivilizationAgents(signals), 16);
    expect(() => runFictionCivilizationReplay({ ...options, agents })).toThrow(/latitude assignments require/);
    expect(() => runFictionCivilizationReplay({ ...options, agents,
      climateSeries: { ...series, nodes: series.nodes.slice(series.nodes.findIndex(node => node.elapsedJulianYears === 0), series.nodes.findIndex(node => node.elapsedJulianYears === 0) + 2) },
    })).toThrow(/entire civilization replay window/);
    expect(() => runFictionCivilizationReplay({ ...options, climateSeries: series,
      agents: climateAgent(defaultFictionCivilizationAgents(signals), 32),
    })).toThrow(/latitude range/);
    expect(() => runFictionCivilizationReplay({ ...options, agents,
      climateSeries: { ...series, nodes: [series.nodes[series.nodes.findIndex(node => node.elapsedJulianYears === 0)]!, series.nodes[series.nodes.findIndex(node => node.elapsedJulianYears === 0) + 2]!] },
    })).toThrow(/Invalid Hourglass climate node/);
  });

  it("replays every climate-driven frame exactly and exposes only received signals", async () => {
    const replay = await loadHanhaiCivilizationDemo();
    expect(replay.ruleVersion).toBe("x2-rule-v2");
    expect(replay.snapshots).toHaveLength(5_001);
    const series = replay.climateSeries!;
    const forwardOffset = series.nodes.findIndex(node => node.elapsedJulianYears === replay.window.startJulianYears);
    for (const [index, frame] of replay.snapshots.entries()) {
      const node = series.nodes[forwardOffset + index]!;
      for (const state of frame.states) {
        assert(Number.isFinite(state.energy) && state.energy >= 0);
        assert(Number.isFinite(state.water) && state.water >= 0);
        assert(index === 0 ? state.action === null : typeof state.action === "string");
        if (state.id === hanhai) {
          assert.equal(state.latitudeBandIndex, 16);
          assert.deepEqual(state.climate, { nodeIndex: forwardOffset + index, nodeJulianYears: node.elapsedJulianYears,
            temperatureK: node.temperatureK[16], irradianceWm2ByStar: node.irradianceWm2ByStar });
        } else {
          assert.equal(state.latitudeBandIndex, null);
          assert.equal(state.climate, null);
        }
      }
    }
    const repeated = rerunFictionCivilizationReplay(replay);
    assert.deepEqual(repeated, replay);
    const alternate = rerunFictionCivilizationReplay(replay, replay.seed + 1);
    expect(alternate.snapshots.some((frame, i) => frame.stateHashAfter !== replay.snapshots[i]!.stateHashAfter)).toBe(true);
    expect(observationsFor(replay, hanhai, 11.3 - 1e-8)).toEqual([]);
    expect(observationsFor(replay, hanhai, 11.3).map(event => event.signalId))
      .toEqual(["fiction:signal/a", "fiction:signal/b"]);
    expect(observationsFor(replay, sourceA, 11.3)).toEqual([]);
    expect(observationsFor(replay, sourceB, 13.3)).toEqual([]);
    expect(observationsFor(replay, hanhai, 13.3).map(event => event.signalId))
      .toContain("fiction:signal/c");
  }, 20_000);
});
