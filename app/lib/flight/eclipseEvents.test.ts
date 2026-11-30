import { describe, expect, it } from "vitest";
import demo from "../astro/fixtures/demo-eclipse-events.json";
import { deriveMissionEclipseEvents, eclipseGeometry, searchEclipseEvents, type EclipseModel, type EclipseVectors } from "./eclipseEvents";

const model: EclipseModel = {
  shape: "sphere", illumination: "finite-sun-disc", correction: "geometric-NONE", frame: "ICRF",
  sunBodyId: "sun", sunRadiusKm: 695_700, occulterBodyId: "earth", occulterRadiusKm: 6_378.137,
};
const tdb = (secondsSinceJ2000: number) => ({ scale: "TDB" as const, secondsSinceJ2000 });
const searchDefaults = (start: number, end: number) => ({ start: tdb(start), end: tdb(end), model, ephemerisRevision: "fixture-eclipse-v1", scanStepS: 100, timeToleranceS: 1e-7, sourceReference: "analytic test" });

const alignmentModel = { ...model, sunRadiusKm: 1, occulterRadiusKm: 0.5 };
const umbraOnly = { ...searchDefaults(0, 100), model: alignmentModel, boundaries: ["umbra"] as const };

function alignedAtDistance(distance: number): EclipseVectors {
  return { sunFromCraftKm: [2, 0, 0], occulterFromCraftKm: [distance, 0, 0] };
}

function crossingGeometry(secondsSinceJ2000: number): EclipseVectors {
  return { sunFromCraftKm: [150_000_000, 0, 0], occulterFromCraftKm: [10_000, -20_000 + secondsSinceJ2000 * 10, 0] };
}

