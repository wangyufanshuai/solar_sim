import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import type { Trajectory } from "../app/lib/astro/contract";
import type { ArtemisReplay } from "../app/lib/flight/artemisReplay";
import type { ImportedState } from "../app/lib/flight/importedEphemeris";

const require = createRequire(import.meta.url);
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { artemisBenchmarkBodies, benchmarkSegment, buildArtemisEngineeringBenchmark } =
  require("../app/lib/flight/artemisEngineering.ts") as typeof import("../app/lib/flight/artemisEngineering");
const { exportOem, formatTdbCalendar } = require("../app/lib/flight/oemExport.ts") as typeof import("../app/lib/flight/oemExport");
const { importOem } = require("../app/lib/flight/oemImport.ts") as typeof import("../app/lib/flight/oemImport");
const { importEpoch } = require("../app/lib/flight/importTime.ts") as typeof import("../app/lib/flight/importTime");
const { norm, subtract } = require("../app/lib/flight/planetaryConics.ts") as typeof import("../app/lib/flight/planetaryConics");

const mode = process.argv[2];
if (mode !== "--write" && mode !== "--check") throw new RangeError("Use --write or --check");
const root = resolve(import.meta.dirname, "..");
const dir = process.env.SOLAR_SIM_ARTEMIS_DIR ?? "D:/SolarSimData/missions/artemis-i";
const archiveBytes = readFileSync(join(dir, "artemis-i-replay.json"));
const rawArchive = readFileSync(join(dir, "artemis-i-orion-horizons.txt"));
const replay: ArtemisReplay = JSON.parse(archiveBytes.toString("utf8"));
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const kernelBytes = readFileSync(kernelPath);
const evaluator = new De440Evaluator(parseDe440Kernel(kernelBytes), {
  bodyIds: artemisBenchmarkBodies.map(body => body.id), frame: "ICRF", center: { bodyId: "earth" },
  start: replay.trajectory.samples[0]!.tdb, end: replay.trajectory.samples.at(-1)!.tdb,
}, "de440s-local");

const benchmark = buildArtemisEngineeringBenchmark(replay, evaluator);
const { coast, flyby } = benchmark;
const assertEvent = (kind: "burn-start" | "burn-end", expectedTdbSeconds: number) => {
  const events = flyby.trajectory.events.filter(event => event.kind === kind);
  assert.equal(events.length, 1);
  const delta = events[0]!.tdb.secondsSinceJ2000 - expectedTdbSeconds;
  assert.ok(Math.abs(delta) < 1e-6);
  return delta;
};
const ignitionOffsetS = assertEvent("burn-start", flyby.ignition.tdb.secondsSinceJ2000);
const cutoffOffsetS = assertEvent("burn-end", flyby.cutoff.tdb.secondsSinceJ2000);
assert.ok(coast.horizons.every(point => point.positionErrorKm < 0.25));
assert.ok(Math.abs(flyby.perilune.timeDifferenceS) < 5);
assert.ok(Math.abs(flyby.perilune.altitudeDifferenceKm) < 1);
assert.ok(coast.convergence.maxPositionDifferenceM < 0.01 && flyby.convergence.maxPositionDifferenceM < 0.01);
const deliveredPropellantKg = flyby.trajectory.samples[0]!.massKg - flyby.trajectory.samples.at(-1)!.massKg;
assert.ok(Math.abs(deliveredPropellantKg - flyby.burn.propellantKg) < 1e-4);

const gmatConsole = resolve(process.env.GMAT_CONSOLE_PATH ??
  "D:/SolarSimData/reference/gmat/R2026a/bin/GmatConsole.exe");
const gmatBin = dirname(gmatConsole);
const gmatScratch = join(root, "tmp", "artemis-engineering");
mkdirSync(gmatScratch, { recursive: true });
const runDirectory = mkdtempSync(join(gmatScratch, "gmat-"));
const solarSpk = kernelPath.replaceAll("\\", "/");
if (solarSpk.includes("'")) throw new RangeError("GMAT script cannot quote this SPK path");
const startupPath = join(runDirectory, "startup.txt");
const defaultStartup = readFileSync(join(gmatBin, "gmat_startup_file.txt"), "utf8");
const startup = defaultStartup.replace(/^OUTPUT_PATH\s*=.*$/m, () => "OUTPUT_PATH = " + runDirectory.replaceAll("\\", "/") + "/");
assert.notEqual(startup, defaultStartup);
writeFileSync(startupPath, startup);

