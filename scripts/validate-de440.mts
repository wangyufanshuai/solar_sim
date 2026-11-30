/** F2 comparisons use explicit NAIF target and centre identities. */
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const require = createRequire(import.meta.url);
const { parseDe440Kernel } = require("../app/lib/astro/de440Spk") as typeof import("../app/lib/astro/de440Spk");
const { iauRotation } = require("../app/lib/astro/iauOrientation") as typeof import("../app/lib/astro/iauOrientation");
const file = readFileSync(resolve(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp"));
const parseStart = performance.now();
const kernel = parseDe440Kernel(file);
const parseMs = performance.now() - parseStart;
const horizons = JSON.parse(readFileSync("scripts/fixtures/de440-horizons.json", "utf8")) as {
  source: string; retrievedAt: string;
  states: { targetNaifId: number; centerNaifId: number; frame: string; correction: string;
    rows: { jdTdb: number; posKm: number[]; velKmPerSec: number[] }[] }[];
};
const spice = JSON.parse(readFileSync("scripts/fixtures/de440-cspice.json", "utf8")) as {
  states: { targetNaifId: number; seconds: number; state: number[] }[];
  rotations: { body: string; seconds: number; matrix: number[]; derivative: number[] }[];
};
const rows = [];
for (const target of horizons.states) {
  if (target.frame !== "ICRF" || target.correction !== "NONE") throw new Error("Reference settings mismatch");
  for (const reference of target.rows) {
    const seconds = (reference.jdTdb - 2451545) * 86400;
    const actual = kernel.evaluateBodyRelative(`naif:${target.targetNaifId}`, `naif:${target.centerNaifId}`, seconds);
    rows.push({ targetNaifId: target.targetNaifId, centerNaifId: target.centerNaifId, tdbSeconds: seconds,
      positionErrorKm: Math.hypot(...actual.posKm.map((value, index) => value - reference.posKm[index]!)),
      velocityErrorKmPerSec: Math.hypot(...actual.velKmPerSec.map((value, index) => value - reference.velKmPerSec[index]!)) });
  }
}
const spiceRows = spice.states.map((reference) => {
  const actual = kernel.evaluateTargetRelativeToSsb(reference.targetNaifId, reference.seconds);
  return { targetNaifId: reference.targetNaifId, tdbSeconds: reference.seconds,
    positionErrorKm: Math.hypot(...actual.posKm.map((value, index) => value - reference.state[index]!)),
    velocityErrorKmPerSec: Math.hypot(...actual.velKmPerSec.map((value, index) => value - reference.state[index + 3]!)) };
});
const orientationRows = spice.rotations.map((reference) => {
  const actual = iauRotation(reference.body, reference.seconds);
  return { body: reference.body, tdbSeconds: reference.seconds,
    matrixError: Math.max(...actual.matrix.map((value, index) => Math.abs(value - reference.matrix[index]!))),
    derivativeErrorPerSec: Math.max(...actual.derivative.map((value, index) => Math.abs(value - reference.derivative[index]!))) };
});
const maxPositionErrorKm = Math.max(...rows.map((row) => row.positionErrorKm));
const maxVelocityErrorKmPerSec = Math.max(...rows.map((row) => row.velocityErrorKmPerSec));
const maxSpicePositionErrorKm = Math.max(...spiceRows.map((row) => row.positionErrorKm));
const maxSpiceVelocityErrorKmPerSec = Math.max(...spiceRows.map((row) => row.velocityErrorKmPerSec));
const maxOrientationMatrixError = Math.max(...orientationRows.map((row) => row.matrixError));
const maxOrientationDerivativeErrorPerSec = Math.max(...orientationRows.map((row) => row.derivativeErrorPerSec));
const passed = rows.length === 112 && maxPositionErrorKm < 1 && maxVelocityErrorKmPerSec < 1e-5 &&
  maxSpicePositionErrorKm < 1e-5 && maxSpiceVelocityErrorKmPerSec < 1e-9 &&
  maxOrientationMatrixError < 2e-9 && maxOrientationDerivativeErrorPerSec < 2e-13;
const report = { generatedAt: new Date().toISOString(), kernelSha256: createHash("sha256").update(file).digest("hex"),
  kernelSummary: kernel.summary, reference: { source: horizons.source, retrievedAt: horizons.retrievedAt, frame: "ICRF", correction: "NONE" },
  comparedRows: rows.length, maxPositionErrorKm, maxVelocityErrorKmPerSec,
  spiceComparedRows: spiceRows.length, maxSpicePositionErrorKm, maxSpiceVelocityErrorKmPerSec,
  orientationComparedRows: orientationRows.length, maxOrientationMatrixError, maxOrientationDerivativeErrorPerSec,
  positionThresholdKm: 1, passed,
  coverage: "Explicit barycentre IDs plus physical Sun, Mercury, Venus, Earth and Moon. Uncovered entity IDs throw RangeError.",
  rows, spiceRows, orientationRows };
if (!process.argv.includes("--check")) {
  writeFileSync(process.env.OUT_FILE ?? "docs/handoff/f2-de440-validation.json", JSON.stringify(report, null, 2) + "\n");
}
console.log(JSON.stringify({ ...report, parseMs, rows: undefined, spiceRows: undefined, orientationRows: undefined }));
if (!passed) process.exitCode = 1;
