import { describe, expect, it } from "vitest";
import {
  compareFictionCivilizationEnsembles,
  fictionCivilizationEnsembleGrid,
  FictionCivilizationEnsembleAccumulator,
  summarizeFictionCivilizationSeed,
} from "./fictionCivilizationEnsemble";
import {
  hanhaiCivilizationRunOptions,
  runFictionCivilizationReplay,
  type FictionCivilizationSnapshot,
} from "./fictionCivilizationReplay";
import { loadFictionSignalDemo } from "./fictionSignalReplay";
import { loadHourglassClimate } from "./hourglassClimate";

async function example() {
  const [signals, climate] = await Promise.all([loadFictionSignalDemo(), loadHourglassClimate()]);
  const options = { ...hanhaiCivilizationRunOptions(signals, climate, 41), endJulianYears: 100 };
  return { options, grid: fictionCivilizationEnsembleGrid(options) };
}

describe("civilization ensemble", () => {
  it("streams identical frames and samples cumulative counts from the original rule ticks", async () => {
    const { options, grid } = await example();
    expect(grid.startJulianYears).toBe(0);
    const snapshots: FictionCivilizationSnapshot[] = [];
    const streamed = summarizeFictionCivilizationSeed(options, grid, snapshot => snapshots.push(snapshot));
    const ordinary = runFictionCivilizationReplay(options);
    expect(snapshots).toEqual(ordinary.snapshots);
    expect(ordinary.snapshots).toHaveLength(51);
    const accumulator = new FictionCivilizationEnsembleAccumulator(grid, 41, 1);
    accumulator.add(41, streamed);
    const result = accumulator.finish();
    expect(result.checkpoints.map(checkpoint => checkpoint.timeJulianYears)).toEqual([0, 50, 100]);
    expect(result.checkpoints[0]!.civilizations.every(civilization => civilization.contactedCount === 0)).toBe(true);
    for (const civilization of result.checkpoints[1]!.civilizations) {
      const state = ordinary.snapshots[25]!.states.find(state => state.id === civilization.id)!;
      expect(civilization.energy.median).toBe(state.energy);
      expect(civilization.water.p10).toBe(state.water);
      const actions = ordinary.events.filter(event => event.kind === "action" && event.civilizationId === state.id && event.tick <= 25);
      for (const kind of ["broadcast", "research", "go-silent"] as const) {
        expect(civilization.cumulativeActions[kind].median).toBe(actions.filter(event => event.action === kind).length);
      }
    }
    expect(result.firstContactByCivilization.find(row => row.id === "fiction:civ/receiver")?.timesJulianYears?.median).toBe(11.3);
  });

  it("uses seed rank for the prefix regardless of worker completion order", async () => {
    const { options, grid } = await example();
    const accumulator = new FictionCivilizationEnsembleAccumulator(grid, 41, 3);
    const third = summarizeFictionCivilizationSeed({ ...options, seed: 43 }, grid);
    accumulator.add(43, third);
    expect(() => accumulator.finish(2)).toThrow(/incomplete/);
    expect(() => accumulator.add(43, third)).toThrow(/unexpected seed/i);
    const first = summarizeFictionCivilizationSeed(options, grid);
    accumulator.add(41, first);
    accumulator.add(42, summarizeFictionCivilizationSeed({ ...options, seed: 42 }, grid));
    const prefix = new FictionCivilizationEnsembleAccumulator(grid, 41, 1);
    prefix.add(41, first);
    expect(accumulator.finish(1)).toEqual(prefix.finish());
    const larger = accumulator.finish();
    expect(larger.seedRange).toEqual({ startInclusive: 41, endExclusive: 44 });
    expect(compareFictionCivilizationEnsembles(larger, larger)).toMatchObject({ continuousPassed: true, countPassed: true, maxFiniteRelativeChange: 0, maxCountDifference: 0 });
  });

  it("reports an unobserved contact separately from timing quantiles", async () => {
    const { options, grid } = await example();
    const withoutSignals = { ...options, signalReplay: { ...options.signalReplay, emissions: [], deliveries: [] } };
    const accumulator = new FictionCivilizationEnsembleAccumulator(grid, 41, 2);
    accumulator.add(41, summarizeFictionCivilizationSeed(withoutSignals, grid));
    accumulator.add(42, summarizeFictionCivilizationSeed({ ...options, seed: 42 }, grid));
    const report = accumulator.finish();
    expect(report.firstContactByCivilization).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "fiction:civ/receiver", observedCount: 1, noContactCount: 1,
        timesJulianYears: { p10: 11.3, median: 11.3, p90: 11.3 } }),
    ]));
    expect(compareFictionCivilizationEnsembles(accumulator.finish(1), report).continuousPassed).toBe(false);
  });
});
