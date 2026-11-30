import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { angularUmbraGap, umbraBoundary } from "./galilean-eclipse-timing.mts";

type Event = { kind: "umbra-ingress" | "umbra-maximum" | "umbra-egress"; jdTdb: number };
type Reference = { schema: string; metadata: { rowCount: number; stepMinutes: number; responseSha256: Record<string, string> }; events: Record<string, Event[]> };
type Result = {
  comparison: { passed: boolean; byMoon: Record<string, { referenceEvents: number; simulationEvents: number; missing: number; extra: number; maxAbsDeltaSeconds: number | null }> };
  penumbraComparison: { passed: boolean; byMoon: Record<string, { referenceEvents: number; simulationEvents: number; missing: number; extra: number; maxAbsDeltaSeconds: number | null }> };
  homepage: { missing: number; penumbraMissing: number; passed: boolean; maxAbsDeltaSeconds: { umbra: number; penumbra: number }; rows: { moon: string; kind: Event["kind"]; deltaSeconds: number }[]; penumbraRows: { moon: string; kind: string; deltaSeconds: number }[] };
};
const reference = JSON.parse(readFileSync(new URL("./horizons-galilean-eclipses.json", import.meta.url), "utf8")) as Reference;
const result = JSON.parse(readFileSync(new URL("./galilean-eclipse-timing-results.json", import.meta.url), "utf8")) as Result;

test("Jupiter can hide the Sun only for a moon behind Jupiter", () => {
  assert.ok(umbraBoundary([-421_700, 0, 0], [778_000_000, 0, 0])!.value < 0);
  assert.equal(umbraBoundary([421_700, 0, 0], [778_000_000, 0, 0]), null);
  assert.ok(umbraBoundary([-421_700, 70_000, 0], [778_000_000, 0, 0])!.value > 0);
  assert.ok(angularUmbraGap([778_421_700, 0, 0], [421_700, 0, 0]) < 0);
  assert.ok(Number.isNaN(angularUmbraGap([777_578_300, 0, 0], [-421_700, 0, 0])));
});

test("four aligned Horizons series and the homepage contact measurements match the saved reference", () => {
  assert.equal(reference.metadata.rowCount, 8641);
  assert.equal(reference.metadata.stepMinutes, 5);
  assert.equal(Object.keys(reference.metadata.responseSha256).length, 5);
  assert.equal(result.comparison.passed, true);
  assert.equal(result.penumbraComparison.passed, true);
  const expected = { io: 17, europa: 8, ganymede: 4, callisto: 0 };
  for (const [id, count] of Object.entries(expected)) {
    const events = reference.events[id] ?? [];
    assert.equal(events.length, 3 * count);
    for (const kind of ["umbra-ingress", "umbra-maximum", "umbra-egress"]) {
      assert.equal(events.filter(event => event.kind === kind).length, count);
    }
    for (let index = 1; index < events.length; index++) assert.ok(events[index].jdTdb > events[index - 1].jdTdb);
    const comparison = result.comparison.byMoon[id];
    assert.equal(comparison.referenceEvents, comparison.simulationEvents);
    assert.equal(comparison.missing + comparison.extra, 0);
    if (count) assert.ok(comparison.maxAbsDeltaSeconds! < 20);
    assert.equal(result.homepage.rows.filter(row => row.moon === id).length, 2 * count);
    const penumbra = result.penumbraComparison.byMoon[id];
    assert.equal(penumbra.referenceEvents, penumbra.simulationEvents);
    assert.equal(penumbra.missing + penumbra.extra, 0);
    assert.equal(result.homepage.penumbraRows.filter(row => row.moon === id).length, 2 * count);
  }
  assert.equal(result.homepage.missing, 0);
  assert.equal(result.homepage.penumbraMissing, 0);
  assert.equal(result.homepage.passed, true);
  assert.ok(result.homepage.maxAbsDeltaSeconds.umbra < 30);
  assert.ok(result.homepage.maxAbsDeltaSeconds.penumbra < 30);
  assert.ok(result.homepage.rows.every(row => Number.isFinite(row.deltaSeconds) && Math.abs(row.deltaSeconds) < 30));
  assert.ok(result.homepage.penumbraRows.every(row => Number.isFinite(row.deltaSeconds) && Math.abs(row.deltaSeconds) < 30));
});
