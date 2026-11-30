import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { EarthMarsMissionInputs } from "../app/lib/flight/earthMarsMission";
import type { EarthMarsWindowCell } from "../app/lib/flight/earthMarsWindows";

const require = createRequire(import.meta.url);
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { naifIdForBody } = require("../app/lib/astro/bodyCatalog.ts") as typeof import("../app/lib/astro/bodyCatalog");
const { fromTdb } = require("../app/lib/astro/timeScales.ts") as typeof import("../app/lib/astro/timeScales");
const { importEpoch } = require("../app/lib/flight/importTime.ts") as typeof import("../app/lib/flight/importTime");
const { EARTH_MARS_FORCE_BODIES, propagateEarthMarsMission, resolveEarthMarsMissionInputs } =
  require("../app/lib/flight/earthMarsMission.ts") as typeof import("../app/lib/flight/earthMarsMission");
const { optimizeEarthMarsMissionWindows } =
  require("../app/lib/flight/earthMarsOptimization.ts") as typeof import("../app/lib/flight/earthMarsOptimization");
const { norm, subtract } = require("../app/lib/flight/planetaryConics.ts") as typeof import("../app/lib/flight/planetaryConics");

const action = process.argv[2] ?? "--check";
assert.ok(action === "--check" || action === "--write", "Use --check or --write");
const root = resolve(import.meta.dirname, "..");
const dayS = 86_400;
const bodies = ["sun", ...EARTH_MARS_FORCE_BODIES];
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const library = resolve(process.env.SOLAR_SIM_CSPICE_DLL ?? "D:/SolarSimData/reference/cspice/cspice.dll");
const kernelBytes = readFileSync(kernelPath);
const de440Sha256 = createHash("sha256").update(kernelBytes).digest("hex");
const archive = JSON.parse(readFileSync(join(root, "docs/handoff/f8-earth-mars-windows-report.json"), "utf8")) as {
  scope: { de440Sha256: string };
  alternate: {
    request: { departureDatesUtc: string[]; flightDays: number[]; inputs: EarthMarsMissionInputs };
    cells: EarthMarsWindowCell[];
    selectedIndex: number;
  };
};
assert.equal(de440Sha256, archive.scope.de440Sha256, "Use the grid's DE440s kernel for a like-for-like comparison");
const { request, cells: archivedCells, selectedIndex: archivedWinner } = archive.alternate;
const departures = request.departureDatesUtc.map(utc => importEpoch(utc, "UTC").secondsSinceJ2000);
const { vehicle, target } = resolveEarthMarsMissionInputs(request.inputs);
const marsSemimajorAxisKm = target.marsRadiusKm + (target.periapsisAltitudeKm + target.apoapsisAltitudeKm) / 2;
const periodS = 2 * Math.PI * Math.sqrt(marsSemimajorAxisKm ** 3 / (DE440_GM[4]! / 1e9));
const evaluator = new De440Evaluator(parseDe440Kernel(kernelBytes), {
  start: { scale: "TDB", secondsSinceJ2000: Math.min(...departures) - dayS },
  end: { scale: "TDB", secondsSinceJ2000: Math.max(...departures) + (Math.max(...request.flightDays) + 3) * dayS + periodS },
  bodyIds: bodies, frame: "ICRF", center: { bodyId: "sun" },
}, de440Sha256);

const options = { maxLocalPolls: 16, relativeStepTolerance: 1 / 512 };
const search = optimizeEarthMarsMissionWindows(evaluator, departures, request.flightDays, request.inputs, {
  ...options,
  onTrial: cell => {
    const result = cell.status === "feasible" ? cell.metrics.totalIdealDeltaVKmPerSec.toFixed(9) + " km/s" : cell.detail;
    console.error(cell.phase, cell.departureTdbSeconds, cell.nominalFlightDays, cell.status, result);
  },
});
const { grid, selected, bounds, trials } = search;
assert.ok(grid.selected && selected && search.status === "feasible", "The grid and continuous run must have feasible capture");
assert.equal(grid.selected.cellIndex, archivedWinner, "Original grid ranking changed");
assert.equal(grid.cells.length, archivedCells.length);
let maxArchivedObjectiveDifferenceKmPerSec = 0;
for (const [i, cell] of grid.cells.entries()) {
  const archived = archivedCells[i]!;
  assert.equal(cell.departureTdbSeconds, archived.departureTdbSeconds);
  assert.equal(cell.nominalFlightDays, archived.nominalFlightDays);
  assert.ok(cell.status === "feasible" && archived.status === "feasible", "Expected all six historical grid cells to remain feasible");
  maxArchivedObjectiveDifferenceKmPerSec = Math.max(maxArchivedObjectiveDifferenceKmPerSec,
    Math.abs(cell.metrics.totalIdealDeltaVKmPerSec - archived.metrics.totalIdealDeltaVKmPerSec));
}
assert.ok(maxArchivedObjectiveDifferenceKmPerSec < 1e-6, "Grid objective drift exceeds 1 mm/s");
const bestGridCell = grid.cells[grid.selected.cellIndex]!;
assert.equal(bestGridCell.status, "feasible");
assert.ok(selected.cell.metrics.totalIdealDeltaVKmPerSec <= bestGridCell.metrics.totalIdealDeltaVKmPerSec,
  "The selected design must match or improve the best grid score");