const gmatEpochOffsetDays = 2451545 - 2430000;
const toGmatEpoch = (tdbSeconds: number) => tdbSeconds / 86_400 + gmatEpochOffsetDays;
const gmatAccuracy = 1e-13;
const gmatStartStepS = 1;
type Burn = typeof flyby.burn;

function runGmat(
  name: string, initial: ImportedState, massKg: number, trajectory: Trajectory, maxStepS: number, burn?: Burn,
) {
  const reportName = name + ".csv";
  const dryMass = burn?.modeledDryMassKg ?? massKg;
  const lines = [
    "% Common external frame is Earth-centred ICRF. GMAT transforms this to its integration axes.",
    "SolarSystem.EphemerisSource = 'SPICE';", "SolarSystem.SPKFilename = '" + solarSpk + "';",
    "SolarSystem.EphemerisUpdateInterval = 0;",
    ...artemisBenchmarkBodies.map(body => body.gmatName + ".Mu = " + body.gmKm3PerSec2 + ";"),
    "Create CoordinateSystem AtlasICRF;", "AtlasICRF.Origin = Earth;", "AtlasICRF.Axes = ICRF;",
    "Create Spacecraft Orion;", "Orion.DateFormat = TDBModJulian;",
    "Orion.Epoch = '" + toGmatEpoch(initial.tdb.secondsSinceJ2000) + "';",
    "Orion.CoordinateSystem = AtlasICRF;", "Orion.DisplayStateType = Cartesian;",
    ...["X", "Y", "Z", "VX", "VY", "VZ"].map((field, i) =>
      "Orion." + field + " = " + [...initial.posKm, ...initial.velKmPerSec][i] + ";"),
    "Orion.DryMass = " + dryMass + ";",
    "Create ForceModel Gravity;", "Gravity.CentralBody = Earth;", "Gravity.PrimaryBodies = {};",
    "Gravity.PointMasses = {Earth, Luna, Sun};", "Gravity.Drag = None;", "Gravity.SRP = Off;",
    "Gravity.RelativisticCorrection = Off;", "Gravity.ErrorControl = RSSStep;",
    "Create Propagator Prop;", "Prop.FM = Gravity;", "Prop.Type = PrinceDormand78;",
    "Prop.InitialStepSize = " + gmatStartStepS + ";", "Prop.Accuracy = " + gmatAccuracy + ";",
    "Prop.MinStep = 0;", "Prop.MaxStep = " + maxStepS + ";", "Prop.MaxStepAttempts = 100;",
    "Prop.StopIfAccuracyIsViolated = true;",
    "Create ReportFile Samples;", "Samples.Filename = '" + reportName + "';", "Samples.Precision = 17;",
    "Samples.WriteHeaders = false;", "Samples.FixedWidth = false;", "Samples.Delimiter = ',';",
  ];
  if (burn) lines.push(
    "Create ChemicalTank Tank;", "Tank.FuelMass = " + (massKg - dryMass) + ";",
    "Tank.Volume = 15;", "Tank.FuelDensity = 1000;", "Tank.PressureModel = PressureRegulated;",
    "Create ChemicalThruster Engine;", "Engine.CoordinateSystem = AtlasICRF;",
    ...burn.directionIcrf.map((value, i) => "Engine.ThrustDirection" + (i + 1) + " = " + value + ";"),
    "Engine.C1 = " + burn.thrustN + ";", "Engine.K1 = " + burn.ispS + ";",
    "Engine.GravitationalAccel = 9.80665;", "Engine.DecrementMass = true;",
    "Engine.Tank = {Tank};", "Orion.Tanks = {Tank};", "Orion.Thrusters = {Engine};",
    "Create FiniteBurn Opf;", "Opf.Thrusters = {Engine};",
  );
  lines.push("BeginMissionSequence;");
  for (const [index, sample] of trajectory.samples.entries()) {
    const time = sample.tdb.secondsSinceJ2000;
    if (index > 0) {
      lines.push("Propagate Prop(Orion) {Orion.TDBModJulian = " + toGmatEpoch(time) + ", StopTolerance = 1e-11};");
    }
    if (burn && time === flyby.ignition.tdb.secondsSinceJ2000) lines.push("BeginFiniteBurn Opf(Orion);");
    if (burn && time === flyby.cutoff.tdb.secondsSinceJ2000) lines.push("EndFiniteBurn Opf(Orion);");
    lines.push("Report Samples Orion.TDBModJulian Orion.AtlasICRF.X Orion.AtlasICRF.Y Orion.AtlasICRF.Z Orion.AtlasICRF.VX Orion.AtlasICRF.VY Orion.AtlasICRF.VZ Orion.TotalMass;");
  }
  const scriptPath = join(runDirectory, name + ".script");
  writeFileSync(scriptPath, lines.join("\n") + "\n");
  const result = spawnSync(gmatConsole, ["--startup_file", startupPath, "--logfile", join(runDirectory, name + ".log"),
    "--run", scriptPath], { cwd: gmatBin, encoding: "utf8", maxBuffer: 4 * 1024 ** 2, timeout: 120_000 });
  if (result.error) throw result.error;
  writeFileSync(join(runDirectory, name + "-console.txt"), result.stdout + result.stderr);
  assert.equal(result.status, 0, "GMAT did not run " + scriptPath);
  assert.match(result.stdout, /Mission run completed/);
  assert.match(result.stdout, /Successfully set Planetary Source to use: SPICE/);
  assert.ok(result.stdout.replaceAll("\\", "/").includes("Kernel " + solarSpk + " has been loaded."));
  const rows = readFileSync(join(runDirectory, reportName), "utf8").trim().split(/\r?\n/u)
    .map(line => line.split(",").map(Number));
  assert.equal(rows.length, trajectory.samples.length);
  const values = rows.map((row, i) => {
    assert.ok(row.length === 8 && row.every(Number.isFinite), "Malformed GMAT row");
    const { tdb, pos, vel, massKg } = trajectory.samples[i]!;
    const tdbDifferenceS = (row[0]! - gmatEpochOffsetDays) * 86_400 - tdb.secondsSinceJ2000;
    return {
      tdbSeconds: tdb.secondsSinceJ2000, tdbDifferenceS,
      positionErrorM: 1000 * norm(subtract(pos, [row[1]!, row[2]!, row[3]!])),
      velocityErrorMPerSec: 1000 * norm(subtract(vel, [row[4]!, row[5]!, row[6]!])),
      massErrorKg: Math.abs(massKg - row[7]!),
    };
  });
  const worstPosition = values.reduce((best, row) => row.positionErrorM > best.positionErrorM ? row : best);
  return {
    rows: rows.length, worstPosition, maxAbsEpochDifferenceS: Math.max(...values.map(row => Math.abs(row.tdbDifferenceS))),
    maxVelocityErrorMPerSec: Math.max(...values.map(row => row.velocityErrorMPerSec)),
    maxMassErrorKg: Math.max(...values.map(row => row.massErrorKg)),
  };
}

