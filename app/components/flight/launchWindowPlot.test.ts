import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import grid from "./data/f5-launch-windows.json";
import transfer from "./data/f5-earth-mars-transfer.json";
import { c3Color, c3RampPosition, C3_MAX, C3_MIN, gridCell, lowestC3Index, type LaunchWindowGridData, type TransferData } from "./launchWindowPlot";

const g = grid as unknown as LaunchWindowGridData;
const tr = transfer as unknown as TransferData;
type SrcCell = { departureUtc: string; arrivalUtc: string; timeOfFlightDays: number; status: string; c3Km2PerSec2?: number; departureVInfKmPerSec?: number; arrivalVInfKmPerSec?: number };
const src = JSON.parse(readFileSync(new URL("../../../docs/handoff/f5-earth-mars-grid.json", import.meta.url), "utf8")) as { best: SrcCell; grid: { cells: SrcCell[] } };
const report = JSON.parse(readFileSync(new URL("../../../docs/handoff/f5-de440-refinement.json", import.meta.url), "utf8")) as { arrivalPositionErrorKm: number; arrivalVInfKmPerSec: number };

describe("F5-v launch-window data", () => {
  it("every cell of Codex's grid is in the page data with the same values (none dropped, none rounded)", () => {
    expect(src.grid.cells.length).toBe(g.c3Km2PerSec2.length);
    for (const c of src.grid.cells) {
      const d = g.departureUtc.indexOf(c.departureUtc), t = g.timeOfFlightDays.indexOf(c.timeOfFlightDays);
      const cell = gridCell(g, d, t);
      expect(cell.arrivalUtc).toBe(c.arrivalUtc);
      expect(cell.status).toBe(c.status);
      expect(cell.c3).toBe(c.status === "ok" ? c.c3Km2PerSec2 : null);
      expect(cell.departureVInf).toBe(c.status === "ok" ? c.departureVInfKmPerSec : null);
      expect(cell.arrivalVInf).toBe(c.status === "ok" ? c.arrivalVInfKmPerSec : null);
    }
  });

  it("the ringed best cell is the grid's published best and the smallest C3 of all cells", () => {
    const best = gridCell(g, Math.floor(g.bestIndex / g.timeOfFlightDays.length), g.bestIndex % g.timeOfFlightDays.length);
    expect(lowestC3Index(g)).toBe(g.bestIndex);
    expect(best.departureUtc).toBe(src.best.departureUtc);
    expect(best.timeOfFlightDays).toBe(src.best.timeOfFlightDays);
    expect(best.c3).toBe(src.best.c3Km2PerSec2);
    expect(Math.min(...src.grid.cells.filter((c) => c.status === "ok").map((c) => c.c3Km2PerSec2!))).toBe(best.c3);
  });

  it("colour: monotone in C3, clamped outside [C3_MIN, C3_MAX], no colour for an unsolved cell", () => {
    expect(c3RampPosition(C3_MIN / 2)).toBe(0);
    expect(c3RampPosition(C3_MAX * 10)).toBe(1);
    const xs = [8, 9, 12, 20, 40, 99];
    for (let i = 1; i < xs.length; i++) expect(c3RampPosition(xs[i]!)).toBeGreaterThan(c3RampPosition(xs[i - 1]!));
    expect(c3Color(null)).toBeNull();
    expect(c3Color(5)).toBe("rgb(205,226,251)");
    expect(c3Color(1000)).toBe("rgb(13,54,107)");
  });

  it("an unsolved cell keeps its status and reason, gets no ramp colour, and is never the lowest C3", () => {
    // Codex's grid has no failed cells, so mark one (the published best) as failed in a copy
    const f: LaunchWindowGridData = { ...g, c3Km2PerSec2: [...g.c3Km2PerSec2], failed: [{ i: g.bestIndex, status: "lambert-failed", reason: "no convergence" }] };
    f.c3Km2PerSec2[g.bestIndex] = null;
    const nt = g.timeOfFlightDays.length, cell = gridCell(f, Math.floor(g.bestIndex / nt), g.bestIndex % nt);
    expect(cell.status).toBe("lambert-failed");
    expect(cell.reason).toBe("no convergence");
    expect(c3Color(cell.c3)).toBeNull();
    expect(lowestC3Index(f)).not.toBe(g.bestIndex);
  });

  it("refined transfer: Codex's report reproduced; starts at Earth, ends at the Mars barycentre within the residual", () => {
    expect(tr.arrivalPositionErrorKm).toBe(report.arrivalPositionErrorKm);
    expect(tr.arrivalVInfKmPerSec).toBe(report.arrivalVInfKmPerSec);
    const n = tr.craft.posKm.length;
    expect(n).toBe(321);
    expect(tr.craft.tdb.at(-1)! - tr.craft.tdb[0]!).toBeCloseTo(320 * 86400, 0);
    const dist = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
    expect(dist(tr.craft.posKm[0]!, tr.earthAtCraftEpochs[0]!)).toBeLessThan(1e-6);
    expect(Math.abs(dist(tr.craft.posKm[n - 1]!, tr.marsAtCraftEpochs[n - 1]!) - tr.arrivalPositionErrorKm)).toBeLessThan(1e-6);
  });
});