describe("finite-sun-disc eclipse events", () => {
  it("classifies sunlit, penumbra and umbra with a spherical occulter", () => {
    expect(eclipseGeometry(crossingGeometry(0), model).phase).toBe("sunlit");
    expect(eclipseGeometry(crossingGeometry(1500), model).phase).toBe("umbra");
    expect(eclipseGeometry(crossingGeometry(2000), model).phase).toBe("umbra");
    expect(eclipseGeometry(crossingGeometry(4000), model).phase).toBe("sunlit");
  });

  it("finds ordered penumbra and umbra entry/exit roots", () => {
    const result = searchEclipseEvents(tdbValue => crossingGeometry(tdbValue.secondsSinceJ2000), searchDefaults(0, 4000));
    expect(result.initialPhase).toBe("sunlit");
    expect(result.finalPhase).toBe("sunlit");
    expect(result.events.map(event => [event.kind, event.boundary])).toEqual([
      ["eclipse-in", "penumbra"], ["eclipse-in", "umbra"], ["eclipse-out", "umbra"], ["eclipse-out", "penumbra"],
    ]);
    expect(result.events.every(event => event.sourceReference === "analytic test" && event.timeUncertaintyS! <= 1e-7)).toBe(true);
    expect(result.events.every((event, index) => index === 0 || event.tdb.secondsSinceJ2000 > result.events[index - 1]!.tdb.secondsSinceJ2000)).toBe(true);
  });

  it("does not invent entry at a window that starts inside an eclipse", () => {
    const result = searchEclipseEvents(tdbValue => crossingGeometry(tdbValue.secondsSinceJ2000), searchDefaults(1500, 4000));
    expect(result.initialPhase).toBe("umbra");
    expect(result.events.map(event => [event.kind, event.boundary])).toEqual([
      ["eclipse-out", "umbra"], ["eclipse-out", "penumbra"],
    ]);
  });

  it("handles a behind-occultor no-eclipse case", () => {
    const noEclipse = searchEclipseEvents(() => ({ sunFromCraftKm: [150_000_000, 0, 0], occulterFromCraftKm: [200_000_000, 0, 0] }), searchDefaults(0, 1000));
    expect(noEclipse.initialPhase).toBe("sunlit");
    expect(noEclipse.events).toHaveLength(0);
  });

  it.each([1, -1])("resolves two sub-second transitions away from the scan midpoint, side %s", side => {
    const result = searchEclipseEvents(
      ({secondsSinceJ2000: time}) => alignedAtDistance(1 + side * 5e-5 * ((time - 23) ** 2 - 0.2 ** 2)),
      umbraOnly,
    );
    expect(result.events.map(event => event.kind)).toEqual(side === 1 ? ["eclipse-in", "eclipse-out"] : ["eclipse-out", "eclipse-in"]);
    expect(result.events[0]!.tdb.secondsSinceJ2000).toBeCloseTo(22.8, 6);
    expect(result.events[1]!.tdb.secondsSinceJ2000).toBeCloseTo(23.2, 6);
  });

  it("records a tangent away from the scan midpoint with no transition", () => {
    const result = searchEclipseEvents(
      ({secondsSinceJ2000: time}) => alignedAtDistance(1 + 5e-5 * (time - 23) ** 2),
      umbraOnly,
    );
    expect(result.events).toHaveLength(0);
    expect(result.contacts.map(contact => contact.kind)).toEqual(["grazing"]);
    expect(result.contacts[0]!.tdb.secondsSinceJ2000).toBeCloseTo(23, 5);
  });

  it("distinguishes an exact sample crossing from a confinement edge", () => {
    const at = ({secondsSinceJ2000: time}: ReturnType<typeof tdb>) => alignedAtDistance(1 + 0.001 * (time - 100));
    const result = searchEclipseEvents(at, {...umbraOnly, end: tdb(200)});
    expect(result.events.map(event => [event.kind, event.tdb.secondsSinceJ2000, event.bracketTdbSeconds])).toEqual([
      ["eclipse-out", 100, [100, 100]],
    ]);
    const edge = searchEclipseEvents(at, {...umbraOnly, start: tdb(100), end: tdb(200)});
    expect(edge.events).toHaveLength(0);
    expect(edge.contacts.map(contact => [contact.kind, contact.tdb.secondsSinceJ2000])).toEqual([["window-edge",100]]);
  });

  it("returns a best bracket if the time tolerance is below a TDB float64 spacing", () => {
    const start = 848_100_000;
    const result = searchEclipseEvents(
      ({secondsSinceJ2000: time}) => alignedAtDistance(1 + 1e-3 * (time - start - 23.456789)),
      {...umbraOnly, start: tdb(start), end: tdb(start + 100), timeToleranceS: 1e-12},
    );
    expect(result.events).toHaveLength(1);
    expect(Math.abs(result.events[0]!.tdb.secondsSinceJ2000 - (start + 23.456789))).toBeLessThan(2e-7);
    expect(result.events[0]!.timeUncertaintyS).toBeLessThanOrEqual(2e-7);
  });

  it("rejects a search across a source gap before any geometry evaluation", () => {
    const segment = (start: number, end: number) => ({
      frame: "ICRF" as const, center: {bodyId: "earth"}, timeSystem: "TDB" as const,
      states: [], usableStart: tdb(start), usableEnd: tdb(end),
    });
    expect(() => deriveMissionEclipseEvents({
      ...searchDefaults(5, 25),
      ephemeris: {craftId:"test", name:"test", source:"OEM", sourceReference:"test", notes:[],
        segments: [segment(0,10), segment(20,30)]},
      segmentIndex: 0, evaluator: {bodyState: () => {throw new Error("must not evaluate");}},
    })).toThrow(/crosses mission segment bounds/);
  });

  it("keeps the UI fixture explicitly separate from derived events", () => {
    expect(demo.provenance.basis).toBe("fixture");
    expect(demo.search).toBeNull();
    expect(demo.events.every(event => event.sourceReference.includes("UI mock"))).toBe(true);
    expect(demo.events.every(event => event.bracketTdbSeconds === null)).toBe(true);
  });

  it("rejects reversed windows and unsupported geometry", () => {
    expect(() => searchEclipseEvents(tdbValue => crossingGeometry(tdbValue.secondsSinceJ2000), {...searchDefaults(10, 0)})).toThrow(RangeError);
    expect(() => searchEclipseEvents(tdbValue => crossingGeometry(tdbValue.secondsSinceJ2000), {...searchDefaults(0, 10), model: {...model, correction: "LT" as "geometric-NONE"}})).toThrow(RangeError);
  });
});
