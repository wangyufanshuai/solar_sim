import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { EarthMarsMissionInputs } from "../app/lib/flight/earthMarsMission";

const require = createRequire(import.meta.url);
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { naifIdForBody } = require("../app/lib/astro/bodyCatalog.ts") as typeof import("../app/lib/astro/bodyCatalog");
const { importEpoch } = require("../app/lib/flight/importTime.ts") as typeof import("../app/lib/flight/importTime");
const { EARTH_MARS_FORCE_BODIES } = require("../app/lib/flight/earthMarsMission.ts") as typeof import("../app/lib/flight/earthMarsMission");
const { scanEarthMarsMissionWindows } = require("../app/lib/flight/earthMarsWindows.ts") as typeof import("../app/lib/flight/earthMarsWindows");

const action = process.argv[2];
assert.ok(action === "--write" || action === "--check" || action === "--design", "Use --write, --check or --design request.json");
const root = resolve(import.meta.dirname, "..");
const dayS = 86_400;
const bodies = ["sun", ...EARTH_MARS_FORCE_BODIES];
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const kernelBytes = readFileSync(kernelPath);
const kernel = parseDe440Kernel(kernelBytes);
const de440Sha256 = createHash("sha256").update(kernelBytes).digest("hex");
const scope = {
  source: "DE440s", de440Sha256, frame: "ICRF", timeScale: "TDB",
  centers: ["earth", "sun", "mars-barycenter"],
  assumptions: "Newtonian point masses, DE440s Mars barycenter, one parking-orbit injection and one Mars capture burn",
  selection: "lowest total ideal delta-v among the feasible sampled cells",
};

type Request = {
  departureDatesUtc: string[];
  flightDays: number[];
  inputs?: EarthMarsMissionInputs;
};

function runRequest({ departureDatesUtc, flightDays, inputs }: Request) {
  if (!(Array.isArray(departureDatesUtc) && Array.isArray(flightDays) && departureDatesUtc.length && flightDays.length)) {
    throw new RangeError("Request requires nonempty departureDatesUtc and flightDays arrays");
  }
  if (flightDays.some(days => !Number.isFinite(days) || days <= 5.5)) {
    throw new RangeError("Flight times must be finite and exceed the departure and approach phases");
  }
  const departures = departureDatesUtc.map(utc => importEpoch(utc, "UTC").secondsSinceJ2000);
  const earliest = Math.min(...departures), lastArrival = Math.max(...departures) + Math.max(...flightDays) * dayS;
  const orbit = (inputs?.marsPeriapsisAltitudeKm ?? 250) + (inputs?.marsApoapsisAltitudeKm ?? 10_000);
  // The coverage must also include the post-capture design orbit, including high apoapsis requests.
  const estimatedPeriodS = 2 * Math.PI * Math.sqrt((3_396.19 + orbit / 2) ** 3 / (DE440_GM[4]! / 1e9));
  const evaluator = new De440Evaluator(kernel, {
    start: { scale: "TDB", secondsSinceJ2000: earliest - dayS },
    end: { scale: "TDB", secondsSinceJ2000: lastArrival + 3 * dayS + estimatedPeriodS },
    bodyIds: bodies, frame: "ICRF", center: { bodyId: "sun" },
  }, de440Sha256);
  return scanEarthMarsMissionWindows(evaluator, departures, flightDays, inputs);
}

if (action === "--design") {
  const requestPath = process.argv[3];
  assert.ok(requestPath, "--design requires the path to a JSON request");
  const request = JSON.parse(readFileSync(resolve(requestPath), "utf8")) as Request;
  console.log(JSON.stringify({ scope, request, ...runRequest(request) }, null, 2));
  process.exit(0);
}

const base: Request = { departureDatesUtc: ["2028-11-30T00:00:00Z"], flightDays: [320] };
const alternate: Request = {
  departureDatesUtc: ["2028-11-23T00:00:00Z", "2028-11-30T00:00:00Z", "2028-12-07T00:00:00Z"],
  flightDays: [310, 320],
  inputs: { payloadMassKg: 650, earthThrustLimitN: 140_000, marsCaptureThrustN: 28_000,
    marsPeriapsisAltitudeKm: 400, marsApoapsisAltitudeKm: 12_000 },
};
const boundaryRequest: Request = {
  departureDatesUtc: ["2028-12-07T00:00:00Z"],
  flightDays: [320],
  inputs: { ...alternate.inputs, payloadMassKg: 700 },
};
const nearFuelLimit = runRequest(boundaryRequest).cells[0];
assert.ok(nearFuelLimit?.status === "feasible" && nearFuelLimit.metrics.remainingPropellantKg > 0 &&
  nearFuelLimit.metrics.remainingPropellantKg < 10, "The 700 kg payload case should retain a small propellant reserve");
const overFuelLimit = runRequest({
  ...boundaryRequest, inputs: { ...boundaryRequest.inputs, payloadMassKg: 725 },
}).cells[0];
assert.ok(overFuelLimit?.status === "constraint-violation" && overFuelLimit.constraint === "propellant",
  "A closed capture solution below dry mass should report a propellant constraint: " + JSON.stringify(overFuelLimit));