assert.ok(trials.some(cell => cell.phase === "coarse" && !departures.includes(cell.departureTdbSeconds) &&
  !request.flightDays.includes(cell.nominalFlightDays)), "Expected a trial inside both grid intervals");
assert.ok(search.localPolls > 0 && trials.some(cell => cell.phase === "local"), "Expected off-grid local refinement");
const visited = new Set<string>();
for (const cell of [...grid.cells, ...trials]) {
  const { departureTdbSeconds: epoch, nominalFlightDays: days } = cell;
  assert.ok(epoch >= bounds.departureTdbSeconds[0] && epoch <= bounds.departureTdbSeconds[1]);
  assert.ok(days >= bounds.nominalFlightDays[0] && days <= bounds.nominalFlightDays[1]);
  const key = epoch + "/" + days;
  assert.ok(!visited.has(key), "Repeated trial " + key);
  visited.add(key);
  if (cell.status === "feasible") {
    assert.ok(selected.cell.metrics.totalIdealDeltaVKmPerSec <= cell.metrics.totalIdealDeltaVKmPerSec);
  }
}

const guardCases = [
  { constraint: "propellant", inputs: { ...request.inputs, initialPropellantKg: 1_500 } },
  { constraint: "earth-thrust", inputs: { ...request.inputs, earthThrustLimitN: 10_000 } },
].map(({ constraint, inputs }) => {
  const result = optimizeEarthMarsMissionWindows(evaluator, [bestGridCell.departureTdbSeconds], [bestGridCell.nominalFlightDays], inputs);
  const cell = result.grid.cells[0];
  assert.ok(cell?.status === "constraint-violation" && cell.constraint === constraint, JSON.stringify(cell));
  assert.equal(result.selected, null);
  return cell;
});

const { design } = selected.solution;
const nominal = selected.run;
assert.deepEqual(design.inputs, grid.configuration.inputs);
assert.equal(design.departureTdbS, selected.cell.departureTdbSeconds);
assert.ok(design.earthThrustN > 0 && design.earthThrustN <= vehicle.maxEarthThrustN);
assert.ok(design.captureEndTdbS > design.captureStartTdbS);
const insertionResiduals = (elements: { periapsisRadiusKm: number; apoapsisRadiusKm: number }) => ({
  periapsisM: 1_000 * (elements.periapsisRadiusKm - target.marsRadiusKm - target.periapsisAltitudeKm),
  apoapsisM: 1_000 * (elements.apoapsisRadiusKm - target.marsRadiusKm - target.apoapsisAltitudeKm),
});
const nominalResidualsM = insertionResiduals(nominal.insertionElements);
assert.ok(Math.abs(nominalResidualsM.periapsisM) < 1 && Math.abs(nominalResidualsM.apoapsisM) < 1);
assert.ok(selected.cell.metrics.remainingPropellantKg > 0 && selected.cell.metrics.capture.closestSampledAltitudeKm > 0);

console.error("Repropagating the selected fixed design with a tighter TypeScript integration");
const tight = propagateEarthMarsMission(evaluator, design, true);
const tightLegs = nominal.legs.map((leg, i) => {
  const refined = tight.legs[i]!;
  assert.equal(refined.id, leg.id);
  assert.equal(refined.trajectory.samples.length, leg.trajectory.samples.length);
  let positionM = 0, velocityMPerSec = 0, massKg = 0;
  for (const [j, sample] of leg.trajectory.samples.entries()) {
    const other = refined.trajectory.samples[j]!;
    assert.equal(other.tdb.secondsSinceJ2000, sample.tdb.secondsSinceJ2000);
    positionM = Math.max(positionM, 1_000 * norm(subtract(sample.pos, other.pos)));
    velocityMPerSec = Math.max(velocityMPerSec, 1_000 * norm(subtract(sample.vel, other.vel)));
    massKg = Math.max(massKg, Math.abs(sample.massKg - other.massKg));
  }
  return { id: leg.id, positionM, velocityMPerSec, massKg };
});
const tightResidualsM = insertionResiduals(tight.insertionElements);
assert.ok(Math.abs(tightResidualsM.periapsisM) < 5 && Math.abs(tightResidualsM.apoapsisM) < 5);