const gmatCoast = runGmat("coast", coast.initial, coast.initialMassKg, coast.trajectory, 60);
const gmatFlyby = runGmat("opf", flyby.initial, flyby.burn.initialMassKg, flyby.trajectory, 5, flyby.burn);
const gmatLimits = { positionM: 1, velocityMPerSec: 0.01, epochS: 0.001, massKg: 0.02 };
for (const comparison of [gmatCoast, gmatFlyby]) {
  assert.ok(comparison.worstPosition.positionErrorM < gmatLimits.positionM &&
    comparison.maxVelocityErrorMPerSec < gmatLimits.velocityMPerSec &&
    comparison.maxAbsEpochDifferenceS < gmatLimits.epochS && comparison.maxMassErrorKg < gmatLimits.massKg,
  "GMAT comparison outside tolerance: " + JSON.stringify(comparison));
}

const segments = [benchmarkSegment(flyby.trajectory.samples), benchmarkSegment(coast.trajectory.samples)];
const oem = exportOem({ objectName: "ORION ARTEMIS I ENGINEERING BENCHMARK", objectId: "NAIF:-1023",
  creationDateUtc: "2026-11-28T00:00:00Z", segments });
const roundTrip = importOem(oem, "artemis-engineering.oem");
assert.equal(roundTrip.segments.length, segments.length);
for (const [i, segment] of roundTrip.segments.entries()) {
  assert.deepEqual(segment.center, { bodyId: "earth" });
  assert.equal(segment.frame, "ICRF");
  assert.equal(segment.timeSystem, "TDB");
  assert.deepEqual(segment.states, segments[i]!.states);
}