// Move 25 kg from payload to propellant while keeping the wet mass and both thrust profiles unchanged.
const sameWetMass = runRequest({
  ...boundaryRequest, inputs: { ...boundaryRequest.inputs, initialPropellantKg: 7525 },
}).cells[0];
assert.ok(sameWetMass?.status === "feasible" && sameWetMass.metrics.initialMassKg === 10_725);
const additionalPropellantNeededKg = 25 - sameWetMass.metrics.remainingPropellantKg;
assert.ok(additionalPropellantNeededKg > 0 && additionalPropellantNeededKg < 10,
  "The identical wet mission with a lower dry mass should reproduce the propellant shortfall");

const baseline = runRequest(base);
const variant = runRequest(alternate);
const lowFuel = runRequest({ ...base, inputs: { initialPropellantKg: 1500 } });
const lowThrust = runRequest({ ...base, inputs: { earthThrustLimitN: 10000 } });
assert.ok(baseline.selected, "Baseline must be feasible");
assert.ok(variant.selected, "At least one alternate cell must be feasible");
const validateCell = variant.cells.find(cell => cell.departureTdbSeconds ===
  importEpoch("2028-12-07T00:00:00Z", "UTC").secondsSinceJ2000 && cell.nominalFlightDays === 320);
assert.ok(validateCell?.status === "feasible", "Payload, both thrust values, departure date and target orbit must change together");
assert.ok(validateCell.metrics.departure.thrustN <= 140_000 && validateCell.metrics.departure.durationS > 150);
assert.equal(validateCell.metrics.capture.thrustN, 28_000);
assert.equal(validateCell.metrics.initialMassKg, 10_650);
assert.ok(lowFuel.cells[0]?.status === "constraint-violation" && lowFuel.cells[0].constraint === "propellant");
assert.ok(lowThrust.cells[0]?.status === "constraint-violation" && lowThrust.cells[0].constraint === "earth-thrust");

const { solution, run, cellIndex: referenceCellIndex } = variant.selected;
const { design } = solution;
const vehicle = variant.configuration.vehicle;
const referenceInput = {
  design,
  bodies: bodies.map(id => ({ naifId: naifIdForBody(id), gmKm3PerSec2: DE440_GM[naifIdForBody(id)]! / 1e9 })),
  burns: {
    earth: { direction: 1, thrustN: design.earthThrustN, ispS: vehicle.earthIspS },
    mars: { direction: -1, thrustN: vehicle.marsThrustN, ispS: vehicle.marsIspS },
  },
  legs: run.legs.map(({ id, trajectory }) => {
    if (trajectory.origin === "SSB") throw new RangeError("Missing mission centre");
    return { id, naifId: naifIdForBody(trajectory.origin.bodyId),
      rows: trajectory.samples.map(sample => [sample.tdb.secondsSinceJ2000, ...sample.pos, ...sample.vel, sample.massKg]) };
  }),
};
const independent = spawnSync(process.env.SOLAR_SIM_PYTHON ?? "python", [
  join(root, "scripts/validate-earth-mars-mission-reference.py"), "--kernel", kernelPath,
  "--library", resolve(process.env.SOLAR_SIM_CSPICE_DLL ?? "D:/SolarSimData/reference/cspice/cspice.dll"),
], { input: JSON.stringify(referenceInput), encoding: "utf8", timeout: 300_000, maxBuffer: 1_048_576 });
assert.ifError(independent.error);
assert.equal(independent.status, 0, independent.stderr);
const reference = JSON.parse(independent.stdout) as {
  scipyVersion: string;
  legs: { id: string; continuousFromParkingOrbit: { positionKm: { value: number }; velocityKmPerSec: { value: number } } }[];
  referenceInsertion: { periapsisRadiusKm: number; apoapsisRadiusKm: number };
};
const maxPositionDifferenceM = 1000 * Math.max(...reference.legs.map(leg => leg.continuousFromParkingOrbit.positionKm.value));
const maxVelocityDifferenceMPerSec = 1000 * Math.max(...reference.legs.map(leg => leg.continuousFromParkingOrbit.velocityKmPerSec.value));
assert.ok(maxPositionDifferenceM < 20, "Independent full trajectory comparison above 20 m");
assert.ok(maxVelocityDifferenceMPerSec < 0.02, "Independent full trajectory velocity comparison above 0.02 m/s");
const radiusToleranceKm = 0.005;
const { target } = variant.configuration;
assert.ok(Math.abs(reference.referenceInsertion.periapsisRadiusKm - target.marsRadiusKm - target.periapsisAltitudeKm) < radiusToleranceKm);
assert.ok(Math.abs(reference.referenceInsertion.apoapsisRadiusKm - target.marsRadiusKm - target.apoapsisAltitudeKm) < radiusToleranceKm);

const report = {
  scope,
  baseline: { request: base, cells: baseline.cells },
  alternate: { request: alternate, cells: variant.cells, selectedIndex: referenceCellIndex,
    selectedDesign: design, reference, maxPositionDifferenceM, maxVelocityDifferenceMPerSec },
  constraints: {
    lowFuel: lowFuel.cells[0], lowThrust: lowThrust.cells[0],
    marsCapture: { request: boundaryRequest, nearFuelLimit, overFuelLimit, sameWetMass, additionalPropellantNeededKg },
  },
};
const output = JSON.stringify(report, null, 2) + "\n";
const reportPath = join(root, "docs/handoff/f8-earth-mars-windows-report.json");
if (action === "--write") writeFileSync(reportPath, output);
else assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), output);
console.log(JSON.stringify({
  baseline: baseline.cells[0], alternate: variant.cells,
  referenceCellIndex, maxPositionDifferenceM, maxVelocityDifferenceMPerSec, independentInsertion: reference.referenceInsertion,
}, null, 2));
