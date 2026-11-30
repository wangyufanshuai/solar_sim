/** F1 time-scale acceptance against a separately compiled, unmodified IAU SOFA C library. */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { UtcCalendar } from "../app/lib/astro/contract";

const require = createRequire(import.meta.url);
const { timeScales, fromTdb } = require("../app/lib/astro/timeScales") as typeof import("../app/lib/astro/timeScales");

interface ReferenceSample {
  utc: UtcCalendar;
  taiSeconds: number;
  ttSeconds: number;
  tdbSeconds: number;
  tdbMinusTtS: number;
  inverseTaiSeconds: number;
  inverseTtSeconds: number;
}

const referenceProcess = spawnSync(process.env.PYTHON ?? "python", [fileURLToPath(new URL("./reference-astro-time.py", import.meta.url))], {
  encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
});
if (referenceProcess.error || referenceProcess.status !== 0) {
  throw referenceProcess.error ?? new Error(referenceProcess.stderr || "SOFA reference process failed");
}
const reference = JSON.parse(referenceProcess.stdout) as { reference: string; library: string; samples: ReferenceSample[] };
const maxima: Record<string, number> = {};
const worst: Record<string, UtcCalendar> = {};
const failures: unknown[] = [];

for (const sample of reference.samples) {
  const actual = timeScales(sample.utc);
  const inverse = fromTdb({ scale: "TDB", secondsSinceJ2000: sample.tdbSeconds });
  const readout = fromTdb(actual.tdb);
  // Re-encode UTC onto TAI and compare with SOFA's continuous reference instant.
  const inverseUtcTai = timeScales(inverse.utc).tai.secondsSinceJ2000;
  const roundTripUtcTai = timeScales(readout.utc).tai.secondsSinceJ2000;
  const errors = {
    tai: Math.abs(actual.tai.secondsSinceJ2000 - sample.taiSeconds),
    tt: Math.abs(actual.tt.secondsSinceJ2000 - sample.ttSeconds),
    tdb: Math.abs(actual.tdb.secondsSinceJ2000 - sample.tdbSeconds),
    model: Math.abs(readout.tdbMinusTtS - sample.tdbMinusTtS),
    inverseTai: Math.abs(inverse.tai.secondsSinceJ2000 - sample.inverseTaiSeconds),
    inverseTt: Math.abs(inverse.tt.secondsSinceJ2000 - sample.inverseTtSeconds),
    inverseUtc: Math.abs(inverseUtcTai - sample.inverseTaiSeconds),
    roundTripUtc: Math.abs(roundTripUtcTai - sample.taiSeconds),
  };
  for (const [quantity, seconds] of Object.entries(errors)) {
    if (!(quantity in maxima) || seconds > maxima[quantity]) {
      maxima[quantity] = seconds;
      worst[quantity] = sample.utc;
    }
    if (!Number.isFinite(seconds) || seconds >= 1e-6) failures.push({ utc: sample.utc, quantity, seconds });
  }
}

const report = {
  reference: reference.reference, referenceLibrary: reference.library,
  samples: reference.samples.length, range: "1960–2100 with the published TAI-UTC table",
  thresholdSeconds: 1e-6, maximumErrorSeconds: maxima, worstInputs: worst,
  passed: failures.length === 0, failures,
};
const output = process.env.OUT_FILE ?? "docs/handoff/f1-time-validation.json";
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report));
if (!report.passed) process.exitCode = 1;