const referenceInput = {
  design,
  bodies: bodies.map(id => ({ naifId: naifIdForBody(id), gmKm3PerSec2: DE440_GM[naifIdForBody(id)]! / 1e9 })),
  burns: {
    earth: { direction: 1, thrustN: design.earthThrustN, ispS: vehicle.earthIspS },
    mars: { direction: -1, thrustN: vehicle.marsThrustN, ispS: vehicle.marsIspS },
  },
  legs: nominal.legs.map(({ id, trajectory }) => {
    assert.ok(trajectory.origin !== "SSB", "Missing mission leg centre");
    return { id, naifId: naifIdForBody(trajectory.origin.bodyId),
      rows: trajectory.samples.map(sample => [sample.tdb.secondsSinceJ2000, ...sample.pos, ...sample.vel, sample.massKg]) };
  }),
};
console.error("Repropagating all five legs from the parking orbit with CSPICE / SciPy");
const independent = spawnSync(process.env.SOLAR_SIM_PYTHON ?? "python", [
  "-B", join(root, "scripts/validate-earth-mars-mission-reference.py"), "--kernel", kernelPath, "--library", library,
], {
  input: JSON.stringify(referenceInput), encoding: "utf8", timeout: 300_000, maxBuffer: 1_048_576,
  env: { ...process.env, OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "1" },
});
assert.ifError(independent.error);
assert.equal(independent.status, 0, independent.stderr);
type Gap = { value: number; index: number; tdbSecondsSinceJ2000: number };
const reference = JSON.parse(independent.stdout) as {
  scipyVersion: string;
  legs: { id: string; continuousFromParkingOrbit: { positionKm: Gap; velocityKmPerSec: Gap; massKg: Gap } }[];
  referenceInsertion: { periapsisRadiusKm: number; apoapsisRadiusKm: number; semimajorAxisKm: number; eccentricity: number };
};
assert.deepEqual(reference.legs.map(leg => leg.id), nominal.legs.map(leg => leg.id));
const independentMax = {
  positionM: 1_000 * Math.max(...reference.legs.map(leg => leg.continuousFromParkingOrbit.positionKm.value)),
  velocityMPerSec: 1_000 * Math.max(...reference.legs.map(leg => leg.continuousFromParkingOrbit.velocityKmPerSec.value)),
  massKg: Math.max(...reference.legs.map(leg => leg.continuousFromParkingOrbit.massKg.value)),
};
const tightMax = {
  positionM: Math.max(...tightLegs.map(leg => leg.positionM)),
  velocityMPerSec: Math.max(...tightLegs.map(leg => leg.velocityMPerSec)),
  massKg: Math.max(...tightLegs.map(leg => leg.massKg)),
};
const referenceResidualsM = insertionResiduals(reference.referenceInsertion);
for (const errors of [tightMax, independentMax]) {
  assert.ok(errors.positionM < 20 && errors.velocityMPerSec < 0.02 && errors.massKg < 1e-6,
    "Repropagation missed the full-trajectory tolerances: " + JSON.stringify(errors));
  assert.ok(selected.cell.metrics.remainingPropellantKg > errors.massKg);
}
assert.ok(reference.referenceInsertion.semimajorAxisKm > 0 && reference.referenceInsertion.eccentricity < 1);
assert.ok(Math.abs(referenceResidualsM.periapsisM) < 5 && Math.abs(referenceResidualsM.apoapsisM) < 5);

const tdb = { scale: "TDB", secondsSinceJ2000: design.departureTdbS } as const;
const comparison = {
  de440Sha256,
  request, bounds, vehicle, target,
  grid: { selectedIndex: grid.selected.cellIndex, cells: grid.cells, maxArchivedObjectiveDifferenceKmPerSec },
  selected: { ...selected.cell, departureUtc: fromTdb(tdb).utc, design, insertion: nominal.insertionElements },
  improvementMPerSec: 1_000 * (bestGridCell.metrics.totalIdealDeltaVKmPerSec - selected.cell.metrics.totalIdealDeltaVKmPerSec),
  search: { ...options, stopReason: search.stopReason, localPolls: search.localPolls, lastRelativeStep: search.lastRelativeStep,
    trials: trials.map(cell => {
      if (cell.status !== "feasible") return cell;
      const { metrics, ...coordinates } = cell;
      return { ...coordinates, totalIdealDeltaVKmPerSec: metrics.totalIdealDeltaVKmPerSec };
    }) },
  guardCases,
  repropagation: {
    nominalResidualsM, tightResidualsM, tightMax, tightLegs,
    referenceResidualsM, independentMax, independent: reference,
  },
};
if (action === "--write") {
  writeFileSync(join(root, "docs/handoff/f10-c-targeting-comparison.json"), JSON.stringify(comparison, null, 2) + "\n");
}
console.log(JSON.stringify({
  selected: comparison.selected,
  gridDeltaVKmPerSec: bestGridCell.metrics.totalIdealDeltaVKmPerSec,
  improvementMPerSec: comparison.improvementMPerSec,
  trials: { coarse: trials.filter(cell => cell.phase === "coarse").length, local: trials.filter(cell => cell.phase === "local").length },
  stopReason: search.stopReason, localPolls: search.localPolls, lastRelativeStep: search.lastRelativeStep,
  tightMax, independentMax, nominalResidualsM, tightResidualsM, referenceResidualsM, scipyVersion: reference.scipyVersion,
}, null, 2));