const sha = (input: Buffer | string) => createHash("sha256").update(input).digest("hex");
const burnEpoch = (event: typeof flyby.ignition, offsetS: number) => ({
  utc: event.utc, sourcePrecisionS: event.precisionS, tdbSeconds: event.tdb.secondsSinceJ2000, offsetS,
});
const curveColumns = ["tdbSeconds", "positionErrorKm", "velocityErrorKmPerSec"];
const report = {
  source: {
    horizons: replay.importInfo.sourceReference, rawArchiveSha256: sha(rawArchive), replaySha256: sha(archiveBytes),
    de440sSha256: sha(kernelBytes), engineRecord: flyby.ignition.sourceReference,
    missionOperations: "https://ntrs.nasa.gov/citations/20230010480", publicPerilune: "https://www.nasa.gov/blogs/missions/2022/11/21/artemis-i-flight-day-six-orion-performs-lunar-flyby-closest-outbound-approach/",
    standard: "https://ccsds.org/publications/allpubs/entry/3073/",
  },
  forceModel: benchmark.forceModel,
  continuity: benchmark.continuity,
  coast: {
    oemSegmentIndex: 1, initial: coast.initial, initialMassKg: coast.initialMassKg,
    startTdb: formatTdbCalendar(coast.initial.tdb.secondsSinceJ2000),
    horizons: coast.horizons, convergence: coast.convergence, diagnostics: coast.diagnostics,
    residualCurve: { columns: curveColumns, rows: coast.residuals.map(row => [row.tdbSeconds, row.positionErrorKm, row.velocityErrorKmPerSec]) },
  },
  poweredFlyby: {
    oemSegmentIndex: 0, initial: flyby.initial, burn: flyby.burn, deliveredPropellantKg,
    ignition: burnEpoch(flyby.ignition, ignitionOffsetS), cutoff: burnEpoch(flyby.cutoff, cutoffOffsetS),
    perilune: flyby.perilune, convergence: flyby.convergence, diagnostics: flyby.diagnostics,
    residuals: flyby.residuals,
  },
  gmat: {
    tool: "NASA GSFC GMAT R2026a GmatConsole", executableSha256: sha(readFileSync(gmatConsole)),
    integrator: "PrinceDormand78, RSSStep", accuracy: gmatAccuracy,
    maxStepS: { coast: 60, poweredFlyby: 5 },
    comparison: "Same input vectors, DE440s SPK, point-mass GMs and finite-burn model. GMAT initializes, thrusts and reports in Earth-centred ICRF.",
    limits: gmatLimits, coast: gmatCoast, poweredFlyby: gmatFlyby,
  },
  oem: { segments: segments.map(segment => segment.states.length), bytes: Buffer.byteLength(oem), sha256: sha(oem) },
};
const reportBytes = JSON.stringify(report, null, 2) + "\n";
const oemPath = join(root, "app/lib/flight/fixtures/artemis-engineering.oem");
const reportPath = join(root, "docs/handoff/f7-artemis-engineering-report.json");
if (mode === "--write") {
  writeFileSync(oemPath, oem);
  writeFileSync(reportPath, reportBytes);
} else {
  assert.equal(readFileSync(oemPath, "utf8").replaceAll("\r\n", "\n"), oem);
  assert.equal(readFileSync(reportPath, "utf8").replaceAll("\r\n", "\n"), reportBytes);
}
console.log(JSON.stringify({
  coastStartTdb: report.coast.startTdb, horizons: coast.horizons,
  perilune: flyby.perilune, worstFlybyHoldout: Math.max(...flyby.residuals.filter(row => row.role === "holdout").map(row => row.positionErrorKm)),
  coastConvergence: coast.convergence, flybyConvergence: flyby.convergence, gmatCoast, gmatFlyby, oem: report.oem, runDirectory,
}, null, 2));
