import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { EarthMarsMissionDesign } from "../app/lib/flight/earthMarsMission";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../app/lib/astro/de440Asset.ts") as typeof import("../app/lib/astro/de440Asset");
const { DE440_GM } = require("../app/lib/astro/de440Constants.ts") as typeof import("../app/lib/astro/de440Constants");
const { De440Evaluator } = require("../app/lib/astro/de440Ephemeris.ts") as typeof import("../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk.ts") as typeof import("../app/lib/astro/de440Spk");
const { naifIdForBody } = require("../app/lib/astro/bodyCatalog.ts") as typeof import("../app/lib/astro/bodyCatalog");
const { EARTH_MARS_FORCE_BODIES, propagateEarthMarsMission, resolveEarthMarsMissionInputs } =
  require("../app/lib/flight/earthMarsMission.ts") as typeof import("../app/lib/flight/earthMarsMission");

const mode = process.argv[2] ?? "--check";
assert.ok(mode === "--check" || mode === "--write", "Use --check or --write");
const root = resolve(import.meta.dirname, "..");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const tdb = (secondsSinceJ2000: number) => ({ scale: "TDB" as const, secondsSinceJ2000 });
const kernelPath = resolve(process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const spiceLibrary = resolve(process.env.SOLAR_SIM_CSPICE_DLL ?? "D:/SolarSimData/reference/cspice/cspice.dll");
const kernel = readFileSync(kernelPath);
const de440Sha256 = sha(kernel);
assert.equal(de440Sha256, DE440S_METADATA.sha256);
const parsed = parseDe440Kernel(kernel);
const bodyIds = ["sun", ...EARTH_MARS_FORCE_BODIES];
const masses = bodyIds.map(id => ({ naifId: naifIdForBody(id), gmKm3PerSec2: DE440_GM[naifIdForBody(id)]! / 1e9 }));
const preset = readFileSync(join(root, "app/lib/flight/fixtures/earth-mars-2028.json"));
const targeted = readFileSync(join(root, "docs/handoff/f10-c-targeting-comparison.json"));
const { design: presetDesign } = JSON.parse(preset.toString("utf8")) as { design: EarthMarsMissionDesign };
const { selected, de440Sha256: reportKernelHash } = JSON.parse(targeted.toString("utf8")) as {
  selected: { design: EarthMarsMissionDesign; metrics: { totalIdealDeltaVKmPerSec: number; remainingPropellantKg: number } };
  de440Sha256: string;
};
assert.equal(reportKernelHash, de440Sha256);

type Row = [tdbSeconds: number, positionM: number, velocityMPerSec: number, massKg: number];
function compare(design: EarthMarsMissionDesign, id: string, sourceSha256: string) {
  const evaluator = new De440Evaluator(parsed, {
    bodyIds, frame: "ICRF", center: { bodyId: "sun" }, start: tdb(design.departureTdbS),
    end: tdb(design.orbitEndTdbS),
  }, DE440S_METADATA.revision);
  const mission = propagateEarthMarsMission(evaluator, design);
  const { vehicle, target } = resolveEarthMarsMissionInputs(design.inputs);
  const legs = mission.legs.map(({ id, trajectory }) => {
    assert.notEqual(trajectory.origin, "SSB");
    if (trajectory.origin === "SSB") throw new RangeError(id);
    return { id, naifId: naifIdForBody(trajectory.origin.bodyId),
      rows: trajectory.samples.map(sample => [sample.tdb.secondsSinceJ2000, ...sample.pos, ...sample.vel, sample.massKg]) };
  });
  const result = spawnSync(process.env.SOLAR_SIM_PYTHON ?? "python", [
    "-B", join(root, "scripts/validate-earth-mars-mission-reference.py"), "--kernel", kernelPath, "--library", spiceLibrary, "--curves",
  ], { encoding: "utf8", timeout: 150_000, maxBuffer: 2 * 1024 ** 2, windowsHide: true,
    env: { ...process.env, OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "1" },
    input: JSON.stringify({ design, legs, bodies: masses, burns: {
      earth: { direction: 1, thrustN: design.earthThrustN, ispS: vehicle.earthIspS },
      mars: { direction: -1, thrustN: vehicle.marsThrustN, ispS: vehicle.marsIspS },
    } }),
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const independent = JSON.parse(result.stdout) as {
    scipyVersion: string; referenceInsertion: { periapsisRadiusKm: number; apoapsisRadiusKm: number };
    legs: { id: string; continuousFromParkingOrbit: { rows: Row[] } }[];
  };
  const series = independent.legs.map((leg, i) => {
    const source = legs[i]!;
    assert.equal(leg.id, source.id);
    const { rows } = leg.continuousFromParkingOrbit;
    assert.deepEqual(rows.map(row => row[0]), source.rows.map(row => row[0]));
    return { segmentId: leg.id, originNaifId: source.naifId, rows };
  });
  assert.equal(series.length, legs.length);
  const rows = series.flatMap(leg => leg.rows);
  const max = { positionM: Math.max(...rows.map(row => row[1])), velocityMPerSec: Math.max(...rows.map(row => row[2])),
    massKg: Math.max(...rows.map(row => row[3])) };
  assert.ok(max.positionM < 20 && max.velocityMPerSec < 0.02 && max.massKg < 1e-6);
  const captured = independent.referenceInsertion;
  const capture = { periapsisKm: captured.periapsisRadiusKm - target.marsRadiusKm,
    apoapsisKm: captured.apoapsisRadiusKm - target.marsRadiusKm };
  assert.ok(Math.abs(capture.periapsisKm - target.periapsisAltitudeKm) < 0.005);
  assert.ok(Math.abs(capture.apoapsisKm - target.apoapsisAltitudeKm) < 0.005);
  return { id, sourceSha256, scipyVersion: independent.scipyVersion, samples: rows.length, max, capture, series };
}

const nominal = compare(presetDesign, "earth-mars-2028", sha(preset));
const optimum = compare(selected.design, "earth-mars-2028-window-optimum", sha(targeted));
const fixture = {
  frame: "ICRF", timeScale: "TDB", de440Sha256,
  columns: ["tdbSeconds", "positionVsIndependentM", "velocityVsIndependentMPerSec", "massVsIndependentKg"],
  comparisons: [nominal, { ...optimum, metrics: selected.metrics }],
};
const contents = JSON.stringify(fixture).replaceAll(',"rows":[', ',\n"rows":[\n').replaceAll("],[", "],\n[") + "\n";
const output = join(root, "app/lib/flight/fixtures/earth-mars-reference-curves.json");
if (mode === "--write") writeFileSync(output, contents);
else assert.equal(readFileSync(output, "utf8").replaceAll("\r\n", "\n"), contents);
console.log(JSON.stringify(fixture.comparisons.map(({ id, samples, max, capture }) => ({ id, samples, max, capture })), null, 2));
